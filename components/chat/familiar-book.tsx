"use client";

import { useEffect, useState } from "react";
import { ownerSpellings } from "@/lib/moment-spelling";
import { loadCharacters } from "@/lib/character-storage";
import { quietFace, visitors, type Visitor } from "@/lib/familiar-faces";
import { pathsChanged, readPaths, findPath, savePath, type Path } from "@/lib/life-path";
import { loadChatScope, resolveChatScopeUserIdentity, characterMatchesChatScope } from "@/lib/chat-scope-storage";
import { neighborAvatar } from "./neighbor-avatar";

function useBook(owner: string, identity?: string) {
    const [, refresh] = useState(0);
    useEffect(()=>{
        const update = ()=>refresh(v=>v+1);
        window.addEventListener(pathsChanged,update);
        window.addEventListener("moments-updated",update);
        return ()=>{
            window.removeEventListener(pathsChanged,update);
            window.removeEventListener("moments-updated",update);
        };
    },[]);
    const scope = loadChatScope();
    const enabled = !scope.chatAccountId && (owner==="user"
        ? !scope.userIdentityId || identity===scope.userIdentityId
        : characterMatchesChatScope(owner,scope));
    const people = enabled ? visitors(owner,identity) : [];
    if (owner==="user" || !people.length) return {people};
    const names = ownerSpellings(owner,loadCharacters());
    return {people:people.map(p=>p.confirmedName ? p : {...p,name:names.spelling(p.name)})};
}

function Portrait({person}:{person:Visitor}) {
    return <span style={{display:"flex",alignItems:"center",gap:11,minWidth:0,overflowWrap:"anywhere"}}>
        <img src={neighborAvatar(person.name)} alt="" width={42} height={42} style={{borderRadius:"50%",flexShrink:0}}/>
        <span style={{flex:1}}><strong style={{fontSize:16}}>{person.name}</strong>
            <span style={{display:"block",opacity:.76,fontSize:13}}>{person.face.tie || "评论区的朋友"}</span>
        </span>
    </span>;
}

function Notes({person}:{person:Visitor}) {
    const {voice,recent,attitude} = person.face;
    const quiet = readPaths().quietFaces?.includes(person.id) ?? false;
    return <div style={{fontSize:14,lineHeight:1.65,overflowWrap:"anywhere",padding:"10px 0"}}>
        {voice && <div><b>性格　</b>{voice}</div>}
        {recent && <div><b>近况　</b>{recent}</div>}
        {attitude && <details><summary style={{cursor:"pointer",padding:"8px 0"}}>猜猜对方怎么看我</summary>{attitude}</details>}
        <div style={{margin:"12px 0 4px",opacity:.7,fontSize:12}}>留下过 {person.count} 条评论 · 最近的交集</div>
        {person.notes.map((n,i)=><div key={i} style={{margin:"9px 0",borderLeft:"2px solid #71998b88",paddingLeft:10}}>
            <div style={{fontSize:12,opacity:.72}}>{new Date(n.at).toLocaleDateString("zh-CN")}　{n.what}</div>
            <div>{n.said}</div>
            {n.reply && <div style={{opacity:.78}}>{n.reply}</div>}
        </div>)}
        <button className="ui-btn ui-btn-ghost" style={{minHeight:42}} onClick={()=>quietFace(person.id,!quiet)}>
            {quiet ? "恢复互动" : "暂停这个人的互动"}
        </button>
        {quiet && <small style={{display:"block"}}>已暂停，原来的留言仍然保留。</small>}
    </div>;
}

export function FaceDialog({owner,identity,id,close}:{owner:string;identity?:string;id:string;close:()=>void}) {
    const person = useBook(owner,identity).people.find(v=>v.id===id);
    return <div className="modal-overlay" data-ui="modal" onClick={close}>
        <div className="modal-dialog feed-post-edit-dialog" data-ui="modal-dialog" role="dialog" aria-modal="true" aria-label="熟人小记"
            onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==="Escape") close()}}>
            <div className="modal-header" data-ui="modal-header">{person ? <Portrait person={person}/> : "熟人小记"}</div>
            <div className="modal-body" style={{overflowY:"auto",maxHeight:"55dvh"}}>
                {person ? <Notes person={person}/> : "当前身份下没有可见的记录。"}
            </div>
            <div className="modal-footer" data-ui="modal-footer">
                <button autoFocus className="ui-btn ui-btn-action" onClick={close}>看完了</button>
            </div>
        </div>
    </div>;
}

function BookRows({owner}:{owner:string}) {
    const identity = owner==="user" ? resolveChatScopeUserIdentity()?.id : undefined;
    const {people} = useBook(owner,identity);
    const [limit, more] = useState(8);
    const quiet = new Set(readPaths().quietFaces);
    if (!people.length) return <small>等有人来新动态下留言，就会在这里遇见。点评论头像也能翻看小记。</small>;
    return <div style={{maxHeight:"50dvh",overflowY:"auto"}}>
        {people.slice(0,limit).map(v=><details key={v.id} style={{borderTop:"1px solid #829b8b42"}}>
            <summary style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8}}>
                <Portrait person={v}/><small style={{flexShrink:0}}>{quiet.has(v.id)?"已暂停":v.count+" 条"}  ﹀</small>
            </summary>
            <Notes person={v}/>
        </details>)}
        {limit<people.length && <button onClick={()=>more(limit+8)}>再看几位</button>}
    </div>;
}

function CircleHint({path}:{path:Path}) {
    const [hint,setHint] = useState(path.circleHint || "");
    return <details>
        <summary>圈子背景 · 选填</summary>
        <small>留空时从动态里推断。这里的内容会发给生成熟人的模型，只填可以公开的信息。</small>
        <input aria-label="圈子背景" maxLength={100} value={hint} placeholder="例如，独立乐队的吉他手，周末打球"
            onChange={e=>setHint(e.target.value)}/>
        <button disabled={hint.trim()===(path.circleHint||"")} onClick={()=>{
            savePath({...(findPath(path.id,path.world)||path),circleHint:hint.trim()});
        }}>保存背景</button>
    </details>;
}

export function FamiliarBook({actor,path}:{actor:{id:string;name:string};path:Path}) {
    const [open,setOpen] = useState(false);
    const [mine,setMine] = useState(false);
    const owner = mine ? "user" : actor.id;
    return <div className="ls-card">
        <button style={{background:"none",width:"100%",padding:0,margin:0}} className="ls-line" aria-expanded={open} onClick={()=>setOpen(!open)}>
            <b>熟人簿</b><small>{open?"收起 ︿":"翻一翻 ﹀"}</small>
        </button>
        {open && <>
            <div className="ls-row">
                <button aria-pressed={!mine} className={!mine?"ls-yes":""} onClick={()=>setMine(false)}>{actor.name}的圈子</button>
                <button aria-pressed={mine} className={mine?"ls-yes":""} onClick={()=>setMine(true)}>我的圈子</button>
            </div>
            {!mine && <CircleHint key={JSON.stringify([actor.id,path.world])} path={path}/>}
            <BookRows key={owner} owner={owner}/>
        </>}
    </div>;
}
