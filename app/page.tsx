"use client";

import { useEffect, useState } from "react";
import { FloatReview } from "./float-review";
import { MainApp } from "@/components/main-app";

const link = () => location.replace("/float-link.html");

export default function HomePage() {
  const [review,setReview] = useState(false);
  const [ready,setReady] = useState(false);
  const [status,setStatus] = useState("");
  const [attempt,retry] = useState(0);
  useEffect(()=>{
    let disposed=false,checking=false,worker:Worker|undefined;
    let timer=0, opened=false, retried=false;
    let localOnly=false;
    function check(){
      if(disposed || checking || document.hidden || localOnly)return;
      if(location.pathname.startsWith("/float-link")){
        setStatus("接续页面暂时打不开，请联网后重新加载。");return;
      }
      try{
        if(localStorage.getItem("float.link.parked.v1")==="1"){
          if(location.pathname==="/" && !opened){
            localOnly=true;setReview(true);return;
          }
          link();return;
        }
        if(localStorage.getItem("float.link.save.v3")!=="1" && localStorage.getItem("float.link.guard.v3")!=="1"){ opened=true;setReady(true);return; }
      }catch{opened=true;setReady(true);return;}
      clearTimeout(timer);
      checking=true;setStatus("正在核对哪台手机可以继续聊…");
      function finish(result:{away?:boolean;retry?:boolean;failed?:boolean}){
        clearTimeout(timer);worker?.terminate();checking=false;
        if(disposed)return;
        if(result.retry){timer=window.setTimeout(check,500);return;}
        if(result.failed){
          // Only this read-only ownership check may retry. Never advance to
          // MainApp from a failed check, even when using the cached shell.
          if(!retried && navigator.onLine !== false){
            retried=true;
            setStatus("连接暂时中断，正在再次核对进度…");
            timer=window.setTimeout(check,900);
            return;
          }
          setStatus("暂时连不上接续服务，未能核实进度。请保留本机数据，联网后点「重试」。");
          return;
        }
        retried=false;
        if(result.away){
          localStorage.setItem("float.link.parked.v1","1");
          if(opened)location.replace("/?review=local");
          else {localOnly=true;setReview(true);}
          return;
        }
        opened=true;setReady(true);setStatus("");
      }
      let settled=false;
      const settle=(result:Parameters<typeof finish>[0])=>{
        if(settled || disposed)return;
        settled=true;
        finish(result);
      };
      try{
        worker=new Worker("/float-idle.mjs?v=41",{type:"module"});
        worker.onmessage=e=>settle(e.data);
        worker.onerror=()=>settle({failed:true});
        timer=window.setTimeout(()=>settle({failed:true}),12000);
        worker.postMessage({check:true});
      }catch{settle({failed:true});}
    }
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.ready.then(reg=>{
        if(!disposed) reg.active?.postMessage("float-warm-shell");
      }).catch(()=>{});
    }
    const shown=(event:PageTransitionEvent)=>{if(event.persisted)check();};
    check();
    document.addEventListener("visibilitychange",check);
    window.addEventListener("pageshow",shown);
    window.addEventListener("online",check);
    window.addEventListener("storage",checkParked);
    function checkParked(e:StorageEvent){if(e.key==="float.link.parked.v1" && e.newValue==="1")check();}
    return ()=>{
      disposed=true;clearTimeout(timer);worker?.terminate();
      document.removeEventListener("visibilitychange",check);
      window.removeEventListener("pageshow",shown);
      window.removeEventListener("online",check);
      window.removeEventListener("storage",checkParked);
    };
  },[attempt]);
  if(review)return <FloatReview/>;
  return <>
    {ready && <div style={{display:"contents"}} inert={!!status}><MainApp/></div>}
    {status && <main data-progress-check style={{position:"fixed",inset:0,zIndex:2147483647,padding:"32vh 24px 0",background:"#fcfaf2",color:"#29484e",textAlign:"center"}}>
      <p>{status}</p>
      {status.includes("重") && <div style={{marginTop:20,display:"flex",justifyContent:"center",gap:24}}>
        <button onClick={()=>location.pathname.startsWith("/float-link")?location.reload():retry(a=>a+1)}>重试</button>
        <button onClick={link}>打开接续页</button>
      </div>}
    </main>}
  </>;
}
