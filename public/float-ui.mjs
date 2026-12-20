import {createPair,channel,checkpoint,prepare,handoff,accept,parked,inspect,recall,clearSaved} from "./float-engine.mjs?v=41";
import {readState,save} from "./float-db.mjs?v=41";

const el=id=>document.getElementById(id);
let pair,link,preview,busy=false;
const pref="float.link.save.v3";
const enabled=()=>localStorage.getItem(pref)==="1";
const waiting=()=>localStorage.getItem(parked)==="1";
function skippedInfo(total,reasons){
  if(!total)return "";
  const lines=[];
  for(const [k,name] of Object.entries({absent:"本机未找到的媒体",large:"单项过大",limit:"超出本次大小限制",filtered:"格式或隐私过滤"})){
    if(Number.isSafeInteger(reasons?.[k]) && reasons[k]>0)lines.push(name+" "+reasons[k]+" 项");
  }
  return "有跳过项 · 共 "+total+" 项"+(lines.length?"\n"+lines.join("，"):"")+"。本次保存不会删除原机内容。";
}
function mode(){
  el("auto").textContent="自动保存进度 · "+(enabled()?"开":"关");
  el("auto").setAttribute("aria-checked",String(enabled()));
  const at=Number(localStorage.getItem("float.link.at.v3"));
  // Display hint only. Never use this flag for access or for starting uploads.
  if(pair?.seq && !waiting() && !enabled()){try{localStorage.setItem("float.link.manualHint.v5","1");}catch{}}
  const standby=waiting(), active=enabled() && !standby && !!pair?.seq;
  el("hint").textContent=standby ? "这台在等接续。开关会在接管后生效。查看本机记录不会换手机。" :
    enabled()?"回到 Float 后，空闲时会自动保存。下面也可以单独保存一次。":"本机使用手动接续。两台手机可分别设置。";
  el("check").textContent=active?"手动交接 · 检查进度":"检查进度";
  el("check").classList.toggle("primary",!active);
  el("saveNow").hidden=el("saveHelp").hidden=el("receipt").hidden=!active;
  if(!active)return;
  const msg=localStorage.getItem("float.link.note.v4");
  const failed=localStorage.getItem("float.link.error.v3");
  const receipt=el("receipt");
  let reasons;
  try{reasons=JSON.parse(localStorage.getItem("float.link.counts.v4")||"null");}catch{}
  const skipped=skippedInfo(Number(localStorage.getItem("float.link.omit.v3")),reasons);
  receipt.dataset.kind=failed?"warn":at?"ok":"pending";
  receipt.textContent=(at?"上次保存成功 · "+stamp(at)+(skipped?"\n"+skipped:""):"本机还没有确认过保存成功。")+
    (msg?"\n"+msg:failed?"\n最近一次保存未确认，请点「立即保存进度」。":"");
}
function clearReceipt(){
  for(const key of ["at.v3","omit.v3","note.v4","error.v3","counts.v4"])localStorage.removeItem("float.link."+key);
}
const stamp=t=>new Date(t).toLocaleString("zh-CN",{hour12:false});
const progress=text=>{el("status").textContent=text;};
const home=()=>location.replace("/");
function exitState(){
  const waiting=localStorage.getItem(parked)==="1";
  el("escape").hidden=!waiting;
  el("back").hidden=waiting;
  el("view").hidden=!waiting;
  mode();
}
function lockUI(busy){
  for(const b of document.querySelectorAll("button"))b.disabled=busy;
}
async function run(fn){
  if(busy)return;
  busy=true;el("error").textContent="";lockUI(true);
  try{
    if(navigator.locks)await navigator.locks.request("float-live-v2",{ifAvailable:true},async lock=>{
      if(!lock)throw new Error("请先关闭这台手机其他 Float 窗口，再点此提示重试。");
      await fn();
    });
    else await fn();
  }
  catch(e){
    el("error").onclick=()=>location.reload();
    progress("");preview=null;el("go").hidden=true;el("recall").hidden=true;resetTake();
    el("error").textContent=e.name==="OperationError"?"加密包验证失败，保留原数据。":
      e instanceof TypeError||e.name==="TimeoutError"?"连接未完成，联网后请重新检查进度。":
      e.name==="QuotaExceededError"?"空间不足。请保留原机和备份，腾出空间后重新检查。":
      e.name==="Error"?e.message:"本次操作中断，请重新检查进度。";
  }finally{busy=false;lockUI(false);exitState();}
}
async function show(){
  el("setup").hidden=!!pair;el("paired").hidden=!pair;
  if(!pair)return;
  link=await channel(pair.secret);
  el("finger").textContent=link.fingerprint;
  el("config").open=pair.first&&!pair.seq;
  el("label").textContent="已配对 · "+(pair.first?"最初配对的手机":"第二台手机");
  el("secret").hidden=!pair.first;
}
function act(id,fn){el(id).onclick=()=>run(fn);}
el("back").onclick=home;
el("view").onclick=()=>location.replace("/?review=local");
el("local").onclick=()=>{localStorage.removeItem("float.link.manualHint.v5");localStorage.removeItem(pref);localStorage.removeItem("float.link.guard.v3");localStorage.removeItem(parked);home();};
act("start",async()=>{
  pair=createPair();await save(pair);await show();
  progress("先登记公开指纹，然后检查进度。只生成配对码不会上传记录。");
});
act("join",async()=>{
  const proposed=createPair(el("code").value);
  el("code").value="";
  const state=await inspect(proposed,await channel(proposed.secret));
  if(state.mode!=="receive")throw new Error("请先从原手机发出进度。");
  await save(proposed);pair=proposed;await show();progress("配对成功，点检查进度。");
});
act("copy",async()=>{
  await navigator.clipboard.writeText(link.fingerprint);progress("已复制公开指纹。");
});
act("secret",async()=>{
  await navigator.clipboard.writeText("FLOAT1-"+pair.secret);progress("已复制私密配对码，请仅传给自己的另一台手机。");
});
el("auto").onclick=()=>{
  if(enabled()){
    localStorage.removeItem(pref);
    el("consent").hidden=true;mode();
    run(async()=>{
      resetTake();preview=null;el("go").hidden=true;
      if(!waiting()){
        localStorage.setItem("float.link.guard.v3","1");
        progress("已停止自动保存，正在撤回已保存的进度…");
        pair=await readState();
        if(!await clearSaved(pair,link))localStorage.setItem(parked,"1");
      }
      localStorage.removeItem("float.link.guard.v3");
      clearReceipt();
      progress("本机已改回手动接续。");
    });
    return;
  }
  if(!navigator.locks?.request || !window.Worker){el("hint").textContent="当前浏览器仅支持手动接续。";return;}
  if(!pair.seq){el("hint").textContent="请先完成首次手动接续。";return;}
  el("consent").hidden=!el("consent").hidden;
  el("consent").open=true;
};
el("enable").onclick=()=>{
  if(!pair.seq || el("consent").hidden)return;
  localStorage.setItem(pref,"1");
  el("consent").hidden=true;mode();
  if(waiting())resume();
};
function summary(keys){
  const counts=new Map();
  for(const key of keys){
    const [group,id]=JSON.parse(key);
    const category=({contacts:"联系人",chat:"聊天消息",chats:"聊天会话",story:"剧情消息",stories:"剧情会话",memories:"记忆",posts:"朋友圈",comments:"评论",media:"媒体",
      extras:id.startsWith("ai_phone_custom_app_")?"插件":"角色与记忆设置"})[group]||"其他";
    counts.set(category,(counts.get(category)||0)+1);
  }
  return [...counts].map(([k,n])=>k+" "+n+" 条").join("、");
}
async function transfer(){
  if(!preview)throw new Error("请重新检查进度。");
  const plan=preview;
  const current=await readState();
  if(!current||current.seq!==pair.seq||current.device!==pair.device)throw new Error("本机进度已变化，请重新检查。");

  preview=null;el("go").hidden=true;
  if(plan.mode==="send"){
    await handoff(pair,link,plan,progress);
    el("recall").hidden=true;
    progress("已发出。请打开另一台 Float 接收。这台可以关闭或仅查看本机记录。");
  }else{
    await accept(pair,link,plan,progress);
    progress("已接收。点返回 Float 继续。");
    clearReceipt();
  }
}
let offer;
function resetTake(){
  offer=null;el("take").hidden=true;el("safety").hidden=true;el("closed").checked=false;
}
async function check(action="manual"){
  const previously=offer;
  resetTake();
  preview=null;el("go").hidden=true;el("recall").hidden=true;el("warn").textContent="";
  progress("正在检查…");
  pair=await readState();
  if(!pair)throw new Error("请重新打开接续页。");
  link=await channel(pair.secret);
  const s=await inspect(pair,link);
  if(action==="take" && (!s.snapshot || s.rev!==previously?.rev))throw Error("另一台刚更新了进度，请重新检查保存时间。");
  if(s.snapshot && action!=="take"){
    localStorage.setItem(parked,"1");
    offer=s;
    progress("另一台已保存 · "+stamp(s.head.at)+"\n自上次交接以来有 "+s.head.count+" 条变动。");
    el("warn").textContent="仅包含这次保存时读到的记录。更新的消息可能还在原机。时间偏早时，请先在原机手动交接。"+
      (s.head.omitted?"\n"+skippedInfo(s.head.omitted,s.head.reasons):"");
    el("safety").hidden=false;el("take").hidden=false;return;
  }
  if(s.mode==="wait"){
    localStorage.setItem(parked,"1");
    el("recall").hidden=!(s.head.stage==="offer" && pair.undo?.id===s.head.id);
    progress(s.head.stage==="offer"?"已发出，等待另一台接收。":"当前由另一台聊天。还没查到它保存的新进度。请在那台点「立即保存进度」，然后在这里重新检查。");return;
  }
  if(s.mode==="send"){
    localStorage.removeItem(parked);
    if(action==="peek"){progress("进度已在本机。点返回 Float 继续。");return;}
  }else localStorage.setItem(parked,"1");
  if(action==="peek" && s.mode==="receive"){
    progress("有待接收的进度。请点「检查进度」核对内容。");return;
  }
  preview=await prepare(pair,link,progress,s);
  const send=preview.mode==="send";
  if(send){
    progress("待发送 "+preview.changes.length+" 条记录。"+(pair.seq?"":"首次会发送支持的完整文字记录。")+"\n包含聊天、剧情、记忆和部分插件数据。");
    el("warn").textContent="旧媒体沿用原备份 "+preview.old+" 项，缺失或过大 "+preview.missing+" 项，过滤 "+preview.skipped+" 项。"+(preview.deletions?"本机缺少 "+preview.deletions+" 条旧记录，另一台将保留原件。":"");
  }else{
    progress("新增 "+preview.writes.filter(w=>w.before===undefined).length+" 条，更新 "+preview.writes.filter(w=>w.before!==undefined).length+" 条。");
    el("warn").textContent=(preview.conflicts.length?"有 "+preview.conflicts.length+" 条差异会跳过，两边各自保留。\n"+summary(preview.conflicts):"未发现需要跳过的冲突。")+
      (s.head.omitted?"\n发送方有 "+s.head.omitted+" 项被过滤、缺失或过大，未传入。请保留原备份。":"");
  }
  el("go").textContent=send?"加密发送到本站，交给另一台":"确认接收，保留冲突项";
  el("go").hidden=false;
  if(action==="take" && !preview.conflicts.length && !document.hidden)await transfer();
}
act("saveNow",async()=>{
  if(!enabled()||waiting()||!pair?.seq)return;
  resetTake();preview=null;el("go").hidden=true;el("warn").textContent="";
  progress("正在核对本机记录并加密保存，请保持本页打开…");
  const own=async lock=>{
    if(!lock)throw Error("另一项保存还在进行，请稍后再试。");
    pair=await readState();
    if(!pair?.seq || waiting() || !enabled())throw Error("使用状态已改变，请重新打开接续页。");
    link=await channel(pair.secret);
    const result=await checkpoint(pair,link,k=>localStorage.getItem(k)!==null,()=>!document.hidden);
    if(result.away){
      localStorage.setItem(parked,"1");progress("当前进度在另一台，请检查进度。");return;
    }
    const {head}=await link.head();
    if(head?.stage!=="ready" || head.to!==pair.device || head.snap?.id!==pair.saved?.id ||
       head.snap?.at!==result.at)throw Error("保存结果发生变化，请重新检查。");
    localStorage.setItem("float.link.at.v3",String(result.at));
    localStorage.setItem("float.link.omit.v3",String(result.omitted||0));
    localStorage.setItem("float.link.counts.v4",JSON.stringify(result.reasons||{}));
    localStorage.removeItem("float.link.error.v3");
    localStorage.removeItem("float.link.note.v4");
    progress("已保存并核对成功 · "+stamp(result.at)+"。可以返回 Float 继续聊。");
    
  };
  try{
    await navigator.locks.request("ai-phone-cloud-backup-v1",{ifAvailable:true},lock=>{
      if(!lock)throw Error("云备份正在运行，稍后再试。");
      return navigator.locks.request("float-save-v3",{ifAvailable:true},own);
    });
  }catch(e){
    localStorage.setItem("float.link.error.v3","1");
    localStorage.setItem("float.link.note.v4","这次保存未确认，原记录还在。");
    if(e.message==="paused")throw Error("切到后台时中断，请保持本页打开再试。");
    throw e;
  }
});
act("check",()=>check());
act("go",()=>transfer());
act("take",async()=>{
  if(!el("closed").checked){progress("请先退出原机 Float，再勾选上方确认框。保存时间 "+stamp(offer.head.at));return;}
  await check("take");
});
act("recall",async()=>{
  pair=await readState();await recall(pair,link);
  el("recall").hidden=true;progress("进度已取回，可以返回 Float。");
});
function resume(){
  if(pair?.seq && waiting()&&!busy&&!preview&&!offer&&!document.hidden&&!el("config").open)
    run(()=>check("peek"));
}
document.addEventListener("visibilitychange",resume);
window.addEventListener("online",resume);
window.addEventListener("pageshow",e=>{if(e.persisted)resume();});
run(async()=>{
  pair=await readState();await show();
  localStorage.removeItem("float.link.auto.v2");sessionStorage.removeItem("float.link.leave.v2");
  if(!pair)return;
  if(waiting()){
    progress("另一台持有进度。点「返回只读桌面」可查看本机记录。");
    if(pair.seq && !document.hidden)await check("peek");
  }else if(localStorage.getItem("float.link.guard.v3")){
    if(await clearSaved(pair,link))progress("已撤回自动保存的进度。");
    else localStorage.setItem(parked,"1");
    localStorage.removeItem("float.link.guard.v3");
  }
});
