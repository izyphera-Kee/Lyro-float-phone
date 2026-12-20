// Dedicated, local-only reader. No database creation, schema upgrades or writes.
// Count UTF-8 payloads in a reusable buffer, never open or decode media blobs.
const encoder = new TextEncoder();
const scratch = new Uint8Array(65536);
function size(text) {
  let total = 0;
  for (let pos = 0; pos < text.length;) {
    let end = Math.min(text.length, pos+65536);
    if (end<text.length && /[\uD800-\uDBFF]/.test(text[end-1])) end--;
    const {read, written} = encoder.encodeInto(text.slice(pos, end), scratch);
    total += written;
    pos += read;
  }
  return total;
}
const databases = [
  ["AiPhoneSettingsDB", "worldBooks", "世界书"],
  ["AiPhoneChatDB", "messages", "聊天消息"],
  ["AiPhoneStoryDB", "messages", "剧情消息"],
  ["AiPhoneKvDB", "entries", "插件"],
  ["AiPhoneMediaCacheDB", "entries", "媒体"],
  ["ai_phone_theme_db_v1", "assets", "主题与表情"]
];
function openExisting(name) {
  return new Promise((resolve,reject) => {
    const req = indexedDB.open(name);
    let missing = false;
    req.onupgradeneeded = () => { missing = true; req.transaction.abort(); };
    req.onerror = () => missing ? resolve(null) : reject(req.error);
    req.onblocked = () => reject(Error("busy"));
    req.onsuccess = () => resolve(req.result);
  });
}
async function walk(name, store, ranges, visit) {
  const db = await openExisting(name);
  if (!db) return false;
  try {
    if (!db.objectStoreNames.contains(store)) return false;
    await new Promise((resolve,reject) => {
      const tx = db.transaction(store, "readonly");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      for (const range of ranges) {
        const request = tx.objectStore(store).openCursor(range);
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          try { visit(cursor.value); cursor.continue(); }
          catch { tx.abort(); }
        };
      }
    });
    return true;
  } finally { db.close(); }
}
// Process packages separately, including braces and escaped quotes in HTML.
// Never reparse the entire installation list with all its inline images at once.
function packages(raw, chat, record) {
  let depth = 0, quoted = false, begin = 0;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (quoted && c === "\\") { i++; continue; }
    if (c === '"') { quoted = !quoted; continue; }
    if (quoted) continue;
    if (c === "{" && depth++ === 0) begin = i;
    if (c === "}" && --depth === 0) {
      const part = raw.slice(begin, i+1);
      if (part.length > 16000000) {
        // Custom apps store id and display name first. If not present, the
        // package still contributes to the total, with no arbitrary snippets.
        const header = !chat && /^\{\s*"id"\s*:\s*"([a-z0-9._-]+)"\s*,\s*"name"\s*:\s*"([^"\\]{1,80})"/i.exec(part.slice(0,256));
        if (header) record(header[1], header[2], size(part));
        else record(null);
        continue;
      }
      try {
        const parsed = JSON.parse(part);
        const item = chat ? parsed.manifest : parsed;
        record(item?.id, item?.name, size(part));
      } catch { record(null); }
    }
  }
  if (depth || quoted || !raw.trimStart().startsWith("[")) record(null);
}
const dataPrefix = "ai_phone_custom_app_data_v1:";
const timePrefix = "ai_phone_custom_app_timeline_v1:";
const kvKeys = ["ai_phone_custom_apps_v1","chat_plugins_v3","chat_plugin_vars_v2","chat_plugin_fragments_v2"];
export async function scanUsage(report = () => {}) {
  const totals = new Map(), plugins = new Map(), skipped = [], absent = [];
  let unnamed = false, visited = 0, last = 0, entries = 0;
  let available;
  try { if (indexedDB.databases) available = new Set((await indexedDB.databases()).map(x=>x.name)); } catch {}
  const plugin = (key, label, bytes) => {
    if (typeof key !== "string" || !key) { unnamed = true; return; }
    const info = plugins.get(key) || {name:"",bytes:0};
    if (typeof label==="string") info.name = label.replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,"").trim().slice(0,44);
    info.bytes += bytes;
    plugins.set(key, info);
  };
  for (const [name,store,label] of databases) {
    if (available && !available.has(name)) { absent.push(label); continue; }
    const partial = new Map();
    const add = (key, bytes) => {
      const row = partial.get(key) || {label:key,bytes:0,count:0};
      row.count++; row.bytes += bytes;
      partial.set(key,row);
    };
    report({label,visited});
    try {
      const ranges = label==="插件" ? [...kvKeys, ...[dataPrefix,timePrefix].map(k=>IDBKeyRange.bound(k,k+"\uffff"))] : [null];
      const found = await walk(name,store,ranges,row=>{
        visited++;
        if (visited%100===0 && Date.now()-last>250) { report({label,visited}); last=Date.now(); }
        if (label==="插件") {
          if (typeof row.value !== "string") throw Error("invalid value");
          const bytes = size(row.value);
          add(label,bytes);
          const chat = row.key===kvKeys[1];
          if (chat || row.key===kvKeys[0]) {
            packages(row.value,chat,(id,title,n)=>plugin(id && (chat?"chat:":"app:")+id,title,n));
          } else {
            const prefix = [dataPrefix,timePrefix].find(p=>row.key.startsWith(p));
            if (prefix) plugin("app:"+row.key.slice(prefix.length).split("/")[0],null,bytes);
          }
        } else if (label==="媒体") {
          const kind = row.mediaCategory || row.mimeType?.split("/")[0] || row.blob?.type?.split("/")[0];
          const key = kind==="audio"?"音频":kind==="image"?"图片":kind==="video"?"视频":"其他媒体";
          if (!(row.blob instanceof Blob)) throw Error("missing media");
          add(key,row.blob.size);
        } else {
          if (label==="世界书") entries += Array.isArray(row.entries)?row.entries.length:0;
          add(label,label==="主题与表情" && typeof row.dataUrl==="string"?size(row.dataUrl):size(JSON.stringify(row)));
        }
      });
      if (!found) { absent.push(label); continue; }
      for (const [key,item] of partial) totals.set(key,item);
    } catch {
      skipped.push(label);
      if (label==="插件") plugins.clear();
      if (label==="世界书") entries=0;
    }
  }
  const rows = [...totals.values()].sort((a,b)=>b.bytes-a.bytes);
  const ranked = [...plugins.values()].sort((a,b)=>b.bytes-a.bytes)
    .map((item,i)=>({name:item.name || "未识别名称的插件 "+(i+1), bytes:item.bytes}));
  return {rows,plugins:ranked,skipped,absent,unnamed,entries};
}
if (typeof self!=="undefined" && typeof WorkerGlobalScope!=="undefined" && self instanceof WorkerGlobalScope) {
  self.onmessage = () => scanUsage(progress=>self.postMessage({progress}))
    .then(result=>self.postMessage({result})).catch(()=>self.postMessage({failed:true}));
}
