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
let boundApi = "a";
let liveChat = "约好九点看展";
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
  loadUserIdentities:()=>[],
  loadApiConfigs:()=>configs,loadBindingConfig:()=>({characterBindings:[]}),resolveBinding:()=>({apiConfigId:boundApi}),
  loadPresets:()=>[],loadRegexes:()=>[],loadWorldBooks:()=>[],resolveUserIdentity:()=>({name:"小木"}),
});
mock("lib/memory-storage.ts",{loadMemoryConfig:()=>({})});
mock("lib/memory-service.ts",{retrieveMemoriesForPrompt:async()=>null,retrieveCoreMemoriesForPrompt:async()=>null});
mock("lib/calendar-storage.ts",{buildCalendarScheduleMarker:()=>"",getCurrentCalendarScheduleForPrompt:()=>""});
mock("lib/short-term-assembler.ts",{
  loadNativeTimelineAsync:async id=>{timeline.push(id);return [id+liveChat];},
  prepareShortTermContext:(id,app,{history,timeline})=>({recentBlocks:[],truncatedHistory:history,wbActivationContext:"",
    unifiedRecentItems:[{kind:"event",sourceTag:"recent_chat",text:timeline[0]}]}),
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
  ChatEngineError,shouldFallbackFromStreamError:e=>e.message==="unsupported SSE",sendLLMRequestPreferStream:request,sendLLMStreamRequest:request,
  previewMessagesForApi:(_api,_preset,m)=>m,
  async sendLLMRequest(api,preset,messages) {
    if(api.id==="a")return request(api,preset,messages);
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
  // Narrative mode wins over stale preferences, examples and retry notes.
  const legacy = {...opts,settings:{narrator:"third",userPerspective:"username",guardIdentity:false},
    retryInstruction:"保留原来的地点",globalSettings:{streamingEnabled:true}};
  const group = {...legacy,storyOwnerType:"group",participantIds:["one","two"]};
  const clean = "我把借书卡递到你面前。\n「我去拿书。你先看哪一本？」";
  const multi = "林岸把借书卡递到你面前。贺宁推开窗。\n「我去拿书。」他指了指书架。";
  output=clean;
  const opening=await engine.generateStoryCompletion("one",[],legacy);
  assert.ok(opening.promptMessages.some(m=>m.role==="user" && m.content.includes("主动开场")));
  session.facingIdentity={name:"支线玩家"};
  const retryEmpty=await engine.generateStoryCompletion("one",[],{...legacy,sessionId:"s"});
  assert.match(JSON.stringify(retryEmpty.promptMessages),/支线玩家/);
  delete session.facingIdentity;
  const wireText=JSON.stringify(opening.promptMessages);
  assert.match(wireText,/第一人称“我”/);assert.match(wireText,/第二人称“你”/);
  assert.doesNotMatch(wireText,/使用用户名|沿用本线已有/);
  assert.ok(wireText.indexOf("保留原来的地点")<wireText.indexOf("【单人剧情】"));
  assert.match(wireText,/玩家对白专属/);
  for (const body of ["你小声回答：「好。」", "「我愿意。」你轻声说。", "你：好","小木问：“还有吗？”",
    "【玩家】：我来。","你笑了笑，说：「是我。」","“好，”你回答。","你低声说：\n「等我。」"]) {
    output=body;
    const n=requests.length;
    await assert.rejects(run(legacy),engine.StoryTurnError,body);
    assert.equal(requests.length,n+2);
  }
  for(const body of [clean,"我在你身旁坐下。\n「小木，你说，我听着。」","「他怎么说？」我抬头看你。",
    "林岸端着杯子进来。", "他把杯子放在你面前。", "我低头看她。", "小木点了点头。", "你笑了笑。",
    "你心里一暖。", "你的手指颤了颤。","你摇摇头。", "我看见你点了点头。","你没有回答。","你接过杯子。",
    "我问你：“走吗？”","我对你说：「你说，我听着。」","你说过：“好。”","你说得没错。",
    "我接过你递来的那本书。","我在窗边等你。<summary>小木点头。</summary><story_status>林岸抬手。</story_status>"]){
    output=body;const n=requests.length;await run(legacy);assert.equal(requests.length,n+1,body);
  }
  output=multi;
  const joined=await run(group);
  assert.match(JSON.stringify(joined.promptMessages),/【多人剧情】/);
  assert.doesNotMatch(JSON.stringify(joined.promptMessages),/【单人剧情】/);
  await run({...group,participantIds:["one"]});
  for (const body of [clean,"他伸手把书递给她。"]) {
    output=body;const n=requests.length;await run(group);assert.equal(requests.length,n+1);
  }
  output=multi+"\n你小声说：「好。」";await assert.rejects(run(group),engine.StoryTurnError);
  let seen="";
  output="我推开门。\n你轻声回答：「好。」\n";
  reject=(_,cb)=>{ for(const ch of output)cb.onDelta(ch); };
  await assert.rejects(run({...legacy,onDiscardDraft:()=>{seen="";},onDelta:x=>{seen+=x;}}),engine.StoryTurnError);
  assert.equal(seen,"我推开门。\n");
  seen="";output=clean;await run({...legacy,onDelta:x=>{seen+=x;}});assert.equal(seen,clean);
  for (const [options, bad, ok] of [[legacy,"我打开窗。\n你说：「我来。」",clean],[group,"你：我来。",multi]]) {
    requests=[]; seen=""; let resets=0;
    reject=(_,cb)=>{output=requests.length===1?bad:ok;cb.onDelta(output);};
    const fixed=await engine.generateStoryCompletion("one",[],{...options,onDelta:x=>{seen+=x;},onDiscardDraft:()=>{resets++;seen="";}});
    assert.equal(resets,1);assert.equal(seen,ok);assert.equal(fixed.rawText,ok);
    assert.deepEqual(requests.map(r=>r.id),["a","a"]);
    assert.doesNotMatch(JSON.stringify(requests[0].messages),/本轮纠正/);
    assert.match(JSON.stringify(requests[1].messages),/本轮纠正/);
    assert.ok(!JSON.stringify(requests[1].messages).includes(JSON.stringify(bad).slice(1,-1)));
  }
  // A message arriving while the first draft is in flight must reach the
  // automatic rewrite. No draft, extra request or outdated chat is replayed.
  requests=[];
  reject=()=>{output=requests.length===1?"你说：「废弃对白暗号。」":clean;};
  await run({...opts,settings:{...opts.settings,floatingPhoneInContext:true},
    floatingChatContext:()=>"最近的约定是"+liveChat,
    onDiscardDraft:()=>{liveChat="改到十点在北门见";}});
  assert.equal(requests.length,2);
  assert.match(JSON.stringify(requests[0].messages),/九点看展/);
  assert.match(JSON.stringify(requests[1].messages),/one改到十点在北门见/);
  assert.match(JSON.stringify(requests[1].messages),/最近的约定是改到十点在北门见/);
  assert.doesNotMatch(JSON.stringify(requests[1].messages),/九点看展|废弃对白暗号/);
  liveChat="约好九点看展";
  requests=[];reject=api=>{
    if(api.id==="a")throw new ChatEngineError("busy",429);
    output=requests.length===2?"你说：「废弃对白暗号。」":clean;
  };
  assert.equal((await run()).rawText,clean);assert.deepEqual(requests.map(x=>x.id),["a","b","b"]);
  requests=[];reject=()=>{if(requests.length>1)throw new ChatEngineError("busy",503);output="你说：「废弃对白暗号。」";};
  await assert.rejects(run(),engine.StoryTurnError);assert.deepEqual(requests.map(x=>x.id),["a","a"]);
  // A provider that only supports plain replies should not get probed again.
  requests=[];let streams=0;
  reject=(_,cb)=>{if(cb){streams++;throw Error("unsupported SSE");}output=requests.length===2?"你答道：「我去。」":clean;};
  assert.equal((await run(legacy)).rawText,clean);assert.equal(streams,1);assert.equal(requests.length,3);
  requests=[];reject=()=>{if(requests.length===2)throw Error("unsupported SSE");output="你答道：「我去。」";};
  await assert.rejects(run(legacy),engine.StoryTurnError);assert.equal(requests.length,2);
  const stop=new AbortController(); requests=[];reject=undefined;
  await assert.rejects(run({...opts,signal:stop.signal,onDiscardDraft:()=>stop.abort()}));assert.equal(requests.length,1);
  output="我在展厅门口等你。";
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
  const beforeName=requests.length;
  await run();assert.equal(requests.length,beforeName+1);
  assert.match(JSON.stringify(requests.at(-1).messages),/主角姓名沿用/);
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
  // Native transports must not put the recap or floating phone into the
  // player's last turn, including when the saved scene ends on an assistant.
  const savedTurns=[...history,{...history[0],role:"assistant",rawContent:"我关上西窗。",storySummary:"西窗已关"}];
  const original=JSON.stringify(savedTurns);
  const withPhone={...opts,settings:{...opts.settings,floatingPhoneInContext:true},floatingChatContext:"改到东门见"};
  const wireFor=(api,ms)=>{
    const wire=adapter.buildProviderRequest(api,null,adapter.toLlmRequestMessages(ms));
    return typeof wire.body==="string"?JSON.parse(wire.body):wire.body;
  };
  output=clean;
  for(const api of [configs[3],configs[0],configs[3],configs[1]]){
    boundApi=api.id;
    const before=requests.length;
    await engine.generateStoryCompletion("one",savedTurns,withPhone);
    assert.equal(requests.length,before+1);assert.equal(requests.at(-1).id,api.id);
    const msgs=requests.at(-1).messages;
    const wire=wireFor(api,msgs);
    const prefix=JSON.stringify(wire.system||wire.systemInstruction||wire.messages.filter(m=>m.role==="system"));
    const turns=wire.contents||wire.messages.filter(m=>m.role!=="system");
    for(const text of ["玩家对白专属","第一人称","改到东门见","西窗已关","约好九点看展"])assert.ok(prefix.includes(text),text);
    assert.doesNotMatch(JSON.stringify(turns),/改到东门见|西窗已关/);
    assert.match(JSON.stringify(turns),/我在门口等你.*我关上西窗/);
    assert.equal(turns.at(-1).role,"user");
    assert.match(JSON.stringify(turns.at(-1)),/续写指令，非玩家发言/);
    const actual=await engine.previewStoryPromptPayload("one",[...savedTurns,{...history[0],rawContent:"等我十分钟。"}],withPhone);
    assert.equal(actual.messages.at(-1).content,"等我十分钟。");
    const marked=compat.storyRequest([...rules,{role:"system",content:"时间已改",_debugMeta:{marker:"ShortTerm Event [recent_chat]"}}],api);
    const tagged=JSON.stringify(wireFor(api,marked));
    assert.match(tagged,/输入.*过往记录，非本轮发言.*时间已改.*续写指令/);
  }
  assert.equal(JSON.stringify(savedTurns),original);
  boundApi="a";output="你说：「我来。」";requests=[];
  await assert.rejects(run({...opts,onDiscardDraft:()=>{boundApi="d";}}),/线路已切换/);
  assert.equal(requests.length,1);boundApi="a";output="我在展厅门口等你。";
  // Provider format variations must keep the same eligibility and references.
  const shot="窗外下着小雨。我把蓝色纸伞放在展厅入口。";
  const fenced=(type,content)=>"```"+type+"\n"+content+"\n```";
  for (const variant of [
    block({...plan,description:"  ",image_prompt:"展厅入口"}),
    block({...plan,description:null,sceneDescription:"展厅入口"}),
    block({...plan,description:"画面描述",prompt:"展厅入口"}),
    block({...plan,description:null,画面描述:"展厅入口"}),
    fenced("xml",block(plan)),fenced("json",JSON.stringify(plan,null,2)),JSON.stringify(plan),
  ]) {
    output=shot+"\n"+variant;
    const before=requests.length;
    const res=await run();
    assert.equal(res.rawText,shot);
    assert.equal(res.illustration.details.description,"展厅入口");
    assert.deepEqual(res.illustration.details.depictedCharacterIds,["one"]);
    assert.equal(requests.length,before+1);
  }
  assert.equal(parse(block({...plan,description:"画面描述"})).missingPlan,true);
  assert.equal(parse(shot+"\n"+fenced("json",'{"draw":false}')),undefined);
  assert.equal(parse(shot+"\n"+JSON.stringify({...plan,rating:"uncertain"})),undefined);
  assert.ok(!parse(shot+"\n"+JSON.stringify({...plan,depicted_character_ids:["two"]})).details);
  assert.ok(!parse("<thinking type='note'>"+block(plan)+"</thinking>"+shot).details);
  assert.ok(!parse("<summary>"+block(plan)+"</summary>"+shot).details);
  assert.equal(art.stripStoryIllustrationBlock('小说中的例子\n{"draw":true,"x":2}'),'小说中的例子\n{"draw":true,"x":2}');
  const draftInput="<thinking type='note'>隐去的段落</thinking>【场景：展厅】"+shot+
    "「你来啦？」*隐去的心声*<recap>隐去的摘要</recap><story-status>隐去的状态</story-status>"+
    "<!--RHR-FOLD:story_theater-->隐去的花絮<!--/RHR-FOLD-->";
  const draft=art.storyIllustrationDraft(draftInput,actors[0].name,false,"recap");
  assert.match(draft,/林岸/);assert.match(draft,/蓝色纸伞/);assert.doesNotMatch(draft,/隐去|你来啦/);
  assert.ok(art.storyIllustrationDraft("「还去吗？」","林岸",false).trim());
  assert.equal(art.storyIllustrationDraft("<think>hidden only</think>","林岸",false),"");
  assert.doesNotMatch(art.storyIllustrationDraft(shot,"林岸",true),/林岸/);
  assert.equal(plans,0);assert.equal(images,0);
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
  const missing={id:"turn",sessionId:"s",rawContent:"<think>hidden</think>我在展厅门口等你。<summary>hidden</summary><brief>hidden</brief><story-theater>hidden</story-theater>",illustration:reply.illustration};
  current=missing;
  planReply=()=>JSON.stringify(plan);
  const schedule=()=>hook.schedule(current,undefined,"b","brief");
  globalSettings.illustration.recoverMissing=false;await act(async()=>{schedule();await tick();});assert.equal(plans,0);
  globalSettings.illustration.recoverMissing=true;
  await act(async()=>{schedule();schedule();await tick();});
  assert.equal(plans,1);assert.equal(images,1);assert.deepEqual(saved.map(p=>p.state),["failed","ready"]);
  current=missing;
  planReply=()=>{current={...current,activeReplyVersionId:"other"};return block(plan);};
  await act(async()=>{schedule();await tick();});assert.equal(images,1);assert.equal(saved.length,2);
  current=missing;
  planReply=()=>{current={...current,rawContent:"我已经到了码头。"};return block(plan);};
  await act(async()=>{schedule();await tick();});assert.equal(images,1);assert.equal(saved.length,2);
  current=missing;planReply=()=>block({draw:false});
  await act(async()=>{schedule();await tick();});assert.equal(images,1);assert.equal(current.illustration,undefined);
  await act(async()=>root.unmount());
  console.log("PASS: model transports, identity, context, isolated branches, fold tags, failover, cancellation, background recovery and version guards.");
}
main().catch(err=>{console.error(err);process.exitCode=1;});
