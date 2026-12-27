// node scripts/check-float-manual.mjs (Node 22.13+). No real data or network.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {stripTypeScriptTypes} from "node:module";
import vm from "node:vm";
import {relay} from "../float-relay.mjs";
import * as db from "../public/float-db.mjs";
const read = file => readFile(new URL("../public/"+file,import.meta.url),"utf8");
const html=await read("float-link.html");
const engine=(await read("float-engine.mjs")).replace(/^import .*$/m,"").replaceAll("export ","");
const ui=(await read("float-ui.mjs")).replace(/^import .*$/gm,"");
const idle=(await read("float-idle.mjs")).replace(/^import .*$/gm,"");
const component=await read("../components/float-auto.tsx");
const manual=stripTypeScriptTypes(component.slice(component.indexOf("function note("),component.indexOf("// Debounce")));
const blobs=new Map();
let version=0,requests=0,fault="",removed=0,partWrites=0;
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
  if(op==="write" && part!=="head")partWrites++;
  const commit=op==="write" && part==="head";
  if(commit && fault==="reject"){fault="";return new Response(null,{status:409});}
  const response=await relay(new Request("https://handoff.invalid"+url,options),expected,()=>store);
  if(commit && fault==="lost"){fault="";throw new TypeError("lost response");}
  return response;
}
function phone(device){
  let during,listener,skip=false;
  const Dexie={on:(name,fn)=>{
    assert.equal(name,"storagemutated");
    if(fn)listener=fn;
    return {unsubscribe:f=>{assert.equal(listener,f);listener=null;}};
  }};
  const values=new Map();
  const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
  const session=new Map();
  const sessionStorage={getItem:k=>session.get(k),setItem:(k,v)=>session.set(k,v),removeItem:k=>session.delete(k)};
  const flags=()=>["save.v3","guard.v3","manual.v6","parked.v1"].map(k=>storage.getItem("float.link."+k)||"-").join("");
  let pair={secret:"a".repeat(64),device,seq:3,index:{}}, text="first", received;
  storage.setItem(device==="A"?"float.link.save.v3":"float.link.parked.v1","1");
  async function open(){
    const nodes=new Map([...html.matchAll(/<[^>]* id="([^"]+)"[^>]*>/g)].map(([tag,id])=>
      [id,{hidden:tag.includes(" hidden"),textContent:"",dataset:{},classList:{toggle(){}},setAttribute(k,v){this[k]=v;}}]));
    const el=id=>nodes.get(id);
    const document={getElementById:el,hidden:false,addEventListener(){},querySelectorAll:()=>[]};
    const events={};
    let url="",jobs=0;
    class Worker {
      postMessage(data){
        jobs++;
        context.self={postMessage:result=>this.onmessage({data:result})};
        vm.runInContext("(()=>{"+idle+"})()",context);
        void context.self.onmessage({data});
      }
      terminate(){}
    }
    const window={Worker,setTimeout,addEventListener:(k,f)=>events[k]=f,confirm:()=>true};
    const navigator={locks:{request:(key,opts,fn)=>fn({name:key})}};
    const context=vm.createContext({...db,Dexie,document,window,navigator,crypto,localStorage:storage,sessionStorage,Worker,clearTimeout,location:{replace:path=>url=path},
      TextDecoder,ReadableStream,CompressionStream,DecompressionStream,Blob,Response,AbortSignal,fetch:server,TypeError,
      readState:async()=>structuredClone(pair),save:async p=>pair=structuredClone(p),
      scan:async(_index,progress)=>{
        progress("正在核对本机记录 · 1");
        const snapshot=text;
        if(during){
          text=during;during=null;
          listener({"idb://AiPhoneChatDB/messages/":{}});
        }
        if(fault==="cancel"){fault="";el("back").onclick();}
        return {changes:[["chat","1",null,snapshot]],index:{[db.keyOf("chat","1")]:await db.hash(snapshot)},
          missing:0,skipped:skip?1:0,reasons:skip?{"skip.story.format":1}:{}};
      },
      plan:async writes=>({writes,index:{},conflicts:[]}),apply:async s=>received=s.writes[0][3]});
    const api=vm.runInContext(engine+"\n"+ui+"\n;({busy:()=>busy,link:()=>link})",context);
    async function settle(){
      for(let i=0;api.busy() && i<500;i++)await new Promise(r=>setTimeout(r,2));
      assert.ok(!api.busy());
    }
    await settle();
    const {manualSave:runTicket,watchMessages}=vm.runInContext("(()=>{"+manual+";return {manualSave,watchMessages};})()",context);
    return {el,events,flags,link:api.link(),save:async(next)=>{
      const before=requests, wasDirect=flags()==="--1-";
      url="";
      await el("saveNow").onclick();await settle();
      assert.equal(url,"/");
      if(wasDirect)assert.equal(requests,before);
      const prior=jobs, badges=[],busy={current:false};
      during=next;
      const stop=watchMessages(busy,b=>badges.push(b));
      listener({"idb://AiPhoneKvDB/entries/":{}});
      assert.equal(badges.length,0);
      runTicket(b=>badges.push(b),busy)(); // strict mode remount
      runTicket(b=>badges.push(b),busy);
      await Promise.resolve();
      assert.ok(busy.current);
      assert.match(badges[0].text,/可以聊天/);
      for(let i=0;busy.current && i<500;i++)await new Promise(r=>setTimeout(r,2));
      assert.ok(!busy.current);
      assert.equal(runTicket(()=>{},busy),undefined);
      assert.equal(jobs,prior+1);
      const label=badges.at(-1).text;
      if(next){
        listener({"idb://AiPhoneStoryDB/messages/:dels":{}});
        assert.match(badges.at(-1).text,/有新进度未存档/);
      }
      stop();
      return label;
    },click:async id=>{
      assert.ok(!el(id).hidden,id);
      await el(id).onclick();await settle();
    }};
  }
  return {open,change:v=>text=v,skip:v=>skip=v,received:()=>received};
}
const android=phone("A"), peer=phone("B");
let a=await android.open();
assert.equal(requests,0);
await a.link.commit({id:"base",seq:3,from:"B",to:"A",stage:"ready"},null);
const head=async()=> (await a.link.head()).head;
assert.match(await a.save(),/已存档/);
a=await android.open();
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
assert.match(await a.save(),/已存档/);
a=await android.open();
assert.equal(a.flags(),"--1-");
assert.equal((await head()).held.id,first.id);
assert.equal((await head()).snap,undefined);
assert.equal(a.el("auto")["aria-checked"],"false");
b=await peer.open();assert.equal(b.el("take").hidden,true);
android.change("second");
fault="lost";
assert.match(await a.save(),/连接中断/);
a=await android.open();
assert.equal(a.flags(),"--1-");
assert.equal(a.el("receipt").dataset.kind,"warn");
assert.equal(a.el("allow").hidden,false); // retry always rescans, never shares the older receipt
assert.notEqual((await head()).held.id,first.id);
assert.equal((await head()).snap,undefined);
assert.match(await a.save(),/已存档/);
a=await android.open();
const second=(await head()).held;
const oldSize=blobs.size,priorParts=partWrites,previousVersion=version;
await a.click("allow");
assert.equal(blobs.size,oldSize);
assert.equal(partWrites,priorParts);
assert.equal(version,previousVersion+1); // only the explicit publish
assert.equal((await head()).snap.at,second.at);
assert.match(a.el("status").textContent,/沿用上次/);
assert.equal(a.flags(),"-11-");
assert.equal((await head()).snap.id,second.id);
assert.equal((await head()).held,undefined);
console.log("PASS: one-shot background saves stay private, lost receipt cannot be offered, explicit share");
fault="reject";
await a.click("pause");
assert.equal(a.flags(),"-11-");
assert.equal((await head()).snap.id,second.id);
a=await android.open();
assert.match(await a.save(),/已存档/);
a=await android.open();
assert.equal(a.flags(),"--1-");
assert.equal((await head()).snap,undefined);
fault="lost";
await a.click("allow");
assert.equal(a.flags(),"-11-");
assert.equal((await head()).snap.id,second.id);
a=await android.open();await a.click("pause");
assert.equal(a.flags(),"--1-");
await a.click("auto");await a.click("enable");
assert.equal(a.flags(),"1---");
assert.match(await a.save(),/已存档/);
a=await android.open();await a.click("auto");
assert.equal(a.flags(),"--1-");
console.log("PASS: recover legacy offers, failed pause, lost share acknowledgement and auto re-enable");
android.change("third");
assert.match(await a.save("during-save"),/待核对/);
a=await android.open();
assert.match(a.el("receipt").textContent,/未存档/);
const previous=(await head()).held;
android.skip(true);
await a.click("allow");
assert.equal(a.flags(),"--1-");
assert.match(a.el("receipt").textContent,/聊天或剧情/);
assert.equal((await head()).held.id,previous.id);
android.skip(false);
fault="reject";await a.click("allow");
assert.equal((await head()).snap,undefined);
assert.equal(a.flags(),"--1-");
assert.equal((await head()).held.id,previous.id);
fault="lost";await a.click("allow");
assert.equal(a.flags(),"--1-");
assert.equal((await head()).snap,undefined);
assert.notEqual((await head()).held.id,previous.id);
b=await peer.open();assert.equal(b.el("take").hidden,true);
fault="cancel";await a.click("allow");
assert.equal(a.flags(),"--1-");
assert.equal((await head()).snap,undefined);
await a.click("allow");
assert.equal(a.flags(),"-11-");
assert.doesNotMatch(a.el("receipt").textContent,/未存档/);
await a.click("pause");
android.change("no-hint"); // an unobserved update must be caught by the real comparison
const parts=partWrites;
await a.click("allow");
assert.ok(partWrites>parts);
assert.match(a.el("status").textContent,/最新进度已存档/);
console.log("PASS: writes during and after save, skipped messages, failed refresh, cancelled offer and missed hint");
b=await peer.open();await b.click("take");
assert.equal(peer.received(),"no-hint");
await a.click("pause");
assert.ok(a.flags().endsWith("1"));
assert.equal((await head()).to,"B");
assert.equal(a.el("controls").hidden,true);
console.log("PASS: only latest confirmed transfer applied, old owner parked");
