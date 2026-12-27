import {createPair,channel,allowHandoff,prepare,handoff,accept,parked,inspect,recall,clearSaved,pauseHandoff} from "./float-engine.mjs?v=66";
import {readState,save} from "./float-db.mjs?v=43";

const el=id=>document.getElementById(id);
let pair,link,preview,busy=false;
const pref="float.link.save.v3";
const enabled=()=>localStorage.getItem(pref)==="1";
const waiting=()=>localStorage.getItem(parked)==="1";
function skippedInfo(total,reasons){
  if(!Number.isSafeInteger(total)||total<0)return "";
  const groups={chat:"聊天消息",chats:"聊天会话",story:"剧情消息",stories:"剧情会话",storyGroups:"剧情分组",
    contacts:"联系人",characters:"角色设置",memories:"记忆",memorySettings:"记忆设置",posts:"朋友圈动态",
    comments:"朋友圈评论",plugin:"插件数据",image:"图片",video:"视频",audio:"音频",media:"媒体（类型未知）"};
  const labels={absent:"原机未找到",large:"单项过大",limit:"超出本次容量",format:"格式不符",privacy:"含敏感字段",filtered:"格式或隐私过滤"};
  const count=k=>Number.isSafeInteger(reasons?.[k]) && reasons[k]>0 ? reasons[k] : 0;
  const included=[];
  if(count("pluginLarge"))included.push("已分段处理较大的插件数据 "+count("pluginLarge")+" 项。");
  if(count("pluginPartial"))included.push("仅接续普通进度 "+count("pluginPartial")+" 项，敏感字段保留在各自手机。");
  if(!total)return included.join("\n");
  const rows=[], tips=new Set();
  let sum=0, messages=0, settings=false;
  for(const [group,name] of Object.entries(groups)){
    for(const reason of ["absent","large","limit","format","privacy"]){
      const n=count("skip."+group+"."+reason);
      if(!n)continue;
      const media=["image","audio","video","media"].includes(group);
      const why=reason==="large"&&media?"超过 12 MB":labels[reason];
      rows.push(name+" · "+why+" × "+n);
      sum+=n;
      if(["chat","chats","story","stories","storyGroups"].includes(group))messages+=n;
      if(["characters","memorySettings","memories","plugin","contacts"].includes(group))settings=true;
      if(reason==="privacy")tips.add("无法安全拆开的记录会整项留在原机，压缩也会跳过。");
      if(reason==="large" && media && group!=="media")tips.add("大文件可另存压缩副本，单独传到另一台。接续不会自动压缩或替换原件。");
      if(reason==="limit")tips.add("本次容量已满，请另存完整备份。");
      if(reason==="absent")tips.add("请回到原机检查相关附件能否打开。");
      if(reason==="format" || (reason==="large"&&!media))tips.add("建议在原机另存完整备份，保留原记录。");
    }
  }
  if(sum!==total){
    const old=["absent","large","limit","filtered"].filter(count).map(k=>labels[k]+" "+count(k)+" 项");
    return ["共跳过 "+total+" 项，缺少分类明细",...old,"请在原机再保存一次，查看新的分类。"].join("\n");
  }
  const summary=messages?"聊天或剧情有 "+messages+" 项未带上，请先核对原机。":"跳过项中没有聊天或剧情消息。";
  const links=[];
  if(count("chatMedia"))links.push("聊天引用 "+count("chatMedia")+" 项");
  if(count("storyMedia"))links.push("剧情引用 "+count("storyMedia")+" 项");
  if(links.length)rows.push("未带上的附件中，"+links.join("，")+"。另一台可能无法打开这些附件。");
  if(settings)
    tips.add("相关设置或数据可能与原机不同。");
  return [summary,"",...rows,...included,"",...tips,"接续不会删除原机内容。"].join("\n");
}

