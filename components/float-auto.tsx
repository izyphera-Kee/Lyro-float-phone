"use client";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import Dexie from "dexie";
import { isChatHandoffBusy } from "./chat/chat-room";
import { isStoryHandoffBusy } from "./story/story-app-base";
import { isFollowUpHandoffBusy } from "@/lib/follow-up-service";
import { kvGet, kvKeysWithPrefix } from "@/lib/kv-db";

function enabled() {
  try { return localStorage.getItem("float.link.save.v3") === "1" && localStorage.getItem("float.link.parked.v1") !== "1"; }
  catch { return false; }
}
function replyBusy(){
  return isChatHandoffBusy() || isStoryHandoffBusy() || isFollowUpHandoffBusy() || kvKeysWithPrefix("chat-generating:").some(key=>{
    try{return Date.now()-Number(JSON.parse(kvGet(key)||"{}").startedAt)<300000;}catch{return false;}
  });
}
function blockedBy(leaving=false, idleComposer=false):string {
  if(!navigator.onLine)return "等待联网后保存。";
  if((!leaving && document.hidden) || document.querySelector("[data-progress-check]"))return "等待回到 Float 后保存。";
  if(!leaving && !idleComposer && document.activeElement?.matches('input,textarea,select,[contenteditable],iframe'))return "输入框仍打开，收起键盘回到桌面后再保存。";
  if([...document.querySelectorAll('[role="dialog"],[data-ui="modal"],.incoming-call-bar,[data-state="generating"]')].some(e=>e.getClientRects().length))
    return "正在等待弹窗关闭、通话或生成结束。";
  if([...document.querySelectorAll<HTMLMediaElement>("audio,video")].some(m=>!m.paused && !m.ended && !(m.muted && m.loop)))
    return "正在播放声音或视频，暂停后再保存。";
  if(replyBusy())return "正在等待聊天、剧情或后台回复完成。";
  return "";
}
function note(value:string){
  try{
    if(!value)localStorage.removeItem("float.link.note.v4");
    else if(localStorage.getItem("float.link.note.v4")!==value)localStorage.setItem("float.link.note.v4",value);
  }catch{}
}

