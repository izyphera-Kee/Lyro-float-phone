// Only a private isline installation may create a shelf. Netlify only sees
// an opaque capability, an encrypted snapshot and an optimistic revision.
import {getStore} from '@netlify/blobs'
import {webcrypto} from 'node:crypto'
const publicKey={"kty":"EC","x":"Kk7u3Szmq9gtMJoI8tFyBWqRfPmYVukxobcpokEVmuE","y":"bCWjLR6AnzUQ8qQnO0D3_Ma69ZKZs_73vW25tb7Yhx0","crv":"P-256"}
const hex64=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const bytes=s=>new TextEncoder().encode(s)
const digest=async s=>Buffer.from(await webcrypto.subtle.digest('SHA-256',bytes(s))).toString('hex')
const app='https://lyro-float-phone.netlify.app'
const safeOrigin=o=>o===app||/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.chatgpt\.site$/.test(o)
export default async function shelf(request){
 const origin=request.headers.get('origin')||''
 const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Vary':'Origin'}
 const send=(status,body={ok:false})=>Response.json(body,{status,headers})
 if(origin&&!safeOrigin(origin))return send(403)
 if(origin){
  headers['Access-Control-Allow-Origin']=origin
  headers['Access-Control-Allow-Headers']='Content-Type'
  headers['Access-Control-Allow-Methods']='POST, OPTIONS'
  headers['Access-Control-Max-Age']='600'
 }
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers})
 try{
  if(request.method==='GET'){
   const store=getStore({name:'isline-world-v1',consistency:'strong'})
   await store.getMetadata('health-v1')
   return send(200,{protocol:'isline-shelf/1',storage:'ready',twoWay:true})
  }
  if(request.method!=='POST'||!safeOrigin(origin)||request.headers.get('content-type')?.split(';')[0]!=='application/json')return send(403)
  if(Number(request.headers.get('content-length'))>4200900)return send(413)
  let x
  try{const raw=await request.text(); if(raw.length>4200900)return send(413);x=JSON.parse(raw)}catch{return send(400)}
  if(!hex64(x?.proof)||!['start','check','read','put','reply','take','end'].includes(x.op))return send(400)
  const id=await digest('slot/1/'+x.proof)
  const store=getStore({name:'isline-world-v1',consistency:'strong'})
  if(x.op==='start'){
   if(!Number.isSafeInteger(x.until)||x.until<Date.now()||x.until>Date.now()+180000||
      !/^[0-9a-f]{128}$/.test(String(x.sig)))return send(403)
   const key=await webcrypto.subtle.importKey('jwk',publicKey,{name:'ECDSA',namedCurve:'P-256'},false,['verify'])
   if(!await webcrypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,Buffer.from(x.sig,'hex'),bytes('isline-shelf/1\n'+id+'\n'+x.until)))return send(403)
   const meta={rev:0,at:Date.now()}
   const result=await store.set(id,'empty',{metadata:meta,onlyIfNew:true})
   return result.modified?send(200,meta):send(409)
  }
  const entry=await store.getMetadata(id)
  if(!entry||entry.metadata?.closed)return send(410)
  const {rev,at}=entry.metadata
  if(!Number.isSafeInteger(rev)||rev<0||!entry.etag)return send(503)
  const pending=entry.metadata.pending||'',twoWay=entry.metadata.twoWay===true
  const state={rev,at,twoWay,pending}
  if(x.op==='check'||(x.op==='read'&&(rev===0||x.rev===rev)))return send(200,state)
  if(x.op==='take'&&origin!==app)return send(403)
  if(x.op==='reply'&&(!twoWay||!rev||origin===app))return send(403)
  if(['reply','put'].includes(x.op)){
   if((x.op==='put'&&origin!==app)||typeof x.box!=='string'||x.box.length>4200000||x.box.length<52||!/^[a-zA-Z0-9+/]+=*$/.test(x.box))return send(400)
   if(x.rev!==rev||pending&&(x.op==='reply'||x.ack!==pending))return send(409)
  }
  // Keep the original snapshot readable while a single sealed reply is in flight.
  // Conditional replacement prevents either side from dropping a concurrent write.
  if(['read','reply','take'].includes(x.op)){
   const item=await store.getWithMetadata(id,{type:'text'})
   if(!item||item.metadata?.closed)return send(410)
   if(item.etag!==entry.etag)return send(409)
   if(x.op==='reply'){
    const metadata={...state,pending:webcrypto.randomUUID()}
    const result=await store.set(id,JSON.stringify({original:item.data,reply:x.box}),{metadata,onlyIfMatch:entry.etag})
    return result.modified?send(200,metadata):send(409)
   }
   if(x.op==='take'&&(!pending||pending!==x.pending||rev!==x.rev))return send(409)
   const boxes=pending?JSON.parse(item.data):{original:item.data}
   return send(200,{...state,box:x.op==='take'?boxes.reply:boxes.original})
  }
  const closed=x.op==='end',meta={rev:rev+1,at:Date.now(),closed,twoWay:!closed&&x.twoWay===true}
  const result=await store.set(id,closed?'closed':x.box,{metadata:meta,onlyIfMatch:entry.etag})
  return result.modified?send(200,meta):send(409)
 }catch{return send(503)}
}
