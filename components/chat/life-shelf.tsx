"use client";

import { FamiliarBook } from "./familiar-book";
import { useEffect, useMemo, useState } from "react";
import { loadCharacters } from "@/lib/character-storage";
import { loadCharacterWorldGroups } from "@/lib/character-world-storage";
import { loadBindingConfig, loadUserIdentities, resolveBinding } from "@/lib/settings-storage";
import { loadChatScope } from "@/lib/chat-scope-storage";
import { lifeBusy, suggestPath } from "@/lib/life-engine";
import { advanceDay, excluded, later, newPath, pathsChanged, readPaths, savePath, settle, writePaths, type Path } from "@/lib/life-path";

function CurrentPath({ path }: { path: Path }) {
    const [draft, setDraft] = useState(path.idea || "");
    const [rewind, setRewind] = useState(false);
    const [direction, setDirection] = useState(path.focus);
    const [avoid, setAvoid] = useState(path.avoid);
    const dirty = direction !== path.focus || avoid !== path.avoid;
    const blocked = !draft.trim() || excluded(path, draft) || draft.split(/\n/).filter(t=>t.trim()).some((t,i)=>i>2 || t.length>(i?100:180));
    const busy = lifeBusy();
    useEffect(() => { setDraft(path.idea || ""); }, [path.idea]);
    useEffect(() => { setRewind(false); }, [path.log.at(-1)?.at]);
    return <>
        <div className="ls-line"><b>生活节奏</b>
            <select aria-label="生活节奏" value={path.pace} onChange={e=>{
                const pace = Number(e.target.value);
                savePath({...path, pace, next:pace ? later(pace) : 0});
            }}>
                <option value={0}>手动</option><option value={48}>慢一些 · 两天</option>
                <option value={24}>自然 · 一天</option><option value={12}>紧凑 · 半天</option>
            </select>
        </div>
        <label className="ls-line">只过日常<input type="checkbox" checked={!!path.calm} onChange={e=>
            savePath({...path,calm:e.target.checked,days:0,error:undefined,next:path.pace ? later(path.pace) : 0})}/></label>
        <details><summary>节奏说明</summary><small>{path.calm ? "只记平稳的小事，不构思转折。待选的走向和已选后续先放着，关闭后可以接着走。"
            : "手动可暂停自动推进。过一小段日常会立刻记一条近况，有已选后续时先走一段。看看下一步只提议，点「就这样走」才发生。"}</small>
        </details>
        <label className="ls-line">只深爱玩家<input type="checkbox" checked={!!path.devoted} onChange={e=>{
            const devoted = e.target.checked;
            savePath({...path,devoted,...(devoted && {idea:undefined,nextScenes:[],skipped:undefined,error:undefined,days:0})});
        }}/></label>
        <small>仅对当前人物生效。珍惜你，尊重你的选择，和其他人保持友情或工作关系。开启会清掉未发生的提案和后续，保留过去的记录。</small>
        <details className="ls-bounds">
            <summary>惦记的事与边界{dirty && " · 未保存"}</summary>
            <label>最近在意什么<input maxLength={100} value={direction} placeholder="留空，顺着他的经历走" onChange={e=>setDirection(e.target.value)}/></label>
            <label>不想遇见的情节<input maxLength={150} value={avoid} placeholder="用逗号分开" onChange={e=>setAvoid(e.target.value)}/></label>
            <button disabled={!dirty} onClick={()=>savePath({...path,focus:direction,avoid,idea:undefined,nextScenes:[],error:undefined})}>保存并清掉未发生的后续</button>
        </details>
        {!path.calm && path.idea && <div className="ls-card">
            <b>有个转折，尚未发生</b>
            <small>第一行现在发生。可再留两行，往后每次日常发生一行。删掉不喜欢的后续就好。</small>
            <textarea aria-label="修改走向" value={draft} rows={7} maxLength={382} onChange={e=>setDraft(e.target.value)}/>
            {blocked && <small>请检查感情原则和回避词。首行限180字，后两行各限100字。</small>}
            <div className="ls-row">
                <button className="ls-yes" disabled={blocked||dirty||busy} onClick={()=>savePath(settle(path,"keep",draft))}>就这样走</button>
                <button disabled={busy||dirty} onClick={()=>void suggestPath(path)}>换一条</button>
                <button disabled={busy} onClick={()=>savePath(settle(path,"pass"))}>让它过去</button>
            </div>
        </div>}
        {!path.calm && !!path.nextScenes?.length && <details><summary>已选后续 · 还剩 {path.nextScenes.length} 段</summary>
            {path.nextScenes.map((s,i)=><p key={i}>{s}</p>)}
            <button onClick={()=>savePath({...path,nextScenes:[]})}>放下后续</button>
        </details>}
        {(path.calm || !path.idea) && <div className="ls-row">
            <button disabled={busy||dirty} onClick={()=>savePath(advanceDay(path))}>过一小段日常</button>
            {!path.calm && !path.nextScenes?.length && <button className="ls-yes" disabled={busy||dirty} onClick={()=>void suggestPath(path)}>看看下一步</button>}
        </div>}
        {busy && <small role="status">正在等回音…</small>}
        {path.error && <small role="status">{path.error}</small>}
        {path.log.length>0 && <>
            <div className="ls-line"><b>一路走来</b><button disabled={busy || (!path.calm && !!path.idea)} onClick={()=>setRewind(!rewind)}>{rewind ? "取消" : "撤回上一步"}</button></div>
            {rewind && <div className="ls-card"><p>只移除轨迹中的最近一步。已经发出的消息、日记和动态会保留。</p>
                <button disabled={busy || (!path.calm && !!path.idea)} onClick={()=>savePath(settle(path,"undo"))}>确定撤回</button></div>}
            <div className="ls-log">{path.log.slice().reverse().map((event,i)=><div key={i}>
                <small>{new Date(event.at).toLocaleDateString("zh-CN")}　{event.kind==="turn"?"转折":"日常"}</small>
                <p>{event.text}</p></div>)}</div>
        </>}
    </>;
}

