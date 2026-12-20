"use client";
import { useState, useEffect } from "react";
import { AccountGate } from "@/components/auth/account-gate";

const feeds = [
  ["聊天","AiPhoneChatDB","messages"],
  ["剧情","AiPhoneStoryDB","messages"],
  ["朋友圈","AiPhoneMomentsDB","posts"]
];
const back = () => location.replace("/float-link.html");
type Line = {text:string; by:string; at:string};
type Snapshot = {lines:Line[]; more:boolean};

// Only open existing stores and consume at most one page, newest first. No live app services.
function page(feed:number, skip:number):Promise<Snapshot> {
  return new Promise((resolve,reject)=>{
    const [,name,store]=feeds[feed];
    const req=indexedDB.open(name);
    req.onupgradeneeded=()=>req.transaction?.abort();
    req.onerror=req.onblocked=()=>reject();
    req.onsuccess=()=>{
      const db=req.result;
      try {
        const tx=db.transaction(store,"readonly");
        const cursor=tx.objectStore(store).index("createdAt").openCursor(null,"prev");
        const lines:Line[]=[];
        let more=false;
        tx.oncomplete=()=>resolve({lines,more});
        tx.onabort=()=>reject();
        cursor.onsuccess=()=>{
          const c=cursor.result;
          if(!c)return;
          if(skip){ c.advance(skip);skip=0;return; }
          if(lines.length===25){more=true;return;}
          const row=c.value;
          const me=row.role==="user" || row.authorType==="user";
          const hidden=row.isRetracted || row.isHidden || (feed!==2 && !["assistant","user"].includes(row.role));
          const value=feed===1?(row.renderedContent||row.rawContent):row.content;
          const text=hidden?"［已撤回或系统记录］":typeof value==="string" && value && !/^(data:|media-store:)/i.test(value)
            ?value.slice(0,24000):"［非文字内容］";
          lines.push({text,by:me?"我":feed===2?"动态":"对方",at:new Date(row.createdAt).toLocaleString("zh-CN")});
          c.continue();
        };
      } catch {reject();} finally {db.close();}
    };
  });
}
function Reader(){
  const [feed,setFeed]=useState(0), [offset,setOffset]=useState(0);
  const [data,setData]=useState<Snapshot|null>(null), [error,setError]=useState(false);
  useEffect(()=>{
    let current=true;
    setData(null); setError(false);
    document.getElementById("review-scroll")?.scrollTo(0,0);
    page(feed,offset).then(v=>{if(current)setData(v);},()=>{if(current)setError(true);});
    return ()=>{ current=false; };
  },[feed,offset]);
  return <>
    <div style={{display:"flex",gap:10,margin:"12px 0"}}>
      {feeds.map(([title],i)=><button key={title} aria-pressed={feed===i} onClick={()=>{setOffset(0);setFeed(i);}}>{title}</button>)}
    </div>
    <div style={{flex:1,minHeight:0,overflowY:"auto",overscrollBehavior:"contain"}} id="review-scroll">
      {error?"本机暂时无法读取这个模块。":!data?"读取中…":!data.lines.length?"本页没有记录。":data.lines.map((line,i)=>
        <article key={i} style={{padding:16,background:line.by==="我"?"#e1f1ed":"#fff",borderRadius:16,marginBottom:12,whiteSpace:"pre-wrap",overflowWrap:"anywhere",lineHeight:1.7}}>
          <small style={{display:"block",color:"#557479"}}>{line.by} · {line.at}</small>{line.text}
        </article>)}
      <div style={{display:"flex",gap:12}}>
        {offset>0&&<button onClick={()=>setOffset(offset-25)}>较新记录</button>}
        {data?.more&&<button onClick={()=>setOffset(offset+25)}>更早记录</button>}
      </div>
    </div>
  </>;
}
export function FloatReview(){
  return <main id="local-review" style={{display:"flex",flexDirection:"column",height:"100dvh",padding:"calc(16px + env(safe-area-inset-top)) 18px calc(20px + env(safe-area-inset-bottom))",background:"#fcfaf2",color:"#29484e",boxSizing:"border-box"}}>
    <style>{'#local-review button{background:#e2efed;color:#254d53;padding:11px 16px;border-radius:18px;font-size:15px;border:none} #local-review button[aria-pressed=true]{background:#346970;color:white}'}</style>
    <header><button onClick={back}>‹ 返回接续</button>　<strong>仅查看本机记录</strong></header>
    <p style={{marginTop:12,fontSize:14}}>仅显示这台手机存下的文字，按时间倒序混合排列。查看期间暂停自动接收。</p>
    <AccountGate><Reader/></AccountGate>
  </main>;
}
