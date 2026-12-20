"use client";
import {useState,useEffect} from "react";
import {AccountGate} from "@/components/auth/account-gate";

const feeds=[
  ["聊天","AiPhoneChatDB","messages","M4 5h16v12H9l-5 4z M8 10h8 M8 13h5"],
  ["剧情","AiPhoneStoryDB","messages","M12 6Q8 3 3 5v14q5-2 9 1 4-3 9-1V5q-5-2-9 1v14"],
  ["朋友圈","AiPhoneMomentsDB","posts","M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M3 12h18 M12 3q-8 9 0 18 8-9 0-18"],
  ["插件图片","AiPhoneKvDB","entries","M3 4h18v16H3z M3 16l5-5 4 4 3-3 6 6 M16 8h1"]
];
const back=()=>location.replace("/float-link.html");
const limit=25;
type Line={text:string;by:string;at:string;image:string};
type Choice={id:string;title:string};
type Snapshot={lines:Line[];more:boolean};
type Entry={id:string;characterId?:string;contactId?:string;name?:string;nickname?:string;alias?:string;title?:string;branchName?:string;groupName?:string;hiddenFromBranchList?:boolean};
const mediaId=(v:unknown)=>typeof v==="string" && /^media-store:\/\/[\w-]+$/.test(v)?v.slice(14):"";
const imageData=(v:unknown):v is string=>typeof v==="string" && /^data:image\/(?:png|gif|webp|avif|jpeg|jpg);base64,/i.test(v);
const label=(v:unknown)=>typeof v==="string"&&!v.startsWith("data:")?v.trim().slice(0,80):"";
const kv="AiPhoneKvDB";