// Only a published offer needs a resume-time check in manual mode.
const guard="float.link.guard.v3", manual="float.link.manual.v6";
const changed="float.link.changed.v1";
const manualSaved=()=>localStorage.getItem(manual)==="1";
const capable=()=>!!(navigator.locks?.request && window.Worker);
function unguard(){
  localStorage.removeItem(manual);
  localStorage.removeItem(guard);
}
function details(total=0,reasons){
  const info=skippedInfo(total,reasons);
  el("details").hidden=!info;
  el("counts").textContent=info;
  el("detailLabel").textContent=total ? "该存档有 "+total+" 项未带上 · 查看详情" : "保存详情 · 查看插件进度";
}
function mode(){
  const standby=waiting(), first=!pair?.seq, owner=!!pair && !standby && !first;
  const active=owner && !preview && !offer;
  const on=enabled(), auto=el("auto");
  const recovering=!!localStorage.getItem(guard)&&!manualSaved()&&!on;
  const ready=active && !recovering;
  const guarded=localStorage.getItem(guard)==="1";
  const direct=ready && !on && !guarded;
  if(owner && !on){try{localStorage.setItem("float.link.manualHint.v5","1");}catch{}}
  el("hero").dataset.state=standby?"waiting":first?"setup":"owner";
  el("headline").textContent=standby?"本机只读":first?"连接两台手机":preview?"确认换手机？":direct?"本机直开":"保存与换机";
  el("intro").textContent=standby?"只想翻旧记录，点「返回只读桌面」就好。":
    first?"首次配对前，请先在两台手机上导入同一份基础备份。":
    preview?"交接后，本机将暂时只能看旧记录。":direct?"打开和切回时跳过换机核对。聊天和剧情照常保存在本机。":"已允许另一台接续时，打开和切回都需联网核对。";
  el("config").hidden=!pair;
  el("escape").hidden=el("view").hidden=!standby;
  el("back").hidden=standby;
  el("back").textContent=owner?"返回 Float 聊天":"返回 Float";
  el("controls").hidden=!ready || !capable();
  el("directWrap").hidden=!ready || on || manualSaved();
  el("remove").hidden=!active || (!manualSaved() && !recovering);
  el("more").hidden=!standby && el("directWrap").hidden && el("remove").hidden;
  el("privacy").hidden=!ready;
  if(standby)el("consent").hidden=true;
  el("check").hidden=!pair || !!preview || (owner && !recovering && direct);
  el("check").classList.toggle("primary",!owner && !offer && el("recall").hidden);
  el("check").textContent=first && !standby?"准备首次交接":"刷新进度";
  auto.textContent="自动保存 · "+(on?"开":"关");
  auto.setAttribute("aria-checked",String(on));
  el("hint").textContent=on?"空闲或退到后台时尝试保存。关闭后保留上次存档，暂停换机。":
    direct?"只在你手动存档时上传。":"仅手动存档。另一台可以接续，打开时仍要核对。";
  el("saveNow").hidden=!ready || !el("consent").hidden;
  el("saveNow").textContent=on?"手动存档并返回 Float":"手动存档并本机直开";
  el("allowHelp").hidden=el("allow").hidden=!direct || !el("consent").hidden;
  el("pause").hidden=on || !guarded || !ready || !el("consent").hidden;
  el("saveHelp").textContent=on?"存档时可以聊天。换机前等桌面显示保存成功再退出。":
    direct?"平时存档后可继续聊天，存好前请保留 Float。换机时直接点「允许另一台接续」即可。":
    "手动存档会先暂停换机。只想恢复直开，也可以单独点「暂停换机」。";
  if(ready && !capable()){
    el("more").open=true;
    el("directWrap").hidden=false;el("more").hidden=false;
    progress("当前浏览器暂不支持自动保存。换机请用下方的直接交接。");
  }
  if(owner && el("error").textContent){
    el("hero").dataset.state="error";
    el("headline").textContent="请先核对进度";
    el("intro").textContent=!on && guarded && manualSaved()?"自动保存已关，本机直开尚未确认。联网后刷新进度，再点「暂停换机」。":"请保留两台手机的记录，联网后刷新进度。";
    el("back").textContent="返回 Float";
    el("check").hidden=false;
    el("controls").hidden=true;
    el("directWrap").hidden=true;
    el("more").hidden=el("remove").hidden;
  }
  if(!active)return;
  const at=Number(localStorage.getItem("float.link.at.v3"));
  const msg=localStorage.getItem("float.link.note.v4");
  const failed=localStorage.getItem("float.link.error.v3");
  const receipt=el("receipt");
  let reasons;
  try{reasons=JSON.parse(localStorage.getItem("float.link.counts.v4")||"null");}catch{}
  const total=Number(localStorage.getItem("float.link.omit.v3"));
  details(at?total:0,reasons);
  receipt.hidden=false;
  const dirty=!on && localStorage.getItem(changed);
  receipt.dataset.kind=failed || dirty?"warn":at?"ok":"pending";
  receipt.textContent=(at?"上次保存成功 · "+stamp(at):"还没有本机的保存时间")+
    (dirty?(dirty==="during"?"\n存档期间有新进度，换机时会再核对。":"\n有新进度未存档。"):"")+
    (msg?"\n"+msg:failed?"\n本次保存未确认，请重试。":"");
}
function clearReceipt(){
  localStorage.removeItem(changed);
  for(const key of ["at.v3","omit.v3","note.v4","error.v3","counts.v4"])localStorage.removeItem("float.link."+key);
}
const stamp=t=>new Date(t).toLocaleString("zh-CN",{hour12:false});
const progress=text=>{el("status").textContent=text;};
const home=()=>location.replace("/");

