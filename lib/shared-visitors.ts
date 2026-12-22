// Only two-person, public exchanges can introduce someone. Read live rows again
// after generation instead of keeping a second friendship or chat database.
import { loadCharacters } from "./character-storage";
import { loadChatContacts } from "./chat-storage";
import { loadCharacterWorldGroups } from "./character-world-storage";
import { loadChatScope } from "./chat-scope-storage";
import { loadUserIdentities, loadBindingConfig, resolveBinding } from "./settings-storage";
import { readPaths, excluded, findPath } from "./life-path";
import { loadAllMomentComments, loadMomentPosts, addMomentComment } from "./moments-storage";
import type { MomentComment, MomentPost } from "./moments-types";

const day = 86400000;
const key = (name: string) => name.normalize("NFKC").replace(/[\s@＠]/g,"").toLowerCase();
const line = (value:unknown, max:number) => typeof value==="string" && value.length<=max &&
    !/[<>\[\]{}\x00-\x1f]/.test(value) ? value.trim() : "";
export const sharing = () => {
    const p = readPaths();
    return !!(p.familiar && p.neighbors && p.sharedVisits);
};

// World-wide means all current contacts in that world. A manual subset never
// qualifies just because it happens to contain everyone from one world.
export function audienceCheck() {
    // Parse large identity and contact records once per synchronous pass.
    const contacts=new Set(loadChatContacts().map(c=>c.characterId));
    const users=loadUserIdentities().map(u=>u.id);
    const bindings=loadBindingConfig();
    const worlds=new Map<string,string>();
    for (const g of loadCharacterWorldGroups()) {
        for (const id of g.memberIds) worlds.set(id,g.id);
    }
    const owners=new Map<string,string|null>();
    function owner(id:string) {
        if (!owners.has(id)) {
            const bound=resolveBinding(bindings,id,"chat").userIdentityId;
            owners.set(id,bound && users.includes(bound) ? bound : users[0] || null);
        }
        return owners.get(id);
    }
    return (post:MomentPost) => {
        if (post.authorType!=="user" || post.chatAccountId || post.publicAudience===false || !post.visibility.length) return;
        const ids=new Set(post.visibility);
        const world=worlds.get(post.visibility[0]);
        if (!world || (post.publicWorldId && post.publicWorldId!==world)) return;
        const user=post.userIdentityId || null;
        if (user ? !users.includes(user) : users.length>0) return;
        for (const id of ids) if (!contacts.has(id) || worlds.get(id)!==world || owner(id)!==user) return;
        for (const id of contacts) if ((!post.publicWorldId || worlds.get(id)===world) && !ids.has(id)) return;
        return {world,ids,user};
    };
}
export function publicAudience(post:MomentPost) {
    return audienceCheck()(post);
}

type Exchange = {at:number; player:string; visitor:string};
type Source = {id:string; name:string; host:string; world:string; tie:string; voice:string;
    recent:string; attitude:string; history:Exchange[]; visited:number};
type Ask = (id:string, instruction:string, data:unknown)=>Promise<unknown>;

