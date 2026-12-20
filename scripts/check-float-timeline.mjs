// node scripts/check-float-timeline.mjs — simulated, memory-only timeline.
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const out = mkdtempSync(join(tmpdir(), "float-timeline-"));
process.on("exit", () => rmSync(out, {force:true, recursive:true}));
const major = parseInt(JSON.parse(readFileSync(join(root,"node_modules/typescript/package.json"))).version);
execFileSync(process.execPath, [join(root,"node_modules/typescript/bin/tsc"),
  ...(major >= 6 ? ["--ignoreConfig"] : []), "--noCheck", "--noResolve", "--target", "es2022",
  "--module", "commonjs", "--rootDir", "lib", "--outDir", out, "lib/character-world-storage.ts",
  "lib/short-term-assembler.ts","lib/settings-storage.ts"], {cwd:root,stdio:"inherit"});

const chars = Array.from({length:12}, (_,i)=>({id:"c"+i,name:"C"+i}));
const data = new Map([
  ["ai_phone_user_identities_v1", JSON.stringify([{id:"u", name:"Me"}])],
  ["ai_phone_bindings_v1", JSON.stringify({globalDefaults:{},appDefaults:{},
    characterBindings:chars.map(c=>({characterId:c.id,defaults:{userIdentityId:"u"},appOverrides:{}}))})],
]);
const key = "ai_phone_character_worlds_v1";
function worlds(together) {
  data.set(key, JSON.stringify([["world_default",together?["c0","c1"]:["c0"]],
    ["elsewhere",chars.slice(together?2:1).map(c=>c.id)]].map(([id,memberIds])=>({
      id,name:id,memberIds,relations:[],userNodes:{},userIdentityIds:[],
    }))));
}
worlds(true);
let reads = 0, yields = 0, change, focused = false, tick = 0;
const posts = Array.from({length:120},(_,i)=>({id:"p"+i,authorType:"character",authorId:"c1",
  visibility:["c0"],createdAt:"01",content:"post"+i,likes:[{authorType:"character",authorId:"c0"}]}));
const comment = (postId,id,authorId,createdAt)=>({postId,id,authorId,createdAt,authorType:"character",content:id});
let rows = posts.flatMap(p=>[comment(p.id,"later","c1","03"),comment(p.id,"earlier","c0","02"),comment(p.id,"private","c2","04")]);
const base = {
  registerKvMigration(){}, kvGet(k){if(k===key) reads++; return data.get(k)??null;},
  kvSet(){throw Error("unexpected write");},loadCharacters:()=>chars,loadMomentPosts:()=>posts,
  loadAllMomentComments:()=>rows, buildTwoLevelMomentThreads:cs=>cs.map(root=>({root,replies:[]})),
  mergeShortMemoryEntries:(_,items)=>items,formatPromptEventLabel:()=>"post",formatPromptTimestamp:t=>t,
  resolvePromptTimeAware:()=>true,createAbortError:()=>new Error("aborted"),
};
const deps = new Proxy(base,{get:(obj,k)=>obj[k]??(()=>[])});
function load(name) {
  const exports = {};
  runInNewContext(readFileSync(join(out,name+".js"),"utf8"),{
    exports, window:{},require:()=>deps, document:{activeElement:{matches:()=>focused}},
    performance:{now:()=>++tick}, setTimeout(cb){yields++;change?.();cb();},
  });
  Object.assign(base,exports);
  return exports;
}
load("settings-storage");
const world = load("character-world-storage");
const timeline = load("short-term-assembler");
const run = ()=>timeline.loadNativeTimelineAsync("c0");
const json = x=>JSON.parse(JSON.stringify(x));
const result = await run();
assert.equal(result.length,120);
assert.deepEqual(json(result[0].momentsMeta.comments.map(c=>c.id)),["earlier","later"]);
assert.equal(rows[0].id,"later");
assert.equal(yields,1);
assert.equal(reads,2);
assert.deepEqual(json(timeline.loadNativeTimeline("c0")),json(result));
const batch = world.createMomentVisibilityBatch();
for (const viewer of ["c0","c1","c2","missing",""]) {
  for (const authorType of ["character","user"]) {
    const post = {...posts[0],authorType};
    const comments = [...rows.slice(0,3),{authorType:"user"},{authorType:"npc"},
      {authorType:"user",replyToAuthorType:"character",replyToAuthorId:"c2"}];
    const likes = comments.slice(0,5);
    for(const [fn,args] of [["canCharacterSeeMomentPost",[post,viewer]],
      ["getVisibleMomentCommentsForCharacter",[post,viewer,comments]],["getVisibleMomentLikesForCharacter",[post,viewer,likes]]]){
      assert.deepEqual(json(batch[fn](...args)),json(world[fn](...args)));
    }
  }
}
change = ()=>worlds(false);
assert.equal((await run()).length,99);
assert.equal((await run()).length,0);
worlds(true);
change = ()=>{rows=[comment("p99","updated","c1","04")];};
const edited = await run();
assert.equal(edited[99].momentsMeta.comments[0].id,"updated");
assert.equal(edited[100].momentsMeta.comments.length,0);
focused = true; change = undefined; yields = 0;
assert.equal((await run()).length,120);
assert.ok(yields>1);
const signal = {aborted:false};
change = ()=>{signal.aborted=true;};
await assert.rejects(timeline.loadNativeTimelineAsync("c0",{signal}),/aborted/);
console.log("PASS visibility, ordering, scoped reads, edits across slices, input yielding and cancellation");
