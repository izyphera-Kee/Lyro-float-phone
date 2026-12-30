const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const {window} = require('linkedom').parseHTML('<html><body><div id="root"></div></body></html>');
Object.assign(global, {window, document:window.document, HTMLElement:window.HTMLElement, IS_REACT_ACT_ENVIRONMENT:true});
const project = path.resolve(__dirname, '..'), resolve = Module._resolveFilename;
Module._resolveFilename = function(name, parent, ...rest) { return resolve.call(this, name.startsWith('@/') ? path.join(project,name.slice(2)) : name,parent,...rest); };
for (const ext of ['.ts','.tsx']) require.extensions[ext] = (mod,file) => mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'), {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,file);
const React=require('react'), {act}=React, {createRoot}=require('react-dom/client');
function mock(file, exports) { const id=path.join(project,file);require.cache[id]={id,filename:id,loaded:true,exports}; }
const reads=[];
mock('lib/custom-sticker-storage.ts',{stickerSearchRevision:()=>({packs:1,assignments:1}),loadStickerPacksForCharacters:()=>[{id:'pack',stickers:Array.from({length:2000},(_,i)=>({id:String(i),name:`测试${i}`,assetId:`asset${i}`}))}]});
mock('lib/sticker-data.ts',{STICKER_PACKS:[]});
mock('lib/theme-storage.ts',{getThemeAssetMap:async ids=>{reads.push(ids);return Object.fromEntries(ids.map(id=>[id,`https://example.test/${id}`]));}});
async function main() {
  const frames=new Map();let serial=0,measurements=0;
  global.requestAnimationFrame=fn=>{frames.set(++serial,fn);return serial;};
  global.cancelAnimationFrame=id=>frames.delete(id);
  const {scheduleTextareaResize}=require('../lib/textarea-autosize.ts');
  const el={addEventListener(){},style:{height:'20px'},isConnected:true,get scrollHeight(){measurements++;return 170;}};
  for(let i=0;i<50;i++)scheduleTextareaResize(el,120);
  assert.equal(measurements,0,'input handlers must not synchronously force layout');
  assert.equal(frames.size,1,'many IME events coalesce to one frame');
  for(const fn of frames.values())fn();frames.clear();
  assert.equal(measurements,1);assert.equal(el.style.height,'120px');
  el.isConnected=false;scheduleTextareaResize(el,120);for(const fn of frames.values())fn();frames.clear();
  assert.equal(measurements,1,'leaving the page must not measure a detached input');
  let writes=0, fieldHeight='20px', contentHeight=20;
  const compositionEvents=new Map();
  const field={addEventListener(name,fn){compositionEvents.set(name,fn);},value:'a',clientWidth:200,clientHeight:20,isConnected:true,
    style:{get height(){return fieldHeight;},set height(value){writes++;fieldHeight=value;}},
    get scrollHeight(){return contentHeight;}};
  const resize=()=>{scheduleTextareaResize(field,120);for(const fn of frames.values())fn();frames.clear();};
  resize();writes=0;
  for(let i=0;i<40;i++){field.value+='字';resize();}
  assert.equal(writes,0,'same-line typing must not collapse and expand the textarea');
  contentHeight=60;field.value+='\n下一行';resize();
  assert.equal(fieldHeight,'60px','wrapped text must still grow');
  contentHeight=170;field.value+='\n更多';resize();
  assert.equal(fieldHeight,'120px');writes=0;
  field.value+='继续';resize();assert.equal(writes,0,'typing at the cap must scroll without height writes');
  field.value='短';contentHeight=20;resize();
  assert.equal(fieldHeight,'20px','deletion must shrink the field');
  writes=0;field.clientWidth=100;resize();
  assert.ok(writes>0,'a changed width must remeasure even with unchanged text');
  writes=0;
  scheduleTextareaResize(field,120);
  compositionEvents.get('compositionstart')();
  assert.equal(frames.size,0,'starting composition cancels queued layout');
  for(let i=0;i<20;i++){field.value='ni'+i;resize();}
  assert.equal(writes,0,'candidate edits must not write height during IME composition');
  field.value='你好';contentHeight=40;
  compositionEvents.get('compositionend')();
  for(const fn of frames.values())fn();frames.clear();
  assert.equal(fieldHeight,'40px','IME commit resumes resizing');
  writes=0;compositionEvents.get('input')({isComposing:true});resize();
  assert.equal(writes,0,'native composing input also defers layout');
  compositionEvents.get('blur')();
  assert.equal(frames.size,1,'blur recovers if compositionend is missing');
  for(const fn of frames.values())fn();frames.clear();
  const {StickerSearchSuggest}=require('../components/chat/sticker-search-suggest.tsx');
  const root=createRoot(document.getElementById('root')), ids=['character'];
  const draw=query=>root.render(React.createElement(StickerSearchSuggest,{query,characterIds:ids,onSend(){},onClose(){}}));
  await act(async()=>{draw('测试');});
  assert.equal(reads.length,0,'mount must not load the 2000-image pack');
  await act(async()=>{await new Promise(r=>setTimeout(r,340));});
  assert.equal(reads.length,1);assert.ok(reads[0].length<=12,'only matched images are loaded');
  const before=reads.length;
  await act(async()=>{draw('测');draw('测试1');});
  assert.equal(reads.length,before,'keystrokes do not immediately read image assets');
  await act(async()=>{root.unmount();});
  console.log('PASS: coalesced IME layout, capped height, detached input, deferred sticker images and at-most-12 asset reads.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