function options(post:MomentPost, parentId?:string, target?:string) {
    if (!sharing()) return [];
    const check=audienceCheck();
    const audience=check(post);
    if (!audience) return [];
    const {world,ids,user}=audience;
    const view=loadChatScope();
    if (view.chatAccountId || (view.worldId && view.worldId!==world) ||
        (view.userIdentityId && view.userIdentityId!==user)) return [];
    const now=Date.now(), sent=Date.parse(post.createdAt);
    if (!Number.isFinite(sent) || sent>now || (!parentId && now-sent>day)) return [];
    const users=loadUserIdentities(), chars=loadCharacters();
    const denied=new Set([...users.map(u=>u.name), ...chars.map(c=>c.name),
        "我","本人","玩家","用户","NPC","user","system","assistant","发布者"].map(key));
    const hosts=new Map(chars.filter(c=>ids.has(c.id)).map(c=>[c.id,c.name]));
    const muted=new Set(readPaths().quietFaces);
    const posts=new Map<string,MomentPost>();
    const mine=new Map<string,MomentPost>();
    for (const p of loadMomentPosts()) {
        if (p.chatAccountId || (p.userIdentityId && p.userIdentityId!==user)) continue;
        if (p.authorType==="user") {
            if ((p.userIdentityId||null)===user) mine.set(p.id,p);
        } else if (hosts.has(p.authorId) && p.publicAudience!==false && Date.parse(p.createdAt)<=sent &&
            [...ids].every(id=>id===p.authorId || p.visibility.includes(id))) posts.set(p.id,p);
    }
    const comments=new Map<string,MomentComment>();
    const prior=new Map<string,MomentComment>();
    const lastVisit=new Map<string,number>();
    const thread:MomentComment[]=[];
    const taken=new Map<string,Set<string>>();
    for (const m of loadAllMomentComments()) {
        if (m.chatAccountId) continue;
        if (mine.has(m.postId)) {
            if (m.postId===post.id) thread.push(m);
            if (m.authorType!=="npc" || !m.authorName) continue;
            const name=key(m.authorName);
            const owners=taken.get(name) || new Set<string>();
            owners.add(m.authorId);
            taken.set(name,owners);
            if (m.face?.via?.world===world && m.face.scope===JSON.stringify(["user",null,user])) {
                if (!m.replyToCommentId) lastVisit.set(m.authorId,Math.max(lastVisit.get(m.authorId)||0,Date.parse(m.createdAt)));
                if (check(mine.get(m.postId)!)?.world===world && (prior.get(m.authorId)?.createdAt || "")<=m.createdAt)
                    prior.set(m.authorId,m);
            }
            continue;
        }
        if (!posts.has(m.postId) || !(Date.parse(m.createdAt)<=sent && Date.parse(m.createdAt)>=Date.parse(posts.get(m.postId)!.createdAt))) continue;
        if (m.authorType==="user" && (m.authorId!=="user" ||
            (m.userIdentityId ? m.userIdentityId!==user : users.length>1))) continue;
        if (m.authorType==="user" || m.authorType==="npc") comments.set(m.id,m);
    }
    const parent=thread.find(m=>!!parentId && m.id===parentId && m.authorType==="user" && m.authorId==="user");
    const original=thread.find(m=>m.id===parent?.replyToCommentId && m.authorType==="npc");
    if (parentId && (!parent || !original?.face?.via || original.authorName!==target ||
        (parent.replyToAuthorId && parent.replyToAuthorId!==original.authorId) ||
        original.face.via.world!==world || original.face.scope!==JSON.stringify(["user",null,user]) ||
        (parent.userIdentityId ? parent.userIdentityId!==user : users.length>1) ||
        thread.some(m=>m.authorType==="npc" && m.replyToCommentId===parentId))) return [];
    if (!parentId && thread.some(m=>m.face?.via)) return [];

    const people=new Map<string,{source:Source;talk:Map<string,Exchange>}>();
    for (const m of comments.values()) {
        const root=m.replyToCommentId && comments.get(m.replyToCommentId);
        if (!root || root.postId!==m.postId || root.authorType===m.authorType || root.createdAt>m.createdAt ||
            (m.replyToAuthorId && m.replyToAuthorId!==root.authorId && m.replyToAuthorId!==root.authorName)) continue;
        const [npc,me]=m.authorType==="npc"?[m,root]:[root,m];
        const host=posts.get(m.postId)!.authorId;
        if (!npc.face || npc.face.via || npc.face.scope!==JSON.stringify([host,world,user]) ||
            !npc.authorName || !npc.authorId || muted.has(npc.authorId) || !me.content.trim() || !npc.content.trim()) continue;
        if (original && (npc.authorId!==original.authorId || original.face?.via?.host!==host)) continue;
        const name=key(npc.authorName);
        if (!name || denied.has(name) || [...(taken.get(name)||[])].some(id=>id!==npc.authorId)) continue;
        const last=prior.get(npc.authorId);
        if (last && (last.face?.via?.host!==host || last.authorName!==npc.authorName)) continue;
        if (!parent && now-(lastVisit.get(npc.authorId)||0)<3*day) continue;
        const entry=people.get(npc.authorId) || {source:{
            id:npc.authorId, name:npc.authorName, host, world, tie:npc.face.tie, voice:npc.face.voice,
            recent:last?.face?.recent || "", attitude:last?.face?.attitude || "",
            history:[],visited:last ? Date.parse(last.createdAt) : 0,
        } as Source,talk:new Map<string,Exchange>()};
        if (entry.source.host!==host || entry.source.name!==npc.authorName) continue;
        const at=Date.parse(m.createdAt);
        if ((entry.talk.get(m.postId)?.at ?? -1)<=at)
            entry.talk.set(m.postId,{at,player:me.content.slice(0,100),visitor:npc.content.slice(0,100)});
        people.set(npc.authorId,entry);
    }
    return [...people.values()].filter(p=>p.talk.size>=2).map(({source,talk})=>{
        source.history=[...talk.values()].sort((a,b)=>b.at-a.at).slice(0,2);
        return {source,previous:original?.content.slice(0,140),reply:parent?.content.slice(0,140),
            audience:[...ids].sort(),hostName:hosts.get(source.host)!,player:users.find(u=>u.id===user)?.name || "我"};
    });
}

