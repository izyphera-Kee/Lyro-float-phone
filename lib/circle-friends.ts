// Friends are scoped to a main identity and a world. Do not add synthetic
// characters to the address book: doing so would invalidate past public audiences.
import { kvGet, kvSet, registerDynamicPrefix, registerKvMigration } from "./kv-db";
import { loadCharacters } from "./character-storage";
import { loadCharacterWorldGroups } from "./character-world-storage";
import { loadChatScope, resolveBoundUserIdentityId } from "./chat-scope-storage";
import { loadChatContacts } from "./chat-storage";
import { loadAllMomentComments, loadMomentPosts } from "./moments-storage";
import { loadUserIdentities } from "./settings-storage";
import { conflictsWithDevotion, excluded, readPaths } from "./life-path";
import { audienceCheck } from "./shared-visitors";

const key = "ai_phone_circle_friends_v1";
registerKvMigration(key);
registerDynamicPrefix(key+"_dm_");
const day = 86400000;
type Ask = (id:string,instruction:string,data:unknown)=>Promise<unknown>;
type Person = {id:string; world:string; user:string|null; name:string; voice:string; host?:string; tie:string};
type Friend = Person & {since:number; next:number};
export type FriendPost = {id:string; authorType:"friend"; authorId:string; name:string; createdAt:string;
    content:string; comments:{name:string;content:string; mine?:boolean; peer?:string}[]; liked?:boolean};
type Request = Person & {at:number; reason:string};
type Book = {pending:Request[]; ignored:string[]; friends:Friend[]; posts:FriendPost[]; offered?:number; attempted?:number};
type Line = {mine:boolean; text:string; at:number};
const token = (f:Person)=>JSON.stringify([f.user,f.world,f.id]);
function read(): Book {
    const raw=kvGet(key);
    return raw ? JSON.parse(raw) : {pending:[],ignored:[],friends:[],posts:[]};
}
// Render-only snapshots share one parse across cards. Mutators always use read().
let cached:{raw:string|null; book:Book}|undefined;
function snapshot() {
    const raw=kvGet(key);
    if (!cached || cached.raw!==raw) cached={raw,book:read()};
    return cached.book;
}
export function pendingFriends() {
    return snapshot().pending.length ? friendView().pending.length : 0;
}
function notify() {
    window.dispatchEvent(new Event("moments-updated"));
}
function write(b:Book) {
    kvSet(key,JSON.stringify(b));
    notify();
}
function context() {
    const scope=loadChatScope();
    const user=scope.userIdentityId || resolveBoundUserIdentityId();
    const worlds=loadCharacterWorldGroups();
    let contacts:Set<string>|undefined;
    const ids=(world:string)=>{
        const active=contacts ??= new Set(loadChatContacts().map(c=>c.characterId));
        return (worlds.find(g=>g.id===world)?.memberIds || []).filter(id=>active.has(id) && resolveBoundUserIdentityId(id)===user);
    };
    const visible=(p:Person)=>!scope.chatAccountId && p.user===user && (!scope.worldId || p.world===scope.worldId)
        && worlds.some(g=>g.id===p.world);
    return {user,ids,visible,player:loadUserIdentities().find(u=>u.id===user)?.name || "我"};
}
function matches(p:Person,id:string) {
    return p.id===id && context().visible(p);
}
function getFriend(id:string) {
    return snapshot().friends.find(f=>matches(f,id));
}
export function friendForPost(post:FriendPost) {
    const {visible}=context();
    return snapshot().friends.find(f=>token(f)===post.authorId && visible(f));
}
export const paused=(id:string)=>!!readPaths().quietFaces?.includes(id);
export function friendView() {
    const b=snapshot(), cfg=readPaths();
    if (!b.friends.length && !b.pending.length) return {friends:[],pending:[],posts:[]};
    const {visible}=context();
    const friends=b.friends.filter(visible);
    const pending=cfg.friendRequests && cfg.familiar ? b.pending.filter(p=>visible(p) && !paused(p.id)) : [];
    const tokens=new Set(friends.map(token));
    return {friends,pending,posts:b.posts.filter(p=>tokens.has(p.authorId))};
}

