// node scripts/check-life-circles.mjs — synthetic profiles, memory-only storage, no network.
import {strict as assert} from "node:assert";
import {readFileSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {runInNewContext} from "node:vm";
const dir=mkdtempSync(join(tmpdir(),"circle-"));
process.on("exit",()=>rmSync(dir,{recursive:true,force:true}));
const ver=parseInt(JSON.parse(readFileSync("node_modules/typescript/package.json")).version);
import * as phonetics from "pinyin-pro";
const sources=["lib/moment-names","lib/circle-friends","lib/shared-visitors","lib/familiar-faces","lib/life-path","lib/life-engine","lib/character-world-storage","lib/moments-storage","lib/diary-entry-storage","lib/diary-entry-types","lib/short-term-memory-records","lib/native-timeline-key","components/chat/neighbor-avatar"];
execFileSync(process.execPath,["node_modules/typescript/bin/tsc",...(ver>=6?["--ignoreConfig"]:[]),"--noCheck","--noResolve","--module","commonjs","--target","es2022","--rootDir",".","--outDir",dir,...sources.map(s=>s+".ts")],{stdio:"inherit"});
const db=new Map(),noop=()=>{}, people=["a","b","c"].map(id=>({id,name:id,persona:id}));
const worlds=[["world_default",["a","b"]],["far",["c"]]].map(([id,memberIds])=>({id,name:id,memberIds,relations:[],userIdentityIds:[],userNodes:{}}));
db.set("ai_phone_character_worlds_v1",JSON.stringify(worlds));
let response={}, calls=0, last="", request;
const mocks={
 "pinyin-pro":phonetics,
 "./kv-db": {kvGet:k=>db.get(k),kvSet:(k,v)=>db.set(k,v),registerKvMigration:noop,registerDynamicPrefix:noop},
 "./character-storage":{loadCharacters:()=>people},
 "./chat-storage":{loadChatContacts:()=>people.map(c=>({characterId:c.id})),loadChatSessions:()=>[{id:"s",contactId:"a"}],loadChatMessages:()=>[{role:"user",content:"private"},{role:"user",content:"retracted",isRetracted:true}]},
 "./chat-scope-storage":{loadChatScope:()=>({}),resolveBoundUserIdentityId:()=>"u",characterMatchesChatScope:()=>true},
 "./settings-storage":{loadUserIdentities:()=>[{id:"u",name:"Player"}],resolveUserIdentity:()=>({id:"u"}),loadApiConfigs:()=>[{id:"api"}],resolveBinding:()=>({apiConfigId:"api"}),loadBindingConfig:noop},
 "./chat-engine":{sendLLMRequest:async(a,b,m)=>{calls++;last=m[1].content;return request ? request() : JSON.stringify(response)}},
 "./moments-db":new Proxy({},{get:()=>noop}),
 "./memory-source-deletions":{isNativeMemorySourceDeleted:()=>false},
};
let elapsed=0;
class MockDate extends Date {
 constructor(...args){super(...(args.length?args:[Date.now()+elapsed]))}
 static now(){return Date.now()+elapsed}
}
let seq=0;const env={crypto:{randomUUID:()=>"id"+(++seq)},window:{dispatchEvent:noop},document:{hidden:false},Event,CustomEvent,Math:Object.assign(Object.create(Math),{random:()=>0.01+(++seq)*0.00001}),Date:MockDate,setTimeout,clearTimeout,AbortController,console};
function load(path) {
 const exports={};
 runInNewContext(readFileSync(join(dir,path+".js"),"utf8"),{...env,exports,require:n=>mocks[n]||{}});
 mocks["./"+path.split("/").pop()]=exports;
 return exports;
}
load("lib/moment-names");load("lib/native-timeline-key");load("lib/diary-entry-types");
const memory=load("lib/short-term-memory-records"), diary=load("lib/diary-entry-storage");
const entry=diary.createDiaryEntry({characterId:"a",characterName:"A",title:"old",body:"old",blocks:[]});
const keeper=diary.createDiaryEntry({characterId:"a",characterName:"A",title:"keep",body:"keep",blocks:[]});
const native={id:entry.id,sourceApp:"diary",sourceDetail:"diary_entry",timestamp:entry.createdAt,content:entry.body};
memory.importShortMemories("a",[native]);
diary.deleteDiaryEntry(entry.id);
memory.hideNativeTimelineEntries("a",[native]);
assert.equal(diary.loadDiaryEntries()[0].id,keeper.id);
assert.equal(diary.loadDiaryEntries().length,1);
assert.equal(memory.mergeShortMemoryEntries("a",[native]).length,0);
const world=load("lib/character-world-storage"),store=load("lib/moments-storage");
const state=load("lib/life-path"),shared=load("lib/shared-visitors"),faces=load("lib/familiar-faces"),friends=load("lib/circle-friends"),engine=load("lib/life-engine");
const {neighborAvatar}=load("components/chat/neighbor-avatar");
assert.equal(neighborAvatar("Kai"),neighborAvatar(" kai "));
assert.notEqual(neighborAvatar("Kai"),neighborAvatar("Kira"));
assert(!decodeURIComponent(neighborAvatar("<script>")).includes("<script>"));
let p={...state.newPath("a","world_default"),pace:24,avoid:"bad"};
state.savePath(p);engine.tickLife();p=state.findPath("a",p.world);
assert.equal(p.log.length,1);engine.tickLife();assert.equal(state.findPath("a",p.world).log.length,1);
response={event:"A bad outcome"};await engine.suggestPath(p);
assert(!state.findPath("a",p.world).idea);
response={event:"A first audition",days:["practice one","small setback"]};
await engine.suggestPath(p);p=state.findPath("a",p.world);
assert(last.includes("private")&&!last.includes("retracted"));
assert(p.idea && !state.pathContext(p).includes("audition"));
assert(!state.findPath("a","far"));assert(!state.findPath("b",p.world));
assert(!state.pathContext(state.settle(p,"pass")).includes("audition"));
const kept=state.settle(p,"keep",p.idea);
assert(state.pathContext(kept).includes("audition")&&!state.pathContext(kept).includes("practice one"));
const step=state.advanceDay(kept);
assert(state.pathContext(step).includes("practice one")&&!state.pathContext(step).includes("small setback"));
assert.equal(state.advanceDay(step).log.at(-1).text,"small setback");
assert(!state.pathContext(state.settle(kept,"undo")).includes("audition"));
assert.equal(state.settle(p,"keep","bad"),p);
let release;request=()=>new Promise(resolve=>{release=resolve});
const slow=engine.suggestPath(p);
state.savePath({...p,pace:0});release('{"event":"late result"}');await slow;request=null;
assert.equal(state.findPath("a",p.world).idea,p.idea);
let post=store.addMomentPost({authorType:"character",authorId:"a",visibility:["a","b","c"],content:"nice!"});
assert(!world.canCharacterSeeMomentPost(post,"c"));
assert(state.visibleNews("b",["a","b"],[post],people).includes("nice!"));
assert.equal(state.visibleNews("c",["c"],[post],people),"");
assert.equal(state.visibleNews("b",["a","b"],[{...post,visibility:["a"]}],people),"");
const queue=()=>store.loadPendingReactions();
engine.scheduleCircle(post);assert.equal(queue().length,0);
state.writePaths({...state.readPaths(),peers:true,neighbors:true});
engine.scheduleCircle(post);engine.scheduleCircle(post);
assert.equal(queue().length,1);assert.equal(queue()[0].characterId,"b");
const take=()=>{const first=queue()[0];store.removePendingReaction(first.id);return first};
response={like:true,text:"hi"};await engine.runCircle(take(),post);
assert.equal(post.likes.length,1);assert.equal(queue().length,1);assert.equal(queue()[0].characterId,"a");
response={text:"hey"};await engine.runCircle(take(),post);assert.equal(queue().length,0);
assert.equal(store.loadMomentComments(post.id).length,2);
assert.equal(store.loadMomentComments(post.id)[1].replyToAuthorId,"b");
const me={authorType:"user",authorId:"user",visibility:["a","b","c"],content:"new"};
engine.scheduleCircle({...me,visibility:["a"]});engine.scheduleCircle({...me,chatAccountId:"alt"});assert.equal(queue().length,0);
post=store.addMomentPost(me);engine.scheduleCircle(post);
response={people:[{name:"Player",text:"fake"},{name:"Kite",text:"hi there"}]};
await engine.runCircle(take(),post);assert(!last.includes("private"));
const comments=store.loadMomentComments(post.id);assert.equal(comments.length,1);assert.equal(comments[0].authorName,"Kite");
const answer=store.addMomentComment({postId:post.id,authorId:"user",authorType:"user",replyToCommentId:comments[0].id,content:"yo"});
engine.replyToNeighbor(post,answer.id,"Kite");response={people:[{name:"X",text:"hello again"}]};
await engine.runCircle(take(),post);assert.equal(store.loadMomentComments(post.id).at(-1).authorName,"Kite");
engine.scheduleCircle(post);const task=take();const count=calls;
store.updateMomentPost(post.id,{visibility:["a"]});await engine.runCircle(task,post);assert.equal(calls,count);
console.log("PASS: diary and duplicate memory removal, avatars, time, approval, rewind, stale requests, scope, bounded replies, NPC identity, post visibility");

state.writePaths({...state.readPaths(),familiar:true});
const host=(id,content)=>store.addMomentPost({authorType:"character",authorId:id,visibility:["a","b","c"],content});
state.savePath({...state.findPath("a",p.world),circleHint:"local band"});
const cast=host("a","first rehearsal"), other=host("b","separate host");
const kai={name:"Kai",text:"lost a pick",tie:"bandmate",voice:"dry",recent:"practicing",like:true};
response={people:[kai,{name:"Dee",to:"Kai",text:"I found it",tie:"producer"},{name:"Player",text:"fake"}]};
let interactions=await engine.familiarComments(cast);
assert.equal(interactions.length,2);assert(last.includes("local band"));
const [first,second]=interactions;
assert.equal(second.replyToCommentId,first.id);
assert.equal(second.replyToAuthorId,first.authorId);
assert.equal(store.loadMomentPosts().find(v=>v.id===cast.id).likes[0].authorId,first.authorId);
assert(!last.includes("private")&&!last.includes("audition")&&!last.includes("separate host"));
assert(faces.knownFriends("a","u").includes("bandmate"));
assert(!faces.knownFriends("b","u").includes("bandmate"));
assert(!faces.knownFriends("a","other"));
const askKai=store.addMomentComment({postId:cast.id,authorType:"user",authorId:"user",replyToCommentId:first.id,content:"was it blue?"});
response={people:[{name:"Fake",text:"Yes, thanks!",tie:"stranger",voice:"silly",attitude:"grateful",recent:"back to work"}]};
const [reply]=await engine.familiarComments(cast,askKai.id,"Kai");
assert.equal(reply.authorId,first.authorId);assert.equal(reply.authorName,"Kai");
assert.equal(reply.face.tie,kai.tie);assert.equal(reply.face.voice,kai.voice);
assert.equal(reply.face.attitude,"grateful");
assert.equal(reply.replyToCommentId,askKai.id);
assert(last.includes("was it blue?"));
const beforeRepeat=calls;
await engine.familiarComments(cast,askKai.id,"Kai");assert.equal(calls,beforeRepeat);
store.addMomentComment({postId:cast.id,authorType:"user",authorId:"user",chatAccountId:"alt",replyToCommentId:reply.id,content:"not public"});
const follow=host("a","next rehearsal");
response={people:[{who:"v0",name:"Wrong spelling",text:"thanks again"},{name:"a",text:"fake"},{name:"Someone",text:"bad"}]};
interactions=await engine.familiarComments(follow);
assert(last.includes("grateful") && last.includes("was it blue?") && !last.includes("not public"));
assert.equal(interactions.length,1);assert.equal(interactions[0].authorId,first.authorId);assert.equal(interactions[0].authorName,"Kai");
assert.equal(faces.visitors("a").find(v=>v.id===first.authorId).count,3);
response={people:[kai]};const [separate]=await engine.familiarComments(other);
assert(!last.includes("bandmate")&&!last.includes("back to work")&&!last.includes("local band"));
assert.notEqual(separate.authorId,first.authorId);
faces.quietFace(first.authorId,true);
const quietPost=host("a","third rehearsal");
assert.equal((await engine.familiarComments(quietPost)).length,0);
assert(!last.includes("bandmate"));
faces.quietFace(first.authorId,false);
store.deleteMomentComment(askKai.id);
response={people:[]};await engine.familiarComments(quietPost);assert(!last.includes("was it blue?"));
request=()=>new Promise(resolve=>{release=resolve});
const inflight=engine.familiarComments(quietPost);
store.deleteMomentPost(follow.id);
release(JSON.stringify({people:[kai]}));assert.equal((await inflight).length,0);
request=null;
const playerPost=store.addMomentPost({...me,userIdentityId:"u",content:"new picture"});
response={people:[kai]};engine.scheduleCircle(playerPost);await engine.runCircle(take(),playerPost);
const playerKai=store.loadMomentComments(playerPost.id)[0];
assert.notEqual(playerKai.authorId,first.authorId);
assert.equal(faces.visitors("user","u").length,1);
assert.equal(faces.visitors("user","another").length,0);
store.updateMomentPost(playerPost.id,{visibility:["a"]});
assert.equal(faces.visitors("user","u").length,0);
const beforeRestricted=calls;
await engine.familiarComments(store.loadMomentPosts().find(p=>p.id===playerPost.id));
assert.equal(calls,beforeRestricted);
state.writePaths({...state.readPaths(),familiar:false});
await engine.familiarComments(other);assert.equal(calls,beforeRestricted);
console.log("PASS: familiar identities, public history, mutual replies, likes, muted people, deletion, in-flight updates, separate circles and opt-out");

// A world-filtered public post admits a mutual friend, but never a manual subgroup.
{
 const opts=state.readPaths(), identity="u", group="world_default";
 state.writePaths({...opts,familiar:true,neighbors:true,sharedVisits:true});
 const posts=[];
 function keepPost(v){posts.push(v.id);return v}
 const home=content=>keepPost(host("a",content));
 const mine=content=>keepPost(store.addMomentPost({...me,content,userIdentityId:identity,publicAudience:true,
     publicWorldId:group,visibility:["a","b"]}));
 const source=home("offstage topic 1"),next=home("offstage topic 2");
 const easy={name:"Jay",text:"great song",voice:"warm",recent:"hidden project",attitude:"hidden opinion",tie:"old coworker"};
 response={people:[easy]};
 const [one]=await engine.familiarComments(source);
 const talk=(m,content,other={})=>store.addMomentComment({authorType:"user",authorId:"user",content,
   userIdentityId:identity,postId:m.postId,replyToCommentId:m.id,replyToAuthorId:m.authorId,replyToAuthorType:"npc",...other});
 talk(one,"first exchange");talk(one,"again in same thread");
 response={people:[{...easy,text:"second meeting"}]};
 const [two]=await engine.familiarComments(next);
 assert.equal(one.authorId,two.authorId);
 const before=mine("before introduction");
 assert.equal(shared.publicAudience(before).world,group);
 for(const bad of [{chatAccountId:"alt"},{userIdentityId:"x"},{visibility:["a"]},{publicAudience:false},
      {publicWorldId:undefined},{visibility:["a","b","c"]},{publicWorldId:"far"}]){
   assert(!shared.publicAudience({...before,...bad}));
   engine.scheduleCircle({...before,...bad});assert(!queue().length,JSON.stringify(bad));
 }
 const none=async p=>{const prior=calls;assert.equal((await engine.familiarComments(p)).length,0);assert.equal(calls,prior)};
 const foreign=talk(two,"from other identity",{userIdentityId:"other"});
 const alt=talk(two,"alt only",{chatAccountId:"alt"});
 await none(before);
 const mismatch=talk(two,"wrong target",{replyToAuthorId:"other"});await none(before);
 store.deleteMomentComment(mismatch.id);
 const meeting=talk(two,"second exchange");
 const target=mine("new public news");
 store.updateMomentPost(next.id,{visibility:["a"]});await none(target);
 store.updateMomentPost(next.id,{visibility:["a","b","c"]});
 faces.quietFace(one.authorId,true);await none(target);faces.quietFace(one.authorId,false);
 const collision=store.addMomentComment({postId:target.id,authorType:"npc",authorName:"Jay",authorId:"same-name",content:"different person"});
 await none(target);store.deleteMomentComment(collision.id);
 request=()=>new Promise(resolve=>{release=resolve});
 const pending=engine.familiarComments(target);
 store.deleteMomentComment(meeting.id);
 release('{"text":"stale message"}');assert.equal((await pending).length,0);
 request=null;await none(target);
 talk(two,"recognized exchange");
 const live=mine("looking for players");
 const budget=calls;
 engine.scheduleCircle(live);assert.equal(queue().length,1);
 response={text:"count me in",name:"someone else",authorId:"other",attitude:"friendly"};
 await engine.runCircle(take(),live);
 const [guest]=store.loadMomentComments(live.id);
 assert.equal(calls,budget+1);assert.equal(guest.authorId,one.authorId);
 assert.equal(guest.authorName,"Jay");assert.equal(guest.face.via.host,"a");
 assert.equal(guest.face.voice,"warm");assert.equal(guest.face.attitude,"friendly");
 assert(last.includes("recognized exchange") && last.includes("great song"));
 for(const leaked of ["offstage topic","private","hidden opinion","hidden project","from other identity","alt only","audition","old coworker"]) assert(!last.includes(leaked),leaked);
 assert(faces.visitors("user","u").some(v=>v.id===guest.authorId));
 assert(!faces.visitors("user","x").some(v=>v.id===guest.authorId));
 await none(live);
 const soon=mine("too soon");await none(soon);
 elapsed=2*86400000;
 const msg=talk(guest,"still around?");
 response={text:"yep"};
 engine.replyToNeighbor(live,msg.id,guest.authorName);
 await engine.runCircle(take(),live);
 const answer=store.loadMomentComments(live.id).at(-1);
 assert.equal(answer.replyToCommentId,msg.id);
 assert.equal(answer.authorId,guest.authorId);assert.equal(queue().length,0);
 assert(last.includes("still around?") && last.includes("count me in"));
 // A reply need not reset the three-day interval for unsolicited visits.
 elapsed=4*86400000;
 const laterPost=mine("later visit");
 response={text:"a new hello"};
 const [again]=await engine.familiarComments(laterPost);
 assert.equal(again.authorId,guest.authorId);
 const lastMsg=talk(answer,"once more");
 faces.quietFace(guest.authorId,true);
 await engine.familiarComments(live,lastMsg.id,"Jay");
 assert.equal(calls,budget+3);
 faces.quietFace(guest.authorId,false);
 state.writePaths({...state.readPaths(),sharedVisits:false});
 await engine.familiarComments(live,lastMsg.id,"Jay");assert.equal(calls,budget+3);
 for(const id of posts) store.deleteMomentPost(id);
 elapsed=0;
 state.writePaths(opts);
 console.log("PASS: shared visitor, two distinct posts, alternate accounts, same-name collision, source deletion, cooldown, replies and one request");
}

// Safe opt-in, paused storylines, scope checks and private/public separation.
{
 const cfg=state.readPaths(), group="world_default";const keepIds=new Set(store.loadMomentPosts().map(p=>p.id));
 const calm={...kept,calm:true,pace:24,next:0,days:5,devoted:true};
 state.savePath(calm);
 const count=calls;
 engine.tickLife();await engine.suggestPath(calm);
 const still=state.findPath("a",group);
 assert.equal(calls,count);
 assert.equal(still.log.length,calm.log.length+1);
 assert.equal(still.nextScenes[0],"practice one");
 assert.equal(state.advanceDay({...still,calm:false}).log.at(-1).text,"practice one");
 assert(state.pathContext(still).includes("只深爱玩家"));
 assert(state.excluded(still,"刻意制造暧 昧"));
 assert(state.excluded(still,"出轨"));
 assert(!state.excluded({...still,devoted:false},"暧昧"));
 const id="face_test";
 const introduce=(text,options={})=>{
   const h=host("a",text);
   const msg=store.addMomentComment({postId:h.id,authorType:"npc",authorId:id,authorName:"Bee",content:text,
      face:{scope:JSON.stringify(["a",group,"u"]),voice:"dry",recent:"hidden",tie:"teammate",attitude:"hidden"}});
   const me=store.addMomentComment({postId:h.id,authorType:"user",authorId:"user",userIdentityId:"u",
      replyToCommentId:msg.id,replyToAuthorId:id,content:"hi",...options});
   return {h,msg,me};
 };
 const a=introduce("first");
 introduce("different account",{chatAccountId:"alt"});
 introduce("different identity",{userIdentityId:"someone"});
 const hidden=introduce("restricted");store.updateMomentPost(hidden.h.id,{visibility:["a"]});
 friends.inviteFriend();assert.equal(friends.friendView().pending.length,0);
 state.writePaths({...cfg,familiar:true,friendRequests:true,peers:true});
 friends.inviteFriend();assert.equal(friends.friendView().pending.length,0);
 const second=introduce("second");
 friends.inviteFriend();assert.equal(friends.friendView().pending[0].id,id);
 const ask=engine.ask;
 assert(await friends.sendFriend(id,ask,"premature"));assert(await friends.publishFriend(id,ask));assert.equal(calls,count);
 store.deleteMomentComment(second.me.id);assert(!friends.decideFriend(id,true));
 const third=introduce("third");
 elapsed+=86400001;friends.inviteFriend();assert(friends.decideFriend(id,true));
 assert(!friends.decideFriend(id,true));assert.equal(friends.friendView().friends.length,1);
 response={text:"private reply"};
 assert.equal(await friends.sendFriend(id,ask,"private greeting"),"");
 assert(last.includes("first")&&last.includes("third")&&!last.includes("hidden")&&!last.includes("restricted"));
 assert.equal(friends.friendMessages(id).at(-1).text,"private reply");
 response={post:"new song",comment:"love it",reply:"thanks"};
 assert.equal(await friends.publishFriend(id,ask),"");
 assert(!last.includes("private")&&!last.includes("restricted"));
 const sharedPost=friends.friendView().posts[0];
 assert.equal(sharedPost.comments[0].peer,"a");assert.equal(sharedPost.comments.length,2);
 response={text:"thanks!"};
 assert.equal(await friends.commentFriend(sharedPost.id,ask,"nice"),"");
 assert(!last.includes("private"));assert.equal(friends.friendView().posts[0].comments.length,4);
 const scope=mocks["./chat-scope-storage"], original=scope.loadChatScope;
 for(const alt of [{worldId:"far"},{userIdentityId:"other"},{chatAccountId:"alt"}]){
    scope.loadChatScope=()=>alt;
    assert.equal(friends.friendView().posts.length,0);assert.equal(friends.friendMessages(id).length,0);
    assert(await friends.sendFriend(id,ask,"no"));
 }
 scope.loadChatScope=original;
 request=()=>new Promise(resolve=>{release=resolve});
 const flight=friends.sendFriend(id,ask,"erase");
 friends.clearFriendMessages(id);release('{"text":"stale"}');await flight;
 assert.equal(friends.friendMessages(id).length,0);
 const job=friends.publishFriend(id,ask);
 faces.quietFace(id,true);release('{"post":"stale"}');await job;request=null;
 assert.equal(friends.friendView().posts.length,1);
 assert(await friends.sendFriend(id,ask,"no"));faces.quietFace(id,false);
 state.writePaths({...state.readPaths(),peers:false,friendPosts:true});
 response={post:"morning",comment:"rogue"};
 elapsed+=4*86400000;
 const cost=calls;friends.tickFriends(ask);await new Promise(r=>setTimeout(r,1));
 assert.equal(calls,cost+1);assert.equal(friends.friendView().posts[0].comments.length,0);
 elapsed+=3600000;friends.tickFriends(ask);assert.equal(calls,cost+1);
 friends.changeFriendPost(sharedPost.id,true);
 assert.equal(friends.friendView().posts.length,1);
 for (const p of store.loadMomentPosts()) if (!keepIds.has(p.id)) store.deleteMomentPost(p.id);
 state.writePaths(cfg);
 elapsed=0;
 console.log("PASS: calm days, devotion, invitations, consent, scoped DM, public-only generation, peer opt-out, cooldown, stale responses");
}