// undefined means the usual local group can take this slot. An empty array means
// the slot was consumed or a direct reply was ineligible. Never issue a fallback request.
export async function visit(post:MomentPost,ask:Ask,parentId?:string,target?:string):Promise<MomentComment[]|undefined> {
    if (!parentId && (!sharing() || Math.random()>=0.35)) return;
    const pool=options(post,parentId,target);
    if (!pool.length) return parentId ? [] : undefined;
    const chosen=pool[Math.floor(Math.random()*pool.length)];
    const {source,previous,reply,player}=chosen;
    const prompt="你是通过共同朋友认识发布者的熟人。参考你们公开聊过的话、你的性格和眼前这条动态，像平常刷朋友圈那样决定要不要接话。只用眼前能公开说的细节，不转述别人的动态，不暴露私事，不冒充任何人，不替玩家行动或宣布重大剧情。"+
        (parentId?"发布者在回复你，只接这句话。":"这次是你主动来留言，有自然的话题再开口。")+
        '沉默返回 {}。想说话时返回 {"text":"一句自然的短评，最多120字","recent":"你自己的近况","attitude":"你对发布者的印象"}，后两项可选，各限48字。';
    const answer=await ask("",prompt,{name:source.name,metThrough:chosen.hostName,voice:source.voice,history:source.history,
        recent:source.recent,attitude:source.attitude,player,post:post.content.slice(0,500),
        photo:post.photoDescription?.slice(0,150),previous,reply}) as Record<string,unknown>|null;
    const content=line(answer?.text,120);
    if (!content || loadAllMomentComments().some(m=>m.postId===post.id && m.content===content)) return [];
    const current=loadMomentPosts().find(p=>p.id===post.id);
    if (!current || current.content!==post.content || current.photoDescription!==post.photoDescription ||
        current.userIdentityId!==post.userIdentityId || current.createdAt!==post.createdAt ||
        !options(current,parentId,target).some(v=>JSON.stringify(v)===JSON.stringify(chosen))) return [];
    const recent=line(answer?.recent,48)||source.recent;
    const attitude=line(answer?.attitude,48)||source.attitude;
    const path=findPath(source.host,source.world);
    if (path && excluded(path,[source.name,content,recent,attitude].join(" "))) return [];
    const added=addMomentComment({postId:post.id,authorType:"npc",authorId:source.id,authorName:source.name,
        face:{scope:JSON.stringify(["user",null,post.userIdentityId||null]),via:{host:source.host,world:source.world},
            tie:"通过"+chosen.hostName+"认识",voice:source.voice,recent,attitude},content,
        ...(parentId && {replyToCommentId:parentId,replyToAuthorId:"user",replyToAuthorType:"user" as const,replyToAuthorName:player})});
    window.dispatchEvent(new CustomEvent("moments-updated"));
    return [added];
}
