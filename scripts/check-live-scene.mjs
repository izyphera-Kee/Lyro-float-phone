// node >= 22.13. Pure module checks, no user storage, network or API calls.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
const read = file => readFileSync(new URL('../lib/'+file+'.ts',import.meta.url),'utf8');
for (const f of ['short-term-assembler','moments-engine','llm-prompt-assembler','custom-app-host-api','chat-engine','story-engine']) stripTypeScriptTypes(read(f),{mode:'transform'});
function section(f,a,b){
 const str=read(f),i=str.indexOf(a),j=str.indexOf(b,i+1);
 assert(i>=0&&j>i,a);
 return str.slice(i,j).replace(/^export /gm,'');
}
const empty=()=>[], noop=()=>'', scope={worldId:'one',userIdentityId:'u',chatAccountId:null};
const config={shortTermTokenBudget:420,shortTermAllowedSources:{}};
let timeline=[];
const env={isReadingDiscussMessage:()=>false,loadMemoryConfig:()=>config,resolvePromptTimeAware:()=>true,loadCharacters:()=>[{id:'a',name:'A'}],loadChatScope:()=>scope,
 mergeShortMemoryEntries:(_,rows)=>rows,applyShortMemoryToChatHistory:(_,rows)=>rows,loadNativeTimeline:()=>timeline,
 getNativeTimelineEntryKey:x=>x.id,estimateTokens:x=>x.length,loadBindingConfig:noop,resolveBinding:()=>({}),loadPresets:empty,loadWorldBooks:empty,loadRegexes:empty,
 resolveChatScopeUserIdentity:noop,retrieveCoreMemoriesForPrompt:empty,retrieveMemoriesForPrompt:empty,formatCoreMemories:noop,formatLongTermMemories:noop,
 loadMomentsConfig:noop,buildCalendarScheduleMarker:noop,getWeekStartIso:noop,getCustomStickerNames:noop,getCustomStickerExample:noop,
 resolveBilingualPrompt:noop,DEFAULT_MOMENTS_BILINGUAL_PROMPT:'',cleanText:x=>x,console};
const code=[
 section('short-term-assembler','function isPromptHiddenChatMessage','function renderCharacterMacro'),
 section('short-term-assembler','const FEATURE_ORDER','function buildNativeTimelineKey'),
 section('moments-engine','function sceneStamp','// ── AI Post Generation'),
 section('custom-app-host-api','export function readCustomAppShortTermMemory','export async function searchCustomAppMemory')
].join('\n');
vm.runInNewContext(stripTypeScriptTypes(code,{mode:'transform'}),env);
function add(sourceApp,content,extra={}){
 const id=String(timeline.length);timeline.push({sourceApp,content,id,timestamp:new Date(Date.now()+timeline.length*100).toISOString(),...extra});
}
add('chat','正在倒一杯热水',{sourceDetail:'direct'});
add('story','到了门边',{sourceDetail:'story'});
add('custom_app','餐点送达');
add('chat','小号不共享',{sourceDetail:'direct',chatAccountId:'alt'});
add('moments','旧帖正文'+'很多评论'.repeat(800)+'最新留言');
const post=await env.resolveAssemblerInput('a','post');
const joined=post.input.unifiedRecentItems.map(x=>x.text).join('/');
assert.match(joined,/热水.*门边.*送达.*旧帖正文.*最新留言/);
assert.doesNotMatch(joined,/小号/);
assert(joined.length<420);
assert.equal(post.stillCurrent(),true);
const npc=await env.resolveAssemblerInput('a','npc_reply');
assert.equal(npc.input.unifiedRecentItems.length,0);
add('chat','已经进门',{sourceDetail:'direct'});
assert.equal(post.stillCurrent(),false);
const comment=await env.resolveAssemblerInput('a','comment');
timeline.pop();assert.equal(comment.stillCurrent(),false);
const reply=await env.resolveAssemblerInput('a','reply');
scope.worldId='two';assert.equal(reply.stillCurrent(),false);
const app=env.readCustomAppShortTermMemory({id:'x'},{characterId:'a',limit:2});
assert.equal(app.items.length,2);assert.equal(app.blocks.length,2);
assert.match(app.text,/送达.*\n\n旧帖正文/);
assert.doesNotMatch(app.text,/热水|小号/);
config.shortTermAllowedSources.chat=false;
assert.doesNotMatch(JSON.stringify((await env.resolveAssemblerInput('a','post')).input),/热水|小号/);
const history=[{id:'h',content:'现在呢',sessionId:'s',createdAt:new Date().toISOString()}];
const ctx=env.prepareShortTermContext('a','story',{history,chatAccountId:null,preserveLatestHistory:true});
assert.equal(ctx.truncatedHistory[0].id,'h');
assert(ctx.unifiedRecentItems.some(x=>x.sourceApp==='custom_app'));
assert(!ctx.unifiedRecentItems.some(x=>x.sourceApp==='story'));
console.log('PASS timeline, scope, budget, NPC isolation, live writes, stale posts, plugins and story history');
assert(env.contradictsLiveScene(post.input.unifiedRecentItems,'现在出门去看电影。'));
assert(!env.contradictsLiveScene(post.input.unifiedRecentItems,'等忙完再出门。'));
assert(!env.contradictsLiveScene(post.input.unifiedRecentItems,'今晚打算去看电影。'));
assert(!env.contradictsLiveScene([...post.input.unifiedRecentItems,{kind:'event',timestamp:new Date().toISOString(),sourceTag:'recent_chat',text:'已经送到了'}],'现在出门去看电影。'));
console.log('PASS immediate action, changed plan and later activity');

