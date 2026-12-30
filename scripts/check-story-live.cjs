const {assert,load,React,act,createRoot}=require('./helpers/component-test-env.cjs');
async function main(){
 const storage=load('lib/story-storage.ts');
 const first=storage.hydrateStoryStorage();
 assert.equal(first,storage.hydrateStoryStorage());
 await first;
 const rows=Array.from({length:2000},(_,n)=>({sessionId:'s',id:'m'+n,role:'assistant',rawContent:String(n),createdAt:String(n).padStart(4,'0')}));
 const other={...rows[0],sessionId:'branch',id:'other'};
 storage.replaceStoryMessages('s',rows);
 storage.replaceStoryMessages('branch',[other]);
 const refreshed={...rows[1999],renderedContent:'updated'};
 const view=storage.updateStoryRenderCache('s',new Map([[rows[1999],refreshed],[other,{...other,rawContent:'wrong'}]]));
 assert.equal(view.length,2000);
 assert.equal(view[0],rows[0]);
 assert.equal(view.at(-1),refreshed);
 storage.updateStoryRenderCache('s',new Map([[rows[1999],{...refreshed,renderedContent:'stale'}]]));
 assert.equal(storage.loadStoryMessages('s').at(-1),refreshed);
 assert.equal(storage.loadStoryMessages('branch')[0],other);
 const frames=new Map();
 let next=0;
 window.requestAnimationFrame=fn=>{frames.set(++next,fn);return next};
 window.cancelAnimationFrame=id=>frames.delete(id);
 const paint=()=>{const f=[...frames.values()];frames.clear();f.forEach(fn=>fn())};
 const live=load('lib/story-live-text.ts').createStoryLiveText();
 let parent=0,child=0;
 function Stream(){
   child++;
   return React.useSyncExternalStore(live.subscribe,()=>live.read('s'));
 }
 function Reader(){parent++;return React.createElement(Stream)}
 const host=document.getElementById('root'),root=createRoot(host);
 await act(()=>root.render(React.createElement(Reader)));
 for(let i=0;i<500;i++)live.append('s','字');
 assert.equal(frames.size,1);
 await act(paint);
 assert.equal(host.textContent,'字'.repeat(500));
 assert.equal(parent,1);
 assert.equal(child,2);
 live.append('s','<story_illustration>hidden');
 live.append('other','different');
 await act(paint);
 assert.equal(child,2);
 assert.equal(live.read('other'),'different');
 live.append('s','stale');
 await act(()=>live.clear('s'));
 assert.equal(host.textContent,'');
 assert.equal(frames.size,0);
 live.append('other','pending');
 await act(()=>root.unmount());
 live.dispose();
 assert.equal(frames.size,0);
 assert.equal(live.read('other'),'');
 console.log('PASS · concurrent hydration, 2000 rows, stale updates, 500 deltas in one frame, branch cleanup');
}
main().then(()=>process.exit(0),e=>{console.error(e);process.exit(1)});
