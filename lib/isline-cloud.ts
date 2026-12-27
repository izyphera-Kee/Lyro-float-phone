"use client";
import {projectPresets106} from "./isline-presets";
import {kvGet} from "./kv-db";
import {readCommittedPresets106} from "./settings-db";
import {selectedReaders101} from "./isline-readers";
import {shelf96} from "./isline-shelf";
import {watchCommittedBooks,acceptBookEdits} from "./settings-db";
import type {WorldBookConfig} from "./settings-types";

type Sender={code:string,ids:string[],auto:boolean,presets?:boolean,readers?:boolean,twoWay?:boolean,rev:number,last:string};
type Project=(rows:WorldBookConfig[],chosen:Set<string>)=>unknown[];
type Obj=Record<string,unknown>;
function fields(value:unknown,allowed:string[]):Obj{
 if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).some(k=>!allowed.includes(k)))throw Error("collision");
 return value as Obj
}
// A reply can change known text fields only. Keep local UIDs, associations, folders,
// insertion details, unsupported rules and every non-book store untouched.
export async function editBooks98(raw:unknown,rows:WorldBookConfig[],ids:Set<string>,project:Project,hash:(s:string)=>Promise<string>){
 const request=fields(raw,["books","kind"]);
 if(request.kind!=="book-edits/1"||!Array.isArray(request.books)||!request.books.length||request.books.length>500)throw Error("collision");
 const changed:WorldBookConfig[]=[],seen=new Set<string>();
 for(const item of request.books){
  const p=fields(item,["id","base","entries","name"]);
  const book=rows.find(b=>b.id===p.id);
  if(!book||!ids.has(book.id)||seen.has(book.id)||!Array.isArray(p.entries)||p.entries.length>book.entries.length)throw Error("collision");
  seen.add(book.id);
  const next={...book,entries:book.entries.slice()};
  if(p.name!==undefined){
   if(typeof p.name!=="string"||!p.name.trim()||rows.some(b=>b.id!==book.id&&b.name.trim()===p.name))throw Error("collision");
   next.name=p.name
  }
  const index=new Map(book.entries.map((e,i)=>[e.uid,i]));
  if(index.size!==book.entries.length)throw Error("collision");
  for(const delta of p.entries){
   const d=fields(delta,["uid","comment","content","key","constant","disable","insertion_order"]);
   const i=typeof d.uid==="string"?index.get(d.uid):undefined;
   if(i===undefined)throw Error("collision");
   const e={...book.entries[i]};index.delete(e.uid);
   for(const k of ["comment","content","key"] as const){
    const v=d[k];if(v===undefined)continue;
    if(typeof v!=="string"||(k==="content"&&!v.trim())||(k==="key"&&e.use_regex))throw Error("collision");
    e[k]=v
   }
   for(const k of ["constant","disable"] as const){
    const v=d[k];if(v===undefined)continue;
    if(typeof v!=="boolean"||e.use_regex||e.useProbability&&e.probability!==100)throw Error("collision");
    e[k]=v
   }
   if(d.insertion_order!==undefined){
    if(typeof d.insertion_order!=="number"||!Number.isSafeInteger(d.insertion_order))throw Error("collision");
    e.insertion_order=d.insertion_order
   }
   next.entries[i]=e
  }
  // A retried acknowledgement may find this edit already committed.
  if(JSON.stringify(next)===JSON.stringify(book))continue;
  if(await hash(JSON.stringify(project([book],ids)[0]))!==p.base)throw Error("collision");
  next.updatedAt=Math.max(Date.now(),(book.updatedAt||0)+1);changed.push(next)
 }
 return changed
}
export function mountBookCloud(transfer:(rows:WorldBookConfig[],chosen:Set<string>)=>unknown[],owner:string){
 if(!owner||window!==window.top||location.origin!=="https://lyro-float-phone.netlify.app")return;
 const api=shelf96(),slot="sender:"+owner,route="#isline-cloud";
 let cfg:Sender|null=null,rows:WorldBookConfig[]=[],loaded=false,alive=true,ready=false,hold=false,paused=false;
 let sub:ReturnType<typeof watchCommittedBooks>|undefined;
 let lastPoll=0,conflictId="",timer=0,writing=false,queued=false,waiting=false,info="",generation=0;
 const dom=<K extends keyof HTMLElementTagNameMap>(k:K,text="")=>{const el=document.createElement(k);el.textContent=text;return el};
 const pane=dom("dialog"),status=dom("p"),resumeChip=dom("button","世界书 · 检查同步");
 pane.style.cssText="position:fixed;inset:0;margin:auto;width:min(92vw,410px);max-height:86dvh;overflow:auto;border:1px solid #b9d9d8;border-radius:24px;padding:22px;box-sizing:border-box;color:#153b45;background:linear-gradient(#e5f9fa,#fffcf5 148px);box-shadow:0 24px 76px #14324039;font:16px/1.5 system-ui;text-align:left";
 status.setAttribute("role","status");status.style.cssText="margin:12px 0 0;color:#125760;font-size:14px";
 resumeChip.type="button";resumeChip.style.cssText="position:fixed;z-index:2147482900;bottom:calc(14px + env(safe-area-inset-bottom));right:12px;border-radius:22px;padding:9px 14px;font:14px system-ui;color:white;background:#255760";
 function owned(){try{return alive&&!document.hidden&&!hold&&!document.querySelector("[data-progress-check]")&&localStorage.getItem("float.link.parked.v1")!=="1"}catch{return false}}
 function tell(s:string,alert=false){info=s;status.textContent=s;if(alert&&owned()&&!pane.open)document.body.append(resumeChip);else resumeChip.remove()}
 function btn(t:string,fn:()=>void,primary=false){
  const b=dom("button",t);b.type="button";b.disabled=writing;
  b.style.cssText="display:block;padding:12px 14px;margin:10px 0 0;width:100%;border-radius:13px;font:600 15px system-ui;background:"+(primary?"#126371;color:white":"#e4f0ed;color:#194550");
  b.onclick=()=>{if(owned()&&!writing)fn()};return b
 }
 function check(label:string,on:boolean){
  const l=dom("label"),input=dom("input");input.type="checkbox";input.checked=on;
  l.style.cssText="display:flex;gap:10px;align-items:center;margin:4px 0;padding:10px 6px;overflow-wrap:anywhere;cursor:pointer";
  input.style.cssText="width:18px;height:18px;flex:none;accent-color:#126371;appearance:auto";
  l.append(input,dom("span",label));return {l,input}
 }
 function schedule(ms=1600){
  if(!cfg?.auto||!loaded||paused)return;if(writing){queued=true;return}
  clearTimeout(timer);timer=window.setTimeout(()=>{if(owned()&&!pane.open&&cfg)void publish(cfg,false)},ms)
 }
 async function publish(choice:Sender,manual:boolean,discard=""){
  if(!owned()||!loaded||(!choice.ids.length&&!choice.presets)||choice.ids.length>500){tell("请勾选世界书（最多 500 本），或开启预设同步。");return}
  if(writing){queued=true;return}
  const tick=generation,prior=cfg;lastPoll=Date.now();
  writing=true;
  try{
   if(manual)tell("核对配对并加密…");
   const chosen=new Set(choice.ids);
   let presets:ReturnType<typeof projectPresets106>|undefined;
   if(choice.presets){
    const saved=await readCommittedPresets106();
    if(!owned()||generation!==tick||cfg!==prior)return;
    try{
     presets=projectPresets106(JSON.parse(kvGet("ai_phone_bindings_v1")||"null"),JSON.parse(kvGet("ai_phone_characters_v1")||"[]"),saved);
     if(!presets.packs.length&&!choice.ids.length)throw Error()
    }catch{throw Error("presets")}
   }
   let list=chosen.size?transfer(rows,chosen):[];
   if(chosen.size&&!list.length)throw Error("missing");
   let readers=selectedReaders101(list,choice.readers);
   let text=JSON.stringify({books:list,readers,presets,missing:choice.ids.length-list.length});
   let last=await api.hash(text);
   if(!manual&&!choice.twoWay&&last===choice.last)return;
   const current:Sender|null=await api.local(slot);
   const active=()=>owned()&&generation===tick&&cfg===prior;
   if(!active())return;
   if((prior?.code||"")!==(current?.code||"")||prior?.rev!==current?.rev){paused=true;throw Error("409")}
   const head=await api.call(choice.code,"check");
   if(head.rev!==choice.rev||discard&&discard!==head.pending)throw Error("409");
   if(!manual&&!head.pending&&last===choice.last){if(info.startsWith("网络"))tell("两边已同步");return}
   if(!active())return;
   let updates:WorldBookConfig[]=[];
   const original=rows;
   if(head.pending&&!discard){
    conflictId=head.pending;
    if(!head.twoWay||!prior?.twoWay||!choice.twoWay)throw Error("collision");
    const packet=await api.call(choice.code,"take",{rev:choice.rev,pending:head.pending});
    if(packet.rev!==choice.rev||packet.pending!==head.pending||!packet.box)throw Error("409");
    const edits=JSON.parse(await api.open(choice.code,-choice.rev,packet.box));
    const allowed=new Set(prior.ids.filter(id=>chosen.has(id)));
    updates=await editBooks98(edits,original,allowed,transfer,api.hash);
   }
   if(rows!==original){queued=true;throw Error("retry")}
   const changes=new Map(updates.map(b=>[b.id,b]));
   const next=original.map(b=>changes.get(b.id)||b);
   list=chosen.size?transfer(next,chosen):[];
   readers=selectedReaders101(list,choice.readers);
   text=JSON.stringify({books:list,readers,presets,missing:choice.ids.length-list.length});
   last=await api.hash(text);
   const envelope=JSON.stringify({books:list,readers,presets,missing:choice.ids.length-list.length,twoWay:!!choice.twoWay,rejected:discard||undefined});
   const box=await api.seal(choice.code,choice.rev+1,envelope);
   if(!active())return;
   if(rows!==original){queued=true;throw Error("retry")}
   if(updates.length){
    await acceptBookEdits(original,updates,active);
    if(!active())return;
    if(rows===original)rows=next
   }
   const result=await api.call(choice.code,"put",{rev:choice.rev,box,twoWay:!!choice.twoWay,ack:head.pending});
   if(result.rev!==choice.rev+1)throw Error("bad");
   const saved={...choice,rev:result.rev,last};
   if(!alive||generation!==tick)return;
   cfg=saved;paused=false;conflictId="";
   await api.local(slot,saved);
   if(!alive||generation!==tick)return;
   tell((updates.length?"已接收屿电修改 "+updates.length+" 本。":"")+(saved.twoWay?"双向同步已开启。":"")+"已加密发送 "+list.length+" 本"+(choice.readers?(readers?"（含绑定）":"（未读到绑定，请在配置绑定中检查）"):"")+(presets?"，另有 "+presets.packs.length+" 套预设、"+presets.links.length+" 处绑定"+(presets.skipped?"，略过 "+presets.skipped+" 处无对应场景或角色的绑定":""):"")+" · 第 "+result.rev+" 次。现在可以去屿电取回。"+(list.length!==choice.ids.length?" 有书缺失，屿电会保留原书。":""));
   if(pane.open)render()
  }catch(e){
   if(!alive||generation!==tick)return;
   const reason=e instanceof Error?e.message:"";
   if(reason==="collision"&&conflictId){
    paused=true;tell("两边都有改动，或书目已变。两边的原书都保留了，请先核对，再决定是否保留 Float 版本。",true);
    if(pane.open)render(true);return
   }
   if(reason==="presets"){paused=true;tell("预设绑定缺少原件、条目重复或超出容量。请检查配置绑定后重试，也可以取消勾选预设单独发书。",true);return}
   if(["409","410","missing","413","local"].includes(reason))paused=true;
   tell(reason==="413"?"书目和预设合计过大，请减少发送内容。":reason==="missing"?"未找到勾选的书，云端原副本已保留。":api.error(e),true);
   if(!paused&&!manual)timer=window.setTimeout(()=>schedule(),90000)
  }finally{writing=false;pane.querySelectorAll("button").forEach(b=>b.disabled=false);if(queued){queued=false;schedule()}}
 }
 function watch(){
  if(sub||!owned())return;
  sub=watchCommittedBooks(next=>{
   rows=next;loaded=true;
   if(pane.open&&!writing)render(true);
   schedule()
  },()=>{loaded=false;tell("本机书架读取失败，请重新打开 Float。",true)})
 }
 async function forget(all:boolean){
  if(!cfg||writing||!owned())return;
  writing=true;clearTimeout(timer);
  try{
   if(all)try{await api.call(cfg.code,"end")}catch(e){if(!(e instanceof Error&&e.message==="410"))throw e}
   await api.local(slot,null);cfg=null;paused=false;conflictId="";
   tell(all?"已停用配对并清空云端副本。":"已停止此设备发送。云端副本仍保留。");
   render()
  }catch(e){tell(api.error(e))}finally{writing=false;pane.querySelectorAll("button").forEach(b=>b.disabled=false)}
 }
 function render(keep=false){
  if(!owned())return;
  const presets=check("附带已绑定的角色预设与全局预设",keep?(pane.querySelector<HTMLInputElement>("[data-presets]")?.checked??!!cfg?.presets):!!cfg?.presets);
  presets.input.dataset.presets="1";
  const wasRead=keep?pane.querySelector<HTMLInputElement>("[data-readers]")?.checked:undefined;
  const typed=keep?pane.querySelector<HTMLInputElement>("[data-code]")?.value:"";
  const selected=new Set(keep&&pane.querySelector("[data-row]")?Array.from(pane.querySelectorAll<HTMLInputElement>("[data-row]:checked")).map(b=>b.value):cfg?.ids||[]);
  const auto=check("在 Float 前台自动发送已选内容的更新",keep?(pane.querySelector<HTMLInputElement>("[data-auto]")?.checked??cfg?.auto??true):cfg?.auto??true);
  auto.input.dataset.auto="1";
  const both=check("双向同步 · 接收屿电对已选书目的修改",keep?(pane.querySelector<HTMLInputElement>("[data-both]")?.checked??!!cfg?.twoWay):!!cfg?.twoWay);
  both.input.dataset.both="1";
  both.input.onchange=()=>{if(both.input.checked)auto.input.checked=true};
  auto.input.onchange=()=>{if(!auto.input.checked)both.input.checked=false};
  const input=dom("input");input.type="password";input.dataset.code="1";input.placeholder="粘贴屿电的 ISB1 配对码";input.value=typed||"";input.autocomplete="off";input.setAttribute("aria-label","配对码");
  input.style.cssText="padding:12px;border:1px solid #9bbec2;background:white;color:#153b45;width:100%;border-radius:12px;box-sizing:border-box;font-size:16px";
  const head=dom("strong","与屿电同步");head.style.fontSize="21px";
  const note=dom("p",cfg?"已配对 · "+cfg.code.slice(-6)+"　云端版本 "+cfg.rev:"在屿电打开「世界书 · 从 Float 同步」，复制云端配对码。");
  pane.replaceChildren(head,note);
  if(!cfg)pane.append(input);
  const list=dom("div");list.style.cssText="max-height:31dvh;overflow:auto;margin:10px 0;padding:5px 9px;background:#fff;border:1px solid #dfece9;border-radius:14px";
  const boxes=rows.map(b=>{
   const {l,input}=check(b.name+" · "+b.entries.length+" 条",selected.has(b.id));input.value=b.id;input.dataset.row="1";list.append(l);return input
  });
  if(!boxes.length)list.textContent=loaded?"本机没有世界书，请从有存档的 Float 打开。":"正在读取书目…";
  const all=check("全选本机书目",boxes.length>0&&boxes.every(b=>b.checked));
  all.input.onchange=()=>boxes.forEach(b=>b.checked=all.input.checked);
  boxes.forEach(b=>b.onchange=()=>all.input.checked=boxes.every(x=>x.checked));
  const readers=check("同时发送绑定关系（角色姓名、全局与例外）",wasRead??!!cfg?.readers);
  readers.input.dataset.readers="1";
  const note2=dom("p","勾选预设会加密发送已绑定预设的正文、顺序、开关、标签、角色姓名与对应关系，包含关闭的条目。仅同步可对应的应用绑定。请先核对预设文字。双向开启后，回到 Float 会自动查收书名和已有条目修改。预设与绑定仅发往屿电，确认后生效。聊天、剧情、接口密钥各端独立。请勿分享配对码。");
  note2.style.cssText="font-size:14px;color:#466069";
  pane.append(all.l,list,readers.l,presets.l,auto.l,both.l,note2,status,btn(cfg?"保存选择并立即发送":"配对并发送所选内容",()=>{
   if(!boxes.some(b=>b.checked)&&both.input.checked){tell("仅发预设时请关闭世界书双向同步。");return}
   void publish({presets:presets.input.checked,code:cfg?.code||input.value.trim(),ids:boxes.filter(b=>b.checked).map(b=>b.value),auto:auto.input.checked,readers:readers.input.checked,twoWay:auto.input.checked&&both.input.checked,rev:cfg?.rev||0,last:cfg?.last||""},true)
  },true));
  if(cfg){
   if(conflictId&&paused)pane.append(btn("保留 Float 版本并重新发送",()=>{
    if(cfg&&conflictId&&window.confirm("放弃云端这一批回传，发送 Float 已保存的版本？屿电本机的改动会保留，需在屿电核对。"))void publish(cfg,true,conflictId)
   }));
   const more=dom("details");more.append(dom("summary","管理配对"),btn("仅停止本机发送",()=>void forget(false)),btn("停用并清空云端副本",()=>{
    if(window.confirm("停用这个配对码并清空云端副本？各设备本机的世界书都会保留。"))void forget(true)
   }));more.style.marginTop="12px";pane.append(more)
  }
  pane.append(btn("私人线路同步 · 单独授权",()=>{pane.close();location.hash="isline-api"}),btn("返回 Float",()=>pane.close()));status.textContent=info
 }
 function show(){
  if(!owned()||!ready||writing){waiting=true;return}
  waiting=false;resumeChip.remove();render();watch();
  if(!pane.open){document.body.append(pane);pane.showModal()}
 }
 function changed(){if(cfg?.readers||cfg?.presets)schedule()}
 function routeChanged(){if(location.hash===route)show()}
 function resume(){hold=false;if(!owned())return;if(cfg)watch();if(waiting)show();schedule()}
 function hide(){if(document.hidden){hold=true;clearTimeout(timer)}else if((cfg?.twoWay||cfg?.presets&&cfg.auto)&&localStorage.getItem("float.link.parked.v1")!=="1"){hold=false;schedule(400)}}
 function away(){generation++;hold=true;cfg=null;rows=[];loaded=false;sub?.unsubscribe();sub=undefined;clearTimeout(timer);pane.close();pane.replaceChildren();resumeChip.remove()}
 function parked(e:StorageEvent){if(e.key==="float.link.parked.v1"&&e.newValue==="1")away()}
 const poll=window.setInterval(()=>{if(waiting&&owned()&&ready)show();else if(cfg&&!sub&&owned())watch();else if((cfg?.twoWay||cfg?.presets&&cfg.auto)&&loaded&&!paused&&owned()&&!writing&&!pane.open&&Date.now()-lastPoll>60000)void publish(cfg,false)},2500);
 pane.onclose=()=>{pane.replaceChildren();if(location.hash===route)history.replaceState(history.state,"",location.pathname+location.search);if(!cfg){sub?.unsubscribe();sub=undefined;rows=[];loaded=false}schedule()};
 resumeChip.onclick=show;
 window.addEventListener("settings-presets-updated",changed);window.addEventListener("settings-bindings-updated",changed);window.addEventListener("characters-updated",changed);
 window.addEventListener("hashchange",routeChanged);document.addEventListener("visibilitychange",hide);
 document.addEventListener("float-owner-ready",resume);window.addEventListener("float-owner-away",away);window.addEventListener("storage",parked);
 const started=generation;
 void api.local(slot).then(v=>{if(alive&&started===generation)cfg=v}).catch(()=>{info="本机配对读取失败，请检查存储权限。"}).finally(()=>{
  if(!alive||started!==generation)return;ready=true;routeChanged();if(cfg&&owned())watch()
 });
 return ()=>{alive=false;away();clearInterval(poll);pane.remove();
  window.removeEventListener("settings-presets-updated",changed);window.removeEventListener("settings-bindings-updated",changed);window.removeEventListener("characters-updated",changed);
  window.removeEventListener("hashchange",routeChanged);document.removeEventListener("visibilitychange",hide);document.removeEventListener("float-owner-ready",resume);
  window.removeEventListener("float-owner-away",away);window.removeEventListener("storage",parked)}
}
