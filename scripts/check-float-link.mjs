import assert from "node:assert/strict";
import {IDBFactory} from "fake-indexeddb";
import {relay} from "../float-relay.mjs";
import {inspect, createPair, channel, prepare, handoff, accept, recall} from "../public/float-engine.mjs";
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