// Use live posts and both ends of a direct reply. Likes, name matches, group-only
// or alternate-account posts and multiple replies on one post cannot qualify.
function introductions() {
    const ctx=context(), check=audienceCheck(), user=ctx.user;
    const cfg=readPaths(), multiple=loadUserIdentities().length>1;
    const posts=new Map<string,{host?:string; world:string}>();
    const hosts=new Map<string,string>();
    const groups=new Map<string,string[]>();
    for (const g of loadCharacterWorldGroups()) {
        const ids=ctx.ids(g.id);
        groups.set(g.id,ids);
        for (const id of ids) hosts.set(id,g.id);
    }
    for (const p of loadMomentPosts()) {
        if (p.chatAccountId || p.publicAudience===false || (p.userIdentityId && p.userIdentityId!==user)) continue;
        if (p.authorType==="user") {
            const a=check(p);
            if (a && a.user===user) posts.set(p.id,{world:a.world});
        } else {
            const world=hosts.get(p.authorId);
            if (world && groups.get(world)?.every(id=>id===p.authorId || p.visibility.includes(id)))
                posts.set(p.id,{world,host:p.authorId});
        }
    }
    const rows=new Map(loadAllMomentComments().filter(m=>!m.chatAccountId && posts.has(m.postId)).map(m=>[m.id,m]));
    const pool=new Map<string,{person:Person; history:Map<string,{at:string;me:string;them:string}>}>();
    for (const m of rows.values()) {
        const root=m.replyToCommentId && rows.get(m.replyToCommentId);
        if (!root || m.postId!==root.postId || root.createdAt>m.createdAt ||
            (m.replyToAuthorId && m.replyToAuthorId!==root.authorId)) continue;
        const [me,npc]=m.authorType==="user"?[m,root]:[root,m];
        if (me.authorType!=="user" || me.authorId!=="user" || npc.authorType!=="npc" || !npc.face ||
            !npc.authorId || !npc.authorName || !me.content.trim() || !npc.content.trim() ||
            (me.userIdentityId ? me.userIdentityId!==user : multiple)) continue;
        const {host,world}=posts.get(m.postId)!;
        const {scope,via,voice,tie}=npc.face;
        if (scope!==JSON.stringify([host||"user",host?world:null,user]) ||
            (via && (host || via.world!==world || hosts.get(via.host)!==world)) || cfg.quietFaces?.includes(npc.authorId)) continue;
        const person={user,world,id:npc.authorId,name:npc.authorName,voice,tie,host:host||via?.host};
        if (!ctx.visible(person)) continue;
        const k=token(person), row=pool.get(k)||{person,history:new Map()};
        if (row.person.name!==person.name || row.person.host!==person.host) continue;
        if ((row.history.get(m.postId)?.at||"")<=m.createdAt) row.history.set(m.postId,{at:m.createdAt,
            me:me.content.slice(0,100),them:npc.content.slice(0,100)});
        pool.set(k,row);
    }
    return [...pool.values()].filter(v=>v.history.size>=2).map(v=>({person:v.person,
        history:[...v.history.values()].sort((a,b)=>b.at.localeCompare(a.at)).slice(0,2)}));
}
export function inviteFriend() {
    const cfg=readPaths();
    if (!cfg.friendRequests || !cfg.familiar || loadChatScope().chatAccountId) return;
    const b=read(), now=Date.now(), ctx=context();
    if (b.pending.some(ctx.visible)) {
        const live=introductions();
        const previous=b.pending.length;
        b.pending=b.pending.filter(p=>!ctx.visible(p) || paused(p.id) || live.some(v=>token(v.person)===token(p)));
        if (b.pending.length!==previous) write(b);
        if (b.pending.some(p=>ctx.visible(p) && !paused(p.id))) return;
    }
    if (b.offered && now-b.offered<day) return;
    const pool=introductions().filter(({person:p})=>!b.ignored.includes(token(p)) && !b.friends.some(f=>f.id===p.id));
    if (!pool.length) return;
    const {person}=pool[Math.floor(Math.random()*pool.length)];
    const through=loadCharacters().find(c=>c.id===person.host)?.name;
    const reason=through ? "在"+through+"的评论区聊过，要不要加个好友？" : "在评论区碰到好几次了，加个好友呀？";
    b.pending.push({...person,at:now,reason});
    b.offered=now;
    write(b);
}
export function decideFriend(id:string,accept:boolean) {
    const b=read(), p=b.pending.find(x=>matches(x,id));
    if (!p || !friendView().pending.some(x=>token(x)===token(p))) return false;
    b.pending=b.pending.filter(x=>token(x)!==token(p));
    if (!accept) b.ignored.push(token(p));
    else {
        const found=introductions().find(x=>token(x.person)===token(p) && x.person.name===p.name);
        if (!found || b.friends.some(f=>f.id===id)) {write(b);return false;}
        b.friends.push({...found.person,since:Date.now(),next:Date.now()+300000+Math.random()*1800000});
    }
    write(b);
    return true;
}
const chatKey=(f:Friend)=>key+"_dm_"+token(f);
export function friendMessages(id:string):Line[] {
    const f=getFriend(id);
    return f ? JSON.parse(kvGet(chatKey(f))||"[]") : [];
}
export function clearFriendMessages(id:string) {
    const f=getFriend(id);
    if (f) {kvSet(chatKey(f),"[]");notify();}
}
const running=new Set<string>();
export const friendBusy=(id:string)=>running.has(id);
function line(value:unknown,max:number) {
    return typeof value==="string" && value.length<=max && !/[<>\[\]{}]/.test(value) &&
        !conflictsWithDevotion(value) ? value.trim() : "";
}
const boundary="只写普通朋友间的日常。尊重个人边界，不发展恋情、试探感情、捏造传闻或推动重大转折，不替玩家行动。";
function profile(f:Friend) {
    return {name:f.name,voice:f.voice,tie:f.tie,metThrough:loadCharacters().find(c=>c.id===f.host)?.name};
}
const failure="这次没收到回音，请检查朋友圈接口，稍后再试。";
export async function sendFriend(id:string,ask:Ask,text?:string) {
    const f=getFriend(id);
    if (!f || paused(id) || running.has(id)) return "暂时无法私聊。";
    const history=friendMessages(id);
    if (text?.trim()) history.push({mine:true,text:text.trim().slice(0,1000),at:Date.now()});
    else if (!history.at(-1)?.mine) return "请先写点什么。";
    const ticket=JSON.stringify(history);
    running.add(id);
    kvSet(chatKey(f),ticket);
    notify();
    try {
        const response=await ask("",boundary+'你是这位熟人，正在与玩家私聊。延续之前说话的语气和话题，区分公开和私下说过的话。只返回 {"text":"你的自然回复，300字内"}。',
            {you:profile(f),player:context().player,publicExchanges:introductions().find(v=>token(v.person)===token(f))?.history,
             publicPosts:friendView().posts.filter(p=>p.authorId===token(f)).slice(0,2).map(p=>p.content),messages:history.slice(-16)}) as {text?:unknown};
        const reply=line(response?.text,400);
        if (!reply) return failure;
        if (!getFriend(id) || paused(id) || kvGet(chatKey(f))!==ticket) return "会话已变化，已放下这次回复。";
        kvSet(chatKey(f),JSON.stringify([...history,{mine:false,text:reply,at:Date.now()}]));
        return "";
    } catch {return failure;}
    finally {running.delete(id);notify();}
}

