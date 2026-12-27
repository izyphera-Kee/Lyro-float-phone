import {enc,hash,random,bytes,b64,apply,scan,plan,save,keyOf} from "./float-db.mjs?v=43";
const dec=new TextDecoder();
export const parked="float.link.parked.v1";
export function createPair(code) {
  const secret=code===undefined?random(32):code.trim().replace(/^FLOAT1-/,"");
  if(!/^[a-f0-9]{64}$/.test(secret))throw new Error("请粘贴原手机复制的完整配对码。");
  return {secret,device:random(16),first:code===undefined,index:{},seq:0};
}
export async function channel(secret,send=fetch) {
  const token=await hash("float/link/auth/1/"+secret);
  const fingerprint=await hash(token);
  const key=await crypto.subtle.importKey("raw",await crypto.subtle.digest("SHA-256",enc.encode("float/link/box/1/"+secret)),"AES-GCM",false,["encrypt","decrypt"]);
  async function request(data) {
    const r=await send("/.netlify/functions/float-link",{method:"POST",cache:"no-store",redirect:"error",credentials:"omit",
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify(data),signal:AbortSignal.timeout(45000)});
    if(r.status===503)throw new Error("站点还未启用接续。只需登记公开指纹。");
    if(r.status===403)throw new Error("配对不匹配，请核对公开指纹。");
    if(r.status===409)throw new Error("另一台刚更新了进度，请重新检查。");
    if(!r.ok)throw new Error("接续服务暂时不可用，请稍后重试。");
    return r.json();
  }
  async function write(part,data,rev=null) {
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:enc.encode(part)},key,data);
    const joined=new Uint8Array(cipher.byteLength+12);
    joined.set(iv);joined.set(new Uint8Array(cipher),12);
    return (await request({op:"write",part,value:b64(joined),rev})).rev;
  }
  async function read(part) {
    const {value,rev}=await request({op:"read",part});
    if(value===null)return {data:null,rev};
    const body=bytes(value);
    const data=await crypto.subtle.decrypt({name:"AES-GCM",iv:body.subarray(0,12),additionalData:enc.encode(part)},key,body.subarray(12));
    return {data:new Uint8Array(data),rev};
  }
  return {fingerprint,write,read,
    head:async()=>{const {data,rev}=await read("head");return {head:data?JSON.parse(dec.decode(data)):null,rev};},
    commit:(h,rev)=>write("head",enc.encode(JSON.stringify(h)),rev),
    release:part=>request({op:"release",part})};
}
// Stream the existing JSON array format through gzip. Chunk the inner string
// before escaping it so large inline plugin media never needs one giant UTF-8 copy.
async function pack(changes,guard=()=>{}){
  function* chunks(){
    yield "[";
    let buffer="";
    for(const [group,id,prior,value] of changes){
      buffer+=JSON.stringify([group,id,prior]).slice(0,-1)+',"';
      for(let i=0;i<value.length;){
        let end=Math.min(value.length,i+65536);
        const last=value.charCodeAt(end-1);
        if(end<value.length && last>=0xd800 && last<=0xdbff)end--;
        buffer+=JSON.stringify(value.slice(i,end)).slice(1,-1);
        i=end;
        if(buffer.length>=65536){yield buffer;buffer="";}
      }
      buffer+='"],';
    }
    yield (changes.length?buffer.slice(0,-1):buffer)+"]";
  }
  const pieces=chunks();
  const stream=new ReadableStream({
    pull(controller){
      guard();
      const {done,value}=pieces.next();
      if(done)controller.close();
      else controller.enqueue(enc.encode(value));
    }
  }).pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
export async function inspect(pair,link) {
  let {head,rev}=await link.head();
  if(!head){
    if(pair.seq||!pair.first)throw new Error("尚无接续包，请先从原手机发出。");
    return {mode:"send",head,rev};
  }
  // A saved delta does not move ownership. Only a peer claim advances our baseline.
  const taken=[pair.staged,pair.saved].find(s=>s && s.seq===pair.seq+1 &&
    ((head.id===s.id && head.from===pair.device && head.seq===s.seq) ||
     (head.previous===s.id && head.to===pair.device && head.seq===s.seq+1)));
  if(taken){
    pair.index=taken.index;pair.seq=taken.seq;
    delete pair.saved;delete pair.staged;delete pair.pending;delete pair.undo;
    await save(pair);
  }
  // Fence off a timed-out publish before resuming the previous owner.
  if(pair.pending && head.stage==="ready" && head.to===pair.device && head.seq===pair.seq){
    rev=await link.commit(head,rev);
    delete pair.pending;delete pair.undo;await save(pair);
  }
  // Recovery after a successful recall with a lost response. The previous head is immutable.
  if(pair.undo && head.stage==="ready" && head.to===pair.device && head.id===pair.undo.previous.id &&
     head.seq===pair.undo.previous.seq && (pair.seq===head.seq || pair.seq===head.seq+1)){
    pair.seq=head.seq;pair.index=pair.undo.index;
    delete pair.pending;delete pair.undo;await save(pair);
  }
  // Recover if the publish acknowledgement was lost and the peer already sent back.
  if(pair.pending && head.to===pair.device && head.previous===pair.pending.id && head.seq===pair.seq+2) {
    pair.index=pair.pending.index;pair.seq++;delete pair.pending;await save(pair);
  }
  if(head.seq<pair.seq||head.seq>pair.seq+1)throw new Error("进度版本不连续，请保留两边的记录。");
  if(head.from!==pair.device && head.to!==pair.device && (head.to||pair.first||pair.seq!==0))
    throw new Error("已绑定其他设备，不能接管。");
  if(pair.pending?.id===head.id && head.from===pair.device) {
    pair.index=pair.pending.index;pair.seq=head.seq;delete pair.pending;await save(pair);
  }
  if(head.stage==="ready" && head.to===pair.device) {
    if(pair.seq!==head.seq)throw new Error("请在原来的设备上继续。");
    return {mode:"send",head,rev};
  }
  if(head.stage==="ready" && head.from===pair.device && head.snap && head.seq===pair.seq){
    const snap=head.snap;
    if(snap.previous!==head.id || snap.seq!==head.seq+1 || snap.from!==head.to ||
        snap.to!==pair.device || snap.stage!=="offer")throw new Error("请在原机重新保存进度。");
    return {mode:"receive",head:snap,rev,snapshot:true};
  }
  if(head.from===pair.device)return {mode:"wait",head,rev};
  if(!["offer","receiving"].includes(head.stage))throw new Error("当前接续状态不匹配。");
  return {mode:"receive",head,rev};
}
export async function prepare(pair,link,progress,checked) {
  const state=checked || await inspect(pair,link);
  if(state.mode==="wait")return state;
  if(state.mode==="send")return {...state,...await scan(pair.index,progress)};
  const h=state.head, buffers=[];
  for(let i=0;i<h.parts;i++){
    progress("正在接收加密包 "+(i+1)+" / "+h.parts);
    const {data}=await link.read(h.id+"-"+i);
    if(!data)throw new Error("分片尚未到达，请稍后重试。");
    buffers.push(data);
  }
  const source=new Blob(buffers).stream().pipeThrough(new DecompressionStream("gzip"));
  buffers.length=0;
  const changes=await new Response(source).json();
  progress("核对两台手机的差异…");
  return {...state,...await plan(changes,pair.index)};
}
export async function handoff(pair,link,state,progress,auto=false) {
  if(state.mode!=="send")throw new Error("请先检查接续状态。");
  if(auto && (!pair.seq || state.head?.stage!=="ready" || state.head.to!==pair.device))throw new Error("请先完成一次手动接续。");
  const content=await pack(state.changes);
  const step=1000000, parts=Math.ceil(content.length/step);
  const head={id:random(16),previous:state.head?.id,from:pair.device,to:state.head?.from||null,stage:"offer",seq:pair.seq+1,parts,at:Date.now()};
  localStorage.setItem(parked,"1");
  if(auto){
    head.auto=true;
    pair.undo={id:head.id,previous:state.head,index:pair.index};
  }else delete pair.undo;
  head.omitted=(state.missing||0)+(state.skipped||0);
  head.reasons=state.reasons;
  pair.pending={id:head.id,index:state.index};await save(pair);
  let sent=0;
  try{
    for(;sent<parts;sent++){
      progress("发送加密包 "+(sent+1)+" / "+parts);
      await link.write(head.id+"-"+sent,content.subarray(sent*step,(sent+1)*step));
    }
  }catch(err){
    await Promise.allSettled(Array.from({length:sent},(_,i)=>link.release(head.id+"-"+i)));
    throw err;
  }
  // The offer becomes visible only after all chunks are durable.
  await link.commit(head,state.rev);
  if(!auto){
    delete pair.saved;delete pair.staged;
    await clean(link,state.head?.snap ?? state.head?.held);
  }
  pair.index=state.index;pair.seq=head.seq;delete pair.pending;
  await save(pair);
}
export async function accept(pair,link,state,progress) {
  if(state.mode!=="receive")throw new Error("请先核对接续包。");
  localStorage.setItem(parked,"1");
  const claimed={...state.head,to:pair.device,stage:"receiving",attempt:random(12)};
  const rev=await link.commit(claimed,state.rev);
  progress("正在保存到本机…");
  await apply(state,claimed.id);
  delete pair.undo;delete pair.saved;delete pair.staged;
  pair.index=state.index;pair.seq=claimed.seq;
  await save(pair);
  await link.commit({...claimed,stage:"ready"},rev);
  localStorage.removeItem(parked);
  await Promise.allSettled(Array.from({length:claimed.parts},(_,i)=>link.release(claimed.id+"-"+i)));
}

// Either the receiver claims the offer or the sender recalls it. Both require the same revision.
export async function recall(pair,link){
  const {head,rev}=await link.head();
  if(!pair.undo || !head?.auto || head.stage!=="offer" || head.from!==pair.device || head.id!==pair.undo.id)
    throw new Error("另一台可能已接收，请重新检查进度。");
  await link.commit(pair.undo.previous,rev);
  pair.seq=pair.undo.previous.seq;pair.index=pair.undo.index;
  delete pair.undo;delete pair.pending;await save(pair);
  localStorage.removeItem(parked);
  await Promise.allSettled(Array.from({length:head.parts},(_,i)=>link.release(head.id+"-"+i)));
}

// The encrypted head points to one complete cumulative delta since the last handoff.
// Both replacing the saved version and taking it require the exact revision seen.
async function clean(link,snap){
  if(snap)await Promise.allSettled(Array.from({length:snap.parts},(_,i)=>link.release(snap.id+"-"+i)));
}
// Only a ready head with a visible snap can be taken by the peer. Move
// that pointer out of reach without deleting the encrypted parts. Even an
// empty head must advance its revision to fence any late in-flight upload.
export async function pauseHandoff(pair,link){
  const state=await inspect(pair,link);
  if(state.mode!=="send")return false;
  const head=state.head;
  if(!pair.seq || head?.stage!=="ready" || !head.from || head.to!==pair.device || head.seq!==pair.seq)
    throw Error("请先核对当前手机。");
  const {snap,...rest}=head;
  if(snap)rest.held=snap;
  await link.commit(rest,state.rev);
  return true;
}
export async function clearSaved(pair,link){
  const s=await inspect(pair,link);
  if(s.mode!=="send")return false;
  const {snap,held,...rest}=s.head;
  // Fence a save whose acknowledgement was lost before switching to manual.
  await link.commit(rest,s.rev);
  delete pair.saved;delete pair.staged;await save(pair);
  await clean(link,snap ?? held);
  return true;
}
// Share only the exact checkpoint the owner confirmed. Arm the local
// ownership check before publishing, even if the commit response is lost.
export async function allowHandoff(pair,link,at,arm){
  const state=await inspect(pair,link);
  if(state.mode!=="send")return false;
  const {held,...head}=state.head;
  if(!pair.seq || head.snap || head.stage!=="ready" || head.to!==pair.device ||
     !held?.id || held.id!==pair.saved?.id || held.at!==at || held.previous!==head.id ||
     held.seq!==pair.seq+1 || held.from!==pair.device || held.to!==head.from)
    throw Error("存档已变化，请在本机重新手动存档。");
  arm();
  await link.commit({...head,snap:held},state.rev);
  return true;
}
export async function checkpoint(pair,link,pending,active=()=>true,hold=false,{refresh=false,report=()=>{}}={}){
  const state=await inspect(pair,link);
  if(state.mode!=="send")return {away:true};
  const head=state.head,old=head?.snap ?? head?.held;
  if(!pair.seq || head?.stage!=="ready" || head.to!==pair.device || !head.from)
    throw Error("请先完成首次手动接续。");
  if(refresh && (!hold || head.snap || head.seq!==pair.seq))throw Error("changed");
  const guard=()=>{if(!active())throw Error("paused");};
  const at=Date.now();
  const batch=await scan(pair.index,message=>{guard();report(message);},pending);
  guard();
  batch.changes.sort((a,b)=>a[0]===b[0]?(a[1]===b[1]?0:a[1]<b[1]?-1:1):a[0]<b[0]?-1:1);
  // Each entry already has a digest of the exact serialized record. Include
  // its prior version and identity so reusing a snapshot remains conditional.
  const digest=await hash(JSON.stringify(["records-v1",batch.changes.map(([g,id,prior])=>
    [g,id,prior,batch.index[keyOf(g,id)]])]));
  guard();
  const omitted=batch.missing+batch.skipped;
  const same=old?.digest===digest;
  if(refresh){
    // Never hand off a partial conversation. Media/plugin omissions retain
    // their existing, separately displayed transfer limits.
    if(Object.entries(batch.reasons).some(([key,n])=>n>0 && /^skip\.(chat|chats|story|stories|storyGroups)\./.test(key)))
      throw Error("messages-skipped");
    // Only the live scan can prove equality. The desktop hint is advisory.
    // Preserve both the receipt and encrypted parts for an unchanged save.
    if(same && old.id===pair.saved?.id && old.seq===pair.seq+1 && old.previous===head.id &&
       old.from===pair.device && old.to===head.from && old.omitted===omitted &&
       JSON.stringify(old.reasons)===JSON.stringify(batch.reasons)){
      return {at:old.at,omitted,reasons:batch.reasons,count:old.count,reused:true};
    }
  }
  if(!same)report("正在加密最新进度…");
  const data=same?null:await pack(batch.changes,guard);
  const step=1000000;
  const snap={id:same?old.id:random(16),previous:head.id,from:pair.device,to:head.from,stage:"offer",
    seq:pair.seq+1,parts:same?old.parts:Math.ceil(data.length/step),at,omitted,reasons:batch.reasons,digest,count:batch.changes.length,saved:true};
  guard();
  let sent=0;
  try{
    if(data)for(;sent<snap.parts;sent++){
      guard();
      report("正在补存进度 · "+(sent+1)+" / "+snap.parts);
      await link.write(snap.id+"-"+sent,data.subarray(sent*step,(sent+1)*step));
    }
    guard();
    // Retain the last acknowledged index too if a previous commit response was lost.
    if(old?.id && pair.staged?.id===old.id)pair.saved=pair.staged;
    pair.staged={id:snap.id,index:batch.index,seq:snap.seq};
    await save(pair);
    guard();
  }catch(err){
    await clean(link,{id:snap.id,parts:sent});throw err;
  }
  // A private save must never be visible even for one revision.
  const next={...head};
  delete next.held;
  delete next.snap;
  next[hold?"held":"snap"]=snap;
  try{await link.commit(next,state.rev);}
  catch(err){
    // Only a definite conditional-write rejection proves this data isn't referenced.
    if(!same && err.message==="另一台刚更新了进度，请重新检查。")await clean(link,snap);
    throw err;
  }
  pair.saved=pair.staged;delete pair.staged;await save(pair);
  if(old && !same)await clean(link,old);
  return {at,omitted,reasons:batch.reasons,count:snap.count};
}
