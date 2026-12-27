// Shared by the two first-party clients. Only a device credential and ciphertext
// reach the relay. The ECDH private key is a non-exportable IndexedDB CryptoKey.
export function deviceRoutes108(env){
 const site=env.side==='site',api='https://lyro-float-phone.netlify.app/.netlify/functions/isline-routes'
 const enc=s=>new TextEncoder().encode(s),hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('')
 const random=()=>hex(crypto.getRandomValues(new Uint8Array(32)))
 const hash=async s=>hex(await crypto.subtle.digest('SHA-256',enc(s)))
 const fail=code=>{throw Error(code)}
 function local(value){
  if(env.local)return env.local(value)
  return new Promise((ok,no)=>{
   const req=indexedDB.open('private-route-pairs-v1',1)
   req.onupgradeneeded=()=>req.result.createObjectStore('links')
   req.onerror=()=>no(Error('storage'))
   req.onsuccess=()=>{
    const db=req.result,tx=db.transaction('links',value===undefined?'readonly':'readwrite'),s=tx.objectStore('links')
    const action=value===undefined?s.get(env.slot):value===null?s.delete(env.slot):s.put(value,env.slot)
    tx.oncomplete=()=>{db.close();ok(value===undefined?action.result:value)}
    tx.onerror=tx.onabort=()=>{db.close();no(Error('storage'))}
   }
  })
 }
 async function request(p,op,data={}){
  if(!env.active())fail('inactive')
  const r=await fetch(api,{method:'POST',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',
   headers:{'Content-Type':'application/json'},body:JSON.stringify({id:p.id,auth:p.auth,op,...data}),signal:AbortSignal.timeout(18000)})
  if(!r.ok)fail(String(r.status))
  if(!env.active())fail('inactive')
  return r.json()
 }
 async function prepare(invite){
  if(!/^[a-f0-9]{64}$/.test(invite))fail('invite')
  const pair=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},false,['deriveBits'])
  return {id:await hash('invite/1/'+invite),auth:random(),priv:pair.privateKey,pub:hex(await crypto.subtle.exportKey('raw',pair.publicKey)),links:[],rev:0,auto:true}
 }
 async function derive(p,peer){
  if(!/^04[a-f0-9]{128}$/.test(peer)||peer===p.pub)fail('peer')
  const pub=await crypto.subtle.importKey('raw',Uint8Array.from(peer.match(/../g),h=>parseInt(h,16)),{name:'ECDH',namedCurve:'P-256'},false,[])
  const bits=await crypto.subtle.deriveBits({name:'ECDH',public:pub},p.priv,256)
  const material=await crypto.subtle.importKey('raw',bits,'HKDF',false,['deriveKey','deriveBits'])
  new Uint8Array(bits).fill(0)
  const derivation=t=>({name:'HKDF',hash:'SHA-256',salt:enc(p.id),info:enc('isline-route/1/'+t)})
  const boxKey=await crypto.subtle.deriveKey(derivation('box'),material,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const mark=hex(await crypto.subtle.deriveBits(derivation('compare'),material,48)).toUpperCase().match(/.{4}/g).join(' ')
  const salt=hex(await crypto.subtle.deriveBits(derivation('snapshot'),material,256))
  return {...p,priv:undefined,boxKey,peer,salt,mark}
 }
 async function init(){
  if(!site||await local())fail('busy')
  const invite=random(),p=await prepare(invite),ticket=await env.permit(p.id)
  const {until}=await request(p,'init',{...ticket,pub:p.pub})
  await local({...p,until,waiting:true});return 'ISR1-'+invite
 }
 async function claim(value){
  if(site||await local())fail('busy')
  if(!/^ISR1-[a-f0-9]{64}$/.test(value))fail('invite')
  const invite=value.slice(5),p=await prepare(invite)
  const x=await request(p,'claim',{invite,pub:p.pub})
  return local({...await derive(p,x.peer),until:x.until,waiting:true})
 }
 async function state(p,approve=false){
  const x=await request(p,'state')
  if(!x.peer)return p
  if(!p.peer)p=await local(await derive(p,x.peer))
  if(p.peer!==x.peer)fail('peer')
  if(site&&approve&&x.state==='claimed')await request(p,'approve',{peer:x.peer})
  else if(x.state!=='ready')return p
  return local({...p,waiting:false})
 }
 const pin=x=>JSON.stringify([x.kind,x.base,x.protocol])
 const same=(a,b)=>pin(a)===pin(b)&&a.model===b.model&&a.voice===b.voice
 function clean(r){
  if(!r||!['text','image','sound'].includes(r.kind)||typeof r.base!=='string'||!/^https:\/\//.test(r.base)||r.base.length>550||/[\s?#@\\]|(?:sk-|key[=\/]|token[=\/]|sb_secret_)/i.test(r.base))fail('invalid')
  const u=new URL(r.base)
  if(u.username||u.password||u.search||u.hash||u.protocol!=='https:'||u.href.replace(/\/$/,'')!==r.base)fail('invalid')
  if(typeof r.key!=='string'||r.key.length<6||r.key.length>4096||/[\s\x00-\x1f]|^(sb_secret_|sbp_|sb_publishable_|masked$|redacted$|undefined$|null$)|[*•●…]{2}/i.test(r.key))fail('invalid')
  if(!r.model||r.kind!=='sound'&&r.voice!==''||r.kind==='sound'&&!r.voice||!(r.kind==='sound'?['compatible','fish','eleven','minimax']:['']).includes(r.protocol))fail('invalid')
  const safe=(s,max)=>typeof s==='string'&&s.length<=max&&!s.includes(r.key)&&!/[<>\x00-\x1f\u202a-\u202e\u2066-\u2069]|sk-[a-z0-9]{10}|bearer\s|AIza[\w-]{15}|eyJ[\w-]+\.|(?:key|token|auth)\s*[:=]/i.test(s)
  if(!safe(r.model,180)||!safe(r.voice,120)||!safe(r.alias,42)||r.base.includes(r.key))fail('invalid')
  const slots=(r.slots||[]).map(x=>{
   if(!safe(x.role,90)||!(r.kind==='text'?['chat','story','social','desk','group']:[r.kind]).includes(x.lane)||x.role&&x.lane==='group')fail('invalid')
   return {role:x.role,lane:x.lane}
  }).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))
  if(slots.length>200)fail('invalid')
  return {kind:r.kind,base:r.base,protocol:r.protocol,model:r.model,voice:r.voice,alias:r.alias,key:r.key,slots}
 }
 async function seal(p,rev,rows){
  const data=enc(JSON.stringify(rows))
  if(data.length>1060000)fail('413')
  try{
   const iv=crypto.getRandomValues(new Uint8Array(12)),additionalData=enc('routes/1/'+p.id+'/'+rev)
   const c=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},p.boxKey,data)
   const bytes=new Uint8Array(12+c.byteLength);bytes.set(iv);bytes.set(new Uint8Array(c),12)
   let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192))
   return btoa(s)
  }finally{data.fill(0)}
 }
 async function open(p,x){
  if(!x.rev)return []
  if(typeof x.box!=='string'||x.box.length>1450000)fail('invalid')
  const b=Uint8Array.from(atob(x.box),c=>c.charCodeAt(0)),additionalData=enc('routes/1/'+p.id+'/'+x.rev)
  const decrypted=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:b.slice(0,12),additionalData},p.boxKey,b.slice(12)))
  let list;try{list=JSON.parse(new TextDecoder().decode(decrypted))}finally{decrypted.fill(0)}
  if(!Array.isArray(list)||list.length>200||new Set(list.map(i=>i.uid)).size!==list.length)fail('invalid')
  return list.map(i=>{if(!/^[a-f0-9]{64}$/.test(i.uid))fail('invalid');return {uid:i.uid,...clean(i)}})
 }
 const stamp=(p,x)=>hash(p.salt+JSON.stringify(clean(x)))
 const project=(l,links)=>clean({...l,slots:links?l.slots:[]})
 function capture(){
  const items=env.list(),ids=new Set(),repeated=new Set(),valid=[]
  for(const i of items){
   if(ids.has(i.id))repeated.add(i.id);ids.add(i.id)
   try{if(i.id)valid.push({id:i.id,...clean(i)})}catch{}
  }
  return {items:valid.filter(i=>!repeated.has(i.id)),total:items.length}
 }
 function candidates(r,list,p){
  const matches=list.filter(x=>same(x,r)&&!p.links.some(m=>m.local===x.id))
  return matches.length===1?matches[0]:null
 }
 async function inspect(p,list,rows){
  const result=[]
  for(const r of rows){
   const link=p.links.find(l=>l.uid===r.uid)
   if(!link){
    const match=candidates(r,list,p),ambiguous=rows.some(o=>o.uid!==r.uid&&same(r,o))
    result.push({r,match:ambiguous?null:match,state:'new'});continue
   }
   const l=list.find(i=>i.id===link.local)
   if(!l||pin(l)!==link.pin||pin(r)!==link.pin){result.push({r,l,link,state:'blocked'});continue}
   const a=project(l,link.assign),b=clean(r)
   const here=await stamp(p,a),there=await stamp(p,b)
   const both=here!==link.localHash&&there!==link.remoteHash
   const extra=JSON.stringify(a.slots)!==JSON.stringify(b.slots)
   const state=here===there?'same':both?'conflict':here!==link.localHash?'push':there!==link.remoteHash?(extra?'review':'pull'):'same'
   result.push({r,l,link,state,here,there})
  }
  for(const link of p.links)if(!rows.some(i=>i.uid===link.uid))result.push({link,state:'gone'})
  return result
 }
 async function linkFor(p,r,l,assign){
  return {uid:r.uid,local:l.id,pin:pin(l),assign,localHash:await stamp(p,project(l,assign)),remoteHash:await stamp(p,r)}
 }
 async function sync(p,cmd={}){
  if(p.waiting||!p.boxKey||!env.active())fail('inactive')
  const x=await request(p,'read',{rev:-1})
  if(!Number.isSafeInteger(x.rev)||x.rev<p.rev||cmd.rev!==undefined&&x.rev!==cmd.rev)fail('409')
  const rows=await open(p,x),snap=capture()
  const list=snap.items,plan=await inspect(p,list,rows)
  const unchanged=()=>env.active()&&JSON.stringify(capture())===JSON.stringify(snap)
  if(cmd.snap&&cmd.snap!==JSON.stringify(snap))fail('409')
  if(!unchanged())fail('inactive')
  let write=false,got=0,sent=0
  const links=p.links.slice()
  function remember(m){
   const n=links.findIndex(i=>i.uid===m.uid)
   if(n<0)links.push(m);else links[n]=m
  }
  const updates=[]
  if(cmd.type==='add'){
   for(const id of cmd.ids){
    const l=list.find(i=>i.id===id)
    if(!l||links.some(m=>m.local===id)||rows.length>=200)fail('invalid')
    const r={uid:random(),...project(l,cmd.assign)}
    if(rows.some(i=>same(i,r)&&i.alias===r.alias))fail('duplicate')
    rows.push(r);remember(await linkFor(p,r,l,!!cmd.assign))
    write=true;sent++
   }
  }
  for(const item of plan){
   const {r,l,link,state,match}=item,uid=r?.uid||link.uid
   const action=cmd.uid===uid?cmd.type:''
   if(action==='remove'){
    if(r){rows.splice(rows.indexOf(r),1);write=true}
    if(link)links.splice(links.indexOf(link),1)
    continue
   }
   if(state==='gone'||state==='blocked')continue
   if(state==='same'&&item.here===item.there){remember({...link,localHash:item.here,remoteHash:item.there});continue}
   if(action==='send'||cmd.type==='auto'&&state==='push'){
    const source=l||match,assign=!!link?.assign
    if(!source)fail('invalid')
    const next={uid,...project(source,assign)}
    if(!assign)next.slots=r.slots
    rows[rows.indexOf(r)]=next;write=true;sent++
    remember(await linkFor(p,next,source,assign))
   }else if(action==='accept'||cmd.type==='auto'&&state==='pull'){
    if(state==='new'&&cmd.type==='auto')continue
    const existing=l||match
    if(existing&&pin(r)!==pin(existing))fail('invalid')
    updates.push({r,local:existing?.id,assign:cmd.type==='auto'?false:!!cmd.assign,share:link?.assign??!!cmd.assign})
   }
  }
  if(write){
   const box=await seal(p,x.rev+1,rows)
   if(!unchanged())fail('409')
   const result=await request(p,'put',{rev:x.rev,box})
   if(result.rev!==x.rev+1)fail('409')
   x.rev=result.rev
  }
  if(updates.length){
   if(!unchanged())fail('409')
   const saved=await env.apply(updates,unchanged)
   const fresh=capture().items
   for(const u of updates){
    const l=fresh.find(a=>a.id===saved.get(u.r.uid))
    if(!l||l.key!==u.r.key||pin(l)!==pin(u.r))fail('invalid')
    remember(await linkFor(p,u.r,l,u.share));got++
   }
  }
  if(!env.active())fail('inactive')
  const next={...p,links,rev:x.rev,at:Date.now()}
  await local(next)
  const final=capture()
  return {p:next,plan:await inspect(next,final.items,rows),snap:final,got,sent}
 }
 async function end(p){
  try{await request(p,'end')}catch(e){if(e.message!=='410')throw e}
  await local(null)
 }
 return {init,claim,state,local,sync,end,capture,clean,request}
}

