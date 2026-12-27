// Run from lib with Node 24. Only ephemeral keys, synthetic books and an in-memory store.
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
let from=origin
globalThis.fetch=async (url,req)=>{assert.equal(url,addr);assert.equal(req.credentials,'omit');const request=new Request(url,req);request.headers.set('origin',from);return handler(request)}
const key=api.random(),proof=await api.proof(key),id=await api.hash('slot/1/'+proof)
const until=Date.now()+90000
const sig=Buffer.from(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},sender,text.encode('isline-shelf/1\n'+id+'\n'+until))).toString('hex')
assert.equal((await handler(new Request(addr))).status,200)
assert.equal((await handler(new Request(addr,{method:'OPTIONS',headers:{origin}}))).headers.get('access-control-allow-origin'),origin)
await assert.rejects(api.call(key,'start',{until,sig:'0'.repeat(128)}),/403/)
await assert.rejects(api.call(api.random(),'start',{until,sig}),/403/)
await assert.rejects(api.call(key,'start',{until:0,sig}),/403/)
assert.equal((await api.call(key,'start',{until,sig})).rev,0)
await assert.rejects(api.call(key,'start',{until,sig}),/409/)
await assert.rejects(api.call(api.random(),'read'),/410/)
const payload=JSON.stringify({books:[{id:'a',name:'测试世界书',entries:[{uid:'chapter',content:'书中一页'.repeat(120000)}]}],missing:0})
const box=await api.seal(key,1,payload)
assert(!box.includes('书中一页'))
await assert.rejects(api.open(api.random(),1,box))
await assert.rejects(api.open(key,2,box))
await assert.rejects(api.open(key,1,box.slice(0,40)+'?'+box.slice(41)))
await assert.rejects(api.call(key,'put',{box,rev:0}),/400/)
from='https://test.example.chatgpt.site.evil.invalid'
await assert.rejects(api.call(key,'check'),/403/)
from=float
assert.equal((await api.call(key,'put',{box,rev:0})).rev,1)
await assert.rejects(api.call(key,'put',{box,rev:0}),/409/)
from=origin
const pulled=await api.call(key,'read',{rev:0})
assert.equal(await api.open(key,pulled.rev,pulled.box),payload)
assert.equal((await api.call(key,'read',{rev:1})).box,undefined)
assert(!JSON.stringify([...fake.entries()]).includes(key))
const source=stripTypeScriptTypes(fs.readFileSync('isline-cloud.ts','utf8'))
const edit=Function(source.slice(source.indexOf('function fields('),source.indexOf('export function mountBookCloud')).replace('export async','async')+';return editBooks98')()
const project=(rows,ids)=>rows.filter(b=>ids.has(b.id)).map(({id,name,entries,updatedAt})=>({id,name,entries,updatedAt}))
const rows=[{id:'b',name:'乙',entries:[]},{id:'a',name:'甲',entries:[{uid:'e',content:'本地',depth:4,position:1}],updatedAt:1,folderId:'private'}]
const ids=new Set(['a']),base=await api.hash(JSON.stringify(project(rows,ids)[0]))
const request={kind:'book-edits/1',books:[{id:'a',base,entries:[{uid:'e',content:'返回'}]}]}
const apply=(data=request,source=rows)=>edit(data,source,ids,project,api.hash)
const changed=await apply()
assert.equal(changed[0].entries[0].content,'返回')
assert.equal(changed[0].entries[0].depth,4)
assert.equal(changed[0].folderId,'private')
assert.equal(rows[1].entries[0].content,'本地')
assert.equal((await apply(request,changed)).length,0)
await assert.rejects(apply(request,[{...rows[1],updatedAt:2}]),/collision/)
for(const patch of [{id:'b'},{id:'c'},{folderId:'x'},{entries:[{uid:'no',content:'new'}]},{entries:[{uid:'e',chat:'x'}]},{entries:[{uid:'e',content:''}]}]){
 await assert.rejects(apply({...request,books:[{...request.books[0],...patch}]}),/collision/)
}
await assert.rejects(api.call(key,'reply',{box,rev:1}),/403/)
from=float
await api.call(key,'put',{box:await api.seal(key,2,payload),rev:1,twoWay:true})
const reply=await api.seal(key,-2,JSON.stringify(request))
await assert.rejects(api.open(key,2,reply))
await assert.rejects(api.call(key,'reply',{box:reply,rev:2}),/403/)
from=origin
await assert.rejects(api.call(key,'reply',{box:reply,rev:1}),/409/)
const receipt=await api.call(key,'reply',{box:reply,rev:2})
assert(receipt.pending&&receipt.rev===2)
assert.equal(await api.open(key,2,(await api.call(key,'read')).box),payload)
await assert.rejects(api.call(key,'reply',{box:reply,rev:2}),/409/)
await assert.rejects(api.call(key,'take',{rev:2,pending:receipt.pending}),/403/)
from=float
await assert.rejects(api.call(key,'put',{box,rev:2}),/409/)
await assert.rejects(api.call(key,'take',{rev:2,pending:'wrong'}),/409/)
const taken=await api.call(key,'take',{rev:2,pending:receipt.pending})
assert.deepEqual(JSON.parse(await api.open(key,-2,taken.box)),request)
assert.equal((await api.call(key,'put',{box:await api.seal(key,3,payload),ack:receipt.pending,rev:2})).rev,3)
assert(!(await api.call(key,'check')).pending)
assert(!JSON.stringify([...fake.entries()]).includes(reply))
from=origin
await assert.rejects(api.call(key,'reply',{box:reply,rev:3}),/403/)
console.log('PASS · opt-in, one pending reply, edit allowlist, no role or folder changes, conflicts, idempotent retry, ack and disable')
await api.call(key,'end')
assert(!JSON.stringify([...fake.entries()]).includes(box))
await assert.rejects(api.call(key,'read'),/410/)
await assert.rejects(api.call(key,'start',{until,sig}),/409/)
const src=stripTypeScriptTypes(fs.readFileSync('isline-book-link.ts','utf8'))
const transfer=Function(src.slice(src.indexOf('export function transferableBooks'),src.indexOf('export function IslineBookLink')).replace('export function','function')+'\nreturn transferableBooks')()
const filtered=transfer([{id:'a',name:'A',chat:'SECRET',entries:[{uid:'e',content:'ok',token:'SECRET'}]},{id:'b',name:'SECRET'}],new Set(['a']))
assert.equal(filtered.length,1);assert(!JSON.stringify(filtered).includes('SECRET'))
stripTypeScriptTypes(fs.readFileSync('isline-cloud.ts','utf8'))
console.log('PASS · invitation, CORS, selective transfer, tamper rejection, compressed round trip, revision, revocation, no embedded books or secrets')

