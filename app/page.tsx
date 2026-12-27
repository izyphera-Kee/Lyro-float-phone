"use client";

import { memo, useEffect, useRef, useState } from "react";
import { FloatReview } from "./float-review";
import { MainApp } from "@/components/main-app";

const LiveApp = memo(MainApp);
const link = () => location.replace("/float-link.html");
type Check = "checking" | "retrying" | "failed" | "link" | null;

// Keep local input native while the read-only worker checks the paired phone.
// Retained chat rooms and story composers are keyed by session. Never move
// a pending send to a replacement control, another room or another draft.
const fields = ".chat-input-bar textarea.chat-input-textarea,.story-composer textarea";
const senders = '.chat-input-actions button[aria-label="发送"],.chat-input-actions button[title="发送输入框内容并触发回复"],.story-composer button[aria-label="发送剧情输入"]';
const navigation = '.minimal-list-item[data-reverse-session],button[data-story-action="back"][aria-label="关闭剧情模式"],button.page-back-btn[aria-label="返回"],.chat-list-tab';
const icons = 'button.icon-item[data-flip-id^="icon:"],button.dock-item[data-flip-id^="icon:"],button.folder-app[data-folder-app]';
const localViews = new Set(["chat","story","settings","theme","favorites","resources"]);
const launchId = (el:HTMLElement) => el.dataset.folderApp ?? el.dataset.flipId?.slice(5);
const visible = (el:HTMLElement) => el.isConnected && el.getClientRects().length > 0;
const modalOpen = () => Array.from(document.querySelectorAll<HTMLElement>('dialog[open],[role="dialog"],[data-ui="modal"]')).some(visible);

function draftWindow(notice:(s:string)=>void) {
  let pending: (()=>void) | undefined;
  let composing = false;
  let hint = false;
  function clear(){
    if(pending || hint){pending=undefined;hint=false;notice("");}
  }
  function intercept(e:Event){
    const t=e.target;
    if(!(t instanceof Element) || t.closest("[data-progress-check]"))return;
    const key=e instanceof KeyboardEvent ? e : null;
    const input=t instanceof HTMLTextAreaElement && t.matches(fields);
    const button=t.closest<HTMLButtonElement>(senders);
    if(input){
      if(e.type==="compositionstart")composing=true;
      if(e.type==="compositionend")composing=false;
      if(e.type==="input" || e.type==="compositionstart")clear();
      if(key?.key!=="Enter" || key.type!=="keydown" || composing || key.isComposing)return;
      if(!(key.ctrlKey || key.metaKey || (t.enterKeyHint==="send" && !key.shiftKey && !key.altKey)))return;
    }
    // Allow paging and local views, never arbitrary actions or plugin startup.
    // Desktop drag handling also checks the marker before starting an edit.
    const icon=t.closest<HTMLButtonElement>(icons);
    if((e.type==="pointerdown" || e.type==="pointerup") && t.closest(".phone-workspace:not(.app-open):not(.edit-mode)") &&
        (!t.closest("button,input,textarea,[role=button],a,[contenteditable]") || icon?.classList.contains("icon-item")) &&
        document.querySelector("[data-progress-check]"))return;
    if(e.type==="click" && !modalOpen()){
      if(t.matches(".folder-overlay") || t.closest(navigation)){clear();return;}
      if(icon && !icon.closest(".edit-mode")){
        const id=launchId(icon);
        clear();
        if(id && (localViews.has(id) || icon.querySelector(".folder-glyph-box")))return;
        // Remember just one desktop launch. Never replay a generic click,
        // mutation, payment, link or a different button mounted in its place.
        e.stopImmediatePropagation();e.preventDefault();
        if(!id)return;
        pending=()=>{
          if(document.hidden || !visible(icon) || icon.disabled || icon.closest(".edit-mode,.app-open") ||
              launchId(icon)!==id || modalOpen())return;
          const rect=icon.getBoundingClientRect();
          if(icon.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)))icon.click();
        };
        notice("核对后打开");return;
      }
    }
    if(t.closest('button[aria-label^="停止"]') && e.type==="click"){clear();return;}
    // Suppress long-press handlers but keep native vertical scrolling.
    e.stopImmediatePropagation();
    if(e.type==="touchstart" || e.type==="pointerdown" || e.type==="pointerup" || e.type==="touchend")return;
    if(e.cancelable)e.preventDefault();
    if(e.type!=="click" && !input)return;
    const bar=t.closest(".chat-input-bar,.story-composer");
    const field=bar?.querySelector<HTMLTextAreaElement>(fields);
    const send=input ? bar?.querySelector<HTMLButtonElement>('button[aria-label="发送"],button[aria-label="发送剧情输入"]') : button;
    if(!input && !button){
      clear();hint=true;notice("正在核对换机状态 · 请稍后再点");
      return;
    }
    if(!field || !send || send.disabled || !field.value.trim() || composing || bar?.querySelector(".story-composer-photo")){
      clear();hint=true;notice("正在确认本机状态 · 可先打字");return;
    }
    const text=field.value;
    pending=()=>{
      if(!document.hidden && field.isConnected && field.getClientRects().length && !field.disabled &&
        field.value===text && send.isConnected && send.getClientRects().length && !send.disabled &&
        send.matches(senders) && send.closest(".chat-input-bar,.story-composer")===bar &&
        !modalOpen())send.click();
    };
    notice("待发送 · 确认本机可聊后发送");
  }
  const events=["pointerdown","pointerup","touchstart","touchend","click","contextmenu","submit","keydown","keyup","beforeinput","input","compositionstart","compositionend"];
  for(const name of events)window.addEventListener(name,intercept,true);
  return {
    clear,
    close(){
      for(const name of events)window.removeEventListener(name,intercept,true);
      notice("");
      return pending;
    }
  };
}

