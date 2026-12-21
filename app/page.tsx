"use client";

import { useEffect, useRef, useState } from "react";
import { FloatReview } from "./float-review";
import { MainApp } from "@/components/main-app";

const link = () => location.replace("/float-link.html");
type Check = "checking" | "retrying" | "failed" | "link" | null;

function ProgressCheck({phase, resume, retry}: {
  phase: NonNullable<Check>;
  resume: boolean;
  retry: () => void;
}) {
  const [slow, setSlow] = useState(false);
  const failed = phase === "failed" || phase === "link";
  useEffect(() => {
    if (!resume || failed) return;
    let timer = 0;
    function restartDelay() {
      window.clearTimeout(timer);
      setSlow(false);
      if (!document.hidden) timer = window.setTimeout(() => setSlow(true), 1000);
    }
    restartDelay();
    document.addEventListener("visibilitychange", restartDelay);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", restartDelay);
    };
  }, [resume, failed]);

  // FloatAuto needs this marker immediately, even while the check is silent.
  if (resume && !failed && !slow) return <span hidden data-progress-check/>;
  const message = phase === "link" ? "接续页面暂时打不开，请联网后重新加载。"
    : phase === "failed" ? "暂时无法核对进度，已暂停操作。请联网后重试。"
    : resume ? "正在核对进度，请稍候…"
    : phase === "retrying" ? "连接暂时中断，正在再次核对进度…"
    : "正在核对哪台手机可以继续聊…";
  return <div data-progress-check role="status" style={{
    position:"fixed", zIndex:2147483647, background:"#fcfaf2", color:"#29484e", textAlign:"center",
    ...(resume ? {
      top:"calc(env(safe-area-inset-top, 0px) + 12px)", left:"50%", transform:"translateX(-50%)",
      width:"max-content", maxWidth:"calc(100vw - 32px)", boxSizing:"border-box" as const,
      borderRadius:18, padding:"9px 16px", fontSize:14, lineHeight:1.5, boxShadow:"0 2px 14px #17383724"
    } : {inset:0, padding:"32vh 24px 0"})
  }}>
    {message}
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
  const retry = useRef<() => void>(()=>{});
  useEffect(()=>{
    let disposed=false,checking=false,worker:Worker|undefined;
    let timer=0, opened=false, retried=false;
    let localOnly=false;
    function cancel(){
      clearTimeout(timer);
      worker?.terminate();
      worker=undefined;
      checking=false;
    }
    function allow(){
      opened=true;retried=false;setReady(true);setPhase(null);
    }
    function check(){
      if(disposed || checking || document.hidden || localOnly)return;
      clearTimeout(timer);
      if(location.pathname.startsWith("/float-link")){
        setPhase("link");return;
      }
      try{
        if(localStorage.getItem("float.link.parked.v1")==="1"){
          if(location.pathname==="/" && !opened){
            localOnly=true;setReview(true);return;
          }
          setPhase("checking");link();return;
        }
        if(localStorage.getItem("float.link.save.v3")!=="1" && localStorage.getItem("float.link.guard.v3")!=="1"){ allow();return; }
      }catch{setPhase("failed");return;}
      checking=true;setPhase("checking");
      function finish(result:{away?:boolean;retry?:boolean;failed?:boolean}){
        cancel();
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
          setPhase("failed");
          return;
        }
        retried=false;
        if(result.away){
          localStorage.setItem("float.link.parked.v1","1");
          if(opened)location.replace("/?review=local");
          else {localOnly=true;setReview(true);}
          return;
        }
        allow();
      }
      try{
        const current=new Worker("/float-idle.mjs?v=41",{type:"module"});
        worker=current;
        const settle=(result:Parameters<typeof finish>[0])=>{
          if(!disposed && worker===current)finish(result);
        };
        current.onmessage=e=>settle(e.data);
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
      if(document.hidden){cancel();retried=false;}
      else check();
    }
    retry.current=()=>{retried=false;check();};
    const shown=(event:PageTransitionEvent)=>{if(event.persisted)check();};
    check();
    document.addEventListener("visibilitychange",visibility);
    window.addEventListener("pageshow",shown);
    window.addEventListener("online",check);
    window.addEventListener("storage",checkParked);
    function checkParked(e:StorageEvent){
      if(e.key==="float.link.parked.v1" && e.newValue==="1"){cancel();check();}
    }
    return ()=>{
      disposed=true;cancel();
      document.removeEventListener("visibilitychange",visibility);
      window.removeEventListener("pageshow",shown);
      window.removeEventListener("online",check);
      window.removeEventListener("storage",checkParked);
    };
  },[]);
  if(review)return <FloatReview/>;
  return <>
    {ready && <div style={{display:"contents"}} inert={!!phase}><MainApp/></div>}
    {phase && <ProgressCheck phase={phase} resume={ready} retry={()=>retry.current()}/>}
  </>;
}