const rs=stripTypeScriptTypes(fs.readFileSync("isline-readers.ts","utf8"))
const getReaders=Function('kvGet',rs.slice(rs.indexOf('export function projectReaders101')).replaceAll('export function','function')+';return selectedReaders101')
const mock={stackGlobalWorldBooks:false,globalDefaults:{worldBookIds:["g"],apiConfigId:"HIDDEN"},characterBindings:[{characterId:"1",defaults:{worldBookIds:["a","other"]},appOverrides:{chat:{worldBookIds:["z"]}}},{characterId:"2",defaults:{worldBookIds:[]}}]}
const cards=[{id:"1",name:"甲",bio:"HIDDEN"},{id:"2",name:"HIDDEN"}]
const getSelected=getReaders(k=>JSON.stringify(k.includes("characters")?cards:mock))
const picks=[{id:"g"},{id:"a"},{id:"z"}]
assert.equal(getReaders(()=>{throw Error('not requested')})(picks,false),undefined)
const view=getSelected(picks,true)
assert.deepEqual(view.items.map(i=>i.people),[["甲"],["甲"],[]])
assert(view.items[0].global&&view.items[2].apps)
assert(!/other|HIDDEN|apiConfigId|characterId|bio/.test(JSON.stringify(view)))
mock.stackGlobalWorldBooks=true
assert.deepEqual(getSelected(picks,true).items[0].people,[])
cards[1].name="甲"
assert(getSelected(picks,true).items[1].issue)
console.log("PASS · optional book default bindings and exclusions")

// Presets are an opt-in one-way projection. Test using only generated records.
{
 const tags=fs.readFileSync('content-tag-utils.ts','utf8')
 const fragment=tags.slice(tags.indexOf('const LEGACY_TAG_MIGRATIONS'),tags.indexOf('export function areTagsEqual'))
 const projector=fs.readFileSync('isline-presets.ts','utf8')
 const {projectPresets106}=await moduleOf(stripTypeScriptTypes(fragment+'\n'+projector.slice(projector.indexOf('const lanes106'))))
 const cards=[{id:'privateActor',name:'北'},{id:'two',name:'南'},{id:'three',name:'南'}]
 const conf={globalDefaults:{presetId:'std',apiConfigId:'secretModel'},appDefaults:{moments:{presetId:'post'}},
  characterBindings:[{characterId:'privateActor',defaults:{presetId:'own'},appOverrides:{story:{presetId:'meet'},music:{presetId:'other'}}},
  {characterId:'two',defaults:{presetId:'std'}}]}
 const docs=['std','post','own','meet','other'].map(id=>({id,name:id,builtIn:id==='std',token:'secretToken',
  prompts:[{identifier:'a',name:'A',content:'one',tags:['chat','chat-text']},{identifier:'b',name:'B',content:'two',enabled:false},{identifier:'mark',marker:true,content:''}],
  prompt_order:[{identifier:'b',enabled:true},{identifier:'a',enabled:false}]}))
 const msg=projectPresets106(conf,cards,docs)
 assert.equal(msg.packs.length,4);assert.equal(msg.skipped,1)
 assert.deepEqual(msg.links.map(l=>l.lane),['*','social','*','story','*'])
 assert(msg.links.at(-1).ambiguous);assert.equal(msg.links[2].name,'北')
 const e=msg.packs[0].entries
 assert.deepEqual(e.map(t=>t.title),['B','A','条目 3'])
 assert.deepEqual(e[1].tags,['chat','text']);assert(!e[0].on&&e[0].ordered&&e[1].on&&!e[1].ordered&&e[2].marker)
 assert(!/secret|privateActor|other/.test(JSON.stringify(msg)))
 assert.throws(()=>projectPresets106(conf,cards,docs.slice(1)))
 assert.deepEqual(projectPresets106({globalDefaults:{},characterBindings:[]},[],docs).packs,[])
 console.log('PASS · preset selection, ordering, two switch levels, tags, ambiguity and data minimization')
}