function ProgressCheck({phase, resume, retry, notice, cancel}: {
  phase: NonNullable<Check>;
  resume: boolean;
  retry: () => void;
  notice: string;
  cancel: () => void;
}) {
  const failed = phase === "failed" || phase === "link";
  const canCancel = notice.startsWith("待发送") || notice==="核对后打开";
  const [slow,setSlow] = useState(false);
  useEffect(()=>{
    if(!resume || failed)return;
    const id=window.setTimeout(()=>setSlow(true),650);
    return ()=>clearTimeout(id);
  },[resume,failed]);
  if (resume && !failed && !notice && !slow) return <span hidden data-progress-check/>;
  const message = phase === "link" ? "接续页面暂时打不开，请联网后重新加载。"
    : phase === "failed" ? (resume ? "未能确认本机进度 · 草稿保留，联网后重试" : "暂时无法核对进度，请联网后重试。")
    : resume ? notice || "正在核对换机状态 · 可浏览和打字"
    : phase === "retrying" ? "连接暂时中断，正在再次核对进度…"
    : "正在核对哪台手机可以继续聊…";
  return <div data-progress-check role="status" style={{
    position:"fixed", zIndex:2147483647, background:"#fcfaf2", color:"#29484e", textAlign:"center",
    ...(resume ? {
      pointerEvents: failed || canCancel ? "auto" : "none",
      top:"calc(env(safe-area-inset-top, 0px) + 12px)", left:"50%", transform:"translateX(-50%)",
      width:"max-content", maxWidth:"calc(100vw - 32px)", boxSizing:"border-box" as const,
      borderRadius:18, padding:"9px 16px", fontSize:14, lineHeight:1.5, boxShadow:"0 2px 14px #17383724"
    } : {inset:0, padding:"32vh 24px 0"})
  }}>
    {message}
    {!resume && !failed && phase!=="link" && <button style={{display:"block",margin:"20px auto",padding:"10px 18px",minHeight:46,borderRadius:18,background:"#e3f1ef"}} onClick={link}>自动保存与手动存档</button>}
    {!failed && canCancel && <button style={{marginLeft:12,minHeight:40}} onClick={cancel}>取消</button>}
    {failed && <div style={{marginTop:8,display:"flex",justifyContent:"center",gap:24}}>
      <button style={{minHeight:44,minWidth:48}} onClick={phase==="link"?()=>location.reload():retry}>重试</button>
      <button style={{minHeight:44}} onClick={link}>打开接续页</button>
    </div>}
  </div>;
}

