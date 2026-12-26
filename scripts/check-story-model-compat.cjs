// Regression checks with synthetic characters, the actual provider serializers
// and mocked transport. No API credentials or external calls.
const { assert, load, mock, React, act, createRoot, tick } = require("./helpers/component-test-env.cjs");
global.fetch = async () => { throw new Error("Network calls are forbidden"); };
const conf = (id, defaultModel, provider = "Custom") => ({
  id, provider, defaultModel, apiKey: "fixture", baseUrl: provider === "Custom" ? "https://test.invalid" : undefined,
});
const configs = [conf("a","claude-3","Anthropic"),conf("b","gemini-4-hydrogen-c"),
  conf("c","deepseek-chat"),conf("d","gemini-4-neon-c","Google")];
const actors = [{id:"one",name:"林岸"},{id:"two",name:"贺宁"}];
const adapter = load("lib/llm-provider-adapter.ts");
const compat = load("lib/story-compat.ts");
const globalSettings = { illustration: {enabled:true,interval:2,recoverMissing:true,skipNsfw:true} };
const session = { id:"s",characterId:"one",ownerType:"single" };
let current, saved = [], plans = 0, images = 0, requests = [], timeline = [], reject, planReply;
const version = m => ({...m,id:m.activeReplyVersionId ?? m.id});
mock("lib/story-storage.ts", {
  STORY_ILLUSTRATION_INTERVAL:5,loadStoryGlobalSettings:()=>globalSettings,
  loadStorySessions:()=>[session], loadStoryMessages:()=>[current], storyReplyVersion:version,
  saveStoryIllustration(id,ver,content,plan) {
    if (current.id !== id || version(current).id !== ver || current.rawContent !== content) return false;
    current = {...current,illustration:plan}; saved.push(plan); return true;
  },
  resolveActiveStorySchemes:()=>({status:{prompt:"追加 <story_status>"},theater:{prompt:"追加 <story_theater>"}}),
});
mock("lib/character-storage.ts",{loadCharacters:()=>actors});
mock("lib/settings-storage.ts",{
  loadApiConfigs:()=>configs,loadBindingConfig:()=>({characterBindings:[]}),resolveBinding:()=>({apiConfigId:"a"}),
  loadPresets:()=>[],loadRegexes:()=>[],loadWorldBooks:()=>[],resolveUserIdentity:()=>({name:"小木"}),
});
mock("lib/memory-storage.ts",{loadMemoryConfig:()=>({})});
mock("lib/memory-service.ts",{retrieveMemoriesForPrompt:async()=>null,retrieveCoreMemoriesForPrompt:async()=>null});
mock("lib/calendar-storage.ts",{buildCalendarScheduleMarker:()=>"",getCurrentCalendarScheduleForPrompt:()=>""});
mock("lib/short-term-assembler.ts",{
  loadNativeTimelineAsync:async id=>{timeline.push(id);return [];},
  prepareShortTermContext:(id,app,{history})=>({recentBlocks:[],truncatedHistory:history,wbActivationContext:"",
    unifiedRecentItems:[{kind:"event",sourceTag:"recent_chat",text:id+"约好九点看展"}]}),
});
mock("lib/llm-prompt-assembler.ts",{assemblePromptPayload:({history,unifiedRecentItems})=>[...unifiedRecentItems.map(m=>({role:"system",content:m.text})),...history],applyAllOutputRegex:t=>t});
mock("lib/macro-engine.ts",{MacroEngine:class {}});
mock("lib/generated-image-products.ts",{retainImageProducts:async()=>{},storyProductSource:()=>""});
mock("lib/image-generation-service.ts",{
  resolveConfiguredImageGenerationSettings:()=>({enabled:true}),
  generateImageFromConfiguredApi:async input=>{ images++; assert.match(input.description,/展厅/);return {mediaRef:"fixture"}; },
});
class ChatEngineError extends Error { constructor(msg,status){super(msg); this.httpStatus=status;} }
let output="我在展厅门口等你。";
const request = async (api,preset,messages,rx,meta,opts,cb) => {
  requests.push({id:api.id,messages});
  if(reject) await reject(api,cb);
  return cb ? {content:output} : output;
};
mock("lib/chat-engine.ts",{
  ChatEngineError,shouldFallbackFromStreamError:()=>false,sendLLMRequestPreferStream:request,sendLLMStreamRequest:request,
  previewMessagesForApi:(_api,_preset,m)=>m,
  async sendLLMRequest(api,preset,messages) {
    plans++;assert.equal(api.id,"b"); assert.equal(preset,null);
    assert.equal(messages.at(-1).content,"我在展厅门口等你。"); return await planReply();
  },
});
const engine=load("lib/story-engine.ts");
const art=load("lib/story-illustration.ts");
const opts={settings:{narrator:"first",backupApiIds:["b","c"]},globalSettings,round:2,storyOwnerType:"single"};
const history=[{id:"m",sessionId:"s",role:"user",rawContent:"我在门口等你。",createdAt:"2026-01-01"}];
const run=(options=opts)=>engine.generateStoryCompletion("one",history,options);
const block=json=>"<story_illustration>"+JSON.stringify(json)+"</story_illustration>";
const plan={draw:true,character_id:"one",depicted_character_ids:["one"],rating:"safe",description:"展厅入口"};
const parse=text=>art.readStoryIllustration(text,globalSettings.illustration,"one");
async function main(){
  const rules=[{role:"user",content:"输入"},{role:"system",content:"角色规则",_debugMeta:{marker:"story-rules"}}];
  for(const api of configs){
    const messages=compat.storyRequest(rules,api);
    const wire=adapter.buildProviderRequest(api,null,adapter.toLlmRequestMessages(messages));
    const body=typeof wire.body==="string"?JSON.parse(wire.body):wire.body;
    assert.match(JSON.stringify(body.system || body.systemInstruction || body.messages[0]),/角色规则/);
    assert.match(JSON.stringify(body),/输入/);
  }
  assert.match(compat.storyRequest(rules,configs[1],"claude")[0].content,/story_rules/);
  assert.equal(compat.storyRequest(rules,configs[1],"generic"),rules);
  assert.deepEqual(compat.storyRoutes(configs[0],configs,["b","b"],false).map(x=>x.id),["a","b"]);
  assert.deepEqual(compat.storyRoutes(configs[0],configs,["b","c"],true),[configs[0]]);
  const preview=await engine.previewStoryPromptPayload("one",history,opts);
  const reply=await run();
  assert.deepEqual(preview.messages,reply.promptMessages);
  assert.ok(reply.promptMessages.some(m=>/林岸.*第一人称/.test(m.content)));
  assert.match(JSON.stringify(reply.promptMessages),/one约好九点看展/);
  assert.equal(reply.illustration.missingPlan,true);
  assert.equal((await run({...opts,round:1})).illustration,undefined);
  timeline=[];
  const isolated=await run({...opts,storyMemory:{independent:true}});
  assert.deepEqual(timeline,[]); assert.doesNotMatch(JSON.stringify(isolated.promptMessages),/看展/);
  output="【陆青公寓·门口】\n电梯到了。\n陆青一手提着纸袋。";
  await assert.rejects(run(),/主角姓名/);
  await run({...opts,storyOwnerType:"group",participantIds:["one","two"],storyMemory:{independent:true}});
  output="【陆青公寓·门口】\n我抬起头。\n「陆青，晚上好。」";
  await run();
  output="我在展厅门口等你。<story_status>九点</story_status><story_theater>小猫</story_theater>"+block(plan);
  const complete=await run();
  assert.match(complete.renderedText,/RHR-FOLD:story_status/);
  assert.match(complete.renderedText,/RHR-FOLD:story_theater/);
  assert.doesNotMatch(complete.rawText,/story_illustration/);
  assert.equal(complete.illustration.details.description,plan.description);
  output="我收好票。<story-status>展厅</story-status><story-theater>花絮</story-theater><summary>约好九点看展</summary>";
  const follow=await run();
  assert.equal(follow.storySummary,"约好九点看展");
  assert.match(follow.renderedText,/RHR-FOLD:story_status/);
  assert.match(follow.renderedText,/RHR-FOLD:story_theater/);
  const next=await engine.previewStoryPromptPayload("one",[...history,{...history[0],role:"assistant",rawContent:follow.rawText,storySummary:follow.storySummary}],opts);
  assert.ok(next.messages.some(m=>m.content.includes("最近剧情状态") && m.content.includes(follow.storySummary)));
  assert.ok(!next.messages.some(m=>m.content.includes("花絮")));
  assert.equal(parse(block({...plan,draw:false})),undefined);
  assert.equal(parse(block({...plan,rating:"uncertain"})),undefined);
  assert.equal(parse(block({...plan,rating:"nsfw"})),undefined);
  assert.ok(!parse(block({...plan,rating:undefined})).details);
  assert.ok(!parse(block({...plan,depicted_character_ids:["two"]})).details);
  assert.ok(!parse("<story_illustration>{").missingPlan);
  assert.equal(parse('<story-illustration>{"draw":"true","imagePrompt":"展厅","rating":"SAFE"}</story-illustration>').details.description,"展厅");
  output="我在展厅门口等你。";
  requests=[];reject=api=>{if(api.id==="a")throw new ChatEngineError("限流",429);};
  assert.equal((await run()).apiId,"b");assert.deepEqual(requests.map(r=>r.id),["a","b"]);
  requests=[];reject=()=>{throw new ChatEngineError("繁忙",503);};
  await assert.rejects(run());assert.deepEqual(requests.map(r=>r.id),["a","b","c"]);
  for(const err of [new Error("API Stream Error 429: simulated"),new ChatEngineError("timeout"),new ChatEngineError("bad key",401)]){
    requests=[];reject=()=>{throw err;};await assert.rejects(run());assert.equal(requests.length,1);
  }
  for(const event of ["onReasoningDelta","onDelta"]){
    requests=[];reject=(_,cb)=>{cb[event]("x");throw new ChatEngineError("late",503);};
    await assert.rejects(run({...opts,globalSettings:{streamingEnabled:true}})); assert.equal(requests.length,1);
  }
  const ctrl=new AbortController(); requests=[];reject=()=>{ctrl.abort();throw new ChatEngineError("abort",429);};
  await assert.rejects(run({...opts,signal:ctrl.signal})); assert.equal(requests.length,1);
  const {useStoryIllustrations}=load("components/story/use-story-illustrations.ts");
  let hook;
  function Test(){hook=useStoryIllustrations(()=>{});return null;}
  const root=createRoot(document.getElementById("root"));await act(async()=>root.render(React.createElement(Test)));
  const missing={id:"turn",sessionId:"s",rawContent:"<think>hidden</think>我在展厅门口等你。<summary>hidden</summary>",illustration:reply.illustration};
  current=missing;
  planReply=()=>JSON.stringify(plan);
  const schedule=()=>hook.schedule(current,undefined,"b");
  globalSettings.illustration.recoverMissing=false;await act(async()=>{schedule();await tick();});assert.equal(plans,0);
  globalSettings.illustration.recoverMissing=true;
  await act(async()=>{schedule();schedule();await tick();});
  assert.equal(plans,1);assert.equal(images,1);assert.deepEqual(saved.map(p=>p.state),["failed","ready"]);
  current=missing;
  planReply=()=>{current={...current,activeReplyVersionId:"other"};return block(plan);};
  await act(async()=>{schedule();await tick();});assert.equal(images,1);assert.equal(saved.length,2);
  current=missing;planReply=()=>block({draw:false});
  await act(async()=>{schedule();await tick();});assert.equal(images,1);assert.equal(current.illustration,undefined);
  await act(async()=>root.unmount());
  console.log("PASS: model transports, identity, context, isolated branches, fold tags, failover, cancellation, background recovery and version guards.");
}
main().catch(err=>{console.error(err);process.exitCode=1;});