// Use the real storage, projection, chat ingestion and budget code. Only disk
// writes and unrelated timeline sources are omitted from this fixture.
const at = offset => new Date(Date.now() + offset).toISOString();
const old = at(-172800000);
const saved = {id:'reply',sessionId:'main',role:'assistant',rawContent:'我在东门等。',storySummary:'约在东门',createdAt:old};
const chat = [{id:'new',role:'user',content:'改在北门见',createdAt:at(-1000)}];
const hidden = new Set();
Object.assign(env, {
  _sessionsCache:[{id:'main',characterId:'a',contextExcludedTags:'hidden',foldTags:'extras'},
    {id:'side',characterId:'a',branchId:'side',independentStory:true},
    {id:'archive',characterId:'a',openingArchive:true},
    {id:'off',characterId:'a',branchId:'off',inheritRecentMemory:false}],
  _messagesCache:[{...saved,id:'player',role:'user',rawContent:'带蓝色雨伞',createdAt:at(-172801000)},saved,
    ...['side','off','archive'].map(sessionId=>({...saved,id:sessionId,sessionId,storySummary:'保密分线'}))],
  storyDb:{transaction:async (_mode,_table,fn)=>fn(),messages:{put:async()=>{},bulkDelete:async()=>{}}},
  storyViews:new WeakMap(),generateId:()=> 'revision', updateStorySession:noop,
  loadChatSessions:()=>[{id:'d',contactId:'a'},{id:'alt',contactId:'a',chatAccountId:'alt'}],
  loadChatMessages:id=>id==='alt'?[{...chat[0],content:'另一个账号'}]:chat,
  resolveChatAccountUserIdentity:noop,resolveUserIdentity:noop,formatChatTimestamp:noop,
  formatPromptEventLabel:()=> '[私聊]',formatStoredPromptEventContent:x=>x,
  stripStateAndInnerForPrompt:x=>x,hiddenMemoryKeys:()=>hidden,isMemoryEntryDeleted:e=>hidden.has(e.id),
  loadManualShortMemories:empty,isNativeMemorySourceDeleted:()=>false,
});
const bridge=[
  section('story-storage','export function storyReplyVersion','export type StoryProjectionEntry'),
  section('story-storage','export function loadStoryMessages','export type CreateStorySessionOptions'),
  section('story-storage','export function saveStoryReplyVersion','export function saveStoryIllustration'),
  section('story-storage','export function editStoryMessage','export function replaceStoryMessages'),
  section('story-storage','function compactProjectionText','/** Commit a facing'),
  section('short-term-memory-records','export function mergeShortMemoryEntries','/** Exclude deleted'),
  section('short-term-assembler','function* assembleNativeTimeline','// ── Moments posts'),
  section('short-term-assembler','// ── Story projections','// ── Offline chat projections'),
  'return mergeShortMemoryEntries(characterId, entries); }',
  section('short-term-assembler','export async function loadNativeTimelineAsync','// Fixed order'),
].join('\n');
vm.runInNewContext(stripTypeScriptTypes(bridge,{mode:'transform'}),env);
config.shortTermAllowedSources={};
const recent=async (appId,chatAccountId=null)=>{
  const opts={appId,chatAccountId,excludeChatSessionId:appId==='chat'?'d':undefined};
  const timeline=await env.loadNativeTimelineAsync('a',opts);
  return env.prepareShortTermContext('a',appId,{...opts,timeline,history}).unifiedRecentItems
    .filter(x=>x.kind==='event').map(x=>x.text).join('\n');
};
assert.match(await recent('story'),/改在北门见/);
assert.doesNotMatch(await recent('story'),/另一个账号/);
assert.match(await recent('chat'),/约在东门/);
assert.doesNotMatch(await recent('chat'),/保密分线/);
env.saveStoryReplyVersion('reply',{rawContent:'<think>保密</think><hidden>保密</hidden><extras>保密</extras>'
  +'我走到北门。*保密*<story-status>保密</story-status><story_theater>保密</story_theater><analysis>保密',
  memoryChatAccountId:null});
const revised=await recent('chat');
assert.match(revised,/带蓝色雨伞.*我走到北门/);
assert.doesNotMatch(revised,/东门|保密/);
assert.doesNotMatch(await recent('chat','alt'),/北门/);
assert.equal(env.loadStoryMessages('main').at(-1).createdAt,old);
const [projection]=env.loadStoryProjectionEntries('a',{privateChatAccountId:null});
assert.ok(projection.timestamp>chat[0].createdAt);
assert.equal(projection.id,'story_projection_reply');
assert.equal(env.loadStoryProjectionEntries('a').length,0);
hidden.add(projection.id);
assert.equal(await recent('chat'),'');
hidden.clear();
env.selectStoryReplyVersion('reply','reply');
assert.match(await recent('chat'),/东门/);
env.selectStoryReplyVersion('reply','revision');
assert.doesNotMatch(await recent('chat'),/东门/);
env.editStoryMessage('reply','我在西门。');
assert.match(await recent('chat'),/西门/);
env.editStoryMessage('reply','我沿着河堤走。'.repeat(150)+'我现在到西门了。');
assert.match(await recent('chat'),/我现在到西门了/);
assert.ok((await recent('chat')).length<500);
chat.push({...chat[0],id:'r',content:'已撤回的约定',isRetracted:true});
assert.doesNotMatch(await recent('story'),/已撤回/);
config.shortTermAllowedSources={story:false,chat:false};
assert.equal(await recent('chat'),'');
assert.equal(await recent('story'),'');
console.log('PASS live chat ↔ story, missing summary, retry, selection, edit, identity, exclusions and hidden memory');
