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
