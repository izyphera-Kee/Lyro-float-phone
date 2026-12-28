// In-memory store and ephemeral test signer. No credentials or outbound traffic.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {webcrypto as wc,createHash} from 'node:crypto'
const pair=await wc.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify'])
const jwk=await wc.subtle.exportKey('jwk',pair.publicKey)
const rows=new Map()
let tag=0
const memory={
 async get(k){return rows.get(k)?.data},
 async getMetadata(k){return rows.get(k)},
 async getWithMetadata(k){return rows.get(k)},
 async set(k,data,o){
  if(o.onlyIfNew&&rows.has(k)||o.onlyIfMatch&&rows.get(k)?.etag!==o.onlyIfMatch)return {modified:false}
  rows.set(k,{data,metadata:o.metadata,etag:String(++tag)});return {modified:true}
 },
 async delete(k){rows.delete(k)}
}
const code=readFileSync(new URL('../netlify/functions/isline-continuity.mjs',import.meta.url),'utf8')
 .replace("import {getStore} from '@netlify/blobs'","let storage; export function init(s){storage=s};const getStore=()=>storage")
 .replace(/^const publicKey=.*$/m,'const publicKey='+JSON.stringify(jwk))
const {default:handle,init}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))
init(memory)
const text=a=>Buffer.from(a).toString('hex')
const hash=s=>createHash('sha256').update(s).digest('hex')
const a='https://example.chatgpt.site',b='https://example.tcloudbaseapp.com',proof=text(wc.getRandomValues(new Uint8Array(32)))
const proto='isline-continuity/1',id=hash(proto+'/id/'+proof),peer=hash(b),until=Date.now()+30000
const sig=text(await wc.subtle.sign({name:'ECDSA',hash:'SHA-256'},pair.privateKey,Buffer.from([proto,a,peer,id,until].join('\n'))))
const call=async(origin,op,data={},expected=200)=>{
 const r=await handle(new Request('https://example.invalid/',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({op,proof,...data})}))
 assert.equal(r.status,expected,op+' '+r.status);return r.json()
}
await call(a,'start',{peer,until,sig:'0'.repeat(128)},403)
await call(a,'start',{peer,until,sig})
await call(a,'start',{peer,until,sig},409)
await call('https://other.tcloudbaseapp.com','head',{},410)
await call('https://example.invalid','head',{},403)
await call(b,'head',{proof:'1'.repeat(64)},410)
await call(a,'put',{num:0,box:'YWFh'})
await call(b,'put',{num:0,box:'YmJi'},409)
const {ticket}=await call(a,'begin',{num:1,count:2})
await call(a,'part',{num:1,ticket,i:0,box:'a'.repeat(4000000)})
await call(a,'finish',{num:1,ticket},409)
assert.equal((await call(b,'read',{num:1})).box,'YWFh')
await call(a,'part',{num:1,ticket,i:1,box:'YmJi'})
await call(a,'finish',{num:1,ticket})
assert.equal((await call(b,'read',{num:2,i:1})).box,'YmJi')
await call(b,'end',{num:2})
await call(a,'head',{},410)
assert.equal(rows.size,1)
console.log('PASS continuity: signed start, isolated origins, stale write, interrupted upload, commit, revocation')
