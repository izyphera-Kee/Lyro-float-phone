import assert from "node:assert/strict";
import {IDBFactory} from "fake-indexeddb";
import {relay} from "../float-relay.mjs";
import {checkpoint,clearSaved,inspect, createPair, channel, prepare, handoff, accept, recall} from "../public/float-engine.mjs";
import {readState,save} from "../public/float-db.mjs";

const store = new Map();
let seq=0;
const cloud={
  async getWithMetadata(key){return store.get(key)||null;},
  async set(key,data,opts){
    const current=store.get(key);
    if(opts.onlyIfNew?!!current:current?.etag!==opts.onlyIfMatch)return {modified:false};
    const etag="rev"+(++seq);
    store.set(key,{data,etag});return {modified:true,etag};
  },
  async delete(key){store.delete(key);}
};
const a=createPair(), b=createPair("FLOAT1-"+a.secret);
const fingerprint=(await channel(a.secret)).fingerprint;
let offline=false, interrupt=false;
const send=async(path,opts)=>{
  if(offline)throw Error("offline");
  const response=await relay(new Request("https://local.test"+path,opts),fingerprint,()=>cloud);
  if(interrupt&&JSON.parse(opts.body).op==="write"&&JSON.parse(opts.body).part==="head"){
    interrupt=false;throw Error("interrupted");
  }
  return response;
};
const network=await channel(a.secret,send);
const A=new IDBFactory(),B=new IDBFactory();
const chats="AiPhoneChatDB", story="AiPhoneStoryDB", kv="AiPhoneKvDB", media="AiPhoneMediaCacheDB", mem="ai_phone_memory_db_v1";
function select(db){globalThis.indexedDB=db;globalThis.localStorage={getItem:k=>db[k]??null,setItem:(k,v)=>db[k]=v,removeItem:k=>delete db[k]};}
function access(dbName,name,row){
  return new Promise((yes,no)=>{
    const r=indexedDB.open(dbName);
    r.onupgradeneeded=()=>{
      for(const key of ({[chats]:["contacts","messages","sessions"],[story]:["sessions","messages"],[mem]:["memories"],AiPhoneMomentsDB:["posts","comments"]})[dbName]||["entries"])
        r.result.createObjectStore(key,{keyPath:dbName===kv?"key":"id"});
    };
    r.onsuccess=()=>{
      const db=r.result;
      const tx=db.transaction(name,"readwrite");
      const s=tx.objectStore(name);
      const q=row?s.put(row):s.getAll();
      tx.oncomplete=()=>{yes(q.result);db.close();};
      tx.onabort=()=>no(tx.error);
    };
  });
}
const write=(id,content)=>access(chats,"messages",{id,content});
const messages=()=>access(chats,"messages");
const done=()=>{};
for(const [db,p] of [[A,a],[B,b]]){
  select(db);
  await save(p);
  await write("old","same");
  await write("conflict",p.device);
  await access(chats,"sessions",{id:"session",updatedAt:"one"});
  await access(story,"messages",{id:"story",rawContent:"one"});
  await access(kv,"entries",{key:"ai_phone_api_configs_v1",value:p.device});
  await access(mem,"memories",{id:"m",content:"remember"});
  await access("AiPhoneMomentsDB","posts",{id:"p",text:"test"});
  await access(media,"entries");
}
select(A);
await write("new","private text media-store://image");
await access(media,"entries",{id:"image",blob:new Blob(["image data"]),mimeType:"image/png",createdAt:Date.now()});
await access(kv,"entries",{key:"ai_phone_custom_app_data_v1:test/data",value:'[{"id":"1"}]'});
await access(kv,"entries",{key:"ai_phone_custom_app_data_v1:test/auth",value:'[{"apiKey":"DO-NOT-TRANSFER"}]'});
const first=await prepare(a,network,done);
assert(!JSON.stringify(first.changes).includes("DO-NOT-TRANSFER"));
assert(!JSON.stringify(first.changes).includes("ai_phone_api_configs"));
assert.equal(first.mode,"send");
assert.equal(first.reasons["skip.plugin.privacy"],1);
assert.equal(first.reasons.filtered,1);
assert(!JSON.stringify(first.reasons).includes("test/auth"));
offline=true;
await assert.rejects(handoff(a,network,first,done),/offline/);
assert.equal(store.size,0);
offline=false;
await handoff(a,network,first,done);
assert.equal((await inspect(a,network)).mode,"wait");
assert(!JSON.stringify([...store]).includes("private text"));
await assert.rejects((await channel(createPair().secret,send)).head(),/配对/);
console.log("PASS offline retry, encrypted relay, wrong token rejected, private settings omitted");
select(B);
const incoming=await prepare(b,network,done);
assert.deepEqual(incoming.head.reasons,first.reasons);
assert.equal(incoming.conflicts.length,1);
assert.equal((await messages()).length,2);
interrupt=true;
await assert.rejects(accept(b,network,incoming,done),/interrupted/);
const retry=await prepare(b,network,done);
await accept(b,network,retry,done);
await assert.rejects(accept(b,network,incoming,done),/更新/);
assert.equal((await messages()).length,3);
assert.equal((await messages()).find(m=>m.id==="conflict").content,b.device);
assert.equal(await (await access(media,"entries"))[0].blob.text(),"image data");
assert.equal((await access(kv,"entries")).length,2);
assert.equal(store.size,1);
console.log("PASS claim interruption, conflict preservation, duplicate receive, media, plugin and release");
await write("b","from B");
await access(story,"messages",{id:"story",rawContent:"two"});
await access(mem,"memories",{id:"m2",content:"remember too"});
const back=await prepare(b,network,done);
assert(back.changes.length<first.changes.length);
assert(!back.changes.find(c=>c[1]==="old"));
await handoff(b,network,back,done);
select(A);
const next=await prepare(await readState(),network,done);
await write("b","late local edit");
await assert.rejects(accept(a,network,next,done),/新记录/);
const repaired=await prepare(a,network,done);
await accept(a,network,repaired,done);
assert.equal((await messages()).find(m=>m.id==="b").content,"late local edit");
assert.equal((await access(story,"messages"))[0].rawContent,"two");
assert.equal((await access(mem,"memories")).length,2);
assert.equal((await inspect(a,network)).mode,"send");
console.log("PASS reverse incremental story and memory, in-flight local change, retry after partial write");

