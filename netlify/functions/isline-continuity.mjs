// Standalone ciphertext relay. Creation requires a short-lived signed grant.
// Neither pairing codes, private host names nor decryption keys belong here.
import {getStore} from '@netlify/blobs'
import {webcrypto as crypto, createHash} from 'node:crypto'
const publicKey={"kty":"EC","x":"Kk7u3Szmq9gtMJoI8tFyBWqRfPmYVukxobcpokEVmuE","y":"bCWjLR6AnzUQ8qQnO0D3_Ma69ZKZs_73vW25tb7Yhx0","crv":"P-256"}
const protocol='isline-continuity/1'
const hash=s=>createHash('sha256').update(s).digest('hex')
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
const size=4000000
const box=s=>typeof s==='string'&&s.length>0&&s.length<=size&&s.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(s)
const index=i=>Number.isInteger(i)&&i>=0&&i<16
// An extra recipient must be signed into a new group. Existing groups keep their original scope.
const backup='c5079441de177bce9db98a2112835942ba82c4f8cc32ff4cf444b4aff8cb502b'
const allowed=s=>hash(s)===backup||/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.(chatgpt\.site|tcloudbaseapp\.com)$/.test(s)
export default async function continuity(req){
 const origin=req.headers.get('origin')||''
 const headers={'Cache-Control':'private, no-store','Vary':'Origin','X-Content-Type-Options':'nosniff'}
 const reply=(status,payload={ok:false})=>Response.json(payload,{status,headers})
 if(origin&&!allowed(origin))return reply(403)
 if(origin)Object.assign(headers,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Max-Age':'3600'})
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers})
 try{
  const store=getStore({name:'isline-continuity-v1',consistency:'strong'})
  if(req.method==='GET'){
   await store.getMetadata('health')
   return reply(200,{protocol,storage:'ready'})
  }
  if(req.method!=='POST'||!origin||req.headers.get('content-type')?.split(';')[0]!=='application/json')return reply(403)
  if(+req.headers.get('content-length')>size+4096)return reply(413)
  let x
  try{const raw=await req.text();if(raw.length>size+4096)return reply(413);x=JSON.parse(raw)}catch{return reply(400)}
  if(!hex(x?.proof))return reply(400)
  const id=hash(protocol+'/id/'+x.proof),src=hash(origin)
  if(x.op==='start'){
   if(!origin.endsWith('.chatgpt.site')||!hex(x.peer)||!Number.isSafeInteger(x.until)||x.until<Date.now()||x.until>Date.now()+150000||
     typeof x.sig!=='string'||!/^[0-9a-f]{128}$/.test(x.sig))return reply(403)
   const key=await crypto.subtle.importKey('jwk',publicKey,{name:'ECDSA',namedCurve:'P-256'},false,['verify'])
   if(x.extra!==undefined&&x.extra!==backup)return reply(403)
   const msg=[protocol,origin,x.peer,...(x.extra?[x.extra]:[]),id,x.until].join('\n')
   if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,Buffer.from(x.sig,'hex'),Buffer.from(msg)))return reply(403)
   const metadata={src,peer:x.peer,...(x.extra?{extra:x.extra}:{}),num:0}
   const result=await store.set(id,'{}',{metadata,onlyIfNew:true})
   return result.modified?reply(200,{num:0}):reply(409)
  }
  const e=await store.getMetadata(id),m=e?.metadata
  if(!e?.etag||!m||m.closed||(![m.src,m.peer].includes(src)&&!(src===backup&&m.extra===backup)))return reply(410)
  const {num,parts=0,group='',pending='',count=0}=m
  if(!Number.isSafeInteger(num)||num<0)return reply(503)
  if(x.op==='head')return reply(200,{num,parts})
  if(num!==x.num)return reply(409)
  const part=(g,i)=>id+'/'+g+'/'+i
  async function cleanup(g,n){
   if(g)await Promise.allSettled(Array.from({length:n},(_,i)=>store.delete(part(g,i))))
  }
  if(x.op==='read'){
   if(!num)return reply(404)
   if(parts){
    if(!index(x.i)||x.i>=parts)return reply(400)
    const data=await store.get(part(group,x.i),{type:'text'})
    return data?reply(200,{box:data}):reply(409)
   }
   const item=await store.getWithMetadata(id,{type:'text'})
   if(item?.etag!==e.etag)return reply(409)
   return reply(200,{box:JSON.parse(item.data).box})
  }
  // Only a complete immutable set becomes visible. The prior generation
  // remains readable through concurrent writes and interrupted uploads.
  if(x.op==='part'){
   if(!pending||x.ticket!==pending||!index(x.i)||x.i>=count||!box(x.box)||x.i<count-1&&x.box.length!==size)return reply(400)
   const k=part(pending,x.i),res=await store.set(k,x.box,{onlyIfNew:true})
   if(!res.modified)return reply(409)
   const after=(await store.getMetadata(id))?.metadata
   if(after?.pending!==pending&&after?.group!==pending){await store.delete(k);return reply(409)}
   return reply(200,{ok:true})
  }
  if(x.op==='begin'){
   if(!index(x.count-1)||x.count<2)return reply(400)
   const item=await store.getWithMetadata(id,{type:'text'})
   if(item?.etag!==e.etag)return reply(409)
   const ticket=crypto.randomUUID(),metadata={...m,pending:ticket,count:x.count}
   const res=await store.set(id,JSON.stringify({...JSON.parse(item.data),ticket}),{metadata,onlyIfMatch:e.etag})
   if(!res.modified)return reply(409)
   await cleanup(pending,count)
   return reply(200,{ticket})
  }
  const finish=x.op==='finish',close=x.op==='end'
  if(finish){
   if(!pending||pending!==x.ticket)return reply(409)
   const rows=await Promise.all(Array.from({length:count},(_,i)=>store.getMetadata(part(pending,i))))
   if(rows.some(r=>!r))return reply(409)
  }else if(!close&&(x.op!=='put'||!box(x.box)))return reply(400)
  const metadata={src:m.src,peer:m.peer,...(m.extra===backup?{extra:backup}:{}),num:num+1,closed:close,parts:finish?count:0,group:finish?pending:''}
  const result=await store.set(id,JSON.stringify({nonce:crypto.randomUUID(),box:finish||close?'':x.box}),{metadata,onlyIfMatch:e.etag})
  if(!result.modified)return reply(409)
  await cleanup(group,parts)
  if(!finish)await cleanup(pending,count)
  return reply(200,{num:metadata.num})
 }catch{return reply(503)}
}