// The public route never reads the DM store, any character chat, or a private
// persona. One optional guest uses only publicly configured circle information.
function publicInput(f:Friend) {
    const cfg=readPaths(), ids=context().ids(f.world);
    const cast=cfg.peers ? loadCharacters().filter(c=>ids.includes(c.id)).map(c=>({
        id:c.id,name:c.name,background:cfg.people.find(p=>p.id===c.id && p.world===f.world)?.circleHint,
    })) : [];
    const previous=friendView().posts.filter(p=>p.authorId===token(f)).slice(0,3).map(p=>p.content);
    return {author:profile(f),cast,previous};
}
export async function publishFriend(id:string,ask:Ask,automatic=false) {
    const f=getFriend(id);
    if (!f || paused(id) || running.has(id) || (automatic && !readPaths().friendPosts)) return "暂时无法更新。";
    const input=publicInput(f);
    const host=input.cast.find(c=>c.id===f.host);
    const peer=host && Math.random()<0.7 ? host : input.cast[Math.floor(Math.random()*input.cast.length)];
    const data={author:input.author,previous:input.previous,guest:peer && {name:peer.name,background:peer.background}};
    running.add(id);
    notify();
    try {
        const result=await ask("",boundary+'为作者写一条自己的公开朋友圈，具体写最近在忙的小事或兴趣，和上次有延续也有新鲜感。不复述私聊。只有提供guest时才可由这位朋友根据公开内容留一句评论，没交情不装熟，可不评论。返回 {"post":"作者的动态，120字内","comment":"可选的朋友短评","reply":"作者可选的接话"}。',data) as Record<string,unknown>;
        const content=line(result?.post,180), comment=line(result?.comment,100), reply=line(result?.reply,100);
        if (!content || input.previous.includes(content)) return failure;
        if (!getFriend(id) || paused(id) || (automatic && !readPaths().friendPosts) ||
            JSON.stringify(publicInput(f))!==JSON.stringify(input)) return "设置或动态有变化，已取消。";
        const paths=readPaths().people.filter(p=>p.world===f.world && (p.id===peer?.id || p.id===f.host));
        if (paths.some(p=>excluded(p,[content,comment,reply].join(" ")))) return "这条动态碰到了设定的边界，已放下。";
        const b=read();
        const post:FriendPost={id:"friend_"+(crypto.randomUUID?.() || Date.now()+"_"+Math.random()),authorType:"friend",
            authorId:token(f),name:f.name,createdAt:new Date().toISOString(),content,comments:[]};
        if (peer && comment) {
            post.comments.push({name:peer.name,peer:peer.id,content:comment});
            if (reply) post.comments.push({name:f.name,content:reply});
        }
        b.posts.unshift(post);
        const current=b.friends.find(v=>token(v)===token(f))!;
        current.next=Date.now()+day*(1+Math.random()*2);
        write(b);
        return "";
    } catch {return failure;}
    finally {running.delete(id);notify();}
}
function postOwner(postId:string) {
    const b=read(), post=b.posts.find(p=>p.id===postId);
    if (!post) return;
    const ctx=context(), f=b.friends.find(v=>token(v)===post.authorId && ctx.visible(v));
    if (f) return {b,post,f};
}
export function changeFriendPost(postId:string,remove=false) {
    const current=postOwner(postId);
    if (!current) return;
    const {b,post}=current;
    if (remove) b.posts=b.posts.filter(p=>p.id!==postId);
    else post.liked=!post.liked;
    write(b);
}
export async function commentFriend(postId:string,ask:Ask,text:string) {
    const current=postOwner(postId);
    if (!current || !text.trim()) return "没有可见的动态。";
    const {b,post,f}=current;
    if (running.has(f.id) || paused(f.id)) return "请稍后再试。";
    const player=context().player;
    post.comments.push({name:player,content:text.trim().slice(0,240),mine:true});
    const ticket=JSON.stringify(post.comments);
    running.add(f.id);
    write(b);
    try {
        const result=await ask("",boundary+'你是作者，就玩家给你的公开留言简短回复。可沉默，返回 {"text":"短评"}。',
            {author:profile(f),player,post:post.content,comments:post.comments.slice(-6).map(({name,content})=>({name,content}))}) as {text?:unknown};
        const reply=line(result?.text,150);
        const live=postOwner(postId);
        if (reply && live && !paused(f.id) && JSON.stringify(live.post.comments)===ticket) {
            live.post.comments.push({name:f.name,content:reply});
            write(live.b);
        }
        return "";
    } catch {return "评论已保存，这次没有收到回复。";}
    finally {running.delete(f.id);notify();}
}

let checkAfter=0;
export function tickFriends(ask:Ask) {
    const now=Date.now();
    if (now<checkAfter || running.size) return;
    const cfg=readPaths();
    if ((!cfg.friendRequests && !cfg.friendPosts) || loadChatScope().chatAccountId) return;
    checkAfter=now+60000;
    inviteFriend();
    if (!cfg.friendPosts) return;
    const b=read();
    if (b.attempted && now-b.attempted<day) return;
    const {visible}=context();
    const due=b.friends.filter(f=>visible(f) && !paused(f.id) && f.next<=now).sort((a,b)=>a.next-b.next)[0];
    if (!due) return;
    // Claim before the request. Failed responses must never create a paid retry loop.
    b.attempted=now;
    due.next=now+day;
    write(b);
    void publishFriend(due.id,ask,true);
}