// This reader never starts Float services, runs plugins, or opens a writable app transaction.
function read<T>(name:string,store:string,fn:(s:IDBObjectStore,done:(v:T)=>void)=>void):Promise<T>{
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(name);
    req.onupgradeneeded=()=>req.transaction?.abort();
    req.onerror=req.onblocked=()=>reject();
    req.onsuccess=()=>{
      const db=req.result;
      try{
        const tx=db.transaction(store,"readonly");
        let value:T;
        tx.oncomplete=()=>resolve(value);
        tx.onabort=()=>reject();
        fn(tx.objectStore(store),v=>{value=v;});
      }catch{reject();}finally{db.close();}
    };
  });
}
function rows(name:string,store:string){
  return read<Entry[]>(name,store,(s,done)=>{const r=s.getAll();r.onsuccess=()=>done(r.result);});
}
async function entries(key:string){
  try{
    const raw=await read<string>(kv,"entries",(s,done)=>{const r=s.get(key);r.onsuccess=()=>done(r.result?.value);});
    const arr=JSON.parse(raw);
    return Array.isArray(arr)?arr.filter(v=>v && typeof v.id==="string") as Entry[]:[];
  }catch{return [];}
}
async function choices(feed:number):Promise<Choice[]>{
  if(feed===3){
    const keys=await read<IDBValidKey[]>(kv,"entries",(s,done)=>{const r=s.getAllKeys();r.onsuccess=()=>done(r.result);});
    return keys.filter((k):k is string=>typeof k==="string" && /^ai_phone_custom_app_data_v1:[^/]+\/__media_refs$/.test(k))
      .map((id,i)=>({id,title:"插件 "+(i+1)}));
  }
  const people=await entries("ai_phone_characters_v1");
  const names=new Map(people.map(c=>[c.id,label(c.name)]));
  if(feed===2)return people.map(c=>({id:c.id,title:names.get(c.id)||"角色"}));
  const sessions=await rows(feeds[feed][1],"sessions");
  const contacts=feed===0?await rows(feeds[0][1],"contacts"):[];
  return sessions.filter(s=>!s.hiddenFromBranchList).map((s,i)=>{
    const c=contacts.find(v=>v.id===s.contactId);
    const who=label(s.alias)||label(s.groupName)||label(c?.nickname)||names.get(c?.characterId||s.characterId||s.contactId||"");
    const title=feed===1?[who,label(s.title)||label(s.branchName)].filter(Boolean).join(" · "):who;
    return {id:s.id,title:title||feeds[feed][0]+" "+(i+1)};
  });
}
async function pluginImages(key:string,skip:number):Promise<Snapshot>{
  const refs=(await entries(key)).reverse();
  const lines:Line[]=[];
  let i=skip;
  // Do not enumerate unrelated media or execute plugin code. Only follow registered local references.
  for(;i<refs.length && lines.length<limit;i++){
    const image=refs[i].id;
    if(!mediaId(image))continue;
    const row=await getBlob(image);
    if(row)lines.push({by:"本机图片",text:"",at:"",image});
  }
  return {lines,more:i<refs.length};
}
async function getBlob(ref:string){
  const id=mediaId(ref);
  if(!id)return null;
  return read<Blob|null>("AiPhoneMediaCacheDB","entries",(s,done)=>{
    const r=s.get(id);
    r.onsuccess=()=>{
      const blob=r.result?.blob;
      done(blob instanceof Blob && /^image\/(png|gif|webp|avif|jpeg|jpg)$/i.test(blob.type||r.result?.mimeType)?blob:null);
    };
  }).catch(()=>null);
}
function Picture({source}:{source:string}){
  const [src,setSrc]=useState("");
  const [show,setShow]=useState(false);
  useEffect(()=>{
    if(!show)return;
    let cancelled=false,url="";
    if(imageData(source))setSrc(source);
    else void getBlob(source).then(b=>{
      if(!cancelled)setSrc(b?(url=URL.createObjectURL(b)):"missing");
    });
    return ()=>{cancelled=true;if(url)URL.revokeObjectURL(url);};
  },[source,show]);
  return <>
    <button onClick={()=>{setSrc("");setShow(!show);}}>{show?"收起图片":"查看图片"}</button>
    {show && (src==="missing"?<p>本机没有可显示的图片。</p>:src?<img style={{display:"block",width:"100%",marginTop:12,borderRadius:10}} src={src} alt="本机图片" onError={()=>setSrc("missing")}/>:<p>读取中…</p>)}
  </>;
}
function page(feed:number,skip:number,key:string,options:Choice[]):Promise<Snapshot>{
  const [,name,store]=feeds[feed];
  if(feed===3)return key?pluginImages(key,skip):Promise.resolve({lines:[],more:false});
  const column=feed===2?"authorId":"sessionId";
  const names=new Map(options.map(c=>[c.id,c.title]));
  return read(name,store,(s,done)=>{
    const cursor=s.index(key?column:"createdAt").openCursor(key||null,"prev");
    const lines:Line[]=[];
    cursor.onsuccess=()=>{
      const c=cursor.result;
      if(!c||lines.length===limit){done({lines,more:!!c});return;}
      if(skip){c.advance(skip);skip=0;return;}
      const row=c.value;
      const me=row.role==="user"||row.authorType==="user";
      const hidden=row.isRetracted||row.isHidden||(feed!==2&&!["assistant","user"].includes(row.role));
      const value=feed===1?(row.renderedContent||row.rawContent):row.content;
      const text=hidden?"［已撤回或系统记录］":typeof value==="string"&&!/^(data:|media-store:)/i.test(value)?value.slice(0,24000):"";
      const image=hidden?"":[row.photoUrl,row.illustration?.mediaRef,row.imageRef,row.mediaUrl,row.mediaData?.stickerUrl,value].find(v=>mediaId(v)||imageData(v))||"";
      lines.push({text:text||(!image?"［非文字内容］":""),image,by:me?"我":names.get(row[column])||(feed===2?"动态":"对方"),at:new Date(row.createdAt).toLocaleString("zh-CN")});
      c.continue();
    };
  });
}
function Reader(){
  const [feed,setFeed]=useState(-1),[offset,setOffset]=useState(0),[key,setKey]=useState("");
  const [options,setOptions]=useState<Choice[]|null>(null);
  const [data,setData]=useState<Snapshot|null>(null),[error,setError]=useState(false);
  function open(i:number){setData(null);setError(false);setOptions(null);setKey("");setOffset(0);setFeed(i);}
  useEffect(()=>{
    if(feed<0)return;
    let active=true;
    choices(feed).catch(()=>[] as Choice[]).then(items=>{
      if(active){if(feed===3)setKey(items[0]?.id||"");setOptions(items);}
    });
    return ()=>{active=false;};
  },[feed]);
  useEffect(()=>{
    if(feed<0||!options)return;
    let current=true;
    setData(null);setError(false);
    document.getElementById("review-scroll")?.scrollTo(0,0);
    page(feed,offset,key,options).then(v=>{if(current)setData(v);},()=>{if(current)setError(true);});
    return ()=>{current=false;};
  },[feed,offset,key,options]);
  if(feed<0)return <div className="desk">
    <small style={{display:"inline-flex",alignItems:"center",gap:7,fontSize:13,fontWeight:600,color:"#834514",background:"#fff0da",padding:"6px 12px",borderRadius:24}}>
      <i aria-hidden style={{width:7,height:7,borderRadius:"50%",background:"#cc7022"}}/>只读模式 · 本机暂时不能聊天
    </small>
    <h1>只读桌面</h1>
    <p>可以翻看本机已有的记录。想在这台发消息或续写剧情，请先接续进度。</p>
    <div className="tiles">{feeds.map(([title,,,path],i)=>
      <button key={title} onClick={()=>open(i)}><span><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round"><path d={path}/></svg></span>{title}</button>)}</div>
    <div className="handoff"><h2>想在这台继续聊？</h2><p>先核对另一台的保存时间。查看进度时，仍可在另一台聊天。</p>
    <button onClick={back}>检查进度与接续</button></div>
  </div>;
  return <>
    <header><button onClick={()=>open(-1)}>‹ 桌面</button><strong>{feeds[feed][0]}</strong><button onClick={back}>接续</button></header>
    {options && options.length>0 && <select aria-label="选择记录" value={key} onChange={e=>{setOffset(0);setKey(e.target.value);}}>
      {feed!==3 && <option value="">全部记录</option>}
      {options.map(o=><option key={o.id} value={o.id}>{o.title}</option>)}
    </select>}
    <p>{feed===3?"仅显示插件在本机登记的图片，按需打开。":key?"按本机会话索引排列。":"仅显示本机记录，最新的在前。"}</p>
    <div id="review-scroll" style={{flex:1,minHeight:0,overflowY:"auto",overscrollBehavior:"contain"}}>
      {error?"本机暂时无法读取这个模块。":!data?"读取中…":!data.lines.length?"本页没有可查看的记录。":data.lines.map((line,i)=>
        <article key={i} style={{padding:16,background:line.by==="我"?"#e1f1ed":"#fff",borderRadius:16,marginBottom:12,whiteSpace:"pre-wrap",overflowWrap:"anywhere",lineHeight:1.7}}>
          <small style={{display:"block",color:"#557479"}}>{line.by}{line.at?" · "+line.at:""}</small>{line.text}
          {line.image&&<Picture key={key+offset+i} source={line.image}/>}
        </article>)}
      <div style={{display:"flex",gap:12}}>
        {offset>0&&<button onClick={()=>setOffset(offset-limit)}>较新记录</button>}
        {data?.more&&<button onClick={()=>setOffset(offset+limit)}>更早记录</button>}
      </div>
    </div>
  </>;
}
export function FloatReview(){
  return <main id="local-review">
    <style>{`
      #local-review{display:flex;flex-direction:column;height:100dvh;padding:calc(16px + env(safe-area-inset-top)) 18px calc(20px + env(safe-area-inset-bottom));background:linear-gradient(160deg,#e2f1f0,#fffbf0 65%);color:#29484e;box-sizing:border-box;overflow:auto}
      #local-review button,#local-review select{background:#deeeec;color:#254d53;padding:12px 16px;border-radius:16px;font-size:16px;border:none;min-height:46px}
      #local-review select{margin-top:14px;background:#fff;width:100%}
      #local-review header{display:flex;align-items:center;justify-content:space-between}
      #local-review p{line-height:1.7;color:#516d70;font-size:15px;margin:10px 0 18px}
      #local-review .desk{max-width:460px;margin:auto;width:100%;padding:16px 4px}
      #local-review h1{font-size:32px;font-weight:650;margin:8px 0}
      #local-review h2{font-size:18px;font-weight:600}
      #local-review .tiles{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin:24px 0}
      #local-review .tiles button{background:#ffffffbf;border:1px solid #fff;display:grid;justify-items:center;gap:9px;font-weight:600;padding:18px}
      #local-review span{background:#c9e9e8;padding:12px;border-radius:17px}
      #local-review button:nth-child(2) span{background:#fae1ea}
      #local-review button:nth-child(3) span{background:#e7e7fa}
      #local-review button:nth-child(4) span{background:#faebcb}
      #local-review .handoff{background:#ffffffba;border-radius:22px;padding:20px}
      #local-review .handoff button{background:#346970;color:white;width:100%}
    `}</style>
    <AccountGate><Reader/></AccountGate>
  </main>;
}
