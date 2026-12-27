// Shared browser protocol. Never put a pairing secret in a URL or request.
export function shelf96(){
 const txt=(s:string)=>new TextEncoder().encode(s)
 const hex=(b:ArrayBuffer)=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,"0")).join("")
 const hash=async(s:string)=>hex(await crypto.subtle.digest("SHA-256",txt(s)))
 const random=()=>"ISB1-"+hex(crypto.getRandomValues(new Uint8Array(32)).buffer)
 const valid=(code:string)=>/^ISB1-[0-9a-f]{64}$/.test(code)
 const proof=(code:string)=>hash("proof/1/"+code)
 async function call(code:string,op:string,fields:Record<string,unknown>={}):Promise<{rev:number,at:number,box?:string,twoWay?:boolean,pending?:string}>{
  if(!valid(code))throw Error("code")
  const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),25000)
  try{
   const r=await fetch("https://lyro-float-phone.netlify.app/.netlify/functions/isline-shelf",{
    method:"POST",credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",cache:"no-store",
    headers:{"Content-Type":"application/json"},signal:abort.signal,body:JSON.stringify({op,proof:await proof(code),...fields})})
   if(!r.ok)throw Error(String(r.status))
   const v=await r.json()
   if(!Number.isSafeInteger(v.rev)||v.rev<0||!Number.isSafeInteger(v.at))throw Error("bad")
   return v
  }finally{clearTimeout(timer)}
 }
 async function key(code:string){
  if(!valid(code))throw Error("code")
  return crypto.subtle.importKey("raw",await crypto.subtle.digest("SHA-256",txt("box/1/"+code)),"AES-GCM",false,["encrypt","decrypt"])
 }
 function b64(b:Uint8Array){
  let s=""
  for(let i=0;i<b.length;i+=16384)s+=String.fromCharCode(...b.subarray(i,i+16384))
  return btoa(s)
 }
 async function seal(code:string,rev:number,s:string){
  const plain=txt(s)
  if(plain.length>24000000)throw Error("413")
  const gzip=typeof CompressionStream!=="undefined"
  const data=gzip?new Uint8Array(await new Response(new Blob([plain]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()):plain
  if(data.length>3149900)throw Error("413")
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const payload=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:txt("isline-shelf/1/"+rev+"/"+Number(gzip))},await key(code),data)
  const out=new Uint8Array(13+payload.byteLength)
  out[0]=Number(gzip);out.set(iv,1);out.set(new Uint8Array(payload),13)
  return b64(out)
 }
 async function open(code:string,rev:number,box:string){
  if(!box||box.length>4200000)throw Error("bad")
  const x=Uint8Array.from(atob(box),c=>c.charCodeAt(0))
  if(x[0]>1)throw Error("bad")
  const data=await crypto.subtle.decrypt({name:"AES-GCM",iv:x.slice(1,13),additionalData:txt("isline-shelf/1/"+rev+"/"+x[0])},await key(code),x.slice(13))
  if(!x[0])return new TextDecoder().decode(data)
  const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip")).getReader()
  let n=0,s="";const d=new TextDecoder()
  for(;;){
   const chunk=await reader.read()
   if(chunk.done)return s+d.decode()
   n+=chunk.value.length
   if(n>24000000){await reader.cancel();throw Error("413")}
   s+=d.decode(chunk.value,{stream:true})
  }
 }
 // The local credential lives in a separate IndexedDB, outside phone backups.
 async function local(id:string,value?:object|null){
  let record:{key:CryptoKey,iv:Uint8Array,data:ArrayBuffer}|undefined
  if(value){
   const k=await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"])
   const iv=crypto.getRandomValues(new Uint8Array(12))
   const data=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:txt(id)},k,txt(JSON.stringify(value)))
   record={key:k,iv,data}
  }
  const db=await new Promise<IDBDatabase>((ok,no)=>{
   const q=indexedDB.open("isline-shelf-v1",1)
   q.onupgradeneeded=()=>q.result.createObjectStore("links")
   q.onsuccess=()=>ok(q.result);q.onerror=()=>no(Error("local"))
  })
  try{
   const found=await new Promise<typeof record>((ok,no)=>{
    const tx=db.transaction("links",value===undefined?"readonly":"readwrite"),st=tx.objectStore("links")
    const req=record?st.put(record,id):value===null?st.delete(id):st.get(id)
    tx.oncomplete=()=>ok(value===undefined?req.result:undefined)
    tx.onabort=tx.onerror=()=>no(Error("local"))
   })
   if(!found)return null
   const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:new Uint8Array(found.iv),additionalData:txt(id)},found.key,found.data)
   return JSON.parse(new TextDecoder().decode(plain))
  }finally{db.close()}
 }
 function error(e:unknown){
  const m=e instanceof Error?e.message:""
  if(m==="410")return "配对码无效或已停用，请核对配对码。"
  if(m==="409")return "云端已有新版本，已停止覆盖。请重新核对。"
  if(m==="code")return "请粘贴完整的 ISB1 配对码。"
  if(m==="413")return "书目过大，请减少勾选的书。"
  if(m==="local")return "本机无法保存配对，请检查浏览器存储权限。"
  return "云端连接或校验未完成，请联网重试。本机原书已保留。"
 }
 return {hash,random,valid,proof,call,seal,open,local,error}
}
