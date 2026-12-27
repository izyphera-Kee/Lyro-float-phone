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