export function LifeShelf() {
    const [state, setState] = useState(readPaths);
    const [open,setOpen] = useState(false);
    const [id, select] = useState("");
    useEffect(()=>{
        const sync=()=>setState(readPaths());
        window.addEventListener(pathsChanged,sync);
        return ()=>window.removeEventListener(pathsChanged,sync);
    },[]);
    const scope = loadChatScope();
    const {actors,groups} = useMemo(()=>{
        const worlds=loadCharacterWorldGroups();
        const groups=new Map(worlds.flatMap(g=>g.memberIds.map(member=>[member,g] as const)));
        const bindings=scope.userIdentityId ? loadBindingConfig() : null;
        const identities=bindings ? loadUserIdentities().map(u=>u.id) : [];
        const actors=loadCharacters().filter(c=>{
            if (scope.worldId && groups.get(c.id)?.id!==scope.worldId) return false;
            if (!bindings) return true;
            const bound=resolveBinding(bindings,c.id,"chat").userIdentityId;
            return (bound && identities.includes(bound) ? bound : identities[0])===scope.userIdentityId;
        });
        return {actors,groups};
    },[scope.worldId,scope.userIdentityId]);
    if (scope.chatAccountId) return null;
    const actor = actors.find(c=>c.id===id) || actors[0];
    const world = actor && groups.get(actor.id);
    const path = actor && world && (state.people.find(p=>p.id===actor.id && p.world===world.id) || newPath(actor.id,world.id));
    const waiting = new Set(state.people.filter(p=>!p.calm && p.idea && groups.get(p.id)?.id===p.world).map(p=>p.id));
    return <section className="ls-shelf">
        <style>{`
        .ls-shelf{margin:8px 16px 16px;line-height:1.55;color:var(--c-text);font-size:14px;min-width:0;overflow-wrap:anywhere}
        .ls-shelf button,.ls-shelf select,.ls-shelf input,.ls-shelf textarea{font:inherit;color:inherit;background:var(--c-input,#eee);border:0;border-radius:12px;min-height:41px;padding:8px 12px;max-width:100%}
        .ls-shelf :disabled{opacity:.48}
        .ls-shelf .ls-line,.ls-shelf .ls-row{display:flex;align-items:center;justify-content:space-between;gap:7px;flex-wrap:wrap;margin:10px 0}
        .ls-shelf .ls-row button{flex:auto}
        .ls-shelf .ls-open{width:100%;background:none;letter-spacing:.08em;padding:6px 0;margin:0;min-height:44px}
        .ls-shelf .ls-open b{font-family:serif;font-size:17px}
        .ls-shelf small{font-size:12px;opacity:.78;display:block}
        .ls-shelf .ls-yes{background:#346960;color:white}
        .ls-shelf .ls-card{padding:14px;border-radius:16px;background:rgba(107,154,137,.12);margin:10px 0}
        .ls-shelf input:not([type=checkbox]),.ls-shelf textarea{display:block;width:100%;margin:7px 0 12px;font-size:16px;line-height:1.55}
        .ls-shelf input[type=checkbox]{width:20px;height:20px;min-height:0;accent-color:#346960}
        .ls-shelf .ls-person{font-size:16px;font-weight:600;max-width:72%}
        .ls-shelf summary{cursor:pointer;padding:10px 0}
        .ls-shelf .ls-log{max-height:270px;overflow:auto;padding-left:14px;border-left:2px solid #729d9080}
        .ls-shelf p{margin:4px 0 12px}
        `}</style>
        <button className="ls-line ls-open" aria-expanded={open} onClick={()=>setOpen(!open)}>
            <b>人生轨迹</b><small>{actors.some(c=>waiting.has(c.id)) ? "有新的走向　" : ""}{open?"收起 ︿":"展开 ﹀"}</small>
        </button>
        {open && <>
            <div className="ls-card">
                <label className="ls-line">同一世界的朋友互相串门<input type="checkbox" checked={state.peers} onChange={e=>writePaths({...readPaths(),peers:e.target.checked})}/></label>
                <label className="ls-line">我的公开动态偶遇新面孔<input type="checkbox" checked={state.neighbors} onChange={e=>writePaths({...readPaths(),neighbors:e.target.checked,...(!e.target.checked && {sharedVisits:false})})}/></label>
                <label className="ls-line">让评论区的熟人记住彼此<input type="checkbox" checked={!!state.familiar} onChange={e=>writePaths({...readPaths(),familiar:e.target.checked,...(!e.target.checked && {sharedVisits:false,friendRequests:false})})}/></label>
                <label className="ls-line">允许熟人跨圈来访<input type="checkbox" checked={!!(state.sharedVisits && state.familiar && state.neighbors)}
                    disabled={!state.familiar || !state.neighbors} onChange={e=>writePaths({...readPaths(),sharedVisits:e.target.checked})}/></label>
                <label className="ls-line">允许熟人申请好友<input type="checkbox" checked={!!(state.friendRequests && state.familiar)}
                    disabled={!state.familiar} onChange={e=>writePaths({...readPaths(),friendRequests:e.target.checked})}/></label>
                <label className="ls-line">熟人好友自动发动态<input type="checkbox" checked={!!state.friendPosts}
                    onChange={e=>writePaths({...readPaths(),friendPosts:e.target.checked})}/></label>
                <details><summary>使用说明与用量</summary>
                {state.familiar && state.neighbors
                    ? <small>在同一位朋友的两条不同动态下和同一个人聊过，今后发公开动态时，对方就有机会来串门。点头像看小记，点正文回复。</small>
                    : <small>跨圈来访需先开启「偶遇新面孔」和「让评论区的熟人记住彼此」。</small>}
                <small>先开启「让评论区的熟人记住彼此」。同一世界下，在两条不同公开动态里直接聊过的熟人可以来申请。每天最多一位，申请免费。关掉不会删除已通过的好友。</small>
                <small>仅已通过的好友。前台每天合计最多自动尝试一条，开启「互相串门」后同世界的朋友也可能来评论。每条、每次私聊或评论回复各用一次朋友圈接口。私聊只参考你和这个人的对话及公开往来。</small>

                <small>跨圈仅限同一主号身份、同一世界，发布时须全选。联系人分属多个世界时，先选定一个世界。分组和小号不参与。
                    熟人可参考你们最近两次公开交谈，三天内最多主动来一次，直接回复不限。暂停会在两边生效。关闭跨圈保留留言，停止后续跨圈互动。
                    使用朋友圈接口，每次来访占用一次原有互动机会，选定世界发动态也可能触发请求。
                    串门只在可见好友中抽一人，最多来回一次。你的新面孔只出现在主号对全部联系人可见的动态下。头像在本机绘制。
                    自动日常在打开时按节奏推进，两次日常后尝试新走向，待选期间暂停。日常免费，串门、新面孔、回复和新走向使用朋友圈接口。构思走向会参考该角色最近最多六条主号私聊文字。
                    回避词按字面筛选新走向。确定前可以修改，手动模式可暂停推进。
                </small></details>
            </div>
            {actor && world && path ? <>
                <div className="ls-line"><select className="ls-person" aria-label="选择人物" value={actor.id} onChange={e=>select(e.target.value)}>
                    {actors.map(c=><option key={c.id} value={c.id}>{c.name}{waiting.has(c.id)?" · 待选":""}</option>)}
                </select><small>{world.name}</small></div>
                {state.familiar && <FamiliarBook actor={actor} path={path}/>}
                <CurrentPath key={JSON.stringify([actor.id,world.id])} path={path}/>
            </>:<p>这个世界还没有人。</p>}
        </>}
    </section>;
}
