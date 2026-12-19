const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// Execute the actual scheduler with mocked storage/actions; never call a real API.
const source = fs.readFileSync(path.join(__dirname, "../lib/custom-app-host-api.ts"), "utf8");
const anchor = source.indexOf("let customAppTasksRunning = false;");
assert.ok(anchor >= 0, "scheduler guard must be present");
const runnerSource = source.slice(anchor)
  .replaceAll("onNotice?: HostNotice", "onNotice")
  .replaceAll(": Promise<number>", "")
  .replaceAll("export async function", "async function")
  .replaceAll(" as const", "");

function harness({ changeSecond, failHydration = false, failAction = false } = {}) {
  let rows = ["a", "b"].map(id => ({ id, appId: "app", status: "pending", runAt: "2000-01-01T00:00:00.000Z", action: { id } }));
  const calls = [];
  let releaseA;
  const gate = new Promise(resolve => { releaseA = resolve; });
  const hydrate = async () => { if (failHydration) { failHydration = false; throw Error("hydrate failure"); } };
  const read = () => rows.map(row => ({ ...row }));
  const save = next => { rows = next.map(row => ({ ...row })); };
  const action = async (_app, item) => {
    calls.push(item.id);
    if (item.id === "a") {
      await gate;
      if (changeSecond) rows = rows.map(row => row.id === "b" ? { ...row, ...changeSecond } : row);
      if (failAction) throw Error("action failure");
    }
  };
  const run = new Function("hydrateKvDb", "loadInstalledCustomApps", "loadCustomAppTasks", "saveTasks", "taskActionList", "executeCustomAppHostAction", runnerSource + ";return runDueCustomAppTasks;")(hydrate, () => [{ id: "app" }], read, save, value => value ? [value] : [], action);
  return { run, calls, releaseA, read, add() { rows.push({ id: "c", appId: "app", status: "pending", runAt: "2000-01-01T00:00:00.000Z", action: { id: "c" } }); } };
}

async function main() {
  const h = harness();
  const first = h.run();
  await new Promise(setImmediate);
  assert.equal(await h.run(), 0, "overlapping timer/focus run must not repeat work");
  h.releaseA();
  assert.equal(await first, 2);
  assert.deepEqual(h.calls, ["a", "b"]);
  h.add();
  assert.equal(await h.run(), 1, "subsequent scheduled work must still run");
  assert.deepEqual(h.calls, ["a", "b", "c"]);

  for (const changeSecond of [{ status: "canceled" }, { status: "done" }, { runAt: "2999-01-01T00:00:00.000Z" }]) {
    const c = harness({ changeSecond });
    const pending = c.run();
    await new Promise(setImmediate);
    c.releaseA();
    assert.equal(await pending, 1, "changed second task must not execute from a stale queue");
    assert.deepEqual(c.calls, ["a"]);
  }

  const updated = harness({ changeSecond: { action: { id: "new-b" } } });
  updated.releaseA();
  await updated.run();
  assert.deepEqual(updated.calls, ["a", "new-b"], "execute current action after awaiting");

  const f = harness({ failHydration: true });
  await assert.rejects(f.run(), /hydrate failure/);
  f.releaseA();
  assert.equal(await f.run(), 2, "hydration failure must release the runner guard");

  const a = harness({ failAction: true });
  a.releaseA();
  assert.equal(await a.run(), 1);
  assert.equal(a.read().find(row => row.id === "a").status, "failed");
  a.add();
  assert.equal(await a.run(), 1, "task failure must not block later runs");
  console.log("PASS: no duplicate runner; current task state/action; cancellation, rescheduling and failure recovery");
}
main().catch(error => { console.error(error); process.exitCode = 1; });