// Use an in-page confirmation even inside app web views without native alerts.
function ask(text,action){
  const dialog=el("question");
  if(!dialog.showModal)return Promise.resolve(window.confirm(text));
  el("prompt").textContent=text;
  el("yes").textContent=action;
  dialog.returnValue="";
  return new Promise(resolve=>{
    dialog.onclose=()=>resolve(dialog.returnValue==="yes");
    el("yes").onclick=()=>dialog.close("yes");
    el("no").onclick=()=>dialog.close();
    dialog.showModal();
  });
}
function lockUI(busy){
  for(const b of document.querySelectorAll("main button"))b.disabled=busy;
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
    el("paired").hidden=false;el("warn").textContent="";details();progress("");preview=null;el("go").hidden=true;el("recall").hidden=true;resetTake();
    el("error").textContent=e.name==="OperationError"?"加密包验证失败，保留原数据。":
      e instanceof TypeError||e.name==="TimeoutError"?"连接未完成，联网后请重新检查进度。":
      e.name==="QuotaExceededError"?"空间不足。请保留原机和备份，腾出空间后重新检查。":
      e.name==="Error"?e.message:"本次操作中断，请重新检查进度。";
  }finally{busy=false;lockUI(false);mode();}
}
async function show(){
  el("setup").hidden=!!pair;el("paired").hidden=!pair;
  if(!pair)return;
  link=await channel(pair.secret);
  el("finger").textContent=link.fingerprint;
  el("config").open=pair.first&&!pair.seq&&!waiting();

  el("secret").hidden=!pair.first;
}
function act(id,fn){el(id).onclick=()=>run(fn);}
el("back").onclick=home;
el("view").onclick=()=>location.replace("/?review=local");
el("local").onclick=()=>{localStorage.removeItem("float.link.manualHint.v5");localStorage.removeItem(pref);unguard();localStorage.removeItem(parked);home();};
act("start",async()=>{
  pair=createPair();await save(pair);await show();
  progress("先登记公开指纹，然后点「准备首次交接」。只生成配对码不会上传记录。");
});
act("join",async()=>{
  const proposed=createPair(el("code").value);
  el("code").value="";
  const state=await inspect(proposed,await channel(proposed.secret));
  if(state.mode!=="receive")throw new Error("请先从原手机发出进度。");
  await save(proposed);pair=proposed;localStorage.setItem(parked,"1");await show();await check("peek");
});
act("copy",async()=>{
  await navigator.clipboard.writeText(link.fingerprint);progress("已复制公开指纹。");
});
act("secret",async()=>{
  await navigator.clipboard.writeText("FLOAT1-"+pair.secret);progress("已复制私密配对码，请仅传给自己的另一台手机。");
});