const oldSeq=a.seq;
await write("new-auto","auto record");
await handoff(a,network,await prepare(a,network,done),done,true);
select(B);
const stale=await prepare(b,network,done);
select(A);
await recall(a,network);
assert.equal(a.seq,oldSeq);
assert.equal((await inspect(a,network)).mode,"send");
select(B);
await assert.rejects(accept(b,network,stale,done),/更新/);
assert.equal((await messages()).some(m=>m.id==="new-auto"),false);
select(A);
await handoff(a,network,await prepare(a,network,done),done,true);
select(B);
const fresh=await prepare(b,network,done);
interrupt=true;
await assert.rejects(accept(b,network,fresh,done),/interrupted/);
select(A);
await assert.rejects(recall(a,network),/已接收/);
select(B);
await accept(b,network,await prepare(b,network,done),done);
assert.equal((await messages()).filter(m=>m.id==="new-auto").length,1);
assert.equal(store.size,1);
console.log("PASS auto recall, stale receive, interrupted claim, retry and release");

// The saving phone stays active, even after a failed or interrupted replacement.
await write("new-save","one");
const initial=await checkpoint(b,network,()=>false);
assert.ok(initial.at);
assert.equal((await inspect(b,network)).mode,"send");
const previous=(await network.head()).head.snap;
await checkpoint(b,network,()=>false);
assert.equal((await network.head()).head.snap.id,previous.id);
select(A);
const prior=await prepare(a,network,done);
assert(prior.snapshot);
select(B);
await write("new-save","two");
const failing={...network,write:async()=>{throw Error("disconnected");}};
await assert.rejects(checkpoint(b,failing,()=>false),/disconnected/);
assert.equal((await network.head()).head.snap.id,previous.id);
await checkpoint(b,network,()=>false);
select(A);
await assert.rejects(accept(a,network,prior,done),/更新/);
const latest=await prepare(a,network,done);
await accept(a,network,latest,done);
assert.equal((await messages()).find(m=>m.id==="new-save").content,"two");
await write("reverse-save","again");
await checkpoint(a,network,()=>false);
select(B);
const reverse=await prepare(await readState(),network,done);
assert(reverse.snapshot);
await accept(await readState(),network,reverse,done);
assert.equal((await messages()).find(m=>m.id==="reverse-save").content,"again");
const b2=await readState();
await checkpoint(b2,network,()=>false);
assert(await clearSaved(b2,network));
assert.equal(store.size,1);
select(A);
assert.equal((await inspect(a,network)).mode,"wait");
console.log("PASS saved progress, unchanged reuse, failed replacement, stale claim, bidirectional takeover and disable");

