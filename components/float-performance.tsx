"use client";

import {useEffect, useRef, useState, type CSSProperties} from "react";
import {releaseTemporary, temporaryCounts} from "@/lib/float-temporary";

type Row = {label:string; bytes:number; count:number};
type Result = {
    rows: Row[];
    plugins: {name:string;bytes:number}[];
    skipped: string[];
    absent: string[];
    unnamed: boolean;
    entries: number;
};
type ScanReply = {result?:Result; progress?:{label:string; visited:number}; failed?:boolean};

const card: CSSProperties = {background:"var(--c-card,white)", border:"1px solid var(--c-card-border,#87938f25)", borderRadius:20, padding:16, minWidth:0};
const caption: CSSProperties = {fontSize:13, lineHeight:1.65, opacity:.8, margin:"6px 0 0"};
const line: CSSProperties = {display:"flex", alignItems:"baseline", justifyContent:"space-between", gap:10, flexWrap:"wrap"};
const action: CSSProperties = {minHeight:44, padding:"9px 15px", borderRadius:14, fontSize:14, fontWeight:600, color:"var(--c-text)", border:"1px solid #83959273", background:"transparent"};
const accent = ["#19756e","#537caa","#99773a","#936da0","#637d71"];
const format = (n:number) => {
    if (n<1024) return n+" B";
    const i=n>=1073741824?3:n>=1048576?2:1;
    return (n/1024**i).toFixed(1)+" "+["B","KB","MB","GB"][i];
};

function Breakdown({result}:{result:Result}) {
    const {rows,plugins,absent,skipped,entries,unnamed}=result;
    const total=rows.reduce((n,r)=>n+r.bytes,0);
    return <>
        <section style={card}>
            <div style={{fontSize:13,fontWeight:600}}>已统计的本机内容{skipped.length>0?"（部分）":""}</div>
            <div style={{fontSize:30,fontWeight:680,lineHeight:1.35,fontVariantNumeric:"tabular-nums",marginTop:3}}>{format(total)}</div>
            {total>0 && <div aria-hidden="true" style={{display:"flex",height:10,borderRadius:8,overflow:"hidden",margin:"12px 0 15px"}}>
                {rows.map((row,i)=><span key={row.label} style={{width:(100*row.bytes/total)+"%",background:accent[i%accent.length]}}/>)}
            </div>}
            {rows.map((row,i)=><div key={row.label} style={{...line,padding:"8px 0",borderBottom:"1px solid #87938f20"}}>
                <span><span aria-hidden="true" style={{display:"inline-block",width:9,height:9,borderRadius:3,marginRight:8,background:accent[i%accent.length]}}/>
                    {row.label} <span style={{fontSize:12, opacity:.75}}>{row.label==="世界书"?row.count+" 本 · "+entries+" 条":row.label==="插件"?plugins.length+" 组":row.count+" 条"}</span>
                </span>
                <b style={{fontVariantNumeric:"tabular-nums",fontSize:14}}>{format(row.bytes)}</b>
            </div>)}
            {!rows.length && <p style={caption}>当前没有读到可统计的记录。请确认从平时使用的 Float 打开。</p>}
            {skipped.length>0 && <p role="status" style={caption}>本次未能读完{skipped.join("、")}，已从合计中排除。可以稍后再测。</p>}
            {absent.length>0 && <p style={caption}>本机未找到以下数据表：{absent.join("、")}。</p>}
            <p style={caption}>按本机已存的内容估算。内嵌图片计入所属消息或插件，单独保存的媒体另列。仅统计这里列出的类别。</p>
        </section>
        {plugins.length>0 && <details style={card}>
            <summary style={{cursor:"pointer",fontWeight:600,padding:"3px 0"}}>插件占用排行 · {plugins.length} 组</summary>
            <p style={caption}>按安装包和可归属的数据合计。共享数据只计入插件总量。截图给别人前可以收起名称。</p>
            {plugins.map((p,i)=><div key={i} style={{...line,padding:"10px 0",borderBottom:"1px solid #87938f25"}}>
                <span style={{flex:"1 1 100px",overflowWrap:"anywhere"}}>{i+1}. {p.name}</span>
                <b style={{fontSize:14}}>{format(p.bytes)}</b>
            </div>)}
        </details>}
        {unnamed && <div style={caption}>部分安装包无法单独识别，已计入插件总量。</div>}
    </>;
}