async function withdraw(){
  resetTake();preview=null;el("go").hidden=true;
  localStorage.setItem(guard,"1");
  localStorage.removeItem(manual);
  localStorage.removeItem(pref);
  el("consent").hidden=true;
  progress("正在撤回保存的进度…");
  pair=await readState();
  if(!waiting() && !await clearSaved(pair,link))localStorage.setItem(parked,"1");
  unguard();clearReceipt();
  progress(waiting()?"进度已在另一台，请刷新。":"已撤回接续存档，本机记录保留。");
}
act("remove",async()=>{
  if(waiting() || enabled() || (!manualSaved() && !localStorage.getItem(guard)))return;
  if(await ask("撤回本站上的进度？本机记录会保留。","撤回保存"))await withdraw();
});
// The manual flag must precede the guard: a bare guard is reserved for
// recovery of an interrupted explicit withdrawal. Fail closed on every error.
async function pause(){
  if(!pair?.seq || waiting() || preview || offer)return;
  localStorage.setItem(manual,"1");
  localStorage.setItem(guard,"1");
  localStorage.removeItem(pref);
  el("consent").hidden=true;
  progress("已停止自动保存，正在确认本机直开…");
  // Until the pause commits, returning home still checks ownership.
  el("back").disabled=false;
  const current=await readState();
  if(!current || current.device!==pair.device || current.seq!==pair.seq || waiting())
    throw Error("本机状态有变化，请刷新进度。");
  pair=current;
  link=await channel(pair.secret);
  if(!await pauseHandoff(pair,link)){
    localStorage.setItem(parked,"1");
    progress("另一台已接手，请刷新进度。");return;
  }
  // No earlier offer can now be accepted. Only an explicit offer or auto mode re-arms checks.
  localStorage.removeItem(guard);
  if(!localStorage.getItem("float.link.error.v3"))localStorage.removeItem("float.link.note.v4");
  progress("已恢复本机直开。换机时点「允许另一台接续」，会自动核对并补存。");
}
act("pause",pause);
el("auto").onclick=async()=>{
  if(!pair?.seq || busy || waiting())return;
  if(enabled()){
    return run(pause);
  }
  if(!capable())return;
  el("consent").hidden=!el("consent").hidden;
  el("consent").open=true;mode();
};
el("enable").onclick=()=>{
  if(!pair?.seq || el("consent").hidden || waiting())return;
  localStorage.removeItem(changed);
  localStorage.setItem(pref,"1");
  unguard();
  el("consent").hidden=true;progress("已开启自动保存。回到 Float 后，首次保存成功即可换机。");mode();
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
  preview=null;el("go").hidden=true;details();el("warn").textContent="";
  if(plan.mode==="send"){
    // Only fresh direct offers with no existing snapshot use the rollback path.
    const reversible=!!(pair.seq && !plan.head?.snap);
    await handoff(pair,link,plan,progress,reversible);
    el("recall").hidden=!reversible;
    progress("已发出。请在另一台打开接续页，点「在这台继续」。");
  }else{
    await accept(pair,link,plan,progress);
    unguard();clearReceipt();
    progress("已经接好，可以回去聊天了。");
  }
}
let offer;
function resetTake(){
  offer=null;el("take").hidden=el("exitHelp").hidden=true;
}
async function check(action="peek"){
  const previously=offer;
  resetTake();
  preview=null;el("go").hidden=true;el("recall").hidden=true;el("warn").textContent="";details();
  el("more").open=false;
  progress("正在检查…");
  pair=await readState();
  if(!pair)throw new Error("请重新打开接续页。");
  link=await channel(pair.secret);
  const s=await inspect(pair,link);
  if(action==="take" && (!s.snapshot || s.rev!==previously?.rev))throw Error("另一台刚更新了进度，请刷新后核对保存时间。");
  if(s.snapshot && action!=="take"){
    localStorage.setItem(parked,"1");offer=s;
    progress("另一台保存于 "+stamp(s.head.at));
    details(s.head.omitted,s.head.reasons);
    el("exitHelp").hidden=false;el("take").hidden=false;return;
  }
  if(s.mode==="wait"){
    localStorage.setItem(parked,"1");
    el("recall").hidden=!(s.head.stage==="offer" && pair.undo?.id===s.head.id);
    progress(s.head.stage==="offer"?"已发出。请在另一台打开接续页，点「在这台继续」。":
      s.head.stage==="receiving"?"另一台正在接收，请在那台完成接收。":"请在使用中的手机点「允许另一台接续」，完成后再回来刷新。");
    return;
  }
  if(s.mode==="send"){
    localStorage.removeItem(parked);
    if(action!=="send" || (pair.seq && (enabled() || manualSaved() || s.head?.snap))){
      progress("进度已在本机，可以返回 Float。");return;
    }
  }else localStorage.setItem(parked,"1");
  preview=await prepare(pair,link,progress,s);
  const send=preview.mode==="send";
  if(send){
    progress("将加密发送 "+preview.changes.length+" 条记录到本站 Netlify。请先等回复生成完成，并关闭其他 Float 窗口。");
    details(preview.missing+preview.skipped,preview.reasons);
    el("warn").textContent=preview.deletions?"另一台会保留本机缺少的 "+preview.deletions+" 条旧记录。":"";
  }else{
    progress("另一台已交接 · "+stamp(s.head.at)+(preview.writes.length?"\n将写入 "+preview.writes.length+" 条记录。":"\n记录无需更新，确认后就能在本机聊。"));
    el("warn").textContent=preview.conflicts.length?"有 "+preview.conflicts.length+" 条差异，双方各自保留。\n"+summary(preview.conflicts):"";
    details(s.head.omitted,s.head.reasons);
  }
  el("go").textContent=send?"确认交接，本机变只读":preview.conflicts.length?"保留双方差异，在这台继续":"在这台继续";
  el("go").hidden=false;
  if(action==="take" && !preview.conflicts.length && !document.hidden)await transfer();
}
act("saveNow",async()=>{
  if(!capable()||waiting()||!pair?.seq)return;
  const auto=enabled();
  if(!auto && !manualSaved() && !await ask("将聊天、剧情、记忆、部分插件和新媒体加密保存到本站 Netlify。本机仍直开，另一台要等你单独允许才能接续。","仅保存这一次"))return;
  if(!auto){
    // Fence a legacy or already published offer before permitting offline entry.
    if(localStorage.getItem(guard)){
      if(!manualSaved())throw Error("请先核对换机状态。");
      await pause();
      if(waiting() || localStorage.getItem(guard))return;
    }
    localStorage.setItem(manual,"1");
    localStorage.setItem("float.link.manualHint.v5","1");
  }
  // No scan, upload or reload-time progress overlay on a direct save.
  // Pass a short-lived request only to this tab, never data or credentials.
  localStorage.setItem("float.link.error.v3","1");
  localStorage.setItem("float.link.note.v4","这次存档尚未确认。若已离开 Float，请重新存档。");
  sessionStorage.setItem("float.link.once.v1",JSON.stringify({auto,at:Date.now(),seq:pair.seq,device:pair.device}));
  home();
});
// The live lock excludes other Float tabs while the worker compares every
// transferable record. Nothing is offered until the held receipt is verified.
async function refreshForHandoff(){
  const worker=new Worker("/float-idle.mjs?v=66",{type:"module"});
  let timer;
  try{
    const pending=Object.keys(localStorage).filter(k=>k.startsWith("ai_phone_"));
    return await new Promise((resolve,reject)=>{
      worker.onmessage=e=>{
        if(e.data.progress){progress(e.data.progress);return;}
        resolve(e.data);
      };
      worker.onerror=()=>reject(Error("核对中断，请再试一次。"));
      timer=window.setTimeout(()=>reject(Error("核对超时，请检查网络后重试。")),300000);
      worker.postMessage({manual:true,direct:true,refresh:true,pending,seq:pair.seq,device:pair.device});
    });
  }finally{clearTimeout(timer);worker.terminate();}
}
act("allow",async()=>{
  const direct=()=>pair?.seq && !waiting() && !enabled() && !localStorage.getItem(guard);
  if(!capable() || !direct())return;
  if(!manualSaved() && !await ask("将聊天、剧情、记忆、部分插件和新媒体加密保存到本站 Netlify，确认成功后允许另一台接续。本机将恢复联网核对。","存档并允许接续"))return;
  localStorage.setItem(manual,"1");
  progress("正在核对本机进度，有变化会自动补存。完成前请留在这里。");
  // Returning while still checking can only leave a private checkpoint.
  el("back").disabled=false;
  el("back").textContent="取消换机，返回 Float";
  let cancelled=false;
  el("back").onclick=()=>{cancelled=true;home();};
  try{
    await navigator.locks.request("ai-phone-cloud-backup-v1",{ifAvailable:true},async lock=>{
      if(!lock)throw Error("其他备份正在运行，请稍后再试。");
      if(cancelled || !direct())return;
      const result=await refreshForHandoff();
      if(cancelled || !direct())return;
      if(result.away){
        localStorage.setItem(parked,"1");progress("另一台已接手，请刷新进度。");return;
      }
      if(!Number.isFinite(result.at) || result.at<=0 || result.failed || result.retry)
        throw Error(result.reason || "存档未确认，请稍后再试。");
      const current=await readState();
      if(cancelled || !direct())return;
      if(!current || current.device!==pair.device || current.seq!==pair.seq)throw Error("本机状态有变化，请刷新进度。");
      pair=current;
      localStorage.setItem("float.link.omit.v3",String(result.omitted||0));
      localStorage.setItem("float.link.counts.v4",JSON.stringify(result.reasons||{}));
      localStorage.setItem("float.link.at.v3",String(result.at));
      for(const key of [changed,"float.link.note.v4","float.link.error.v3"])localStorage.removeItem(key);
      progress("进度已核对，正在允许另一台接续…");
      if(!await allowHandoff(pair,link,result.at,()=>{
        if(cancelled || !direct() || document.hidden)throw Error("换机已中断，请回到本页重试。");
        el("back").disabled=true;
        localStorage.setItem(guard,"1");
      })){
        localStorage.setItem(parked,"1");progress("另一台已接手，请刷新进度。");return;
      }
      progress((result.reused?"进度没有变化，已沿用上次存档。":"最新进度已存档。")+"已允许接续，请退出本机 Float，再到另一台点「在这台继续」。");
    });
  }catch(e){
    // A lost publish response must keep the ownership guard armed.
    if(!direct())throw e;
    if(cancelled)return;
    localStorage.setItem("float.link.error.v3","1");
    localStorage.setItem("float.link.note.v4","未允许接续，仍可本机直开。"+(e.name==="Error"?e.message:"请检查网络后重试。"));
    progress("请重新点「允许另一台接续」。");
  }finally{el("back").onclick=home;}
});