// Mixed omissions must retain old totals without transferring any skipped values or IDs.
select(B);
await write("ref","media-store://demo-large media-store://demo-missing");
await access(story,"messages",{id:"with-audio",rawContent:"media-store://demo-large"});
await access(media,"entries",{id:"demo-large",blob:new Blob([new Uint8Array(12000001)],{type:"audio/mpeg"}),createdAt:Date.now()});
await access(kv,"entries",{key:"ai_phone_custom_app_data_v1:demo-private",value:'{"token":"ignore"}'});
await access(kv,"entries",{key:"ai_phone_story_groups_v1",value:[]});
const details=await checkpoint(b2,network,()=>false);
assert.equal(details.omitted,4);
assert.deepEqual(details.reasons,{absent:1,large:1,limit:0,filtered:2,
  "skip.audio.large":1,"skip.media.absent":1,"skip.plugin.privacy":1,"skip.storyGroups.format":1,
  chatMedia:2,storyMedia:1});
select(A);
const report=await inspect(a,network);
assert(report.snapshot);
assert.deepEqual(report.head.reasons,details.reasons);
assert(!JSON.stringify(report.head).includes("demo-"));
console.log("PASS categorized omissions, shared attachments, private fields, legacy totals and receiver preview");

// Isolate new plugin behavior from the previous omissions fixture.
const C=new IDBFactory(),D=new IDBFactory();
const c=createPair(),d=createPair(c.secret);
const wire=await channel(c.secret,(url,opts)=>relay(new Request("https://local.test"+url,opts),wire.fingerprint,()=>cloud));
const key="ai_phone_custom_app_data_v1:demo/";
const add=(id,data)=>access(kv,"entries",{key:key+id,value:JSON.stringify(data)});
const value=async id=>JSON.parse((await access(kv,"entries")).find(x=>x.key===key+id)?.value??"null");
for(const [db,p] of [[C,c],[D,d]]){
  select(db);
  await save(p);await write("chat","data");await access(story,"messages",{id:"s"});
  await access(mem,"memories");await access("AiPhoneMomentsDB","posts");await access(media,"entries");
  await add("progress",[{id:"row1",level:2,token:p===c?"LOCAL-A":"LOCAL-B"}]);
}
select(C);
await add("nested",[{id:"row1",level:8,config:{password:"LOCAL-A"}}]);
await add("ambiguous",[{id:"1",apiKey:"LOCAL-A",score:1},{id:"1",score:2}]);
await add("unknown",[{id:"1",apiKey:"LOCAL-A",link:"LOCAL-A"}]);
await add("private",[{id:"row2",apiKey:"LOCAL-A"}]);
await add("too-big",[{id:"big",data:"x".repeat(24000000)}]);
const {randomBytes}=await import("node:crypto");
const payload=randomBytes(1550000).toString("base64")+"x".repeat(10000000)+"🎵";
await add("album",[{id:"track",data:payload}]);
const direct=await prepare(c,wire,done);
assert.equal(direct.reasons["skip.plugin.privacy"],4);
assert.equal(direct.reasons["skip.plugin.large"],1);
assert.equal(direct.reasons.pluginPartial,1);
assert.equal(direct.reasons.pluginLarge,1);
assert(!JSON.stringify(direct.changes).includes("LOCAL-A"));
await handoff(c,wire,direct,done);
assert((await wire.head()).head.parts>1);
select(D);
const recv=await prepare(d,wire,done);
assert.equal(recv.conflicts.length,0);
await accept(d,wire,recv,done);
assert.equal((await value("album"))[0].data,payload);
assert.equal(await value("nested"),null);
assert.equal((await value("progress"))[0].token,"LOCAL-B");
await add("progress",[{id:"row1",level:5,token:"LOCAL-B"}]);
await checkpoint(d,wire,()=>false);
select(C);
const update=await prepare(c,wire,done);
assert(!update.conflicts.length);
assert(!JSON.stringify(update.writes).includes("LOCAL-B"));
await accept(c,wire,update,done);
assert.deepEqual(await value("progress"),[{id:"row1",level:5,token:"LOCAL-A"}]);
await add("progress",[{id:"row1",level:7,token:"LOCAL-A"}]);
await checkpoint(c,wire,()=>false);
select(D);
await add("progress",[{id:"row1",level:9,token:"LOCAL-B"}]);
const different=await prepare(d,wire,done);
assert.equal(different.conflicts.length,1);
assert(!different.writes.some(w=>w.id===key+"progress"));
console.log("PASS multi-part large plugin, bounded size, private fields, reverse edits and independent local credentials");
