// Exercise the actual reader's version/repair handler with IndexedDB and a
// synthetic transport. No network, real profiles, billing or application login.
const {assert,load,fs,path,tick}=require('./helpers/component-test-env.cjs');
const ts=require('typescript');
const src=fs.readFileSync(path.join(__dirname,'../components/story/story-app-base.tsx'),'utf8');
function handler(deps){
  const slice=(a,b)=>{const start=src.indexOf(a), end=src.indexOf(b,start);assert(start>=0 && end>start);return src.slice(start,end)};
  const code=slice('function repairScope()', 'type StoryGenerationRun')+
      slice('function createStoryGenerationRun(', 'function waitForStoryGenerationPaint(')+
      slice('function isAbortLikeError(', 'function formatStoryTime(')+
      slice('async function handleStoryRetry(', '// 快捷输入面板：');
  const js=ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  return Function(...Object.keys(deps),js+'\nreturn {handleStoryRetry,repairScope,cancelStoryGenerationRun}')( ...Object.values(deps));
}

async function main(){
  const store=load('lib/story-storage.ts');
  await store.hydrateStoryStorage();
  const id=store.createOrGetStorySession('test').id;
  const {storyProse,storyCutOff,joinStoryFragment}=load('lib/story-fragment.ts');
  const prefix='我挑了一本图册。\n「**看看这', tail='一页。**」';
  const raw='<think>PRIVATE</think><content>'+prefix;
  assert.equal(storyProse(raw),prefix);
  assert.equal(storyProse('<think>incomplete'),'');
  assert.equal(storyProse('<content>正文</content><memo>PRIVATE</memo>','memo'),'正文');
  assert(storyCutOff(prefix));
  assert(!storyCutOff(prefix+tail));
  assert.equal(joinStoryFragment(prefix,'「**看看这'+tail,'summary'),prefix+tail);
  const put=(role,rawContent)=>store.pushStoryMessage({role,sessionId:id,rawContent},role==='assistant');
  const rows=()=>store.loadStoryMessages(id);
  put('user','选一本书');
  const original=put('assistant','版本一');
  const v2=store.saveStoryReplyVersion(original.id,{rawContent:raw});
  let calls=0, notices={}, scope={}, effect=()=>{};
  const noop=()=>{};
  const actions=handler({...store,activeSessionId:id,activeCharacterId:'test',activeStoryGenerationRuns:new Map(),
    isGenerating:false,loadChatScope:()=>scope,StoryTurnError:class extends Error{},
    activeSessionIdRef:{current:id},mountedRef:{current:true},autoBottomLockRef:{},currentSession:{},floatingChatContext:"",storyGlobalSettings:{},boundPreset:null,
    setMessages:noop,setActiveMessageId:noop,setStorageVersion:noop,scrollStoryToBottom:noop,markGenerating:noop,waitForStoryGenerationPaint:noop,
    clearStoryStream:noop,dismissIssue:noop,storyIllustrations:{schedule:noop},setIssues:fn=>notices=fn(notices),
    generateStoryCompletion:async (actor,history,opts)=>{
      calls++;assert.equal(opts.finishFragment,prefix);
      assert.equal(history.at(-1).role,'user');
      assert(!JSON.stringify(history.map(m=>m.rawContent)).includes('PRIVATE'));
      effect();
      const rawText=joinStoryFragment(opts.finishFragment,tail,'summary');
      return {rawText,renderedText:rawText};
    }});
  const finish=anchor=>actions.handleStoryRetry(anchor.id,undefined,{fragment:prefix,anchor,scope:actions.repairScope()});
  await finish(v2);
  assert.equal(calls,1);
  assert.equal(rows().length,2);
  const v3=rows().at(-1);
  assert.deepEqual(v3.replyVersions.map(v=>v.rawContent),['版本一',raw,prefix+tail]);
  assert.equal(v3.round,v2.round);
  await finish(v2);assert.equal(calls,1,'stale version cannot start a request');
  const user=put('user','翻开图册');
  effect=()=>actions.cancelStoryGenerationRun(id);
  await finish(user);assert.equal(rows().length,3);
  effect=()=>scope={chatAccountId:'other'};
  await finish(user);assert.equal(rows().length,3);
  assert.equal(notices[id].fragment,prefix);
  scope={};effect=noop;
  await finish(user);assert.equal(rows().length,4);
  assert.equal(rows().at(-1).rawContent,prefix+tail);
  const latest=put('user','下一页');
  effect=()=>put('user','后来一条');
  await finish(latest);
  assert.equal(rows().at(-1).rawContent,'后来一条');
  assert.equal(rows().length,6);
  await tick();
  console.log('PASS · version 2/2, preserved versions, current turn completion, stale version, cancellation, account switch and new message');
}
main().then(()=>process.exit(0),e=>{console.error(e);process.exit(1)});
