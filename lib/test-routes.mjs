// Run with node lib/test-routes.mjs. Local synthetic fixtures only.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {generateKeyPairSync,sign} from 'node:crypto'
import {deviceRoutes108} from './isline-routes.mjs'
const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
const site='https://private.example.chatgpt.site',float='https://lyro-float-phone.netlify.app'
const data=new Map(),wire=[]
const source=fs.readFileSync(new URL('../netlify/functions/isline-routes.mjs',import.meta.url),'utf8')
 .replace("import {getStore} from '@netlify/blobs'","const getStore=()=>globalThis.testStore")
 .replace(/const publicKey=.*/,'const publicKey='+JSON.stringify(publicKey.export({format:'jwk'})))
globalThis.testStore={
 getMetadata:k=>data.get(k),getWithMetadata:k=>data.get(k),
 set(k,value,opts){
  if(opts.onlyIfNew?data.has(k):opts.onlyIfMatch!==data.get(k)?.etag)return {modified:false}
  data.set(k,{etag:crypto.randomUUID(),metadata:opts.metadata,data:value})
  return {modified:true}
 }
}
const relay=(await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))).default
let origin=site
globalThis.fetch=async(url,init)=>{
 assert.equal(init.credentials,'omit')
 wire.push(init.body)
 const req=new Request(url,init);req.headers.set('Origin',origin)
 return relay(req)
}
const permit=async id=>{
 const until=Date.now()+90000
 const sig=sign('sha256',Buffer.from('isline-routes/1\n'+site+'\n'+id+'\n'+until),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('hex')
 return {until,sig}
}
const device=(side,rows)=>{
 let state
 return deviceRoutes108({side,slot:side,active:()=>true,permit,local:async v=>v===undefined?structuredClone(state):(state=structuredClone(v)),
  list:()=>rows,apply:async updates=>{
   const ids=new Map()
   for(const {r,local} of updates){
    const prev=rows.find(l=>l.id===local)
    const id=local||crypto.randomUUID()
    if(prev)Object.assign(prev,r)
    else rows.push({id,...r})
    ids.set(r.uid,id)
   }
   return ids
  }})
}
const a=[],b=[{kind:'text',id:'01',alias:'Example',base:'https://provider.example/v1',model:'a',protocol:'',key:'SYNTHETIC_FIRST',voice:'',chat:'PRIVATE',slots:[]}]
const A=device('site',a),B=device('float',b)
const code=await A.init()
origin=float
await assert.rejects(B.claim('ISB1-'+code.slice(5)),/invite/)
const pb=await B.claim(code)
await assert.rejects(device('float',[]).claim(code),/409/)
await assert.rejects(B.request(pb,'read'),/403/)
await assert.rejects(B.request(pb,'approve'),/403/)
origin=site
let pa=await A.state(await A.local())
assert.equal(pa.mark,pb.mark);assert(!pa.boxKey.extractable)
await A.state(pa,true)
origin=float
await B.state(pb)
const run=async(client,cmd)=>{origin=client===A?site:float;return client.sync(await client.local(),cmd)}
await run(B,{type:'add',ids:['01']})
let r=await run(A,{type:'auto'})
assert(!a.length&&r.plan[0].state==='new')
const uid=r.plan[0].r.uid
await run(A,{type:'accept',uid})
assert.equal(a[0].key,b[0].key);assert(!a[0].chat)
a[0].key='SYNTHETIC_SECOND'
await run(A,{type:'auto'})
await run(B,{type:'auto'})
assert.equal(a[0].key,b[0].key)
b[0].model='new'
await run(B,{type:'auto'});await run(A,{type:'auto'})
assert.equal(a[0].model,'new')
a[0].key='SYNTHETIC_A';b[0].key='SYNTHETIC_B'
await run(A,{type:'auto'})
assert.equal((await run(B,{type:'auto'})).plan[0].state,'conflict')
assert.equal(b[0].key,'SYNTHETIC_B')
await run(B,{type:'send',uid})
await run(A,{type:'auto'})
assert.equal(a[0].key,'SYNTHETIC_B')
b[0].base='https://elsewhere.example/v1'
assert.equal((await run(B,{type:'auto'})).plan[0].state,'blocked')
assert(!JSON.stringify([...wire,...data.values()]).match(/SYNTHETIC|provider\.example|PRIVATE/))
await assert.rejects(B.request({...pb,auth:'a'.repeat(64)},'read'),/403/)
const blob=data.get(pb.id),original=blob.data
blob.data=blob.data.slice(0,50)+'!'+blob.data.slice(51)
await assert.rejects(run(B,{type:'auto'}))
blob.data=original
await B.end(pb)
origin=site
await assert.rejects(A.request(pa,'read'),/410/)
assert.equal(data.get(pb.id).data,'closed')
console.log('PASS: single-use invitation, device approval, separate credentials, selection, both directions, conflict, URL pin, revocation and sealed transport')

const impl=fs.readFileSync(new URL('./isline-routes.mjs',import.meta.url),'utf8')
const native=await import('data:text/javascript;base64,'+Buffer.from(impl+'\nexport {adapter108};export function useDev(x){device108=x}').toString('base64'))
const vault=new Map(),kv=new Map(),dev={valid:()=>true,queue:Promise.resolve(),slot:'private',api:{local:async(key,val)=>vault.set(key,val)},secrets:{}}
native.useDev(dev)
globalThis.window={dispatchEvent(){}}
const get=k=>kv.get(k)??null
const save=async obj=>{for(const [k,fn] of Object.entries(obj))kv.set(k,fn(get(k)))}
const ad=native.adapter108(dev,get,save)
const name='ai_phone_api_configs_v1'
kv.set('ai_phone_characters_v1',JSON.stringify([{id:'x1',name:'Synthetic'}]))
const lines=[{...a[0],alias:'test',slots:[{role:'Synthetic',lane:'story'}]},{...a[0],alias:'image',uid:'img',kind:'image',slots:[]},{...a[0],alias:'voice',uid:'voice',kind:'sound',protocol:'compatible',voice:'synthetic',slots:[]}]
const refs=await ad.apply(lines.map(r=>({r,assign:true})),()=>true)
assert.equal(refs.size,3)
assert(!JSON.stringify([...kv]).includes('SYNTHETIC_'))
assert.equal(ad.list().filter(r=>r.key===a[0].key).length,3)
assert.equal(ad.list()[0].slots[0].role,'Synthetic')
const tx=native.reveal108('text',JSON.parse(kv.get(name)))
assert.equal(tx[0].apiKey,a[0].key)
tx[0].apiKey='SYNTHETIC_ROTATED'
native.store108('text',tx,v=>kv.set(name,v))
await dev.queue
assert(!kv.get(name).includes('SYNTHETIC_'))
assert.equal(ad.list()[0].key,tx[0].apiKey)
tx[0].baseUrl='https://elsewhere.example/v1'
native.store108('text',tx,v=>kv.set(name,v))
await dev.queue
assert.equal(ad.list()[0].key,'')
console.log('PASS: Float text, voice, images, scoped assignments, encrypted local overlay, rotation and endpoint change')

// Desktop settings must open the local pairing dialog without navigation or sending credentials.
const {mountRoutes108,openPrivateRoutes}=await import('./isline-routes.mjs')
let parked=false,hydrated=true,progress=false,shown=0
const ui=new EventTarget(),el=()=>({
 style:{},append(){},remove(){},setAttribute(){},replaceChildren(){},
 showModal(){this.open=true;shown++},close(){this.open=false}
})
Object.assign(globalThis,{
 window:Object.assign(ui,{top:ui,setInterval,clearInterval}),
 location:{origin:float,hash:''},
 document:Object.assign(new EventTarget(),{hidden:false,body:el(),createElement:el,querySelector:q=>q==='[data-progress-check]'&&progress}),
 localStorage:{getItem:key=>parked?'1':null},
 indexedDB:{open(){const req={};queueMicrotask(()=>{
  req.result={close(){},transaction(){const tx={objectStore:()=>({get:()=>({result:undefined})})}
   queueMicrotask(()=>tx.oncomplete());return tx}}
  req.onsuccess()
 });return req}}
})
const mount=()=>mountRoutes108('test-owner',()=>({local:async()=>({})}),()=>null,()=>{},()=>hydrated)
const dispose=mount()
try{
 await new Promise(r=>setImmediate(r))
 const open=()=>openPrivateRoutes('test-owner')
 assert(openPrivateRoutes('other-owner'))
 parked=true;assert.match(open(),/恢复/);parked=false
 progress=true;assert.match(open(),/换机/);progress=false
 hydrated=false;assert(open());hydrated=true
 location.origin='https://example.invalid';assert.match(open(),/正式站/);location.origin=float
 assert.equal(shown,0)
 const before=wire.length
 assert.equal(open(),'');assert.equal(open(),'')
 await new Promise(r=>setImmediate(r))
 assert.equal(shown,1);assert.equal(location.hash,'');assert.equal(wire.length,before)
 ui.dispatchEvent(new Event('float-owner-away'));assert(open())
 location.hash='#isline-api'
 ui.dispatchEvent(new Event('float-owner-ready'))
 await new Promise(r=>setImmediate(r))
 assert.equal(shown,2)
}finally{dispose()}
assert(openPrivateRoutes('test-owner'))
console.log('PASS: settings entry, same-window pairing, storage and owner guards, deep link and teardown')
