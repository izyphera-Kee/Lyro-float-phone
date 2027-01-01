// Run from lib with Node 24. Only ephemeral keys, synthetic excerpts and an in-memory store.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'
import {generateKeyPairSync} from 'node:crypto'
const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
const pub=publicKey.export({format:'jwk'}),priv=privateKey.export({format:'jwk'})
const code=stripTypeScriptTypes(fs.readFileSync('isline-shelf.ts','utf8'))
const moduleOf=s=>import("data:text/javascript;base64,"+Buffer.from(s).toString('base64'))
const api=(await moduleOf(code)).shelf96()
const fake=new Map()
globalThis.mock96={
 async getMetadata(id){const item=fake.get(id);return item?{etag:item.etag,metadata:item.metadata}:null},
 async getWithMetadata(id){return fake.get(id)},
 async set(id,data,{metadata,onlyIfNew,onlyIfMatch}){
  if(onlyIfNew?fake.has(id):!onlyIfMatch||fake.get(id)?.etag!==onlyIfMatch)return {modified:false}
  fake.set(id,{metadata,data,etag:crypto.randomUUID()});return {modified:true}
 }
}
const handler=(await moduleOf(fs.readFileSync('../netlify/functions/isline-shelf.mjs','utf8').replace("import {getStore} from '@netlify/blobs'","const getStore=()=>globalThis.mock96").replace(/const publicKey=.*/,'const publicKey='+JSON.stringify(pub)))).default
const origin='https://test.example.chatgpt.site',float='https://lyro-float-phone.netlify.app',addr=float+'/.netlify/functions/isline-shelf'
const text=new TextEncoder()
const sender=await crypto.subtle.importKey('jwk',priv,{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
import 'fake-indexeddb/auto'
import {AsyncLocalStorage} from 'node:async_hooks'
const importTS=name=>moduleOf(stripTypeScriptTypes(fs.readFileSync(name+'.ts','utf8')))
const {createStyleSync}=await importTS('story-style-sync')
const {createStyleShelf}=await importTS('story-style-shelf')
const context=new AsyncLocalStorage()
const wire=[]
let offline=false,race=false
globalThis.window={confirm:()=>true,prompt:()=>null}
globalThis.fetch=async(url,req)=>{
 assert.equal(url,addr);assert.equal(req.credentials,'omit')
 const msg=JSON.parse(req.body);wire.push(msg)
 if(offline)throw Error('offline')
 if(race&&msg.action==='write'){race=false;return Response.json({},{status:409})}
 const r=new Request(url,req);r.headers.set('origin',context.getStore())
 return handler(r)
}
async function grant(id){
 const until=Date.now()+90000
 const sig=Buffer.from(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},sender,text.encode('isline-shelf/1\n'+id+'\n'+until))).toString('hex')
 return {until,sig}
}
const a=createStyleShelf(),b=createStyleShelf()
a.connect(createStyleSync(api,grant));b.connect(createStyleSync(api))
const host={key:'one',name:'甲',valid:()=>true},guest={key:'two',name:'乙',valid:()=>true}
const left=(cmd='auto')=>context.run(origin,()=>a.exchange(host,cmd))
const right=(cmd='auto',v='',scope=guest)=>context.run(float,()=>b.exchange(scope,cmd,v))
const cue='Let a familiar gesture change halfway through as a private wish becomes harder to hide.'
const sample={scene:'occasion',craft:'detail',text:'生日礼物-X101',cue,approved:true}
const other={scene:'care',craft:'tempo',text:'小心毛巾-X102'}
const db=await new Promise(ok=>{
 const q=indexedDB.open('story-style-local-v1',1)
 q.onupgradeneeded=()=>q.result.createObjectStore('shelf')
 q.onsuccess=()=>ok(q.result)
})
async function set(scope,rows,enabled=true){
 const tx=db.transaction('shelf','readwrite')
 tx.objectStore('shelf').put({data:JSON.stringify({rows,enabled}),rev:crypto.randomUUID()},scope.key)
 await new Promise(ok=>tx.oncomplete=ok)
}
async function get(scope){
 const req=db.transaction('shelf').objectStore('shelf').get(scope.key)
 return new Promise(ok=>req.onsuccess=()=>ok(JSON.parse(req.result.data)))
}
await set(host,[sample],false);await set(guest,[other,{...sample,cue:undefined,approved:false}])
await left();await right();assert.equal(wire.length,0)
const created=await left('create')
assert.match(created.invite,/^ISW1-/)
const code96='ISB1-'+created.invite.slice(5)
await context.run(float,()=>assert.rejects(api.call(code96,'read'),/403/))
window.confirm=()=>false
assert(!(await right('join',created.invite)).linked)
window.confirm=()=>true
assert((await right('join',created.invite)).linked)
assert(!(await right('join',created.invite,{...guest,key:'different'})).linked)
await left()
assert.equal((await get(host)).enabled,false)
assert.equal((await get(host)).rows.length,2)
assert.equal((await get(guest)).rows.length,2)
assert.equal(await b.hint(guest,'hydrogen','','生日',0),'Style only. '+cue)
assert.equal(await b.hint(guest,'neon','','生日',0),'')
assert.equal(await a.hint(host,'hydrogen','','生日',0),'')
const later={...other,text:'独立选段-X103'}
await set(guest,[sample,later]);await right();await left()
assert.deepEqual((await get(host)).rows,[sample,later])
await right('pause')
const before=wire.length
await set(guest,[sample,later,other]);await right();assert.equal(wire.length,before)
await set(host,[sample,later,{...other,text:'另一个-X104'}]);await left()
assert.equal((await get(host)).rows.length,3)
assert.match((await left()).message,/暂停/)
await right('resume');await left();await right()
assert.equal((await get(guest)).rows.length,4)
await set(host,[sample,later]);await set(guest,[sample,later,other,{...other,text:'不同-X105'}])
await Promise.all([left(),right()]);await left();await right()
assert.deepEqual((await get(host)).rows,(await get(guest)).rows)
await set(host,[{...sample,scene:'care'}]);await set(guest,[{...sample,scene:'daily'}])
await left();assert.match((await right()).message,/核对/)
window.prompt=()=>'2';await right('sync');assert.equal((await get(guest)).rows[0].scene,'care')
offline=true;await right('pause');assert((await right('status')).paused)
offline=false;await right();assert.match((await left()).message,/暂停/)
await right('resume')
race=true;await set(host,[other]);await left();await right()
assert.deepEqual((await get(guest)).rows,[other])
assert(!JSON.stringify(wire).includes('X10')&&!JSON.stringify(wire).includes(cue)&&!JSON.stringify(wire).includes(created.invite.slice(5)))
await left('end');assert((await right()).expired)
assert.deepEqual((await get(guest)).rows,[other])
await right('end');assert(!(await right('status')).linked)
assert.equal([...fake.values()].at(-1).data,'closed')
console.log('PASS sealed style shelf, scoped pairing, duplicate enrichment, concurrent changes, pause, resume, removal, conflict handling and disconnect')

