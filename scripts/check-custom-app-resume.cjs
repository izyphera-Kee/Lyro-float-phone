const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { stripTypeScriptTypes } = require("node:module");
const { runInNewContext } = require("node:vm");
const code = readFileSync("lib/custom-app-resume.ts", "utf8");
const take = runInNewContext(stripTypeScriptTypes(code.replace("export function", "function")) + "\ntakeResumeWindow");
const kv = new Map();
const storage = { getItem: key => kv.get(key), setItem: (key, value) => kv.set(key, value) };
const t = 60000000, halfHour = 1800000;
assert.equal(take(storage, "a", t, true), null);
assert.equal(take(storage, "a", t+halfHour-1, true), null);
assert.equal(take(storage, "a", t+2*halfHour, false), null);
const windowInfo = take(storage, "a", t+3*halfHour, true);
assert.deepEqual({...windowInfo}, {lastSeen:t+2*halfHour, resumedAt:t+3*halfHour});
assert.equal(take(storage, "a", t+3*halfHour, true), null);
assert.equal(take(storage, "b", t+3*halfHour, true), null);
assert.equal(take(storage, "a", t, true), null);
assert.equal(take({}, "a", t, true), null);
const shell = readFileSync("components/desktop-shell.tsx", "utf8");
const effect = shell.slice(shell.indexOf("// Explicit subscriptions only."), shell.indexOf("const handleCustomAppBackgroundChatEvent"));
for (const key of ['item.event === "app.resumed"', 'item.background === true', 'chat.read.background','activeApp === toCustomAppIconId','removeEventListener("pagehide"', 'window.clearInterval(heartbeat)']) assert.ok(effect.includes(key));
assert.doesNotMatch(effect,/loadChatSessions|characterId|sessionId/);
console.log("PASS opt-in resume delivery, heartbeat, duplicates, clock reset and storage fallback");
const events = {}, emitted = [];
let tick, cleanup, currentTime = t;
const handlers = {
  addEventListener(key, fn) { events[key] = fn; },
  removeEventListener(key, fn) { if (events[key] === fn) delete events[key]; },
};
const doc = { ...handlers, hidden: false };
const run = stripTypeScriptTypes(effect.slice(0, effect.lastIndexOf("useEffect(")));
const app = id => ({ id, permissions: ["chat.read.background"] });
const apps = [app("x"), app("active"), app("wildcard"), { id: "no-access", permissions: [] }];
runInNewContext(run, {
  useEffect(fn) { cleanup = fn(); }, customApps: apps,
  customAppEventSubscriptions: a => [{ event: a.id === "wildcard" ? "*" : "app.resumed", background:true }],
  activeApp: "active", toCustomAppIconId: id => id, backgroundRunSeqRef:{current:0},
  Date:{now:()=>currentTime}, document:doc, takeResumeWindow:take,
  window:{...handlers,localStorage:storage,setInterval(fn){tick=fn;return 3},clearInterval(id){assert.equal(id,3)}},
  customAppBackgroundTimeoutMs:()=>1, setCustomAppBackgroundRuns(fn){emitted.push(...fn([]))},
});
tick();doc.hidden=true;events.visibilitychange();currentTime+=halfHour+5000;tick();
assert.equal(emitted.length,0);
doc.hidden=false;events.visibilitychange();events.pageshow();
assert.equal(emitted.length,1);
assert.equal(emitted[0].app.id,"x");
assert.equal(emitted[0].eventName,"app.resumed");
assert.equal(emitted[0].payload.lastSeen,t);
cleanup();assert.deepEqual(events,{});
console.log("PASS hidden to visible, opted-in recipient, no wildcard or active duplicate");