// Both applications use the same review and authorization flow.
export function mountDesk108(env){
 const pair=deviceRoutes108(env),site=env.side==='site',other=site?'Float':'屿电'
 const el=(tag,s='')=>{const n=document.createElement(tag);n.textContent=s;return n}
 const pane=el('dialog'),tip=el('p'),body=el('div'),chip=el('button','线路待核对')
 pane.setAttribute('aria-label','私人线路同步')
 pane.style.cssText='position:fixed;inset:0;margin:auto;width:min(93vw,424px);max-height:86dvh;overflow:auto;padding:20px;border:1px solid #a3c7d5;border-radius:24px;background:linear-gradient(160deg,#d9f0ff,#f6fafc 205px);color:#193a50;box-shadow:0 28px 88px #10284242;text-align:left;font:15px/1.55 system-ui;box-sizing:border-box;overflow-wrap:anywhere;overscroll-behavior:contain;z-index:2147483500'
 chip.style.cssText='position:fixed;bottom:88px;right:12px;padding:10px 16px;border:0;border-radius:24px;background:#1a537a;color:white;font:14px system-ui;z-index:2147482899'
 tip.setAttribute('role','status');tip.style.cssText='font-size:14px;margin:7px 0 12px;line-height:1.6;color:#23658b'
 let busy=false,disposed=false,code='',last=0,again=false
 const active=()=>!disposed&&env.active()
 const names={text:'文字',image:'生图',sound:'语音'}
 const desc=r=>names[r.kind]+' · '+(r.alias||r.model)
 function button(s,fn,primary=false){
  const b=el('button',s);b.type='button'
  b.style.cssText='width:100%;display:block;padding:11px 12px;min-height:42px;border:0;border-radius:13px;white-space:normal;margin:7px 0;font:600 14px/1.4 system-ui;background:'+(primary?'#175d8e;color:white':'#e2eff7;color:#1e5577')
  b.onclick=()=>{if(active()&&!busy)fn()};return b
 }
 const msg=s=>{const n=el('p',s);n.style.cssText='font:14px/1.6 system-ui;margin:7px 0;white-space:pre-line;color:#3e5a71';return n}
 function check(s){
  const n=el('label'),i=el('input');i.type='checkbox';i.style.cssText='appearance:auto;flex:none;width:19px;height:19px;accent-color:#176591'
  n.style.cssText='display:flex;align-items:center;gap:10px;min-height:42px;padding:3px 0;font:15px/1.5 system-ui;color:#163e60'
  n.append(i,el('span',s));return {n,i}
 }
 function card(){
  const d=el('section');d.style.cssText='margin:12px 0;background:#ffffffde;border:1px solid #dbe9f1;border-radius:16px;padding:12px';body.append(d);return d
 }
 function ask(s,fn,label='确认'){
  body.replaceChildren(msg(s),button(label,fn,true),button('返回核对',show));pane.scrollTop=0
 }
 const safeError=e=>({'409':'两边内容刚刚有变化，请刷新后核对。','413':'配对副本过大，请减少线路。','invite':'请粘贴本次 ISR1 开头的临时码。','peer':'设备信息已变化，请解除后重配。','inactive':'请回前台并等待本机存档空闲。','invalid':'线路不兼容或超出上限，已停止。请检查地址、名称和模型。','duplicate':'已有同名同地址的线路在等待核对，请先接收或移除。','storage':'本机保存失败，请检查空间和存储权限。','binding':'角色重名、缺失或分工不兼容。取消附带分工后可单独接收线路。'}[e?.message]||'未完成同步，请联网后刷新。原有配对可重试。')
 function run(task,quiet=false){
  if(!active()||busy)return
  busy=true;last=Date.now()
  if(!quiet)tip.textContent='正在核对两端版本…'
  const work=async()=>{
   if(!active())return
   let p=await pair.local()
   if(!active())return
   try{
    if(quiet&&(!p||p.waiting||!p.auto||pane.open||!env.idle()))return
    const id=p?.id
    if(task)await task(p)
    p=await pair.local()
    if(!active())return
    if(p?.waiting){
     p=await pair.state(p)
     if(p.mark)code=''
    }
    let review
    if(p&&!p.waiting){
     review=await pair.sync(p,{type:quiet?'auto':'check'});p=review.p
    }
    if(!active())return
    const n=review?.plan.filter(t=>t.state!=='same').length||0
    if(quiet){
     if(n&&!pane.open)document.body.append(chip);else chip.remove()
     return
    }
    if(!pane.open)return
    tip.textContent=p?(p.waiting?'尚未发送任何线路':(p.auto?'已开启前台自动同步':'已暂停自动同步')+' · '+p.links.length+' 条已关联'+(n?' · '+n+' 条待核对':' · 已核对')):id?'已解除连接，两端本机线路保留。':'与'+other+' 单独配对'
    draw(p,review)
   }catch(e){
    if(!active())return
    if(e.message==='410'&&p){await pair.local(null);code='';if(pane.open)draw(null)}
    if(!pane.open){if(quiet&&e.message!=='410')document.body.append(chip);return}
    tip.textContent=e.message==='410'?'配对已过期或被解除。':safeError(e)
    if(!body.children.length||p&&e.message!=='410'){
     body.replaceChildren(button('刷新重试',show,true))
     if(p)manage(p)
    }
   }
  }
  const job=navigator.locks?navigator.locks.request('isline-private-routes:'+env.slot,work):work()
  return job.catch(()=>{tip.textContent='请检查本机存储权限。'}).finally(()=>{busy=false;if(again){again=false;show()}})
 }
 function manage(p){
  const id=p.id
  body.append(button('解除授权并清空云端副本',()=>ask('将同时解除这两个设备的同步授权。双方本机线路和服务商密钥都保留。',()=>run(async current=>{
   if(current?.id!==id)throw Error('409')
   await pair.end(current);code='';chip.remove()
  }),'确认解除')))
 }
 function draw(p,review){
  body.replaceChildren();pane.scrollTop=0
  if(!p){
   const n=card();n.append(el('b',site?'连接我的 Float':'连接我的屿电'),msg('仅在自己的两台设备或应用间使用。配对独立于世界书，核对后再选线路。'))
   if(site)n.append(button('生成 5 分钟配对码',()=>run(async()=>{code=await pair.init()}),true))
   else{
    const i=el('input');i.type='password';i.autocomplete='off';i.placeholder='粘贴屿电的 ISR1 配对码';i.setAttribute('aria-label','私人线路配对码')
    i.style.cssText='width:100%;font-size:16px;padding:12px;box-sizing:border-box;border:1px solid #bfdae8;border-radius:12px;background:white;color:#143347'
    n.append(i,button('请求配对',()=>{const v=i.value.trim();i.value='';run(()=>pair.claim(v))},true))
   }
   body.append(msg('所选密钥会加密传到对方设备。仅在你信任的设备开启。聊天、剧情和世界书不经过此通道。'))
   return
  }
  if(p.waiting){
   const n=card()
   if(site&&!p.mark){
    n.append(el('b','1　前往有存档的 Float'),msg('临时码一次有效。粘贴后点「请求配对」，再回来核对。'))
    if(code){
     n.append(button('复制一次性配对码',async()=>{
      try{await navigator.clipboard.writeText(code);tip.textContent='已复制，请只粘贴到自己的 Float。'}
      catch{const input=el('input');input.readOnly=true;input.value=code;input.style.width='100%';n.append(input);input.select()}
     },true))
    }else n.append(msg('临时码已隐藏。如未复制，请解除后重新生成。'))
    n.append(button('打开 Float 配对页',()=>window.open('https://lyro-float-phone.netlify.app/#isline-api','_blank','noopener,noreferrer')))
   }else{
    const b=el('b',p.mark);b.style.cssText='display:block;text-align:center;letter-spacing:1px;font:700 23px/1.9 monospace;color:#105885'
    n.append(el('strong','2　核对两边的安全编号'),b,msg('两边编号必须完全一致。有任何差异就解除授权。'))
    if(site)n.append(button('编号一致，授权这台设备',()=>run(current=>{
     if(current?.id!==p.id||current.mark!==p.mark)throw Error('409')
     return pair.state(current,true)
    }),true))
    else n.append(msg('请在屿电确认，然后在这里刷新。'))
   }
   n.append(button('刷新配对状态',show));manage(p);return
  }
  const {plan,snap}=review
  const action=cmd=>run(async current=>{
   if(current?.id!==p.id||current.rev!==p.rev)throw Error('409')
   await pair.sync(current,{...cmd,rev:p.rev,snap:JSON.stringify(snap)})
  })
  body.append(msg('设备 '+p.mark+'　·　第 '+p.rev+' 版\n已关联的密钥与模型会在两端打开时更新。新线路、换地址、同时修改和分工变化需核对。'))
  body.append(button('立即检查更新',()=>action({type:'auto'}),true),button(p.auto?'暂停自动同步':'恢复自动同步',()=>run(current=>{
   if(current?.id!==p.id)throw Error('409')
   return pair.local({...current,auto:!current.auto})
  })))
  for(const t of plan.slice().sort((a,b)=>Number(a.state==='same')-Number(b.state==='same'))){
   const {r,l,link,state,match}=t,uid=r?.uid||link.uid
   const n=card(),local=l||match
   const status={same:'已关联',push:'本机有修改',pull:'对方有修改',review:'分工待核对',new:'待接收',conflict:'两边都改过',blocked:'本机已移除或地址已变',gone:'对方已移除'}[state]
   n.append(el('strong',r?desc(r):'已取消共享'),msg(status))
   if(r)n.append(msg(r.base+'\n'+r.model+(r.voice?' · '+r.voice:'')+' · 密钥已隐藏'))
   if(local&&state!=='same')n.append(msg('本机 · '+desc(local)+' / '+local.model+(r?.key===local.key?' · 密钥一致':' · 密钥不同')))
   if(r&&state!=='blocked'&&state!=='same'){
    const bindings=check('同时接收以下分工')
    if(r.slots.length)n.append(bindings.n,msg(r.slots.map(x=>(x.role||'全局')+' · '+lane108(x.lane)).join('、')))
    n.append(button(local?'采用对方版本':'接收到我的线路',()=>ask((local?'将更新本机对应线路和密钥。':'将新增一条线路，密钥在本机加密保存。')+'\n'+r.base+'\n'+r.model+(bindings.i.checked?'\n会更新列出的角色和应用分工。':''),()=>action({type:'accept',uid,assign:bindings.i.checked}),'确认接收'),true))
    if(local)n.append(button('保留本机并发送',()=>ask('将以本机版本更新这条共享线路。',()=>action({type:'send',uid}),'确认发送')))
   }
   n.append(button(state==='gone'?'保留本机并解除关联':'停止共享这条线路',()=>ask('清除这条线路的云端副本，双方本机设置保留。',()=>action({type:'remove',uid}),'确认移除')))
  }
  const free=snap.items.filter(i=>!p.links.some(m=>m.local===i.id))
  if(free.length){
   const n=card();n.append(el('strong','从本机选择线路 · '+free.length))
   const all=check('全选可发送的线路');n.append(all.n)
   const boxes=free.map(r=>{const {n:row,i}=check(desc(r));n.append(row,msg(r.base+' · '+r.model));return i})
   all.i.onchange=()=>boxes.forEach(b=>b.checked=all.i.checked)
   boxes.forEach(b=>b.onchange=()=>{all.i.checked=boxes.every(x=>x.checked)})
   const assign=check('附带可对应的角色姓名与应用分工')
   n.append(assign.n,button('发送所选线路和密钥',()=>{
    const ids=free.filter((r,i)=>boxes[i].checked).map(r=>r.id)
    if(!ids.length){tip.textContent='请先勾选需要共享的线路。';pane.scrollTop=0;return}
    ask('确认给自己的'+other+'发送 '+ids.length+' 条线路和密钥？'+(assign.i.checked?'包含关联的角色姓名及分工。':'')+'首次接收时需要在对方核对。',()=>action({type:'add',ids,assign:assign.i.checked}),'确认加密发送')
   },true))
  }else if(!snap.items.length)body.append(msg('本机暂无可共享的线路。请先保存 HTTPS 线路、模型与密钥，或从另一端发送。'))
  body.append(msg('仅支持兼容的文字、语音和生图线路。没有密钥、地址不完整或协议不支持的线路会保留在本机。'+(snap.total>snap.items.length?'本次跳过 '+(snap.total-snap.items.length)+' 条。':'')))
  manage(p)
 }
 function lane108(k){return ({chat:'私聊',story:'剧情',social:'朋友圈',group:'群聊',desk:'他的手机',sound:'语音',image:'生图'})[k]||k}
 function show(){
  if(!active())return
  if(busy){again=true;return}
  chip.remove()
  if(!pane.open){document.body.append(pane);pane.showModal()}
  body.replaceChildren();run()
 }
 const header=el('div');header.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:8px'
 const title=el('b','私人线路同步');title.style.fontSize='21px'
 const exit=button('完成',()=>pane.close());exit.style.width='auto'
 header.append(title,exit);pane.append(header,tip,body);chip.type='button';chip.onclick=show
 pane.onclose=()=>{body.replaceChildren();if(!site&&location.hash==='#isline-api')history.replaceState(history.state,'',location.pathname+location.search)}
 const tick=()=>{if(!active()){if(!env.valid()){pane.close();chip.remove();code=''}return}
  if(!pane.open&&!busy&&env.idle()&&Date.now()-last>30000)run(null,true)}
 const wake=()=>{if(!document.hidden){if(pane.open&&code&&!busy)show();else{last=0;tick()}}}
 const interval=window.setInterval(tick,3000)
 document.addEventListener('visibilitychange',wake);window.addEventListener('online',wake)
 return {show,tick,stop(){disposed=true;clearInterval(interval);document.removeEventListener('visibilitychange',wake);window.removeEventListener('online',wake);pane.close();pane.remove();chip.remove();code=''}}
}

