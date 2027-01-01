// node scripts/check-story-transport.cjs — real codecs, SSE reader and request
// functions with synthetic web streams. No network, keys, browser or user data.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const ts = require("typescript");
const cache = new Map();
let reply, calls = 0, logs = 0;
const mocks = {
  "./kv-db": {registerKvMigration() {}},
  "./llm-http": {fetchLlmPayload: (_, {signal}) => { calls++; return reply(signal); }},
  "./api-log-store": {pushApiLog: () => logs++},
  "./chat-plugin-hooks": {emitChatPluginEvent() {}},
};
function load(id) {
  if (mocks[id]) return mocks[id];
  if (cache.has(id)) return cache.get(id);
  if (!/^\.\/(chat-engine|api-helpers|generation-parameters|story-transport|story-fragment|sse-json|llm-provider-adapter)$/.test(id)) return {};
  const fileName = path.resolve(__dirname, "../lib", id + ".ts");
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
const run = (provider="Custom", options=progress, plain=false) =>
  (plain ? engine.sendLLMRequest : engine.sendLLMStreamRequest)(
    provider === "Custom" ? cfg : {...cfg,provider,baseUrl:undefined},null,
    [{role:"user",content:"开门"}],[],{},options,{});
const record = (content,finish_reason=null) => ({choices:[{delta:{content},finish_reason}]});
const sse = (events,close=false) => () => new Response(new ReadableStream({
  start(c) {
    const bytes = new TextEncoder().encode(events.map(e=>"data: "+(typeof e==="string"?e:JSON.stringify(e))+"\r\n\r\n").join(""));
    for(let i=0;i<bytes.length;i+=7) c.enqueue(bytes.slice(i,i+7));
    if(close)c.close();
  }
}));
async function check() {
  const fallback = msg=>engine.shouldFallbackFromStreamError(new Error(msg));
  assert(!fallback("API Stream Error 400: invalid temperature"));
  assert(!fallback("API Stream Error 422: content_policy_violation"));
  assert(!fallback("API Stream Error 400: upstream rejected request"));
  assert(fallback("API Stream Error 400: streaming not supported"));
  assert(fallback("API Stream Error 422: stream must be false"));
  assert(fallback("API Stream Error 415: unsupported media type"));
  reply=sse([{choices:[{delta:{reasoning_content:"分析"}}]},record("我推开"),record("窗。","stop")]);
  assert.equal((await run()).content,"我推开窗。");
  assert.deepEqual(phases,["已连接，等待首段","已收到推理，等待正文","正在接收正文"]);
  assert.equal(calls,1);
  reply=sse([{type:"content_block_delta",delta:{type:"text_delta",text:"雨停了。"}},
    {type:"message_delta",delta:{stop_reason:"end_turn"}}]);
  assert.equal((await run("Anthropic")).content,"雨停了。");
  reply=sse([{candidates:[{content:{parts:[{text:"早。"}]},finishReason:"STOP"}]}]);
  assert.equal((await run("Google")).content,"早。");
  reply=sse([record("你好。"),"[DONE]"]);
  assert.equal((await run()).content,"你好。");
  // Same HTTP connection, premature per-segment finish, then the gateway resumes.
  const delayed = (a,b) => () => new Response(new ReadableStream({
    start(c) {
      const send = x=>c.enqueue(new TextEncoder().encode("data: "+JSON.stringify(x)+"\n\n"));
      send(a);
      setTimeout(()=>{ if(c.desiredSize!==null && c.desiredSize>0){send(b);c.close()} },45);
    }
  }));
  const lead="我把书递给你。\n「**看看这", tail="一页。**」";
  reply=delayed(record(lead,"stop"),record(tail,"stop"));
  assert.equal((await run()).content,lead+tail);
  const gem=text=>({candidates:[{content:{parts:[{text}]},finishReason:"STOP"}]});
  reply=delayed(gem(lead),gem(lead+tail));
  assert.equal((await run("Google")).content,lead+tail);
  reply=sse([record(lead),{choices:[{message:{content:lead+tail},finish_reason:"stop"}]},"[DONE]"]);
  assert.equal((await run()).content,lead+tail);
  reply=sse([record("前一句。","stop"),record("后一句。","stop"),"[DONE]"]);
  assert.equal((await run()).content,"前一句。后一句。");
  cfg.defaultModel="gemini-neon";
  reply=sse([record(lead,"length"),"[DONE]",record(tail,"stop"),"[DONE]"]);
  assert.equal((await run()).content,lead+tail);
  reply=sse([record(lead,"stop"),"[DONE]",record(tail,"stop"),"[DONE]"]);
  assert.equal((await run()).content,lead+tail);
  reply=sse([record(lead,"length"),{usage:{completion_tokens:12}},"[DONE]"],true);
  await assert.rejects(run(),e=>e.fragment===lead && /上限/.test(e.message));
  cfg.defaultModel="test";
  reply=sse([record("前文。"),'{"choices":[{"delta":{"content":"incomplete',"[DONE]"]);
  await assert.rejects(run(),e=>e.fragment==="前文。");
  reply=sse([record("第一段"),{choices:[{delta:{content:[{type:"text",text:"第二段。"}]},finish_reason:"stop"}]},"[DONE]"]);
  assert.equal((await run()).content,"第一段第二段。");
  const before=logs;
  for (const [event,provider] of [
    [record("半段","length"),"Custom"],
    [{candidates:[{content:{parts:[{text:"半段"}]},finishReason:"MAX_TOKENS"}]},"Google"],
    [{type:"message_delta",delta:{stop_reason:"max_tokens"}},"Anthropic"],
  ]) {
    reply=sse([event]);
    await assert.rejects(run(provider),err=>/上限/.test(err.message) && (provider==="Anthropic" || err.fragment==="半段"));
  }
  for (const event of [
    record("","content_filter"), {choices:[{delta:{refusal:"denied"}}]},
    {promptFeedback:{blockReason:"SAFETY"}}, {candidates:[{finishReason:"SAFETY"}]},
    {type:"message_delta",delta:{stop_reason:"refusal"}},
  ]) {
    reply=sse([record("不保存"),event]);
    await assert.rejects(run(),err=>/明确拒绝/.test(err.message) && !err.fragment);
  }
  reply=sse([record("片段")],true);
  await assert.rejects(run(),err=>/结束标记/.test(err.message) && err.fragment==="片段");
  for(const plain of [true,false]){
    reply=()=>Response.json({choices:[{message:{refusal:"denied"}}]});
    await assert.rejects(run("Custom",progress,plain),/明确拒绝/);
    reply=()=>Response.json({choices:[{message:{content:"一半"},finish_reason:"length"}]});
    await assert.rejects(run("Custom",progress,plain),e=>e.fragment==="一半");
  }
  assert.equal(logs,before);
  reply=()=>Response.json({choices:[{message:{content:"窗开了。"},finish_reason:"stop"}]});
  assert.equal((await run()).content,"窗开了。");
  reply=sse([record("兼容旧聊天")],true);
  assert.equal((await run("Custom",{skipOutputRegex:true})).content,"兼容旧聊天");
  const ctrl=new AbortController();
  reply=signal=>new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(signal.reason)));
  const pending=run("Custom",{...progress,signal:ctrl.signal});
  await new Promise(resolve=>setImmediate(resolve));
  ctrl.abort();
  await assert.rejects(pending,{name:"AbortError"});
  const original=global.setTimeout;
  try {
    let timeout;
    global.setTimeout=(cb,ms)=>{timeout={cb,ms};return undefined;};
    const ctl=new AbortController(), watch=new StoryTransport(ctl,()=>{});
    assert.equal(timeout.ms,120000);
    watch.connected(true);
    watch.observe({},"","思考");
    const heartbeat=timeout;
    watch.observe({type:"ping"});
    assert.equal(timeout,heartbeat);
    watch.observe({},"内容");
    assert.equal(timeout.ms,90000);
    timeout.cb();
    assert(ctl.signal.aborted);
    assert.throws(()=>watch.failure(new Error()),e=>/90 秒/.test(e.message)&&e.fragment==="内容");
  } finally {global.setTimeout=original;}
  assert(looksLikeServiceReply("抱歉，我不能继续生成这类内容。"));
  assert(!looksLikeServiceReply("「抱歉，我不能答应你。」我关上窗。"));
  assert(!looksLikeServiceReply("我不能让你一个人去。"));
  console.log("story transport OK",{calls,logs});
}
const deadline=setTimeout(()=>{ console.error("A stream did not terminate");process.exit(1); },4000);
check().then(()=>clearTimeout(deadline),error=>{console.error(error);process.exit(1);});