act("check",async()=>{
  if(localStorage.getItem(guard) && !manualSaved() && !enabled() && !waiting())return withdraw();
  return check(!pair?.seq && !waiting()?"send":"peek");
});
act("direct",()=>check("send"));
act("go",()=>transfer());
act("take",async()=>{
  if(offer && await ask("请先退出另一台的 Float。\n将从 "+stamp(offer.head.at)+" 的进度继续。","已退出，在这台继续"))await check("take");
});
act("recall",async()=>{
  pair=await readState();await recall(pair,link);
  el("recall").hidden=true;progress("已取消交接，可以返回 Float。");
});
function resume(){
  if(!pair?.seq || busy || preview || offer || document.hidden || el("config").open || el("question").open)return;
  if(waiting() || enabled() || localStorage.getItem(guard)==="1")run(async()=>{
    await check("peek");
    if(!waiting())progress("");
  });
}
document.addEventListener("visibilitychange",resume);
window.addEventListener("online",resume);
window.addEventListener("pageshow",e=>{if(e.persisted)resume();});
run(async()=>{
  pair=await readState();await show();
  sessionStorage.removeItem("float.link.once.v1");
  localStorage.removeItem("float.link.auto.v2");sessionStorage.removeItem("float.link.leave.v2");
  if(!pair)return;

  if(waiting()){
    progress("正在等待另一台的进度。");
    if(!document.hidden)await check("peek");
  }else if(localStorage.getItem(guard) && !manualSaved() && !enabled()){
    await withdraw();
  }
  // Local controls should not wait behind a network read. Every save,
  // pause, withdrawal and return to a guarded phone checks ownership.
});
