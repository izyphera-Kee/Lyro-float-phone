const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'lib/chat-engine.ts'), 'utf8');
const compile = text => ts.transpileModule(text, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS}}).outputText;
const parserModule = {exports: {}};
vm.runInNewContext(compile(fs.readFileSync(path.join(root, 'lib/sse-json.ts'), 'utf8')), {module: parserModule, exports: parserModule.exports});
const declarations = source.slice(source.indexOf('export class ChatEngineError'), source.indexOf('const LLM_IMAGE_MAX_SIDE'));
const reader = source.slice(source.indexOf('function parseSseEvents'), source.indexOf('export async function sendLLMStreamRequest'));
const prefer = source.slice(source.indexOf('export async function sendLLMRequestPreferStream'), source.indexOf('/**\n * Shared LLM HTTP request'));
const mod = {exports: {}};
let attempts = 0, fallback = 0, streamError;
const context = {module: mod, exports: mod.exports, Error, TextDecoder, console: {warn(){}},
  createSseJsonParser: parserModule.exports.createSseJsonParser,
  extractFinishReason: () => undefined, extractUsage: () => undefined, mergeUsage: value => value,
  stripHallucinatedTimestamps: text => text,
  parseProviderStreamDelta: (_kind, data) => ({content: data.choices?.[0]?.delta?.content || data.text || '', reasoning: ''}),
  sendLLMStreamRequest: async () => {attempts++; throw streamError;},
  sendLLMRequest: async () => {fallback++; return 'fallback';},
};
vm.runInNewContext(compile(declarations + reader + prefer + '\nexport { readSseStream };'), context);
const api = mod.exports;
async function main() {
  let cancelled = false;
  const encoder = new TextEncoder();
  const response = new Response(new ReadableStream({start(c) {
    c.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"剧情已经生成完成"}}]}\n\ndata: [DO'));
    c.enqueue(encoder.encode('NE]\n\n')); // Deliberately never close the HTTP stream.
  }, cancel() {cancelled = true;}}));
  let timer;
  const result = await Promise.race([api.readSseStream(response, 'openai-compatible'), new Promise((_,reject) => {timer=setTimeout(()=>reject(new Error('DONE did not finish the stream')),1000);})]).finally(()=>clearTimeout(timer));
  assert.equal(result.content, '剧情已经生成完成'); assert.ok(cancelled);
  const errorResponse = new Response('data: {"error":{"message":"quota exceeded"}}\n\n');
  await assert.rejects(api.readSseStream(errorResponse, 'openai-compatible'), /quota exceeded/);
  for (const message of ['Failed to fetch', 'AI 流式回复超时（500秒），请重试。', 'API Stream Error 429: quota', '流式响应没有解析到文本增量。']) {
    streamError = new Error(message); attempts=0; fallback=0;
    await assert.rejects(api.sendLLMRequestPreferStream({}, null, [], []));
    assert.equal(attempts, 1); assert.equal(fallback, 0, message);
  }
  streamError = new Error('API Stream Error 400: streaming is not supported'); attempts=0; fallback=0;
  assert.equal(await api.sendLLMRequestPreferStream({}, null, [], []), 'fallback');
  assert.equal(attempts, 1); assert.equal(fallback, 1);

  const streamFn = source.slice(source.indexOf('export async function sendLLMStreamRequest'), source.indexOf('/**\n * 和 sendLLMRequest'));
  const jsonModule = {exports:{}}; let jsonFetches=0, jsonDelta='';
  const jsonContext = {...context, module:jsonModule, exports:jsonModule.exports, AbortController, DOMException, TextEncoder, setTimeout, clearTimeout,
    applyChatPluginLlmRequest:async(preset,messages)=>({preset,messages}), toLlmRequestMessages:messages=>messages,
    buildProviderRequest:()=>({providerKind:'openai-compatible',body:{},messagesForLog:[]}), publishDebugPromptSnapshot(){},
    attachExternalAbort:()=>()=>{}, fetchLlmPayload:async()=>{jsonFetches++;return new Response('{"choices":[{"message":{"content":"完整JSON剧情"}}]}',{headers:{'content-type':'application/json'}});},
    parseProviderResponse:(_kind,data)=>({content:data.choices[0].message.content}),
    applyChatPluginLlmResponse:async text=>text, emitChatPluginEvent(){}, apiLogChannelFor:()=>({}), pushApiLog(){},
  };
  vm.runInNewContext(compile(declarations+streamFn),jsonContext);
  const jsonReply=await jsonModule.exports.sendLLMStreamRequest({defaultModel:'test'},null,[],[],{}, {skipOutputRegex:true},{onDelta:text=>jsonDelta+=text});
  assert.equal(jsonReply.content,'完整JSON剧情');assert.equal(jsonDelta,'完整JSON剧情');assert.equal(jsonFetches,1);

  const env = require('./helpers/component-test-env.cjs');
  await env.load('lib/kv-db.ts').hydrateKvDb();
  const short = env.load('lib/short-term-assembler.ts');
  const history = Array.from({length:80}, (_,i)=>({id:`h${i}`,sessionId:'s',role:i%2?'user':'assistant',content:'旧剧情'.repeat(2000),createdAt:new Date(1700000000000+i*1000).toISOString()}));
  history.at(-1).content = '最新输入：粉红玫瑰，今晚九点。';
  const original = JSON.stringify(history);
  const capped = short.prepareShortTermContext('budget-test', 'story', {history,timeline:[],tokenBudget:24000,preserveLatestHistory:true});
  assert.ok(capped.truncatedHistory.length < history.length);
  assert.equal(capped.truncatedHistory.at(-1).id, 'h79');
  assert.ok(capped.unifiedRecentItems.some(item=>item.kind==='history'&&capped.truncatedHistory[item.historyIndex].id==='h79'));
  assert.equal(JSON.stringify(history), original, 'saved history stays untouched');
  history.at(-1).content = '当前巨长输入'.repeat(30000);
  const large = short.prepareShortTermContext('budget-test','story',{history,timeline:[],tokenBudget:20,preserveLatestHistory:true});
  assert.equal(large.truncatedHistory.at(-1).id,'h79');
  assert.ok(large.unifiedRecentItems.some(item=>item.kind==='history'&&large.truncatedHistory[item.historyIndex].id==='h79'));
  console.log('PASS: open HTTP DONE, JSON response reuse, stream errors, no network/timeout retry, one compatibility fallback, bounded history and latest input preservation.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
