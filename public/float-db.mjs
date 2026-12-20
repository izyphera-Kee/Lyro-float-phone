// The handoff page runs without Float's live caches. No schema upgrades to app databases.
const tables = {
  contacts:["AiPhoneChatDB","contacts"], chat:["AiPhoneChatDB","messages"],
  chats:["AiPhoneChatDB","sessions"], story:["AiPhoneStoryDB","messages"],
  stories:["AiPhoneStoryDB","sessions"], memories:["ai_phone_memory_db_v1","memories"],
  posts:["AiPhoneMomentsDB","posts"], comments:["AiPhoneMomentsDB","comments"],
  extras:["AiPhoneKvDB","entries"], media:["AiPhoneMediaCacheDB","entries"]
};
const meta = "FloatHandoffV1";
const kvAllowed = k => /^ai_phone_(characters_v1$|story_groups_v1$|mem_(evt_count|last_sum|core_count|last_core_sum)_|manual_short_term_memory:|hidden_short_term_memory:|memory_source_deletions_v1:|custom_app_(data|timeline)_v1:)/.test(k);
const sensitive = /"(?:api[_-]?key|token|access[_-]?token|service[_-]?role|password|secret|authorization|cookie)"\s*:/i;
export const enc = new TextEncoder();
export const hex = bytes => Array.from(new Uint8Array(bytes), b=>b.toString(16).padStart(2,"0")).join("");
export const hash = async str => hex(await crypto.subtle.digest("SHA-256",enc.encode(str)));
export const random = n => hex(crypto.getRandomValues(new Uint8Array(n)));
export function b64(bytes) {
  let s = "";
  for(let i=0;i<bytes.length;i+=16384) s += String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(s);
}
export const bytes = s => Uint8Array.from(atob(s),v=>v.charCodeAt(0));
function open(name) {
  return new Promise((resolve,reject)=>{
    const q=indexedDB.open(name);
    q.onupgradeneeded=()=>{
      if(name===meta) q.result.createObjectStore("state");
      else q.transaction.abort();
    };
    q.onsuccess=()=>resolve(q.result);
    q.onerror=()=>reject(new Error("请先在 Float 打开一次对应模块。未能读取 "+name));
    q.onblocked=()=>reject(new Error("请先关闭其他 Float 窗口。"));
  });
}
async function use(name,store,write,fn) {
  const db=await open(name);
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(store,write?"readwrite":"readonly");
      let result, error;
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>reject(error||tx.error||new Error("本机写入中断，请重试。"));
      fn(tx.objectStore(store),r=>{result=r;},e=>{error=e;tx.abort();});
    });
  } finally { db.close(); }
}
export const readState = () => use(meta,"state",false,(s,done)=>{
  const q=s.get("pair"); q.onsuccess=()=>done(q.result);
});
export const save = state => use(meta,"state",true,s=>s.put(state,"pair"));
function read(group,method,key) {
  return use(...tables[group],false,(s,done)=>{
    const q=key===undefined?s[method]():s[method](key);
    q.onsuccess=()=>done(q.result);
  });
}
function safeRow(group,id,obj) {
  if(!Object.hasOwn(tables,group)||typeof id!=="string"||!id||!obj||typeof obj!=="object")return false;
  if(group==="extras")return kvAllowed(id)&&obj.key===id&&typeof obj.value==="string"&&!sensitive.test(obj.value);
  return obj.id===id;
}
function cleanJson(obj) {
  return JSON.stringify(obj,(_k,v)=>{
    if (typeof v==="number"&&!Number.isFinite(v) || v instanceof Blob || v instanceof ArrayBuffer || ArrayBuffer.isView(v) || v instanceof Map || v instanceof Set)
      throw new Error("发现特殊格式的记录，已暂停，原始数据仍在。");
    return v;
  });
}
export const keyOf = (group,id)=>JSON.stringify([group,id]);
export async function scan(base,progress=()=>{},pending=k=>localStorage.getItem(k)!==null) {
  const changes=[], index={...base}, seen=new Set(), refs=new Set();
  let skipped=0, size=0;
  const reasons={absent:0,large:0,limit:0,filtered:0};
  const first=Object.keys(base).length===0;
  async function collect(group,id,row) {
    if(!safeRow(group,id,row)){reasons.filtered++;skipped++;return;}
    if(group==="extras"&&row.value.length>12000000){reasons.large++;skipped++;return;}
    const key=keyOf(group,id);
    seen.add(key);
    const value=cleanJson(row);
    for(const match of value.matchAll(/media-store:\/\/([A-Za-z0-9_-]+)/g))refs.add(match[1]);
    const digest=await hash(value);
    if(base[key]===digest)return;
    size+=value.length;
    if(group==="extras"&&size>49000000){size-=value.length;reasons.limit++;skipped++;return;}
    if(size>64000000)throw new Error("本次变化超过手机接续页的处理范围，已暂停。请保留原机。");
    changes.push([group,id,base[key]??null,value]);
    index[key]=digest;
  }
  for(const group of Object.keys(tables)){
    if(group==="media")continue;
    progress("正在核对本机记录 · "+seen.size);
    if(group==="extras"){
      for(const id of (await read(group,"getAllKeys")).filter(kvAllowed)) {
        if(pending(id))throw new Error("有未写入的本机内容，请回到 Float 重开后再试。");
        await collect(group,id,await read(group,"get",id));
      }
    }else{
      const rows=await read(group,"getAll");
      for(let i=0;i<rows.length;i+=64)
        await Promise.all(rows.slice(i,i+64).map(row=>collect(group,row.id,row)));
      if(group==="chat"&&!rows.length)throw new Error("没有读到聊天，先检查是否打开了原来的 Float。");
    }
  }
  // Old media was already migrated independently. Only include recently created media at bootstrap.
  const available=new Set(await read("media","getAllKeys"));
  let old=0, missing=0;
  for(const id of [...refs].sort().reverse()){
    const key=keyOf("media",id);
    if(!available.has(id)){reasons.absent++;missing++;continue;}
    seen.add(key);
    if(base[key])continue;
    const row=await read("media","get",id);
    if(!row?.blob){reasons.absent++;missing++;continue;}
    if(row.blob.size>12000000){reasons.large++;missing++;continue;}
    if(first && row.createdAt < Date.now()-86400000){index[key]="migrated";old++;continue;}
    if (size + row.blob.size*1.36 > 54000000){reasons.limit++;missing++;continue;}
    progress("整理新增媒体 · "+changes.length);
    await collect("media",id,{...row,blob:b64(new Uint8Array(await row.blob.arrayBuffer()))});
  }
  const deletions=Object.keys(base).filter(k=>!seen.has(k)&&JSON.parse(k)[0]!=="media").length;
  return {changes,index,skipped,old,missing,deletions,reasons};
}
export async function plan(changes,base) {
  const index={...base}, writes=[], conflicts=[], seen=new Set();
  // One read transaction per table, not one open/close per message.
  const existing=new Map();
  for(const group of new Set(changes.map(c=>c[0]))) {
    if(!Object.hasOwn(tables,group))throw new Error("未知模块。");
    if(group==="media")continue;
    const ids=changes.filter(c=>c[0]===group).map(c=>c[1]);
    await use(...tables[group],false,s=>{
      for(const id of ids) {
        const q=s.get(id);
        q.onsuccess=()=>existing.set(keyOf(group,id),q.result);
      }
    });
  }
  for(const [group,id,prior,json] of changes) {
    const row=JSON.parse(json);
    if(!safeRow(group,id,row))throw new Error("接续包的记录格式不匹配。");
    const key=keyOf(group,id);
    if(seen.has(key))throw new Error("接续包有重复项。");
    seen.add(key);
    const digest=await hash(json);
    const here=group==="media"?await read(group,"get",id):existing.get(key);
    if(group==="media"){
      if(typeof row.blob!=="string")throw new Error("媒体内容异常。");
      if(here){
        if(!here.blob||await hash(b64(new Uint8Array(await here.blob.arrayBuffer())))!==await hash(row.blob)){
          conflicts.push(key);continue;
        }
      }else{
        row.blob=new Blob([bytes(row.blob)],{type:row.mimeType});
        writes.push({group,id,row});
      }
    }else{
      const before=here===undefined?undefined:cleanJson(here);
      const current=before===undefined?null:await hash(before);
      if(current!==digest) {
        if(current!==prior|| (current===null && base[key]) ||
            (group==="extras"&&localStorage.getItem(id)!==null)){
          conflicts.push(key);continue;
        }
        writes.push({group,id,row,before});
      }
    }
    index[key]=digest;
  }
  return {index,writes,conflicts};
}
export async function apply(plan, transfer) {
  // Keep prior versions for changed rows. Retry is safe even after one database committed.
  await use(meta,"state",true,s=>{
    for(const w of plan.writes)if(w.before!==undefined)s.put(w.before,["before",transfer,w.group,w.id]);
  });
  for(const group of ["media",...Object.keys(tables).filter(g=>g!=="media")]){
    const batch=plan.writes.filter(w=>w.group===group);
    if(!batch.length)continue;
    await use(...tables[group],true,(s,done,abort)=>{
      for(const {id,row,before} of batch){
        const q=s.get(id);
        q.onsuccess=()=>{
          if((before===undefined?q.result!==undefined:cleanJson(q.result)!==before) ||
            (group==="extras"&&localStorage.getItem(id)!==null)){
            abort(new Error("核对后有新记录写入，请先关闭其他窗口再重新核对。"));return;
          }
          if(before===undefined)s.add(row);else s.put(row);
        };
      }
    });
  }
}
