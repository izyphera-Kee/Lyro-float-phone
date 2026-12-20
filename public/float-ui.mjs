import {createPair,channel,prepare,handoff,accept,parked,inspect,recall,clearSaved} from "./float-engine.mjs?v=31";
import {readState,save} from "./float-db.mjs?v=31";

const el=id=>document.getElementById(id);
let pair,link,preview,busy=false;
const pref="float.link.save.v3";
const enabled=()=>localStorage.getItem(pref)==="1";
const waiting=()=>localStorage.getItem(parked)==="1";
function mode(){
  el("auto").textContent="自动保存进度 · "+(enabled()?"开":"关");
  el("auto").setAttribute("aria-checked",String(enabled()));
  const at=Number(localStorage.getItem("float.link.at.v3"));
  el("hint").textContent=enabled()?"只保存，不自动交给另一台。换手机前先退出原机 Float。"+
    (waiting()?"":(at?"\n本机上次保存 "+stamp(at)+(Number(localStorage.getItem("float.link.omit.v3"))?" · 有跳过项":""):"\n回到 Float 后空闲时首次保存。")+
    (localStorage.getItem("float.link.error.v3")?"\n最近一次保存未确认。请手动交接。":"")):"本机使用手动接续。两台手机可分别设置。";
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
  el("label").textContent=(pair.first?"原手机":"另一台手机")+" · 已保存本机配对信息";
  el("secret").hidden=!pair.first;
}
function act(id,fn){el(id).onclick=()=>run(fn);}
el("back").onclick=home;
el("view").onclick=()=>location.replace("/?review=local");
el("local").onclick=()=>{localStorage.removeItem(pref);localStorage.removeItem("float.link.guard.v3");localStorage.removeItem(parked);home();};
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
      localStorage.removeItem("float.link.at.v3");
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
    localStorage.removeItem("float.link.at.v3");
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
      (s.head.omitted?"\n已跳过 "+s.head.omitted+" 项缺失、过大或被过滤的内容。":"");
    el("safety").hidden=false;el("take").hidden=false;return;
  }
  if(s.mode==="wait"){
    localStorage.setItem(parked,"1");
    el("recall").hidden=!(s.head.stage==="offer" && pair.undo?.id===s.head.id);
    progress(s.head.stage==="offer"?"已发出，等待另一台接收。":"现在由另一台继续聊。本机可以只看旧记录。");return;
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
    progress("另一台持有进度。想翻旧记录可以点「仅查看本机记录」。");
    if(pair.seq && !document.hidden)await check("peek");
  }else if(localStorage.getItem("float.link.guard.v3")){
    if(await clearSaved(pair,link))progress("已撤回自动保存的进度。");
    else localStorage.setItem(parked,"1");
    localStorage.removeItem("float.link.guard.v3");
  }
});
