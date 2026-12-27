// node scripts/check-float-manual.mjs (Node 22+). No real data or network.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
import {relay} from "../float-relay.mjs";
import * as db from "../public/float-db.mjs";
const read = file => readFile(new URL("../public/"+file,import.meta.url),"utf8");
const html=await read("float-link.html");
const engine=(await read("float-engine.mjs")).replace(/^import .*$/m,"").replaceAll("export ","");
const ui=(await read("float-ui.mjs")).replace(/^import .*$/gm,"");
const blobs=new Map();
let version=0,requests=0,fault="",removed=0;
const expected=await db.hash(await db.hash("float/link/auth/1/"+"a".repeat(64)));
const store={
  getWithMetadata:async key=>blobs.get(key),
  delete:async key=>{removed++;blobs.delete(key);},
  set:async(key,data,condition)=>{
    const old=blobs.get(key);
    if(condition.onlyIfNew ? old : old?.etag!==condition.onlyIfMatch)return {modified:false};
    const etag=String(++version);
    blobs.set(key,{data,etag});
    return {modified:true,etag};
  }
};
async function server(url,options){
  assert.equal(url,"/.netlify/functions/float-link");
  const {op,part}=JSON.parse(options.body);
  requests++;
  const commit=op==="write" && part==="head";
  if(commit && fault==="reject"){fault="";return new Response(null,{status:409});}
  const response=await relay(new Request("https://handoff.invalid"+url,options),expected,()=>store);
  if(commit && fault==="lost"){fault="";throw new TypeError("lost response");}
  return response;
}
function phone(device){
  const values=new Map();
  const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
  const flags=()=>["save.v3","guard.v3","manual.v6","parked.v1"].map(k=>storage.getItem("float.link."+k)||"-").join("");
  let pair={secret:"a".repeat(64),device,seq:3,index:{}}, text="first", received;
  storage.setItem(device==="A"?"float.link.save.v3":"float.link.parked.v1","1");
  async function open(){
    const nodes=new Map([...html.matchAll(/<[^>]* id="([^"]+)"[^>]*>/g)].map(([tag,id])=>
      [id,{hidden:tag.includes(" hidden"),textContent:"",dataset:{},classList:{toggle(){}},setAttribute(k,v){this[k]=v;}}]));
    const el=id=>nodes.get(id);
    const document={getElementById:el,hidden:false,addEventListener(){},querySelectorAll:()=>[]};
    const events={};
    const window={Worker:class{},addEventListener:(k,f)=>events[k]=f,confirm:()=>true};
    const navigator={locks:{request:(key,opts,fn)=>fn({name:key})}};
    const context=vm.createContext({...db,document,window,navigator,crypto,localStorage:storage,sessionStorage:{removeItem(){}},
      TextDecoder,ReadableStream,CompressionStream,DecompressionStream,Blob,Response,AbortSignal,fetch:server,TypeError,
      readState:async()=>structuredClone(pair),save:async p=>pair=structuredClone(p),
      scan:async()=>({changes:[["chat","1",null,text]],index:{[db.keyOf("chat","1")]:await db.hash(text)},missing:0,skipped:0,reasons:{}}),
      plan:async writes=>({writes,index:{},conflicts:[]}),apply:async s=>received=s.writes[0][3]});
    const api=vm.runInContext(engine+"\n"+ui+"\n;({busy:()=>busy,link:()=>link})",context);
    async function settle(){
      for(let i=0;api.busy() && i<500;i++)await new Promise(r=>setTimeout(r,2));
      assert.ok(!api.busy());
    }
    await settle();
    return {el,events,flags,link:api.link(),click:async id=>{
      assert.ok(!el(id).hidden,id);
      await el(id).onclick();await settle();
    }};
  }
  return {open,change:v=>text=v,received:()=>received};
}
const android=phone("A"), peer=phone("B");
let a=await android.open();
assert.equal(requests,0);
await a.link.commit({id:"base",seq:3,from:"B",to:"A",stage:"ready"},null);
const head=async()=> (await a.link.head()).head;
await a.click("saveNow");
const first=(await head()).snap;
assert.ok(first?.parts);
let b=await peer.open();
assert.equal(b.el("take").hidden,false);
await a.click("auto");
assert.equal(a.flags(),"--1-");
assert.equal(a.el("auto")["aria-checked"],"false");
assert.equal((await head()).held.id,first.id);
assert.equal((await head()).snap,undefined);
assert.equal(removed,0);
const before=requests;
a=await android.open();
a.events.online();a.events.pageshow({persisted:true});
assert.equal(requests,before);
assert.equal(a.el("headline").textContent,"本机直开");
await b.click("take");
assert.match(b.el("error").textContent,/另一台刚更新/);
assert.equal(peer.received(),undefined);
console.log("PASS: pause retains old save, offline reopen, stale takeover blocked");
await a.click("saveNow");
assert.equal(a.flags(),"-11-");
assert.equal((await head()).snap.id,first.id);
assert.equal((await head()).held,undefined);
assert.equal(a.el("auto")["aria-checked"],"false");
fault="reject";
await a.click("pause");
assert.equal(a.flags(),"-11-");
assert.equal((await head()).snap.id,first.id);
await a.click("check");await a.click("pause");
assert.equal(a.flags(),"--1-");
android.change("second");
fault="lost";
await a.click("saveNow");
assert.equal(a.flags(),"-11-");
assert.equal(a.el("receipt").dataset.kind,"warn");
assert.notEqual((await head()).snap.id,first.id);
a=await android.open();
await a.click("pause");
assert.equal(a.flags(),"--1-");
await a.click("auto");await a.click("enable");
assert.equal(a.flags(),"1---");
console.log("PASS: manual stays manual, conflicting writes, lost acknowledgement, re-enable");
await a.click("saveNow");
b=await peer.open();await b.click("take");
assert.equal(peer.received(),"second");
await a.click("auto");
assert.ok(a.flags().endsWith("1"));
assert.equal((await head()).to,"B");
assert.equal(a.el("controls").hidden,true);
console.log("PASS: only latest confirmed transfer applied, old owner parked");
