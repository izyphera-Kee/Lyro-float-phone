"use client";
import {shelf96} from "./isline-shelf";
import {watchCommittedBooks} from "./settings-db";
import type {WorldBookConfig} from "./settings-types";

type Sender={code:string,ids:string[],auto:boolean,rev:number,last:string};
export function mountBookCloud(transfer:(rows:WorldBookConfig[],chosen:Set<string>)=>unknown[],owner:string){
 if(!owner||window!==window.top||location.origin!=="https://lyro-float-phone.netlify.app")return;
 const api=shelf96(),slot="sender:"+owner,route="#isline-cloud";
 let cfg:Sender|null=null,rows:WorldBookConfig[]=[],loaded=false,alive=true,ready=false,hold=false,paused=false;
 let sub:ReturnType<typeof watchCommittedBooks>|undefined;
 let timer=0,writing=false,queued=false,waiting=false,info="",generation=0;
 const dom=<K extends keyof HTMLElementTagNameMap>(k:K,text="")=>{const el=document.createElement(k);el.textContent=text;return el};
 const pane=dom("dialog"),status=dom("p"),resumeChip=dom("button","世界书 · 检查发送");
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
 async function publish(choice:Sender,manual:boolean){
  if(!owned()||!loaded||!choice.ids.length||choice.ids.length>500){tell("请勾选 1 至 500 本世界书。");return}
  if(writing){queued=true;return}
  const tick=generation,prior=cfg;
  writing=true;
  try{
   if(manual)tell("核对配对并加密…");
   const list=transfer(rows,new Set(choice.ids));
   if(!list.length)throw Error("missing");
   const text=JSON.stringify({books:list,missing:choice.ids.length-list.length});
   const last=await api.hash(text);
   if(!manual&&last===choice.last)return;
   const current:Sender|null=await api.local(slot);
   if(!owned()||generation!==tick)return;
   if((prior?.code||"")!==(current?.code||"")||prior?.rev!==current?.rev){paused=true;throw Error("409")}
   const head=await api.call(choice.code,"check");
   if(head.rev!==choice.rev){paused=true;throw Error("409")}
   const box=await api.seal(choice.code,choice.rev+1,text);
   if(!owned()||generation!==tick)return;
   const result=await api.call(choice.code,"put",{rev:choice.rev,box});
   if(result.rev!==choice.rev+1)throw Error("bad");
   const saved={...choice,rev:result.rev,last};
   if(!alive||generation!==tick)return;
   cfg=saved;paused=false;
   await api.local(slot,saved);
   if(!alive||generation!==tick)return;
   tell("已加密发送 "+list.length+" 本 · 第 "+result.rev+" 次。现在可以去屿电取回。"+(list.length!==choice.ids.length?" 有书缺失，屿电会保留原书。":""));
   if(pane.open)render()
  }catch(e){
   if(!alive||generation!==tick)return;
   const reason=e instanceof Error?e.message:"";
   if(["409","410","missing","413","local"].includes(reason))paused=true;
   tell(reason==="missing"?"未找到勾选的书，云端原副本已保留。":api.error(e),true);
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
   await api.local(slot,null);cfg=null;paused=false;
   tell(all?"已停用配对并清空云端副本。":"已停止此设备发送。云端副本仍保留。");
   render()
  }catch(e){tell(api.error(e))}finally{writing=false;pane.querySelectorAll("button").forEach(b=>b.disabled=false)}
 }
 function render(keep=false){
  if(!owned())return;
  const typed=keep?pane.querySelector<HTMLInputElement>("[data-code]")?.value:"";
  const selected=new Set(keep&&pane.querySelector("[data-row]")?Array.from(pane.querySelectorAll<HTMLInputElement>("[data-row]:checked")).map(b=>b.value):cfg?.ids||[]);
  const auto=check("保存世界书后自动发送",keep?(pane.querySelector<HTMLInputElement>("[data-auto]")?.checked??cfg?.auto??true):cfg?.auto??true);
  auto.input.dataset.auto="1";
  const input=dom("input");input.type="password";input.dataset.code="1";input.placeholder="粘贴屿电的 ISB1 配对码";input.value=typed||"";input.autocomplete="off";input.setAttribute("aria-label","配对码");
  input.style.cssText="padding:12px;border:1px solid #9bbec2;background:white;color:#153b45;width:100%;border-radius:12px;box-sizing:border-box;font-size:16px";
  const head=dom("strong","寄往屿电的世界书");head.style.fontSize="21px";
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
  const note2=dom("p","只把勾选的书加密寄存到 Float 的 Netlify 云端，新副本会替换旧副本。本机记住配对。请勿把配对码发给别人。");
  note2.style.cssText="font-size:14px;color:#466069";
  pane.append(all.l,list,auto.l,note2,status,btn(cfg?"保存选择并立即发送":"配对并发送所选书目",()=>{
   void publish({code:cfg?.code||input.value.trim(),ids:boxes.filter(b=>b.checked).map(b=>b.value),auto:auto.input.checked,rev:cfg?.rev||0,last:cfg?.last||""},true)
  },true));
  if(cfg){
   const more=dom("details");more.append(dom("summary","管理配对"),btn("仅停止本机发送",()=>void forget(false)),btn("停用并清空云端副本",()=>{
    if(window.confirm("停用这个配对码并清空云端副本？各设备本机的世界书都会保留。"))void forget(true)
   }));more.style.marginTop="12px";pane.append(more)
  }
  pane.append(btn("返回 Float",()=>pane.close()));status.textContent=info
 }
 function show(){
  if(!owned()||!ready||writing){waiting=true;return}
  waiting=false;resumeChip.remove();render();watch();
  if(!pane.open){document.body.append(pane);pane.showModal()}
 }
 function routeChanged(){if(location.hash===route)show()}
 function resume(){hold=false;if(!owned())return;if(cfg)watch();if(waiting)show();schedule()}
 function hide(){if(document.hidden){hold=true;clearTimeout(timer)}}
 function away(){generation++;hold=true;cfg=null;rows=[];loaded=false;sub?.unsubscribe();sub=undefined;clearTimeout(timer);pane.close();pane.replaceChildren();resumeChip.remove()}
 function parked(e:StorageEvent){if(e.key==="float.link.parked.v1"&&e.newValue==="1")away()}
 const poll=window.setInterval(()=>{if(waiting&&owned()&&ready)show();else if(cfg&&!sub&&owned())watch()},2500);
 pane.onclose=()=>{pane.replaceChildren();if(location.hash===route)history.replaceState(history.state,"",location.pathname+location.search);if(!cfg){sub?.unsubscribe();sub=undefined;rows=[];loaded=false}schedule()};
 resumeChip.onclick=show;
 window.addEventListener("hashchange",routeChanged);document.addEventListener("visibilitychange",hide);
 document.addEventListener("float-owner-ready",resume);window.addEventListener("float-owner-away",away);window.addEventListener("storage",parked);
 const started=generation;
 void api.local(slot).then(v=>{if(alive&&started===generation)cfg=v}).catch(()=>{info="本机配对读取失败，请检查存储权限。"}).finally(()=>{
  if(!alive||started!==generation)return;ready=true;routeChanged();if(cfg&&owned())watch()
 });
 return ()=>{alive=false;away();clearInterval(poll);pane.remove();
  window.removeEventListener("hashchange",routeChanged);document.removeEventListener("visibilitychange",hide);document.removeEventListener("float-owner-ready",resume);
  window.removeEventListener("float-owner-away",away);window.removeEventListener("storage",parked)}
}