export default function HomePage() {
  const [review,setReview] = useState(false);
  const [ready,setReady] = useState(false);
  const [phase,setPhase] = useState<Check>(null);
  const [notice,setNotice] = useState("");
  const [unsent,setUnsent] = useState("");
  const discard = useRef<() => void>(()=>{});
  const retry = useRef<() => void>(()=>{});
  useEffect(()=>{
    let disposed=false,checking=false,worker:Worker|undefined;
    let timer=0, opened=false, retried=false;
    let localOnly=false;
    let draft:ReturnType<typeof draftWindow>|undefined;
    function closeDraft(){
      const send=draft?.close();
      draft=undefined;
      return send;
    }
    discard.current=()=>draft?.clear();
    function standby(){
      const field=Array.from(document.querySelectorAll<HTMLTextAreaElement>(fields))
        .find(t=>t.getClientRects().length && t.value.trim());
      closeDraft();localOnly=true;setPhase(null);
      if(opened && !field){setReview(true);location.replace("/?review=local");return;}
      setUnsent(field?.value || "");
      setReview(true);
    }
    // Reuse only a finished worker, never a previous ownership result. Every
    // foreground session still reads the current pair and the remote head.
    let warm:Worker|undefined;
    function cancel(){
      clearTimeout(timer);
      worker?.terminate();
      worker=undefined;
      checking=false;
    }
    function allow(){
      opened=true;retried=false;setReady(true);setPhase(null);
      closeDraft()?.();
    }
    function check(){
      if(disposed || checking || document.hidden || localOnly)return;
      clearTimeout(timer);
      if(location.pathname.startsWith("/float-link")){
        setPhase("link");return;
      }
      try{
        if(localStorage.getItem("float.link.parked.v1")==="1"){
          standby();return;
        }
        if(localStorage.getItem("float.link.save.v3")!=="1" && localStorage.getItem("float.link.guard.v3")!=="1"){ allow();return; }
      }catch{closeDraft();setPhase("failed");return;}
      if(opened && !draft)draft=draftWindow(setNotice);
      checking=true;setPhase("checking");
      function finish(result:{away?:boolean;retry?:boolean;failed?:boolean}){
        cancel();
        if(document.hidden){closeDraft();return;}
        if(result.retry){timer=window.setTimeout(check,500);return;}
        if(result.failed){
          // Only this read-only ownership check may retry. Never advance to
          // MainApp from a failed check, even when using the cached shell.
          if(!retried && navigator.onLine !== false){
            retried=true;
            setPhase("retrying");
            timer=window.setTimeout(check,900);
            return;
          }
          closeDraft();setPhase("failed");
          return;
        }
        retried=false;
        let parked=false;
        try{parked=localStorage.getItem("float.link.parked.v1")==="1";}
        catch{closeDraft();setPhase("failed");return;}
        if(result.away || parked){
          try{localStorage.setItem("float.link.parked.v1","1");}catch{}
          standby();
          return;
        }
        allow();
      }
      try{
        const current=warm ?? new Worker("/float-idle.mjs?v=66",{type:"module"});
        warm=undefined;
        worker=current;
        const settle=(result:Parameters<typeof finish>[0])=>{
          if(disposed || worker!==current)return;
          if(result.away===false && !result.failed && !result.retry && !document.hidden){
            current.onmessage=null;
            current.onerror=null;
            worker=undefined;
            warm=current;
          }
          finish(result);
        };
        current.onmessage=e=>settle(typeof e.data?.away==="boolean" || e.data?.retry ? e.data : {failed:true});
        current.onerror=()=>settle({failed:true});
        timer=window.setTimeout(()=>settle({failed:true}),12000);
        current.postMessage({check:true});
      }catch{finish({failed:true});}
    }
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.ready.then(reg=>{
        if(!disposed) reg.active?.postMessage("float-warm-shell");
      }).catch(()=>{});
    }
    // A result obtained before hiding cannot authorize the next foreground session.
    function visibility(){
      if(document.hidden){cancel();closeDraft();retried=false;}
      else check();
    }
    retry.current=()=>{retried=false;check();};
    const shown=(event:PageTransitionEvent)=>{if(event.persisted)check();};
    check();
    document.addEventListener("visibilitychange",visibility);
    window.addEventListener("pageshow",shown);
    window.addEventListener("online",check);
    window.addEventListener("storage",checkParked);
    // A background save can discover a peer takeover before our read finishes.
    // Use the same unsent-draft protection in either order.
    function away(event:Event){
      event.preventDefault();
      if(disposed || localOnly)return;
      cancel();standby();
    }
    window.addEventListener("float-owner-away",away);
    function checkParked(e:StorageEvent){
      if(e.key==="float.link.parked.v1" && e.newValue==="1"){cancel();check();}
    }
    return ()=>{
      disposed=true;cancel();warm?.terminate();closeDraft();
      document.removeEventListener("visibilitychange",visibility);
      window.removeEventListener("pageshow",shown);
      window.removeEventListener("online",check);
      window.removeEventListener("storage",checkParked);
      window.removeEventListener("float-owner-away",away);
    };
  },[]);
  useEffect(()=>{
    if(ready && !phase && !review && !unsent)document.dispatchEvent(new Event("float-owner-ready"));
  },[ready,phase,review,unsent]);
  if(unsent)return <main style={{padding:"18vh 24px 24px",color:"#29484e",background:"#fcfaf2",minHeight:"100dvh"}}>
    <h2>已换到另一台手机 · 本机只读</h2>
    <p>这段草稿没有发送。可以长按复制，离开后这里不再显示。</p>
    <textarea aria-label="未发送的草稿" readOnly value={unsent} style={{width:"100%",height:"28vh",fontSize:16}}/>
    <button style={{minHeight:48}} onClick={()=>location.replace("/?review=local")}>查看本机记录</button>
  </main>;
  if(review)return <FloatReview/>;
  return <>
    {ready && <div style={{display:"contents"}} inert={phase==="failed" || phase==="link"}><LiveApp/></div>}
    {phase && <style>{`[data-float-status]{display:none!important} iframe{pointer-events:none!important}`}</style>}
    {phase && <ProgressCheck phase={phase} notice={notice} cancel={()=>discard.current()} resume={ready} retry={()=>retry.current()}/>}
  </>;
}
