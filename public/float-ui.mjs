import {createPair,channel,prepare,handoff,accept,parked,inspect} from "./float-engine.mjs";
import {readState,save} from "./float-db.mjs";

const el=id=>document.getElementById(id);
let pair,link,preview;
const progress=text=>{el("status").textContent=text;};
const home=()=>location.replace("/");
function exitState(){
  const waiting=localStorage.getItem(parked)==="1";
  el("escape").hidden=!waiting;
  el("back").hidden=waiting;
}
function lockUI(busy){
  for(const b of document.querySelectorAll("button"))b.disabled=busy;
}
async function run(fn){
  el("error").textContent="";lockUI(true);
  try{await fn();}
  catch(e){
    progress("");el("go").hidden=true;
    el("error").textContent=e.name==="OperationError"?"加密包验证失败，保留原数据。":
      e instanceof TypeError||e.name==="TimeoutError"?"连接未完成，联网后请重新检查进度。":
      e.name==="QuotaExceededError"?"空间不足。请保留原机和备份，腾出空间后重新检查。":
      e.name==="Error"?e.message:"本次操作中断，请重新检查进度。";
  }finally{lockUI(false);exitState();}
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
el("local").onclick=()=>{localStorage.removeItem(parked);home();};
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
act("check",async()=>{
  el("go").hidden=true;el("warn").textContent="";
  progress("正在检查…");preview=await prepare(pair,link,progress);
  if(preview.mode==="wait"){
    localStorage.setItem(parked,"1");
    progress("已交给另一台。等它把新进度交回来，再点检查进度。");return;
  }
  const send=preview.mode==="send";
  if(send){
    localStorage.removeItem(parked);
    progress("待发送 "+preview.changes.length+" 条记录。"+(pair.seq?"":"首次会发送支持的完整文字记录。")+"\n包含聊天、剧情、记忆和部分插件数据。");
    el("warn").textContent="旧媒体沿用原备份 "+preview.old+" 项，缺失或过大 "+preview.missing+" 项，过滤 "+preview.skipped+" 项。"+(preview.deletions?"本机缺少 "+preview.deletions+" 条旧记录，另一台将保留原件。":"");
  }else{
    progress("新增 "+preview.writes.filter(w=>w.before===undefined).length+" 条，更新 "+preview.writes.filter(w=>w.before!==undefined).length+" 条。");
    el("warn").textContent=preview.conflicts.length?"有 "+preview.conflicts.length+" 条差异会跳过，两边各自保留。":"未发现需要跳过的冲突。";
  }
  el("go").textContent=send?"加密发送到本站，交给另一台":"确认接收，保留冲突项";
  el("go").hidden=false;
});
act("go",async()=>{
  el("go").hidden=true;
  if(preview.mode==="send"){
    await handoff(pair,link,preview,progress);
    progress("已发出。请在另一台点检查进度并接收。这台留在此页或关闭即可。");
  }else{
    await accept(pair,link,preview,progress);
    progress("已接收。点返回 Float 继续。");
  }
  preview=null;
});
run(async()=>{pair=await readState();await show();if(pair&&localStorage.getItem(parked)==="1")progress("请先检查另一台的进度。");});
