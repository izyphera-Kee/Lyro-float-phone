"use client";

import { LifeShelf } from "./life-shelf";
import { memo, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { neighborAvatar } from "./neighbor-avatar";
import { pathsChanged, readPaths } from "@/lib/life-path";
import { loadCharacterWorldGroups } from "@/lib/character-world-storage";
import { quietFace } from "@/lib/familiar-faces";
import { ask } from "@/lib/life-engine";
import { changeFriendPost, clearFriendMessages, commentFriend, decideFriend, friendBusy, friendMessages, friendForPost,
    friendView, pendingFriends, inviteFriend, paused, publishFriend, sendFriend, type FriendPost } from "@/lib/circle-friends";

const openEvent="float-open-circle-chat";
function Portrait({name}:{name:string}) {
    return <img src={neighborAvatar(name)} alt="" width={40} height={40} style={{borderRadius:"50%",flexShrink:0}}/>;
}
function Conversation({id,close}:{id:string;close:()=>void}) {
    const friend=friendView().friends.find(f=>f.id===id);
    const [draft,setDraft]=useState("");
    const [notice,report]=useState("");
    const [confirm,askClear]=useState(false);
    const list=useRef<HTMLDivElement>(null);
    const messages=friendMessages(id);
    const busy=friendBusy(id), quiet=paused(id);
    useEffect(()=>{
        const el=list.current;
        if (el) el.scrollTop=el.scrollHeight;
    },[messages.length,busy]);
    if (!friend) return null;
    async function submit(text?:string) {
        report("");
        setDraft("");
        report(await sendFriend(id,ask,text));
    }
    return createPortal(<div className="modal-overlay" data-ui="modal" onClick={close}>
        <section role="dialog" aria-modal="true" aria-label={friend.name+"的私聊"} className="modal-dialog feed-post-edit-dialog circle-dm"
            data-ui="modal-dialog" onKeyDown={e=>{if(e.key==="Escape")close();}} onClick={e=>e.stopPropagation()}>
            <header className="cf-row"><Portrait name={friend.name}/><strong style={{flex:1}}>{friend.name}</strong>
                <button onClick={close}>关闭</button></header>
            <div ref={list} style={{overflowY:"auto",height:"42dvh",padding:"8px 2px"}}>
                <small>仅你和对方可见 · 使用朋友圈接口</small>
                {!messages.length && <p style={{textAlign:"center",marginTop:36}}>你们已经是好友了，打声招呼吧。</p>}
                {messages.map((m,i)=><div key={i} style={{display:"flex",justifyContent:m.mine?"flex-end":"flex-start",margin:"12px 0"}}>
                    <span style={{background:m.mine?"#346960":"var(--c-input,#eceee9)",color:m.mine?"white":"inherit",
                        whiteSpace:"pre-wrap",padding:"9px 13px",borderRadius:15,maxWidth:"84%"}}>{m.text}</span>
                </div>)}
                {busy && <small role="status">等对方回音…</small>}
            </div>
            {notice && <small role="status">{notice}</small>}
            {quiet ? <button onClick={()=>quietFace(id,false)}>恢复互动</button> :
                <form className="cf-row" onSubmit={e=>{e.preventDefault();if(draft.trim()&&!busy)void submit(draft);}}>
                    <input placeholder="发消息…" aria-label="私聊消息" maxLength={1000} value={draft} onChange={e=>setDraft(e.target.value)}/>
                    <button className="cf-main" disabled={!draft.trim()||busy}>发送</button>
                </form>}
            <div className="cf-row" style={{flexWrap:"wrap"}}>
                {!busy && !quiet && messages.at(-1)?.mine && <button onClick={()=>void submit()}>再等一次回复</button>}
                {!!messages.length && <button onClick={()=>{if(confirm) {clearFriendMessages(id);report("");}askClear(!confirm);}}>
                    {confirm?"确认清空私聊":"清空记录"}</button>}
                {confirm && <button onClick={()=>askClear(false)}>取消</button>}
            </div>
        </section>
    </div>,document.body);
}
export const FriendInbox=memo(function FriendInbox() {
    const [menu,setMenu]=useState(false);
    const trigger=useRef<HTMLButtonElement>(null);
    const close=()=>{setMenu(false);trigger.current?.focus({preventScroll:true});};
    const [,update]=useState(0);
    const [opened,open]=useState("");
    const [notice,report]=useState("");
    const {friends,pending}=menu ? friendView() : {friends:[],pending:[]};
    const count=menu ? pending.length : pendingFriends();
    const cfg=menu ? readPaths() : undefined;
    useEffect(()=>{
        const sync=()=>update(x=>x+1);
        const show=(e:Event)=>open((e as CustomEvent<string>).detail);
        const on=()=>{const current=readPaths();return !!(current.friendRequests && current.familiar);};
        let enabled=on();
        const changed=()=>{
            sync();
            const next=on();
            if (next && !enabled) inviteFriend();
            enabled=next;
        };
        window.addEventListener("moments-updated",sync);
        window.addEventListener(openEvent,show);
        window.addEventListener(pathsChanged,changed);
        return ()=>{
            window.removeEventListener("moments-updated",sync);
            window.removeEventListener(openEvent,show);
            window.removeEventListener(pathsChanged,changed);
        };
    },[]);
    const worlds=menu && (friends.length || pending.length) ? loadCharacterWorldGroups() : [];
    const world=(id:string)=>worlds.find(g=>g.id===id)?.name;
    const hasInbox=cfg?.friendRequests || friends.length>0 || pending.length>0;
    return <>
        <button ref={trigger} type="button" aria-haspopup="dialog" aria-expanded={menu}
            aria-label={count ? "朋友圈设置，收到好友申请" : "朋友圈设置"} title="人生轨迹和熟人好友"
            onClick={()=>setMenu(true)} style={{background:"none",border:0,color:"inherit",width:40,height:42,
                flexShrink:0,display:"grid",placeItems:"center",position:"relative",padding:0,cursor:"pointer"}}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/>
            </svg>
            {count>0 && <span style={{position:"absolute",right:3,top:6,width:7,height:7,borderRadius:7,background:"#c76557"}}/>}
        </button>
        <style>{`
        .moments-feed-page .page-header-right:has([aria-haspopup="dialog"]){display:flex;align-items:center;justify-content:flex-end;justify-self:end;position:relative;width:84px;min-width:84px;gap:4px;flex-shrink:0}
        .cf-panel,.cf-post,.circle-dm{line-height:1.55;font-size:14px;color:var(--c-text);overflow-wrap:anywhere}
        .cf-panel{margin:0 16px 18px;padding:12px 14px;border-radius:18px;background:rgba(90,142,128,.1)}
        .cf-panel summary{cursor:pointer;padding:6px 0}
        .cf-row{display:flex;align-items:center;gap:8px;margin:8px 0}
        .cf-panel small,.cf-post small,.circle-dm small{display:block;opacity:.75;font-size:12px}
        :is(.cf-panel,.cf-post,.circle-dm) :is(button,input){font:inherit;color:inherit;padding:8px 12px;min-height:40px;border:none;border-radius:13px;background:var(--c-input,#eee)}
        :is(.cf-post,.circle-dm) input{min-width:0;flex:1;font-size:16px}
        :is(.cf-panel,.cf-post,.circle-dm) button.cf-main{background:#346960;color:white}
        :is(.cf-panel,.cf-post,.circle-dm) button:disabled{opacity:.45}
        .circle-dm{display:flex;flex-direction:column;padding:16px;max-height:85dvh;overflow:auto;width:min(92vw,420px)}
        .cf-post{padding:10px 16px 18px;margin-bottom:16px;border-bottom:2px solid var(--c-card-border,#eee)}
        `}</style>
        {menu && createPortal(<div className="modal-overlay" data-ui="modal" onClick={close}
            onKeyDown={e=>{if(e.key==="Escape")close();}}>
            <section className="modal-dialog feed-post-edit-dialog" data-ui="modal-dialog" role="dialog" aria-modal="true"
                aria-label="朋友圈设置" onClick={e=>e.stopPropagation()} style={{width:"min(92vw,440px)",maxHeight:"78dvh",
                    padding:0,overflow:"hidden",display:"flex",flexDirection:"column"}}>
                <header className="cf-row" style={{padding:"4px 18px",justifyContent:"space-between",flexShrink:0}}>
                    <strong>朋友圈</strong>
                    <button type="button" autoFocus onClick={close} style={{padding:"10px 6px",color:"inherit",border:0,background:"none"}}>完成</button>
                </header>
                <div style={{overflowY:"auto",minHeight:0,overscrollBehavior:"contain",touchAction:"pan-y",textAlign:"left"}}>
                    <LifeShelf/>
                    {hasInbox && <section className="cf-panel">
                        {pending.map(p=><div key={p.id}>
                            <div className="cf-row"><Portrait name={p.name}/><div><b>{p.name} 想加你为好友</b><small>{world(p.world)} · {p.tie}</small></div></div>
                            <p>{p.reason}</p>
                            <div className="cf-row">
                                <button className="cf-main" onClick={()=>{if(decideFriend(p.id,true)){report("");open(p.id);}else report("公开往来已变化，这次申请已失效。");}}>通过</button>
                                <button onClick={()=>{decideFriend(p.id,false);report("已婉拒，对方不会再来申请。");}}>婉拒</button>
                            </div>
                        </div>)}
                        <details>
                            <summary><b>熟人好友</b>　{friends.length} 位 · 私聊与动态</summary>
                            {!friends.length && <small>通过申请后，点这里就能找到对方。</small>}
                            {friends.map(f=><div key={f.id} style={{borderTop:"1px solid #819c9138",padding:"8px 0"}}>
                                <div className="cf-row"><Portrait name={f.name}/><div style={{flex:1}}><strong>{f.name}</strong>
                                    <small>{world(f.world)} · {f.tie}</small></div><button className="cf-main" onClick={()=>open(f.id)}>私聊</button></div>
                                <div className="cf-row" style={{flexWrap:"wrap"}}>
                                    <button disabled={paused(f.id)||friendBusy(f.id)} onClick={async()=>{
                                        report("正在看看近况…");const error=await publishFriend(f.id,ask);report(error||f.name+" 刚发了一条动态，往下翻翻。");
                                    }}>看看新动态</button>
                                    <button onClick={()=>quietFace(f.id,!paused(f.id))}>{paused(f.id)?"恢复互动":"暂停互动"}</button>
                                </div>
                            </div>)}
                            {!!friends.length && <small>看看新动态会用一次朋友圈接口。暂停后，对方不再回复或发新动态，原有记录保留。</small>}
                        </details>
                        {notice && <small role="status">{notice}</small>}
                    </section>}
                </div>
            </section>
        </div>,document.body)}
        {opened && <Conversation key={opened} id={opened} close={()=>open("")}/>}
    </>;
});
export function FriendCard({post}:{post:FriendPost}) {
    const [draft,change]=useState("");
    const [notice,report]=useState("");
    const [confirm,askDelete]=useState(false);
    const [,refresh]=useState(0);
    useEffect(()=>{
        const sync=()=>refresh(n=>n+1);
        window.addEventListener(pathsChanged,sync);
        return ()=>window.removeEventListener(pathsChanged,sync);
    },[]);
    const f=friendForPost(post);
    if (!f) return null;
    return <article className="cf-post feed-post" data-moment-post-id={post.id}>
        <div className="cf-row"><Portrait name={post.name}/>
            <div style={{flex:1}}><b style={{fontSize:16}}>{post.name}</b>
                <small>{new Date(post.createdAt).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})}</small></div>
            <button onClick={()=>window.dispatchEvent(new CustomEvent(openEvent,{detail:f.id}))}>私聊</button>
        </div>
        <p style={{fontSize:16,whiteSpace:"pre-wrap",margin:"14px 0"}}>{post.content}</p>
        <div className="cf-row">
            <button aria-pressed={!!post.liked} onClick={()=>changeFriendPost(post.id)}>{post.liked?"♥ 已赞":"♡ 赞"}</button>
            <button onClick={()=>{if(confirm)changeFriendPost(post.id,true);askDelete(!confirm);}}>{confirm?"确认删除":"删除"}</button>
            {confirm && <button onClick={()=>askDelete(false)}>取消</button>}
        </div>
        {post.comments.map((m,i)=><p key={i} style={{margin:"6px 0"}}><b>{m.mine?"我":m.name}　</b>{m.content}</p>)}
        {!paused(f.id) && <form className="cf-row" onSubmit={async e=>{
            e.preventDefault();if (!draft.trim()||friendBusy(f.id))return;
            const text=draft;change("");report("");report(await commentFriend(post.id,ask,text));
        }}>
            <input value={draft} onChange={e=>change(e.target.value)} placeholder={"评论 "+post.name+"…"} maxLength={240}/>
            <button className="cf-main" disabled={friendBusy(f.id)||!draft.trim()}>评论</button>
        </form>}
        {notice && <small role="status">{notice}</small>}
    </article>;
}
