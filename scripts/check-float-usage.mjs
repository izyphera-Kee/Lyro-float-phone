import assert from "node:assert/strict";
import {IDBFactory, IDBKeyRange} from "fake-indexeddb";
import {scanUsage} from "../public/float-usage.mjs";

globalThis.indexedDB = new IDBFactory();
globalThis.IDBKeyRange = IDBKeyRange;
const databaseNames = async () => (await indexedDB.databases()).map(x=>x.name).sort();
assert.deepEqual((await scanUsage()).rows, []);
assert.deepEqual(await databaseNames(), []);

async function populate(dbName, table, rows) {
  await new Promise((resolve,reject)=>{
    const req=indexedDB.open(dbName);
    req.onupgradeneeded=()=>req.result.createObjectStore(table,{keyPath:table==="entries" && dbName==="AiPhoneKvDB"?"key":"id"});
    req.onsuccess=()=>{
      const db=req.result;
      const tx=db.transaction(table,"readwrite");
      for(const row of rows) tx.objectStore(table).put(row);
      tx.oncomplete=()=>{db.close();resolve();};
      tx.onabort=()=>reject(tx.error);
    };
  });
}
const world={id:"x",entries:[{content:"SYNTHETIC_PRIVATE"}]};
await populate("AiPhoneSettingsDB","worldBooks",[world]);
await populate("AiPhoneChatDB","messages",Array.from({length:400},(_,id)=>({id,content:"模拟中文"})));
await populate("AiPhoneStoryDB","messages",[{id:5,rawContent:"SYNTHETIC_PRIVATE"}]);
const app={id:"demo",name:"Demo",entryHtml:'{ }"\\SYNTHETIC_PRIVATE'};
const values="A".repeat(65535)+"🐾";
await populate("AiPhoneKvDB","entries",[
  {key:"ai_phone_custom_apps_v1",value:JSON.stringify([app])},
  {key:"ai_phone_custom_app_data_v1:demo/items",value:values},
  {key:"ai_phone_custom_app_timeline_v1:demo",value:"[]"},
  {key:"chat_plugins_v3",value:JSON.stringify([{manifest:{id:"demo",name:"Demo Chat"},code:"{}"}])},
  {key:"ai_phone_api_configs_v1",value:"SYNTHETIC_PRIVATE"},
]);
await populate("AiPhoneMediaCacheDB","entries",[{id:"audio",blob:new Blob(["1234"],{type:"audio/mp3"})}]);
const before=await databaseNames();
const stats=await scanUsage();
assert.deepEqual(stats.skipped,[]);
assert.deepEqual(stats.absent,["主题与表情"]);
assert.equal(stats.entries,1);
assert.equal(stats.rows.find(r=>r.label==="世界书").bytes,Buffer.byteLength(JSON.stringify(world)));
assert.equal(stats.rows.find(r=>r.label==="聊天消息").count,400);
assert.equal(stats.rows.find(r=>r.label==="音频").bytes,4);
assert.equal(stats.rows.find(r=>r.label==="插件").count,4);
assert.equal(stats.plugins.length,2);
assert.equal(stats.plugins[0].name,"Demo");
assert.equal(stats.plugins[0].bytes,Buffer.byteLength(JSON.stringify(app))+Buffer.byteLength(values)+2);
assert(!JSON.stringify(stats).includes("SYNTHETIC_PRIVATE"));
assert.deepEqual(await databaseNames(),before);
assert.deepEqual(await scanUsage(),stats);
console.log("PASS local usage, Unicode, private fields, shared identifiers, repeat scan, absent stores");
