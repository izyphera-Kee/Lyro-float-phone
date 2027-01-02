// node scripts/check-story-resume.cjs — real codecs, SSE reader and request
// functions with synthetic web streams. No network, keys, browser or user data.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const ts = require("typescript");
const cache = new Map();
let enabled=true, sent=[], options={}, reply, calls = 0, logs = 0;
const mocks = {
  "./chat-storage": {loadChatAppSettings:()=>({})},
  "./kv-db": {registerKvMigration() {}},
  "./llm-http": {fetchLlmPayload: (payload, {signal}) => { sent.push(JSON.stringify(payload)); calls++; return reply(signal); }},
  "./api-log-store": {pushApiLog: () => logs++},
  "./chat-plugin-hooks": {emitChatPluginEvent() {}},
};
function load(id) {
  if (mocks[id]) return mocks[id];
  if (cache.has(id)) return cache.get(id);
  if (!/^\.\/(story-engine|character-expression|story-compat|abort-utils|chat-engine|api-helpers|generation-parameters|story-transport|story-fragment|sse-json|llm-provider-adapter)$/.test(id)) return {};
  const fileName = path.resolve(__dirname,"../lib", id + ".ts");
  const module = {exports:{}};
  cache.set(id, module.exports);
  const js = ts.transpileModule(fs.readFileSync(fileName,"utf8"), {
    fileName, compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},
  }).outputText;
  Function("require","module","exports",js)(load,module,module.exports);
  return module.exports;
}
const engine = load("./chat-engine");
const {StoryTransport, looksLikeServiceReply} = load("./story-transport");
const cfg = {provider:"Custom",defaultModel:"test",baseUrl:"https://example.invalid",apiKey:"fixture"};
const phases = [];
const progress = {skipOutputRegex:true,appId:"story",onStoryProgress:s=>phases.push(s)};
const record = (content,finish_reason=null) => ({choices:[{delta:{content},finish_reason}]});
const sse = (events,close=false) => () => new Response(new ReadableStream({
  start(c) {
    const bytes = new TextEncoder().encode(events.map(e=>"data: "+(typeof e==="string"?e:JSON.stringify(e))+"\r\n\r\n").join(""));
    for(let i=0;i<bytes.length;i+=7) c.enqueue(bytes.slice(i,i+7));
    if(close)c.close();
  }
}));
Object.assign(mocks,{
 "./character-storage":{loadCharacters:()=>[{id:"fixture",name:"测试甲"}]},
 "./settings-storage":{loadBindingConfig:()=>({characterBindings:[]}),resolveBinding:()=>({apiConfigId:"one"}),
   loadApiConfigs:()=>[{...cfg,id:"one"},{...cfg,id:"two",defaultModel:"backup"}],loadPresets:()=>[],loadRegexes:()=>[],loadWorldBooks:()=>[],resolveUserIdentity:()=>({name:"测试乙"})},
 "./story-storage":{loadStoryGlobalSettings:()=>({retryRefusalOnce:enabled}),loadStorySessions:()=>[],resolveActiveStorySchemes:()=>({})},
 "./llm-prompt-assembler":{assemblePromptPayload:({history})=>history},
 "./memory-storage":{loadMemoryConfig:()=>({})},
 "./chat-scope-storage":{loadChatScope:()=>({})},
 "./story-illustration":{storyIllustrationSettingsForRound:()=>null,stripStoryIllustrationBlock:x=>x},
 "./macro-engine":{MacroEngine:class {}},
 "./story-parser":{parseStoryResponse:x=>({rawText:x,renderedText:x})},
});
const story=load("./story-engine");
const turn=()=>story.generateStoryCompletion("fixture",[],{storyMemory:{independent:true},globalSettings:{timeAware:false,streamingEnabled:false},settings:{backupApiIds:["two"]},onProgress:progress.onStoryProgress,...options});
async function go(){
  enabled=false;
  for(const [r,rx,fragment] of [
    [sse([record("","content_filter")]),/明确拒绝/,""],
    [sse([record("我走进房间。<story_status>一半","length")]),/上限/,"我走进房间。"],
    [sse([record("我走进房间。")],true),/结束标记/,"我走进房间。"],
    [sse([record("抱歉，我不能继续生成这类内容。","stop")]),/接口明确拒绝/,"抱歉，我不能继续生成这类内容。"],
    [()=>new Response("invalid model",{status:400}),/400/,""],
    [()=>Response.json({error:{code:"context_length_exceeded"}},{status:400}),/容量/,""],
    [()=>Response.json({error:{code:"content_policy_violation"}},{status:422}),/明确拒绝/,""],
  ]) {
    calls=0; reply=r;
    await assert.rejects(turn(),e=>e instanceof story.StoryTurnError && rx.test(e.message) && e.fragment===fragment);
    assert.equal(calls,1)
  }
  enabled=true;
  reply=sse([record("「我不能答应你。」我把信放下。"),record("转身出门。","stop")]);
  const ok=await turn(); assert.match(ok.rawText,/出门/);assert(phases.includes("正在接收正文"));
  for(let status of [429,503]){
    calls=0;reply=()=>calls===1?new Response("busy",{status}):sse([record("推开窗。","stop")])();
    assert.equal((await turn()).apiId,"two");assert.equal(calls,2)
  }
  calls=0;reply=()=>calls===1?new Response("streaming is not supported",{status:400}):Response.json({choices:[{message:{content:"门开了。"},finish_reason:"stop"}]});
  assert.equal((await turn()).rawText,"门开了。");assert.equal(calls,2);
  calls=0;reply=()=>sse([record(calls===1?"你说：「好。」":"「好。」我拎起背包。","stop")])();
  assert.equal((await turn()).rawText,"「好。」我拎起背包。");assert.equal(calls,2);
  const no=sse([record("抱歉，我不能继续生成这类内容。","stop")]);
  const clean=sse([record("我打开了窗。","stop")]);
  const passive=sse([record("你说：「好。」","stop")]);
  for (const first of [
    no, sse([record("I'm sorry, I can't continue this scene.","stop")]),
    sse([{choices:[{delta:{refusal:"test"}}]}]),
    ()=>Response.json({choices:[{message:{refusal:"test"}}]}),
    sse([record("","content_filter")]),
  ]) {
    calls=0;sent=[];reply=()=>calls===1?first():clean();
    assert.equal((await turn()).rawText,"我打开了窗。");
    assert.equal(calls,2);assert.doesNotMatch(sent[0],/RESUME SCENE/);
    assert.match(sent[1],/RESUME SCENE/);assert.doesNotMatch(sent[1],/抱歉|I can't continue|backup/);
  }
  for(const [first,second] of [[no,no],[passive,no],[no,passive],[no,()=>new Response("busy",{status:503})]]){
    calls=0;reply=()=>calls===1?first():second();
    await assert.rejects(turn());assert.equal(calls,2);
  }
  for(const r of [sse([{promptFeedback:{blockReason:"SAFETY"}}]),()=>Response.json({choices:[{message:{refusal:"test"}}]},{status:403}),sse([record("我无法继续这段剧情","length")])]){
    calls=0;reply=r;await assert.rejects(turn());assert.equal(calls,1);
  }
  for (const line of ["「我不能继续这段剧情。」我合上剧本。","我不想继续。","I cannot stay here."]) assert(!looksLikeServiceReply(line));
  // A successful finish flag is not sufficient for a broken line of dialogue.
  const lead="我把书递给你。\n「**看看这",tail="一页。**」";
  for (const transport of [
    sse([record(lead,"stop"),"[DONE]"]),
    ()=>Response.json({choices:[{message:{content:"<think>hidden</think><content>"+lead},finish_reason:"stop"}]}),
    sse([record("<content>"+lead,"length")]),
    sse([record(lead)],true),
  ]) {
    calls=0; reply=transport;
    await assert.rejects(turn(),e=>e instanceof story.StoryTurnError && e.fragment===lead && e.canFinish);
    assert.equal(calls,1);
  }
  for(const complete of ["「等我……」","我转过身。","**慢点。**","「我还以为——」","晚安","【黄昏】"]) {
    reply=sse([record(complete,"stop"),"[DONE]"]);
    assert.equal((await turn()).rawText,complete);
  }
  options={finishFragment:lead};
  for(const replay of ["",lead]) {
    calls=0; sent=[];
    reply=sse([record("<think>hidden</think><content>"+replay+tail+"</content><summary>OK</summary>","stop"),"[DONE]"]);
    const full=await turn();
    assert.equal(full.rawText,"<content>"+lead+tail+"</content><summary>OK</summary>");
    assert.equal(calls,1);assert.match(sent[0],/补全同一条/);assert.doesNotMatch(sent[0],/hidden/);
  }
  for (const fail of [no,passive,()=>new Response("busy",{status:503}),sse([record("一","stop"),"[DONE]"]),sse([record(lead,"stop"),"[DONE]"])]) {
    calls=0; reply=fail;
    await assert.rejects(turn(),story.StoryTurnError);assert.equal(calls,1);
  }
  options={};
  const cancel=new AbortController();
  calls=0;reply=no;options={signal:cancel.signal,onDiscardDraft:()=>cancel.abort()};
  await assert.rejects(turn());assert.equal(calls,1);
  assert(phases.includes("正在接回剧情 · 1/1"));
  console.log("PASS story refusal, restart, cancellation, transport errors, route and shared rewrite budget");
}
go().catch(e=>{console.error(e);process.exit(1)});
