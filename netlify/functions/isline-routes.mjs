// Private device pair. No book proof or book payload is accepted here.
import {getStore} from '@netlify/blobs'
import {webcrypto} from 'node:crypto'
const publicKey={"kty":"EC","x":"Kk7u3Szmq9gtMJoI8tFyBWqRfPmYVukxobcpokEVmuE","y":"bCWjLR6AnzUQ8qQnO0D3_Ma69ZKZs_73vW25tb7Yhx0","crv":"P-256"}
const app='https://lyro-float-phone.netlify.app'
const hex=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s)
const point=s=>typeof s==='string'&&/^04[0-9a-f]{128}$/.test(s)
const bytes=s=>new TextEncoder().encode(s)
const hash=async s=>Buffer.from(await webcrypto.subtle.digest('SHA-256',bytes(s))).toString('hex')
export default async function handler(req){
 const origin=req.headers.get('origin')||'',float=origin===app
 const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Vary':'Origin'}
 const send=(status,body={ok:false})=>Response.json(body,{status,headers})
 if(origin&&!float&&!/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.chatgpt\.site$/.test(origin))return send(403)
 if(origin)Object.assign(headers,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type'})
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers})
 try{
  const store=getStore({name:'isline-routes-v1',consistency:'strong'})
  if(req.method==='GET'){await store.getMetadata('diagnostic');return send(200,{protocol:'isline-routes/1',storage:'ready'})}
  if(req.method!=='POST'||!origin||req.headers.get('content-type')?.split(';')[0]!=='application/json')return send(403)
  if(Number(req.headers.get('content-length'))>1500000)return send(413)
  let x
  try{const t=await req.text();if(t.length>1500000)return send(413);x=JSON.parse(t)}catch{return send(400)}
  if(!hex(x?.id)||!hex(x.auth))return send(400)
  const {id,op}=x,owner=await hash('device/1/'+x.auth)
  if(op==='init'){
   if(float||!point(x.pub)||!Number.isSafeInteger(x.until)||Date.now()>x.until||x.until>Date.now()+180000||!/^[0-9a-f]{128}$/.test(x.sig))return send(403)
   const k=await webcrypto.subtle.importKey('jwk',publicKey,{name:'ECDSA',namedCurve:'P-256'},false,['verify'])
   if(!await webcrypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},k,Buffer.from(x.sig,'hex'),bytes('isline-routes/1\n'+origin+'\n'+id+'\n'+x.until)))return send(403)
   const until=Date.now()+300000
   const result=await store.set(id,'pending',{metadata:{origin,site:owner,a:x.pub,until,rev:0,state:'waiting'},onlyIfNew:true})
   return result.modified?send(200,{until}):send(409)
  }
  const entry=await store.getMetadata(id)
  if(!entry||entry.metadata?.state==='closed')return send(410)
  const m=entry.metadata
  if(!entry.etag||!Number.isSafeInteger(m.rev)||!float&&m.origin!==origin)return send(403)
  const write=async(data,metadata,reply)=>{
   const done=await store.set(id,data,{onlyIfMatch:entry.etag,metadata})
   return done.modified?send(200,reply):send(409)
  }
  if(m.state!=='ready'&&Date.now()>m.until)return send(410)
  if(op==='claim'){
   if(!float||!hex(x.invite)||await hash('invite/1/'+x.invite)!==id||!point(x.pub))return send(403)
   if(m.state!=='waiting')return send(409)
   return write('claimed',{...m,b:x.pub,float:owner,state:'claimed'},{peer:m.a,until:m.until})
  }
  if(owner!==(float?m.float:m.site))return send(403)
  if(op==='end')return write('closed',{state:'closed'},{closed:true})
  if(op==='state')return send(200,{state:m.state,peer:float?m.a:m.b,rev:m.rev})
  if(op==='approve'){
   if(float||m.state!=='claimed'||x.peer!==m.b)return send(403)
   return write('ready',{...m,state:'ready'},{state:'ready'})
  }
  if(m.state!=='ready')return send(403)
  if(op==='read'){
   if(!m.rev||x.rev===m.rev)return send(200,{rev:m.rev})
   const item=await store.getWithMetadata(id,{type:'text'})
   if(!item||item.etag!==entry.etag)return send(409)
   return send(200,{rev:m.rev,box:item.data})
  }
  if(op!=='put'||typeof x.box!=='string'||x.box.length>1450000||!(/^[a-zA-Z0-9+/]{40,}={0,2}$/).test(x.box))return send(400)
  if(x.rev!==m.rev)return send(409)
  return write(x.box,{...m,rev:m.rev+1},{rev:m.rev+1})
 }catch{return send(503)}
}