// Native Float routes. Keep received material out of the ordinary settings/backup rows.
// Synced keys are stored separately using the existing device-encrypted IDB facility.
const keys108={text:'ai_phone_api_configs_v1',sound:'ai_phone_voice_configs_v1',image:'ai_phone_image_generation_settings_v1',bind:'ai_phone_bindings_v1',people:'ai_phone_characters_v1'}
const lanes108={chat:'chat',story:'story',group_chat:'group',moments:'social',checkphone:'desk'}
let device108=null
function identity108(kind,x){return JSON.stringify([kind,x.id,x.provider||'',x.baseUrl||'',x.region||'',x.requestMode||''])}
function rows108(kind,x){
 if(kind!=='image')return Array.isArray(x)?x:[]
 return Array.isArray(x.openaiPresets)?x.openaiPresets:[]
}
export function reveal108(kind,input){
 if(!device108?.valid())return input
 const rows=rows108(kind,input)
 for(const r of rows){
  const slot=device108.secrets[kind+':'+r.id]
  if(slot&&slot.pin===identity108(kind,r)&&!r.apiKey)r.apiKey=slot.key
 }
 if(kind==='image'&&rows.length){
  const r=rows.find(v=>v.id===input.activeOpenAiPresetId)
  if(r&&r.baseUrl===input.baseUrl&&r.model===input.model)input.apiKey=r.apiKey
 }
 return input
}
export function store108(kind,value,commit){
 const dev=device108
 if(!dev?.valid()||!Object.keys(dev.secrets).length)return commit(JSON.stringify(value))
 const data=JSON.parse(JSON.stringify(value)),rows=rows108(kind,data),next={...dev.secrets}
 let change=false
 for(const r of rows){
  const id=kind+':'+r.id,old=dev.secrets[id]
  if(!old)continue
  if(old.pin!==identity108(kind,r)){
   if(r.apiKey===old.key)r.apiKey=''
   delete next[id];change=true
  }else{
   if(r.apiKey!==old.key){
    if(r.apiKey)next[id]={pin:old.pin,key:r.apiKey}
    else delete next[id]
    change=true
   }
   r.apiKey=''
  }
 }
 for(const id of Object.keys(next))if(id.startsWith(kind+':')&&!rows.some(r=>kind+':'+r.id===id)){delete next[id];change=true}
 if(kind==='image'&&rows.length)data.apiKey=(rows.find(x=>x.id===data.activeOpenAiPresetId)||rows[0]).apiKey
 const text=JSON.stringify(data)
 if(!change)return commit(text)
 const prev=dev.secrets
 dev.secrets=next
 dev.queue=dev.queue.then(async()=>{
  if(!dev.valid())return
  await dev.api.local(dev.slot,{keys:next})
  if(dev.valid())commit(text)
 }).catch(()=>{if(dev.secrets===next)dev.secrets=prev;dev.warn()})
}
function normalize108(kind,x){
 const provider=String(x.provider||'custom').toLowerCase().replace(/[ _-]/g,'')
 let base=String(x.baseUrl||'').trim(),protocol='',model=String(kind==='text'?x.defaultModel||'':x.model||'').trim(),voice=''
 if(kind==='text'){
  if(provider==='google'){
   if(base&&!/^https:\/\/generativelanguage\.googleapis\.com(?:\/v1(?:beta)?(?:\/openai)?)?\/?$/.test(base))return
   base='https://generativelanguage.googleapis.com/v1beta/openai';model=model.replace(/^models\//,'')
  }else if(provider==='deepseek')base||='https://api.deepseek.com'
  else if(provider==='openai')base||='https://api.openai.com/v1'
  else if(!['custom','openaicompatible'].includes(provider))return
 }
 if(kind==='sound'){
  voice=x.defaultVoice||''
  if(['minimax','minimaxcn','minimaxglobal'].includes(provider)){
   base||=(provider==='minimaxglobal'||/^(global|overseas|international)$/i.test(x.region))?'https://api.minimax.io/v1':'https://api.minimaxi.com/v1'
   protocol='minimax';model||='speech-01-turbo';voice||='male-qn-qingse'
  }else if(provider==='fishaudio'){base||='https://api.fish.audio/v1';protocol='fish';model||='s2.1-pro'}
  else if(provider==='elevenlabs'){base||='https://api.elevenlabs.io/v1';protocol='eleven';model||='eleven_multilingual_v2'}
  else if(provider==='openai'){base||='https://api.openai.com/v1';protocol='compatible';model||='tts-1';voice||='alloy'}
  else if(['custom','openaicompatible'].includes(provider))protocol='compatible'
  else return
 }
 base=base.replace(/\/+$/,'').replace(/\/(?:chat\/completions|images\/generations|audio\/speech|t2a_v2|tts)$/,'')
 if(!base||!x.id)return
 if(/^https:\/\/[^/]+$/.test(base)&&base!=='https://api.deepseek.com')base+='/v1'
 if(protocol==='minimax'&&!/^https:\/\/api\.(minimaxi\.com|minimax\.io|minimax\.chat|minimaxi\.chat)\/v1$/.test(base))return
 if(protocol==='fish'&&base!=='https://api.fish.audio/v1'||protocol==='eleven'&&base!=='https://api.elevenlabs.io/v1')return
 return {id:kind+':'+x.id,kind,base,model,protocol,voice,alias:String(x.name||'').trim().slice(0,42),key:x.apiKey,slots:[]}
}
function adapter108(dev,kvGet,kvUpdatePersistedEntries){
 const get=(k,f)=>JSON.parse(kvGet(keys108[k])||JSON.stringify(f))
 function list(){
  const items=[]
  for(const k of ['text','sound','image']){
   const data=reveal108(k,get(k,k==='image'?{}:[]))
   for(const c of rows108(k,data)){
    const item=normalize108(k,c)
    if(item)items.push(item)
   }
  }
  const b=get('bind',{}),people=get('people',[])
  const add=(name,lane,id)=>{const l=items.find(i=>i.id===id);if(l)l.slots.push({role:name,lane})}
  function apps(who,slots){
   for(const [app,lane] of Object.entries(lanes108))if(slots?.[app]?.apiConfigId&&!(who&&lane==='group'))add(who,lane,'text:'+slots[app].apiConfigId)
  }
  apps('',b.appDefaults)
  for(const c of b.characterBindings||[]){
   const name=people.find(p=>p.id===c.characterId)?.name
   if(!name||people.filter(p=>p.name===name).length!==1)continue
   apps(name,c.appOverrides)
   if(c.defaults?.voiceConfigId)add(name,'sound','sound:'+c.defaults.voiceConfigId)
   if(c.defaults?.imageConfigId?.startsWith('openai:'))add(name,'image','image:'+c.defaults.imageConfigId.slice(7))
  }
  return items
 }
 async function apply(updates,guard){
  await dev.queue
  if(!guard()||!dev.valid())throw Error('409')
  const before={},data={},prev=dev.secrets,next={...prev},saved=new Map(),people=get('people',[])
  function read(k){
   if(!data[k]){
    before[k]=kvGet(keys108[k]);data[k]=get(k,k==='bind'?{globalDefaults:{},appDefaults:{},characterBindings:[]}:k==='image'?{enabled:false,provider:'openai',openaiPresets:[],characterReferences:{}}:[])
   }
   return data[k]
  }
  for(const u of updates){
   const r=u.r,k=r.kind,id=u.local?u.local.slice(k.length+1):'sync_'+crypto.randomUUID(),set=read(k)
   if(k==='image'&&!set.openaiPresets?.length){
    if(set.apiKey||set.model)throw Error('invalid')
    set.openaiPresets=[]
   }
   const rows=rows108(k,set)
   let c=rows.find(x=>x.id===id)
   if(u.local&&!c)throw Error('409')
   if(!c){
    c={id,baseUrl:r.base,apiKey:''}
    if(k==='text')Object.assign(c,{provider:'custom',enableNativeTools:false,enableImageRecognition:false,enableImageGeneration:false})
    if(k==='image')Object.assign(c,{requestMode:'direct',size:'1024x1024',quality:'auto',extraPrompt:''})
    if(k==='sound')Object.assign(c,{provider:({minimax:'minimax',fish:'fishaudio',eleven:'elevenlabs',compatible:'openai'})[r.protocol],enableSTT:false,enableTTS:true})
    rows.push(c)
   }
   c.name=r.alias||r.model.slice(0,42);c.apiKey=''
   if(k==='text')c.defaultModel=r.model
   else c.model=r.model
   if(k==='sound')c.defaultVoice=r.voice
   if(k==='image'){
    set.activeOpenAiPresetId||=rows[0].id
    if(set.activeOpenAiPresetId===id)Object.assign(set,{apiKey:'',baseUrl:c.baseUrl,model:c.model})
   }
   const normalized=normalize108(k,c)
   if(!normalized||normalized.base!==r.base||normalized.protocol!==r.protocol||normalized.model!==r.model)throw Error('invalid')
   next[k+':'+id]={pin:identity108(k,c),key:r.key}
   saved.set(r.uid,k+':'+id)
   if(u.assign)for(const s of r.slots){
    const b=read('bind');b.appDefaults||={};b.characterBindings||=[]
    let target=b.appDefaults,person
    if(s.role){
     const matches=people.filter(x=>x.name===s.role)
     if(matches.length!==1)throw Error('binding')
     person=b.characterBindings.find(x=>x.characterId===matches[0].id)
     if(!person){person={characterId:matches[0].id,defaults:{},appOverrides:{}};b.characterBindings.push(person)}
     target=person.appOverrides||={}
    }
    if(k==='text'){
     const app=Object.keys(lanes108).find(a=>lanes108[a]===s.lane)
     if(!app)throw Error('binding')
     target[app]={...target[app],apiConfigId:id}
    }else{
     if(!person)throw Error('binding')
     person.defaults||={}
     if(k==='sound')person.defaults.voiceConfigId=id
     else person.defaults.imageConfigId='openai:'+id
    }
   }
  }
  await dev.api.local(dev.slot,{keys:next})
  try{
   if(!guard()||dev.secrets!==prev||!dev.valid())throw Error('409')
   await kvUpdatePersistedEntries(Object.fromEntries(Object.keys(data).map(k=>[keys108[k],raw=>{
    if(!dev.valid()||raw!==before[k]||kvGet(keys108[k])!==before[k]||dev.secrets!==prev)throw Error('409')
    return JSON.stringify(data[k])
   }])))
  }catch(e){if(dev.secrets===prev)await dev.api.local(dev.slot,{keys:prev});throw e}
  dev.secrets=next
  window.dispatchEvent(new CustomEvent('settings-bindings-updated'))
  window.dispatchEvent(new CustomEvent('settings-image-generation-updated'))
  return saved
 }
 return {list,apply}
}
// Open the existing owner-scoped panel in place. Desktop installs must stay in their own storage context.
let failedOwner108=null
const floatOrigin108='https://lyro-float-phone.netlify.app'
export function openPrivateRoutes(owner){
 if(window!==window.top||location.origin!==floatOrigin108)return '请在 Float 正式站打开。其他版本可用「数据管理」导出设置与规则。'
 if(!owner)return '请先登录有线路存档的 Float 账号。'
 if(document.querySelector('[data-progress-check]'))return '正在核对换机状态，完成后再点一次。'
 try{
  if(localStorage.getItem('float.link.parked.v1')==='1')return '请先恢复这台设备上的 Float 存档。'
  if(failedOwner108===owner)return '未能读取本机线路，请检查本机存储权限后重试。'
  if(!device108||device108.owner!==owner||!device108.active())return '正在读取本机线路，稍后再点一次。'
  device108.show()
  return ''
 }catch{return '暂时无法打开线路，请检查本机存储权限。'}
}

export function mountRoutes108(owner,shelf96,kvGet,kvUpdatePersistedEntries,isKvHydrated){
 if(!owner||window!==window.top||location.origin!==floatOrigin108)return
 let closed=false,desk,live=false
 function valid(){return !closed&&live&&localStorage.getItem('float.link.parked.v1')!=='1'&&!document.querySelector('[data-progress-check]')}
 const dev={api:shelf96(),slot:'route-vault:'+owner,secrets:{},queue:Promise.resolve(),valid,warn:()=>window.alert('加密线路未保存，请检查本机存储权限。')}
 const active=()=>valid()&&!document.hidden&&isKvHydrated()
 const route=()=>{if(location.hash==='#isline-api'&&active())desk?.show()}
 function stop(){live=false;desk?.stop();desk=null;if(device108===dev)device108=null;dev.secrets={}}
 let serial=0
 async function init(){
  if(live||closed)return
  const tick=++serial
  try{
   const data=await dev.api.local(dev.slot)
   if(closed||tick!==serial||localStorage.getItem('float.link.parked.v1')==='1')return
   dev.secrets=data?.keys||{};live=true
   desk=mountDesk108({...adapter108(dev,kvGet,kvUpdatePersistedEntries),side:'float',slot:'float:'+owner,active,valid,idle:()=>!document.activeElement?.matches('input,textarea,[contenteditable]')&&!document.querySelector('dialog[open]')})
   failedOwner108=null
   Object.assign(dev,{owner,active,show:desk.show});device108=dev
   route()
  }catch{
   if(closed||tick!==serial)return
   stop();failedOwner108=owner
   if(location.hash==='#isline-api')dev.warn()
  }
 }
 const away=()=>{serial++;failedOwner108=null;stop()}
 const storage=e=>{if(e.key==='float.link.parked.v1'&&e.newValue==='1')away()}
 window.addEventListener('float-owner-away',away);window.addEventListener('float-owner-ready',init);window.addEventListener('storage',storage);window.addEventListener('hashchange',route)
 const poll=window.setInterval(()=>{if(!closed&&!live&&isKvHydrated()&&localStorage.getItem('float.link.parked.v1')!=='1')void init();else if(location.hash==='#isline-api'&&active()&&!document.querySelector('dialog[open]'))route()},3500)
 void init()
 return ()=>{closed=true;clearInterval(poll);away();window.removeEventListener('storage',storage);window.removeEventListener('float-owner-away',away);window.removeEventListener('float-owner-ready',init);window.removeEventListener('hashchange',route)}
}