export function FloatPerformance() {
    const worker = useRef<Worker|null>(null);
    const [result,setResult]=useState<Result|null>(null);
    const [progress,setProgress]=useState("");
    const [error,setError]=useState("");
    const [temporary,setTemporary]=useState(temporaryCounts);
    const [notice,setNotice]=useState("");
    const [ask,setAsk]=useState(false);
    useEffect(()=>()=>{ worker.current?.terminate(); worker.current=null; },[]);
    function stop() {
        worker.current?.terminate();
        worker.current=null;
        setProgress("");
    }
    function measure() {
        if (worker.current) return;
        setNotice(""); setError(""); setResult(null); setProgress("正在准备本机统计…"); setAsk(false);
        const fail=()=>{stop();setError("无法完成本机统计。请保持页面打开，联网重新打开 Float 后再试。");};
        try {
            const task=new Worker("/float-usage.mjs?v=1",{type:"module"});
            worker.current=task;
            task.onmessage=({data}:{data:ScanReply})=>{
                if (task!==worker.current) return;
                if (data.progress) setProgress("正在读取"+data.progress.label+" · 已检查 "+data.progress.visited+" 项");
                else if (data.result) { setResult(data.result); setTemporary(temporaryCounts()); stop(); }
                else fail();
            };
            task.onerror=()=>{ if (task===worker.current) fail(); };
            task.postMessage("scan");
        } catch {fail();}
    }
    return <div style={{display:"grid",gridTemplateColumns:"minmax(0,1fr)",gap:14,color:"var(--c-text,#1d3330)",fontSize:15,lineHeight:1.5,overflowWrap:"anywhere"}}>
        <section style={card}>
            <h2 style={{fontWeight:650,fontSize:17,margin:0}}>本机占用</h2>
            <p style={caption}>统计世界书、消息、插件和媒体。文件大小不等于运行内存，也不能单凭大小判断卡顿原因。统计只在本机进行。</p>
            <div role="status" aria-live="polite" style={{fontSize:14,marginTop:10}}>{error || progress || (result?"本次统计完成":"")}</div>
            {progress
                ? <button type="button" style={{...action,width:"100%",marginTop:8}} onClick={()=>{stop();setError("统计已取消。");}}>停止统计</button>
                : <button type="button" style={{...action,width:"100%",marginTop:6,background:"#136f68",color:"white",border:0}} onClick={measure}>{result?"重新统计":"开始统计"}</button>}
        </section>
        {result && <Breakdown result={result}/>}
        <section style={card}>
            <h2 style={{fontWeight:650,fontSize:17,margin:0}}>临时缓存</h2>
            <p style={caption}>只释放本次打开时生成的列表索引、表情预览和插件菜单。再次打开时会按需重建，原记录和离线文件都保留。</p>
            <div role="status" style={{margin:"10px 0",fontSize:14}}>
                {notice || (temporary.length?temporary.map(r=>r.name).join("、"):"目前没有可释放的临时缓存。")}
            </div>
            {ask ? <div style={{...line,alignItems:"center"}}>
                <button type="button" style={action} onClick={()=>setAsk(false)}>取消</button>
                <button type="button" style={{...action,background:"#136f68",color:"white"}} onClick={()=>{
                    const released=releaseTemporary();
                    setTemporary(temporaryCounts()); setAsk(false);
                    setNotice(released?"已释放 "+released+" 类临时缓存，原记录已保留。":"目前没有可释放的临时缓存。");
                }}>确认释放</button>
            </div> : <button type="button" disabled={!temporary.length || !!progress}
                style={{...action,width:"100%",opacity:temporary.length && !progress?1:.5}} onClick={()=>setAsk(true)}>释放临时缓存</button>}
        </section>
        <p style={{...caption,margin:"0 4px"}}>打字时卡顿，可以返回设置首页，点「测一下卡顿」，再打开聊天或剧情正常输入。测完回设置点「结束测量」。</p>
    </div>;
}
