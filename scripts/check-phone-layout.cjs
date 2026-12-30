const {assert,load,mock}=require('./helpers/component-test-env.cjs');
const {normalizePhoneLayout:normalize,phoneFrame:frame,adjustPhoneLayout:adjust}=load('lib/floating-phone-geometry.ts');
const kv=new Map();
mock('lib/kv-db.ts',{kvGet:key=>kv.get(key)??null,kvSet:(k,v)=>kv.set(k,v),registerKvMigration:()=>{}});
const {loadPhoneLayout,savePhoneLayout}=load('lib/floating-phone-settings.ts');
kv.set('ai_phone_story_floating_phone_layout_v2','bad json');
kv.set('ai_phone_story_floating_phone_scale_v1','0.82');
assert.equal(loadPhoneLayout().width,.82);
const start=normalize({width:.65,height:.52,x:.2,y:.1});
const bounds={width:390,height:840};
const resized=adjust(bounds,start,35,20,true);
for(const key of ['x','y'])assert.ok(Math.abs(frame(bounds,resized)[key]-frame(bounds,start)[key])<.01);
assert.ok(frame(bounds,resized).width>frame(bounds,start).width);
const split=normalize({...resized,split:true});
assert.ok(adjust(bounds,split,0,-48,false).share>split.share);
savePhoneLayout(split);
assert.deepEqual(loadPhoneLayout(),split);
assert.deepEqual(normalize({x:Infinity,height:NaN,split:1}),normalize());
for(const width of [196,230,320,390,500,844])for(const height of [210,320,390,510,840]){
 const area={width,height};
 for(const value of [start,split,normalize({width:1,height:1})])for(const d of [-900,-12,0,32,900])for(const resize of [false,true]){
   const f=frame(area,adjust(area,value,d,d,resize));
   assert.ok(f.x>=0&&f.y>=0&&f.width+f.x<=width+.01&&f.height+f.y<=height+.01);
   assert.ok(f.scale>=.55&&f.scale<=1);
   if(value.split){
     assert.equal(f.width,width);
     assert.ok(f.y>=Math.min(215,height*.48)-.01);
   }
 }
}
assert.deepEqual(loadPhoneLayout(),split);
console.log('PASS · floating window bounds, splitter, resizing, migration, restore and rotation');

// A broken app must leave its host (and the draft there) usable.
const {React,act,createRoot}=require('./helpers/component-test-env.cjs');
const {AppBoundary}=load('components/app-boundary.tsx');
const host=document.getElementById('root');
const root=createRoot(host,{onCaughtError(error){assert.equal(error.message,'fixture')}});
let crash=false,returned=false;
function Fixture(){if(crash)throw Error('fixture');return 'recovered'}
const render=()=>root.render(React.createElement('div',null,
  React.createElement('textarea',{defaultValue:'draft'}),
  React.createElement(AppBoundary,{embedded:true,onHome:()=>{returned=true}},React.createElement(Fixture))));
act(render);
host.querySelector('textarea').value='draft';
crash=true;
act(render);
assert.ok(host.querySelector('[role="alert"]'));
const buttons=host.querySelectorAll('button');
act(()=>buttons[1].click());
assert.equal(returned,true);
crash=false;
act(()=>buttons[0].click());
assert.ok(host.textContent.includes('recovered'));
assert.equal(host.querySelector('textarea').value,'draft');
act(()=>root.unmount());
console.log('PASS · isolated component crash, retry and return without losing the host draft');
