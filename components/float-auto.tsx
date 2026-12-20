"use client";
import { useEffect, useRef, useState } from "react";
import { isChatHandoffBusy } from "./chat/chat-room";
import { isStoryHandoffBusy } from "./story/story-app-base";
import { isFollowUpHandoffBusy } from "@/lib/follow-up-service";
import { kvGet, kvKeysWithPrefix } from "@/lib/kv-db";

function enabled() {
  try { return localStorage.getItem("float.link.save.v3") === "1" && localStorage.getItem("float.link.parked.v1") !== "1"; }
  catch { return false; }
}
function blockedBy(leaving=false):string {
  if(!navigator.onLine)return "等待联网后保存。";
  if((!leaving && document.hidden) || document.querySelector("[data-progress-check]"))return "等待回到 Float 后保存。";
  if(!leaving && document.activeElement?.matches('input,textarea,select,[contenteditable],iframe'))return "输入框仍打开，收起键盘回到桌面后再保存。";
  if([...document.querySelectorAll('[role="dialog"],[data-ui="modal"],.incoming-call-bar,[data-state="generating"]')].some(e=>e.getClientRects().length))
    return "正在等待弹窗关闭、通话或生成结束。";
  if([...document.querySelectorAll<HTMLMediaElement>("audio,video")].some(m=>!m.paused && !m.ended && !(m.muted && m.loop)))
    return "正在播放声音或视频，暂停后再保存。";
  if(isChatHandoffBusy() || isStoryHandoffBusy() || isFollowUpHandoffBusy() || kvKeysWithPrefix("chat-generating:").some(key=>{
    try{return Date.now()-Number(JSON.parse(kvGet(key)||"{}").startedAt)<300000;}catch{return false;}
  }))return "正在等待聊天、剧情或后台回复完成。";
  return "";
}
function note(value:string){
  try{
    if(!value)localStorage.removeItem("float.link.note.v4");
    else if(localStorage.getItem("float.link.note.v4")!==value)localStorage.setItem("float.link.note.v4",value);
  }catch{}
}

// Debounce in the foreground. No database work, network calls or React renders per keystroke.
export function FloatAuto({app,eligible,blocked}:{app:string|null;eligible:boolean;blocked:boolean}){
  const [notice,setNotice]=useState("");
  const active=useRef({app,eligible,blocked});
  useEffect(()=>{
    active.current={app,eligible,blocked};
    document.dispatchEvent(new Event("float-view-change"));
  },[app,eligible,blocked]);
  useEffect(()=>{
    if(!enabled() || !navigator.locks?.request)return;
    let resolve!:()=>void;
    const live=new Promise<void>(r=>{resolve=r;});
    void navigator.locks.request("float-live-v2",{mode:"shared"},()=>live).catch(()=>{});
    let timer=0,deadline=0,toast=0,last=0,dirty=true,disposed=false,running=false;
    let job:Worker|undefined;
    function schedule(ms=12000){
      clearTimeout(timer);
      if(!disposed && !document.hidden && dirty)timer=window.setTimeout(()=>void start(false),ms);
    }
    function changed(){
      if(!dirty){dirty=true;job?.postMessage({cancel:true});}
      schedule();
    }
    function visible(){
      if(document.hidden){clearTimeout(timer);void start(true);}
      else schedule();
    }
    function message(value:string){
      if(!document.hidden && !active.current.app){
        setNotice(value);clearTimeout(toast);toast=window.setTimeout(()=>setNotice(""),4800);
      }
    }
    async function start(leaving:boolean){
      const {blocked,app,eligible}=active.current;
      if(running || !dirty || disposed || !enabled())return;
      const reason=blocked?"等待通话、桌面编辑或插件任务结束。":(app && !eligible && !leaving)?"回到 Float 桌面后再保存。":blockedBy(leaving);
      if(reason){note(reason);schedule();return;}
      if(!leaving && Date.now()-last<45000){schedule(45000-(Date.now()-last));return;}
      running=true;
      let reasonIfFailed="自动保存未确认，请点「立即保存进度」核对。";
      try{
        await navigator.locks.request("ai-phone-cloud-backup-v1",{ifAvailable:true},async lock=>{
          if(disposed)return;
          if(!lock){note("正在等待云备份或恢复完成。");return;}
          const tabs=(await navigator.locks.query?.())?.held?.filter(l=>l.name==="float-live-v2");
          if(disposed || !enabled())return;
          if(tabs && tabs.length>1){note("本机有多个 Float 窗口，请只留一个。");return;}
          if(active.current.blocked || blockedBy(leaving))return;
          note("上次尝试保存时还未完成。请留在桌面稍候，或点「立即保存进度」。");
          const pending=Object.keys(localStorage).filter(k=>k.startsWith("ai_phone_"));
          dirty=false;
          const w=new Worker("/float-idle.mjs?v=41",{type:"module"});job=w;
          type Result={away?:boolean;failed?:boolean;reason?:string;retry?:boolean;at?:number;omitted?:number;reasons?:Record<string,number>};
          const result=await new Promise<Result>(done=>{
            w.onmessage=e=>done(e.data);
            w.onerror=()=>done({failed:true});
            deadline=window.setTimeout(()=>done({failed:true}),120000);
            w.postMessage({pending});
          });
          if(disposed)return;
          if(result.away){localStorage.setItem("float.link.parked.v1","1");location.replace("/?review=local");return;}
          if(result.retry){dirty=true;note('有新操作或其他任务，空闲后再试。');return;}
          if(result.reason)reasonIfFailed=result.reason;
          if(!result.at || result.failed)throw Error("save");
          last=Date.now();note("");
          localStorage.setItem("float.link.at.v3",String(result.at));
          localStorage.setItem("float.link.omit.v3",String(result.omitted||0));
          localStorage.setItem("float.link.counts.v4",JSON.stringify(result.reasons||{}));
          localStorage.removeItem("float.link.error.v3");
          if(!dirty)message("已保存接续进度"+(result.omitted?" · 部分内容跳过":""));
        });
      }catch{
        dirty=true;last=Date.now();note(reasonIfFailed);
        try{localStorage.setItem("float.link.error.v3","1");}catch{}
        message("本次保存未确认，联网后重试");
      }finally{
        clearTimeout(deadline);job?.terminate();job=undefined;running=false;schedule();
      }
    }
    const events=["input","keydown","pointerdown","wheel","float-view-change"];
    events.forEach(e=>document.addEventListener(e,changed,true));
    document.addEventListener("visibilitychange",visible);
    window.addEventListener("online",changed);
    schedule();
    return ()=>{
      disposed=true;resolve();clearTimeout(timer);clearTimeout(toast);job?.terminate();clearTimeout(deadline);
      events.forEach(e=>document.removeEventListener(e,changed,true));
      document.removeEventListener("visibilitychange",visible);
      window.removeEventListener("online",changed);
    };
  },[]);
  if(!notice || app || blocked)return null;
  return <div role="status" style={{position:"fixed",pointerEvents:"none",top:"calc(env(safe-area-inset-top) + 36px)",left:"50%",transform:"translateX(-50%)",zIndex:9999,background:"#285459",color:"white",padding:"10px 16px",borderRadius:25,fontSize:14,whiteSpace:"nowrap"}}>{notice}</div>;
}