// One opt-in connection per shared library, across unrelated cast IDs.
// The original cue deliberately contains invented names and plot details.
const personal={...host,commonKey:'common-host'}
const actor={...guest,key:'third',commonKey:'common-guest'}
const globalHost=a.sharedScope(personal),globalGuest=b.sharedScope(actor)
const up=cmd=>context.run(origin,()=>a.exchange(globalHost,cmd))
const down=(cmd,key)=>context.run(float,()=>b.exchange(globalGuest,cmd,key))
const named={...sample,cue:'Let Orlin remember the lighthouse and hide the broken compass during a pause.'}
const entry=a.suggest(named)
assert.equal(entry.text,'g1/occasion/detail/recall/disguise/pause')
assert(!/Orlin|compass|X101|lighthouse/.test(JSON.stringify(entry)))
assert.throws(()=>a.portable({text:'g1/occasion/detail/recall/__proto__/pause'}))
assert.throws(()=>a.portable({text:entry.text+'/extra'}))
assert.deepEqual(a.portable({...entry,cue:named.cue,scene:'care'}),entry)
await set(personal,[named]);await set(globalHost,[entry])
const invitation=(await up('create')).invite
assert.match(invitation,/^ISG1-/)
assert(!(await right('join',invitation)).linked)
assert(!(await right('join',invitation.replace('ISG1','ISW1'))).linked)
assert(!(await down('join',created.invite)).linked)
assert((await down('join',invitation)).linked)
await up('auto')
const use=(scope,model='hydrogen')=>b.hint(scope,model,'','生日',1)
for(const role of [actor,{...actor,key:'fourth'}]){
 assert.equal(await use(role),'Style only. '+entry.cue)
 assert.equal(await use(role,'neon'),'')
 assert.equal(await b.hint(role,'hydrogen','','早饭',0),'')
}
assert.equal(await use({...actor,commonKey:'elsewhere'}),'')
assert.equal(await use(personal),'Style only. '+named.cue)
assert.deepEqual((await get(guest)).rows,[other])
await set(actor,[],false);assert.equal(await use(actor),'')
const added=b.suggest(other)
await set(globalGuest,[entry,added]);await down('auto');await up('auto')
assert((await get(globalHost)).rows.some(row=>row.text===added.text))
await set(globalHost,[added]);await up('auto');await down('auto')
assert.deepEqual((await get(globalGuest)).rows,[added])
assert.deepEqual((await get(personal)).rows,[named])
const english='Hold the pause until a second sensory detail changes the meaning of the first. Let that revision determine which word comes late.'
let analyses=0
const route={model:'fixture',run:async(instructions,passage)=>{
  analyses++
  assert(instructions.includes('globalCue'))
  assert.equal(passage,sample.text)
  return '```json\n'+JSON.stringify({cue,globalCue:english})+'\n```'
}}
const draft=await a.analyze(route,{...sample,cue:undefined},new AbortController())
assert.equal(draft.globalCue,english)
assert.equal(draft.approved,false)
assert.equal(draft.cue,cue)
await assert.rejects(a.analyze(route,draft,new AbortController(),true))
assert.equal(analyses,1)
const imported=a.readFile(JSON.stringify({format:'story-style/1',rows:[{...draft,approved:true,sharedAI:true}]}))
assert.equal(imported[0].approved,false)
assert(!imported[0].sharedAI)
assert.equal(a.merge([sample],imported)[0].globalCue,english)
const actor2={...actor,key:'fourth'}
await set(personal,[draft])
assert.equal(await use(actor2),'')
const direction=a.portable({text:'g2/occasion/detail/'+english,cue:named.cue,globalCue:'ignored'})
assert(!JSON.stringify(direction).includes('Orlin'))
assert.equal(direction.cue,english)
for(const invalid of [named.cue,english.replace('detail','Orlin'),english.replace('pause','wedding'),english.replace('word','prompt'),english+'/more']){
  assert.throws(()=>a.portable({text:'g2/occasion/detail/'+invalid}))
}
const broken=await a.analyze({model:'mock',run:async()=>JSON.stringify({cue,globalCue:named.cue})},other,new AbortController())
assert.equal(broken.cue,cue)
assert(!broken.globalCue)
const supplement=await a.analyze({model:'mock',run:async()=>JSON.stringify({cue:named.cue,globalCue:english})},sample,new AbortController(),true)
assert.deepEqual(supplement,{...sample,globalCue:english})
await set(globalHost,[added,direction]);await up('auto');await down('auto')
assert.equal(await use(actor2),'Style only. '+english)
assert.equal(await use(actor2,'neon'),'')
assert.equal(await use(actor),'')
assert(!JSON.stringify(wire).includes(english))
assert.deepEqual((await get(globalGuest)).rows.find(r=>r.sharedAI),direction)
await set(globalGuest,[added]);await down('auto');await up('auto')
assert.equal(await use(actor2),'')
assert.deepEqual((await get(personal)).rows,[draft])
await set(host,[sample]);await set(guest,[sample])
const paired=await left('create')
assert((await right('join',paired.invite)).linked)
await left();await set(host,[supplement]);await left();await right()
assert.deepEqual((await get(guest)).rows,[supplement])
await left('end')
console.log('PASS dual analysis, independent publication, g1/g2 coexistence, private enrichment and exact global roundtrip')
await up('end')
console.log('PASS global pairing, protocol separation, cast isolation, projection, reverse sync and removal')
