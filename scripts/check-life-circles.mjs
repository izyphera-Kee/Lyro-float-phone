// node scripts/check-life-circles.mjs — synthetic profiles, memory-only storage, no network.
import {strict as assert} from "node:assert";
import {readFileSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {runInNewContext} from "node:vm";
const dir=mkdtempSync(join(tmpdir(),"circle-"));
process.on("exit",()=>rmSync(dir,{recursive:true,force:true}));
const ver=parseInt(JSON.parse(readFileSync("node_modules/typescript/package.json")).version);
const sources=["lib/life-path","lib/life-engine","lib/character-world-storage","lib/moments-storage","lib/diary-entry-storage","lib/diary-entry-types","lib/short-term-memory-records","lib/native-timeline-key","components/chat/neighbor-avatar"];
execFileSync(process.execPath,["node_modules/typescript/bin/tsc",...(ver>=6?["--ignoreConfig"]:[]),"--noCheck","--noResolve","--module","commonjs","--target","es2022","--rootDir",".","--outDir",dir,...sources.map(s=>s+".ts")],{stdio:"inherit"});
const db=new Map(),noop=()=>{}, people=["a","b","c"].map(id=>({id,name:id,persona:id}));
const worlds=[["world_default",["a","b"]],["far",["c"]]].map(([id,memberIds])=>({id,name:id,memberIds,relations:[],userIdentityIds:[],userNodes:{}}));
db.set("ai_phone_character_worlds_v1",JSON.stringify(worlds));
let response={}, calls=0, last="", request;
const mocks={
 "./kv-db": {kvGet:k=>db.get(k),kvSet:(k,v)=>db.set(k,v),registerKvMigration:noop,registerDynamicPrefix:noop},
 "./character-storage":{loadCharacters:()=>people},
 "./chat-storage":{loadChatContacts:()=>people.map(c=>({characterId:c.id})),loadChatSessions:()=>[{id:"s",contactId:"a"}],loadChatMessages:()=>[{role:"user",content:"private"},{role:"user",content:"retracted",isRetracted:true}]},
 "./chat-scope-storage":{loadChatScope:()=>({}),characterMatchesChatScope:()=>true},
 "./settings-storage":{loadUserIdentities:()=>[{id:"u",name:"Player"}],resolveUserIdentity:()=>({id:"u"}),loadApiConfigs:()=>[{id:"api"}],resolveBinding:()=>({apiConfigId:"api"}),loadBindingConfig:noop},
 "./chat-engine":{sendLLMRequest:async(a,b,m)=>{calls++;last=m[1].content;return request ? request() : JSON.stringify(response)}},
 "./moments-db":new Proxy({},{get:()=>noop}),
 "./memory-source-deletions":{isNativeMemorySourceDeleted:()=>false},
};
let seq=0;const env={crypto:{randomUUID:()=>"id"+(++seq)},window:{dispatchEvent:noop},document:{hidden:false},Event,CustomEvent,Math:Object.assign(Object.create(Math),{random:()=>0.01+(++seq)*0.00001}),Date,setTimeout,clearTimeout,AbortController,console};
function load(path) {
 const exports={};
 runInNewContext(readFileSync(join(dir,path+".js"),"utf8"),{...env,exports,require:n=>mocks[n]||{}});
 mocks["./"+path.split("/").pop()]=exports;
 return exports;
}
load("lib/native-timeline-key");load("lib/diary-entry-types");
const memory=load("lib/short-term-memory-records"), diary=load("lib/diary-entry-storage");
const entry=diary.createDiaryEntry({characterId:"a",characterName:"A",title:"old",body:"old",blocks:[]});
const keeper=diary.createDiaryEntry({characterId:"a",characterName:"A",title:"keep",body:"keep",blocks:[]});
const native={id:entry.id,sourceApp:"diary",sourceDetail:"diary_entry",timestamp:entry.createdAt,content:entry.body};
memory.importShortMemories("a",[native]);
diary.deleteDiaryEntry(entry.id);
memory.hideNativeTimelineEntries("a",[native]);
assert.equal(diary.loadDiaryEntries()[0].id,keeper.id);
assert.equal(diary.loadDiaryEntries().length,1);
assert.equal(memory.mergeShortMemoryEntries("a",[native]).length,0);
const world=load("lib/character-world-storage"),store=load("lib/moments-storage");
const state=load("lib/life-path"),engine=load("lib/life-engine");
const {neighborAvatar}=load("components/chat/neighbor-avatar");
assert.equal(neighborAvatar("Kai"),neighborAvatar(" kai "));
assert.notEqual(neighborAvatar("Kai"),neighborAvatar("Kira"));
assert(!decodeURIComponent(neighborAvatar("<script>")).includes("<script>"));
let p={...state.newPath("a","world_default"),pace:24,avoid:"bad"};
state.savePath(p);engine.tickLife();p=state.findPath("a",p.world);
assert.equal(p.log.length,1);engine.tickLife();assert.equal(state.findPath("a",p.world).log.length,1);
response={event:"A bad outcome"};await engine.suggestPath(p);
assert(!state.findPath("a",p.world).idea);
response={event:"A first audition",days:["practice one","small setback"]};
await engine.suggestPath(p);p=state.findPath("a",p.world);
assert(last.includes("private")&&!last.includes("retracted"));
assert(p.idea && !state.pathContext(p).includes("audition"));
assert(!state.findPath("a","far"));assert(!state.findPath("b",p.world));
assert(!state.pathContext(state.settle(p,"pass")).includes("audition"));
const kept=state.settle(p,"keep",p.idea);
assert(state.pathContext(kept).includes("audition")&&!state.pathContext(kept).includes("practice one"));
const step=state.advanceDay(kept);
assert(state.pathContext(step).includes("practice one")&&!state.pathContext(step).includes("small setback"));
assert.equal(state.advanceDay(step).log.at(-1).text,"small setback");
assert(!state.pathContext(state.settle(kept,"undo")).includes("audition"));
assert.equal(state.settle(p,"keep","bad"),p);
let release;request=()=>new Promise(resolve=>{release=resolve});
const slow=engine.suggestPath(p);
state.savePath({...p,pace:0});release('{"event":"late result"}');await slow;request=null;
assert.equal(state.findPath("a",p.world).idea,p.idea);
let post=store.addMomentPost({authorType:"character",authorId:"a",visibility:["a","b","c"],content:"nice!"});
assert(!world.canCharacterSeeMomentPost(post,"c"));
assert(state.visibleNews("b",["a","b"],[post],people).includes("nice!"));
assert.equal(state.visibleNews("c",["c"],[post],people),"");
assert.equal(state.visibleNews("b",["a","b"],[{...post,visibility:["a"]}],people),"");
const queue=()=>store.loadPendingReactions();
engine.scheduleCircle(post);assert.equal(queue().length,0);
state.writePaths({...state.readPaths(),peers:true,neighbors:true});
engine.scheduleCircle(post);engine.scheduleCircle(post);
assert.equal(queue().length,1);assert.equal(queue()[0].characterId,"b");
const take=()=>{const first=queue()[0];store.removePendingReaction(first.id);return first};
response={like:true,text:"hi"};await engine.runCircle(take(),post);
assert.equal(post.likes.length,1);assert.equal(queue().length,1);assert.equal(queue()[0].characterId,"a");
response={text:"hey"};await engine.runCircle(take(),post);assert.equal(queue().length,0);
assert.equal(store.loadMomentComments(post.id).length,2);
assert.equal(store.loadMomentComments(post.id)[1].replyToAuthorId,"b");
const me={authorType:"user",authorId:"user",visibility:["a","b","c"],content:"new"};
engine.scheduleCircle({...me,visibility:["a"]});engine.scheduleCircle({...me,chatAccountId:"alt"});assert.equal(queue().length,0);
post=store.addMomentPost(me);engine.scheduleCircle(post);
response={people:[{name:"Player",text:"fake"},{name:"Kite",text:"hi there"}]};
await engine.runCircle(take(),post);assert(!last.includes("private"));
const comments=store.loadMomentComments(post.id);assert.equal(comments.length,1);assert.equal(comments[0].authorName,"Kite");
const answer=store.addMomentComment({postId:post.id,authorId:"user",authorType:"user",replyToCommentId:comments[0].id,content:"yo"});
engine.replyToNeighbor(post,answer.id,"Kite");response={people:[{name:"X",text:"hello again"}]};
await engine.runCircle(take(),post);assert.equal(store.loadMomentComments(post.id).at(-1).authorName,"Kite");
engine.scheduleCircle(post);const task=take();const count=calls;
store.updateMomentPost(post.id,{visibility:["a"]});await engine.runCircle(task,post);assert.equal(calls,count);
console.log("PASS: diary and duplicate memory removal, avatars, time, approval, rewind, stale requests, scope, bounded replies, NPC identity, post visibility");