// A hint only. No keystrokes, record contents, or database scans are needed.
// The handoff page checks the actual data even when this hint was never set.
const changedKey="float.link.changed.v1";
function manualBadge():Badge{
  const at=Number(localStorage.getItem("float.link.at.v3"));
  const direct=localStorage.getItem("float.link.guard.v3")!=="1";
  const failed=localStorage.getItem("float.link.error.v3")==="1";
  const dirty=localStorage.getItem(changedKey);
  const state=failed?"存档未确认":dirty==="during"?"新进度待核对":dirty?"有新进度未存档":"手动存档";
  return {text:(direct?"本机直开":"本机可聊")+" · "+state+(at>0 && Number.isFinite(at)?" · 上次 "+receiptTime(at):""),
    color:failed || dirty?"#995400":"#376269"};
}
function watchMessages(running:{current:boolean},display:(badge:Badge)=>void){
  function committed(parts:object){
    if(!Object.keys(parts).some(part=>/^idb:\/\/AiPhone(Chat|Story)DB\/messages\//.test(part)))return;
    try{
      const next=running.current?"during":"after";
      if(localStorage.getItem(changedKey)===next)return;
      localStorage.setItem(changedKey,next);
      if(!running.current)display(manualBadge());
    }catch{}
  }
  Dexie.on("storagemutated",committed);
  return ()=>Dexie.on("storagemutated").unsubscribe(committed);
}

// Never render raw storage contents or treat an unacknowledged upload as saved.
function issueLabel(reason:string|null){
  switch(reason){
    case "本机空间不足。":return "本机空间不足";
    case "连接或保存中断，请检查网络。":return "连接中断";
    case "本机还有记录没有写完。":return "本机写入中";
    case "变化太多，请保留原机并使用常规备份。":return "变化过大，请另存完整备份";
    case "本机有模块尚未初始化。":return "本机模块未就绪";
    case "正在等待云备份或恢复完成。":return "其他备份进行中";
    case "本机有多个 Float 窗口，请只留一个。":return "请只留一个 Float 窗口";
    default:return "保存未确认";
  }
}
type Badge = { text:string; color:string; retry?:boolean; busy?:boolean };
function receiptTime(at:number){
  const date=new Date(at);
  const two=(n:number)=>String(n).padStart(2,"0");
  const day=date.toDateString()===new Date().toDateString()?"":(date.getMonth()+1)+"/"+date.getDate()+" ";
  return day+two(date.getHours())+":"+two(date.getMinutes());
}

// Consume the handoff page's one-shot request only after Float is mounted.
// A normal direct launch installs no worker, input listener or save timer.
function manualSave(display:(badge:Badge)=>void, running:{current:boolean}){
  const key="float.link.once.v1";
  let request:{at:number;auto:boolean;seq:number;device:string};
  try{
    const value=sessionStorage.getItem(key);
    if(!value)return;
    request=JSON.parse(value);
  }catch{return;}
  let disposed=false, deadline=0, worker:Worker|undefined, cancel:(()=>void)|undefined;
  async function run(){
    if(disposed)return;
    sessionStorage.removeItem(key);
    const valid=()=>request?.auto===enabled() && !localStorage.getItem("float.link.parked.v1") &&
      (request.auto || (localStorage.getItem("float.link.manual.v6")==="1" && !localStorage.getItem("float.link.guard.v3")));
    if(!valid() || !Number.isFinite(request.at) || Math.abs(Date.now()-request.at)>120000)return;
    running.current=true;
    const prefix=request.auto?"本机可聊":"本机直开";
    display({text:prefix+" · 正在存档，可以聊天",color:"#175ea1",busy:true});
    let reason="手动存档未确认，请重新存档。";
    try{
      await navigator.locks.request("ai-phone-cloud-backup-v1",{ifAvailable:true},async lock=>{
        if(!lock){reason="正在等待云备份或恢复完成。";throw Error("busy");}
        const tabs=(await navigator.locks.query?.())?.held?.filter(l=>l.name==="float-live-v2");
        if(disposed || !valid())return;
        if(tabs && tabs.length>1){reason="本机有多个 Float 窗口，请只留一个。";throw Error("tabs");}
        const pending=Object.keys(localStorage).filter(k=>k.startsWith("ai_phone_"));
        localStorage.removeItem(changedKey);
        const w=new Worker("/float-idle.mjs?v=66",{type:"module"});
        worker=w;
        type Result={away?:boolean;reason?:string;at?:number;omitted?:number;reasons?:Record<string,number>};
        const result=await new Promise<Result>(done=>{
          cancel=()=>done({});
          w.onmessage=e=>done(e.data);
          w.onerror=()=>done({});
          deadline=window.setTimeout(()=>done({}),300000);
          w.postMessage({pending,manual:true,direct:!request.auto,device:request.device,seq:request.seq});
        });
        if(disposed || !valid())return;
        if(result.away){
          localStorage.setItem("float.link.parked.v1","1");
          if(window.dispatchEvent(new Event("float-owner-away",{cancelable:true})))location.replace("/?review=local");
          return;
        }
        if(result.reason)reason=result.reason;
        if(!result.at || !Number.isFinite(result.at) || result.at<=0)throw Error("receipt");
        localStorage.setItem("float.link.omit.v3",String(result.omitted||0));
        localStorage.setItem("float.link.counts.v4",JSON.stringify(result.reasons||{}));
        localStorage.setItem("float.link.at.v3",String(result.at));
        note("");localStorage.removeItem("float.link.error.v3");
        const pendingCheck=!request.auto && !!localStorage.getItem(changedKey);
        display({text:prefix+" · 已存档 "+receiptTime(result.at)+(pendingCheck?" · 新进度待核对":""),color:pendingCheck?"#995400":"#16654c"});
      });
    }catch{
      if(!disposed){
        note(reason);
        display({text:prefix+" · "+issueLabel(reason)+" · 查看详情",color:"#995400"});
      }
    }finally{
      running.current=false;
      worker?.terminate();clearTimeout(deadline);
    }
  }
  // React's development remount must not consume the ticket twice.
  void Promise.resolve().then(run);
  return ()=>{disposed=true;cancel?.();worker?.terminate();clearTimeout(deadline);};
}

// Debounce in the foreground. No database work, network calls or React renders per keystroke.
export function FloatAuto({app,eligible,blocked}:{app:string|null;eligible:boolean;blocked:boolean}){
  const [badge,setBadge]=useState<Badge|null>(null);
  const retry=useRef<(()=>void)|null>(null);
  const manualBusy=useRef(false);
  const active=useRef({app,eligible,blocked});
  useEffect(()=>{
    active.current={app,eligible,blocked};
    document.dispatchEvent(new Event("float-view-change"));
  },[app,eligible,blocked]);
  useEffect(()=>{
    // An open manual session also excludes another tab saving a stale copy.
    // Automatic scheduling is skipped entirely when disabled.
    function holdSession(){
      let release!:()=>void;
      const live=new Promise<void>(r=>{release=r;});
      void navigator.locks.request("float-live-v2",{mode:"shared"},()=>live).catch(()=>{});
      return release;
    }
    if(!enabled()){
      try{
        if(localStorage.getItem("float.link.manualHint.v5")==="1" && !localStorage.getItem("float.link.parked.v1")){
            setBadge(manualBadge());
            const release=typeof navigator.locks?.request==="function"?holdSession():undefined;
            const stop=watchMessages(manualBusy,setBadge);
            return ()=>{stop();release?.();};
          }
      }catch{}
      return;
    }
    if(!navigator.locks?.request){
      setBadge({text:"本机可聊 · 自动保存不可用",color:"#995400"});
      return;
    }
    const resolve=holdSession();
    let timer=0,deadline=0,last=0,dirty=true,disposed=false,running=false;
    let job:Worker|undefined;
    let settleJob:(()=>void)|undefined;
    // One early retry for an interrupted save. Never retry continuously on
    // visibility changes. Keep the normal cooldown after a second failure.
    let earlyUsed=false, recover=false;
    const recoverable=(reason:string|null)=>reason!=="本机空间不足。" && reason!=="变化太多，请保留原机并使用常规备份。";
    try{ recover=localStorage.getItem("float.link.error.v3")==="1" && recoverable(localStorage.getItem("float.link.note.v4")); }catch{}
    // Display only confirmed receipt metadata, never the pairing code or message content.
    let saving=false, pendingView=false;
    function refresh(){
      if(disposed || manualBusy.current || active.current.app || active.current.blocked || document.hidden)return;
      if(!enabled()){setBadge(null);return;}
      const at=Number(localStorage.getItem("float.link.at.v3"));
      const failed=localStorage.getItem("float.link.error.v3")==="1";
      const interrupted=localStorage.getItem("float.link.note.v4");
      // Skipped items describe the transfer, not chat availability. Keep them on the handoff page.
      let next:Badge;
      if(!navigator.onLine)next={text:"已离线 · 等联网后保存",color:"#915500"};
      else if(saving)next={text:"本机可聊 · 正在保存",color:"#175ea1"};
      else if(failed){
        const prior=at>0 && Number.isFinite(at)?"上次已存 "+receiptTime(at):"尚无已确认保存";
        next={text:prior+" · "+issueLabel(interrupted)+(recover?" · 待重试":" · 点此重试"),color:"#995400",retry:true};
      }
      else if(!at || at<0 || !Number.isFinite(at))
        next={text:"本机可聊 · 等待自动保存",color:"#376269"};
      else if(pendingView || interrupted || dirty)next={text:"本机可聊 · 待保存 · 上次 "+receiptTime(at),color:"#376269"};
      else next={text:"本机可聊 · 已保存 "+receiptTime(at),color:"#16654c"};
      setBadge(old=>old?.text===next.text?old:next);
    }
    let composing=false, lastEdit=0;
    function schedule(ms=12000){
      clearTimeout(timer);
      if(!disposed && !document.hidden && dirty)timer=window.setTimeout(()=>{timer=0;void start(false);},ms);
    }
    function changed(event:Event){
      // Don't render in response to typing or tapping. Publish when returning to the desktop.
      if(event.type==="float-view-change"){
        pendingView=true;
        refresh();
      }
      if(!dirty){dirty=true;job?.postMessage({cancel:true});}
      // Use the trailing edge of the last edit, even if the keyboard stays open.
      if(event.type==="compositionstart")composing=true;
      if(event.type==="compositionend" || event.type==="focusout" || event.type==="float-view-change")composing=false;
      if(event.target instanceof HTMLTextAreaElement && (event.type==="input" || event.type==="keydown")){
        lastEdit=Date.now();
        if(timer)return;
      }
      schedule();
    }
    function ownerReady(){
      refresh();
      if(recover && !running && !document.hidden && !disposed && dirty)schedule(2000);
    }
    function visible(){
      if(document.hidden){clearTimeout(timer);timer=0;void start(true);}
      else {refresh();schedule();}
    }
    function online(){refresh();changed(new Event("online"));}
    retry.current=()=>{
      if(running || disposed || active.current.app || active.current.blocked)return;
      dirty=true;last=0;clearTimeout(timer);timer=0;
      void start(false);
    };
    async function start(leaving:boolean){
      const {blocked,app,eligible}=active.current;
      if(running || !dirty || disposed || !enabled())return;
      if(manualBusy.current){schedule();return;}
      if(!leaving && Date.now()-lastEdit<12000){schedule(12000-(Date.now()-lastEdit));return;}
      const idleComposer=()=>!composing && (app==="chat" || app==="story") &&
        !!document.activeElement?.matches(".chat-input-bar textarea.chat-input-textarea,.story-composer textarea");
      const reason=blocked?"等待通话、桌面编辑或插件任务结束。":(app && !eligible && !leaving)?"回到 Float 桌面后再保存。":blockedBy(leaving,idleComposer());
      if(reason){note(reason);refresh();schedule();return;}
      if(!leaving && !recover && Date.now()-last<45000){schedule(45000-(Date.now()-last));return;}
      running=true;
      let reasonIfFailed="自动保存未确认，请手动存档核对。";
      try{
        await navigator.locks.request("ai-phone-cloud-backup-v1",{ifAvailable:true},async lock=>{
          if(disposed)return;
          if(!lock){note("正在等待云备份或恢复完成。");return;}
          const tabs=(await navigator.locks.query?.())?.held?.filter(l=>l.name==="float-live-v2");
          if(disposed || !enabled())return;
          if(tabs && tabs.length>1){note("本机有多个 Float 窗口，请只留一个。");return;}
          // A lock requested while hiding can arrive after the page resumed.
          // Re-evaluate under foreground rules instead of starting a stale job.
          if(leaving !== document.hidden || active.current.app!==app || active.current.blocked || (!leaving && Date.now()-lastEdit<12000) || blockedBy(leaving,idleComposer()))return;
          note("上次尝试保存时还未完成。请留在桌面稍候，或重新手动存档。");
          const pending=Object.keys(localStorage).filter(k=>k.startsWith("ai_phone_"));
          if(recover){earlyUsed=true;recover=false;}
          dirty=false;saving=true;refresh();
          const w=new Worker("/float-idle.mjs?v=66",{type:"module"});job=w;
          type Result={away?:boolean;failed?:boolean;reason?:string;retry?:boolean; busy?:boolean;at?:number;omitted?:number;reasons?:Record<string,number>};
          const result=await new Promise<Result>(done=>{
            settleJob=()=>done({retry:true});
            w.onmessage=e=>done(e.data);
            w.onerror=()=>done({failed:true});
            deadline=window.setTimeout(()=>done({failed:true}),120000);
            w.postMessage({pending});
          });
          if(disposed)return;
          if(result.away){
            localStorage.setItem("float.link.parked.v1","1");
            if(window.dispatchEvent(new Event("float-owner-away",{cancelable:true})))location.replace("/?review=local");
            return;
          }
          if(result.retry){dirty=true;note('有新操作或其他任务，空闲后再试。');return;}
          if(result.reason)reasonIfFailed=result.reason;
          if(!result.at || !Number.isFinite(result.at) || result.at<=0 || result.failed)throw Error("save");
          last=Date.now();note("");
          localStorage.setItem("float.link.at.v3",String(result.at));
          localStorage.setItem("float.link.omit.v3",String(result.omitted||0));
          localStorage.setItem("float.link.counts.v4",JSON.stringify(result.reasons||{}));
          localStorage.removeItem("float.link.error.v3");
          localStorage.removeItem(changedKey);
          earlyUsed=false;recover=false;pendingView=dirty;
        });
      }catch{
        if(disposed)return;
        dirty=true;last=Date.now();note(reasonIfFailed);
        recover=!earlyUsed && recoverable(reasonIfFailed);
        try{localStorage.setItem("float.link.error.v3","1");}catch{}

      }finally{
        clearTimeout(deadline);settleJob=undefined;job?.terminate();job=undefined;running=false;saving=false;refresh();
        schedule(recover?3000:12000);
      }
    }
    const events=["compositionstart","compositionend","input","keydown","focusin","focusout","pointerdown","wheel","float-view-change"];
    events.forEach(e=>document.addEventListener(e,changed,true));
    document.addEventListener("float-owner-ready",ownerReady);
    document.addEventListener("visibilitychange",visible);
    window.addEventListener("online",online);
    window.addEventListener("offline",refresh);
    refresh();
    schedule(recover?3000:12000);
    return ()=>{
      disposed=true;resolve();clearTimeout(timer);retry.current=null;settleJob?.();job?.terminate();clearTimeout(deadline);
      events.forEach(e=>document.removeEventListener(e,changed,true));
      document.removeEventListener("float-owner-ready",ownerReady);
      document.removeEventListener("visibilitychange",visible);
      window.removeEventListener("online",online);
      window.removeEventListener("offline",refresh);
    };
  },[]);
  useEffect(()=>manualSave(setBadge,manualBusy),[]);
  useEffect(()=>{
    // Both the settings row and badge navigate out of the live application.
    function checkLeave(event:Event){
      if(manualBusy.current || replyBusy())event.preventDefault();
    }
    window.addEventListener("float-before-handoff",checkLeave);
    return ()=>window.removeEventListener("float-before-handoff",checkLeave);
  },[]);
  if(!badge || app || blocked)return null;
  const content=<>
    <i aria-hidden style={{flex:"none",width:7,height:7,borderRadius:"50%",background:"currentColor"}}/>
    {badge.text}
  </>;
  const style:CSSProperties={
    display:"inline-flex",alignItems:"center",justifyContent:"center",gap:7,
    color:badge.color,background:"rgba(255,255,251,0.96)",border:"1px solid rgba(36,75,70,0.12)",
    boxShadow:"0 2px 10px #17383714",padding:"5px 12px",borderRadius:24,font:"600 12px/1.4 system-ui, sans-serif",
    fontVariantNumeric:"tabular-nums",maxWidth:"100%",overflowWrap:"anywhere"
  };
  return <div role="status" aria-atomic="true" data-float-status=""
    style={{position:"fixed",pointerEvents:"none",top:"max(34px, calc(env(safe-area-inset-top, 0px) + 6px))",
      left:"50%",transform:"translateX(-50%)",zIndex:40,width:"max-content",maxWidth:"calc(100vw - 20px)",textAlign:"center"}}>
    {badge.retry
      ? <button type="button" style={{...style,pointerEvents:"auto",minHeight:44}} onClick={()=>retry.current?.()}>{content}</button>
      : <button type="button" disabled={badge.busy} aria-label={badge.busy?badge.text:badge.text+"，打开保存与换机"}
          style={{...style,pointerEvents:"auto",minHeight:36,cursor:"pointer"}}
          onClick={()=>{
            if(document.querySelector("[data-progress-check]") || active.current.app || active.current.blocked)return;
            if(!window.dispatchEvent(new Event("float-before-handoff",{cancelable:true}))){
              setBadge({text:"请等存档或回复完成后再点这里",color:"#995400"});return;
            }
            location.replace("/float-link.html");
          }}>{content}</button>}
  </div>;
}
