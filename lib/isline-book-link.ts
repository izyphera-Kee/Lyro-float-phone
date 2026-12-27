"use client";
import { mountRoutes108 } from "./isline-routes.mjs";
import { shelf96 } from "./isline-shelf";
import { kvGet,kvUpdatePersistedEntries,isKvHydrated } from "./kv-db";
import {selectedReaders101} from "./isline-readers";
import { mountBookCloud } from "./isline-cloud";
import { useAccount } from "./account-context";
import { useEffect } from "react";
import { watchCommittedBooks } from "./settings-db";
import type { WorldBookConfig } from "./settings-types";

const protocol = "isline-books/1";
export function allowedBookPeer(origin:string) {
  try {
    const u = new URL(origin);
    return origin === u.origin && (
      (u.protocol === "https:" && !u.port && u.hostname.endsWith(".chatgpt.site")) ||
      ["http://127.0.0.1:48726","http://127.0.0.1:48727"].includes(origin)
    );
  } catch { return false; }
}

// Keep this list explicit. Never copy a full settings object or a raw record.
export function transferableBooks(rows:WorldBookConfig[], ids:Set<string>){
  return rows.filter(b=>ids.has(b.id)).map(({id,name,entries,updatedAt})=>({
    id,name,updatedAt,
    entries:entries.map(({uid,comment,key,content,constant,disable,use_regex,depth,position,role,probability,useProbability,insertion_order})=>
      ({uid,comment,key,content,constant,disable,use_regex,depth,position,role,probability,useProbability,insertion_order}))
  }));
}
export function IslineBookLink(){
  const owner=useAccount().account.id;
  useEffect(()=>mountRoutes108(owner,shelf96,kvGet,kvUpdatePersistedEntries,isKvHydrated),[owner]);
  useEffect(()=>mountBookCloud(transferableBooks,owner),[owner]);
  useEffect(()=>{
    const key=location.hash.match(/^#isline-books-([0-9a-f]{32})$/)?.[1];
    const peer=window.opener as Window|null;
    if(!key||!peer||window!==window.top)return;
    let shareReaders=false,to="",alive=true,ready=false,serial=0,mode="ask",holding=false;
    let sub:ReturnType<typeof watchCommittedBooks>|undefined;
    let rows:WorldBookConfig[]=[],chosen=new Set<string>(),signature="",queued=false;
    let timer=0;
    const el=<K extends keyof HTMLElementTagNameMap>(type:K,text="")=>{
      const node=document.createElement(type);node.textContent=text;return node;
    };
    const pane=el("dialog"),chip=el("button","书 · 已连接");
    pane.style.cssText="position:fixed;inset:0;margin:auto;border:none;border-radius:22px;box-shadow:0 15px 64px #20283935;width:min(90vw,390px);max-height:84dvh;overflow:auto;padding:22px;background:#fffcf5;color:#19384a;font:15px/1.6 system-ui;box-sizing:border-box";
    chip.style.cssText="position:fixed;z-index:2147483000;bottom:calc(14px + env(safe-area-inset-bottom));right:12px;border-radius:22px;padding:8px 12px;font:13px system-ui;color:white;background:#225e65;box-shadow:0 3px 12px #24374a33";
    function owned(){
      try{return alive&&!document.hidden&&!holding&&!document.querySelector("[data-progress-check]")&&localStorage.getItem("float.link.parked.v1")!=="1"}
      catch{return false}
    }
    function send(op:string,data:object={}){
      if(alive&&to&&!peer!.closed)peer!.postMessage({protocol,key,op,...data},to)
    }
    function end(){
      if(!alive)return;
      send("end");alive=false;window.clearInterval(timer);sub?.unsubscribe();pane.remove();chip.remove();
      window.removeEventListener("settings-bindings-updated",changed);window.removeEventListener("characters-updated",changed);
      window.removeEventListener("message",receive);window.removeEventListener("pagehide",end);
      window.removeEventListener("float-owner-away",end);window.removeEventListener("storage",parked);
      document.removeEventListener("visibilitychange",pause);document.removeEventListener("float-owner-ready",resume);
      rows=[];chosen.clear();signature="";
    }
    function changed(){if(ready&&shareReaders&&mode!=="manual")publish(false)}
    function parked(e:StorageEvent){if(e.key==="float.link.parked.v1"&&e.newValue==="1")end()}
    function pause(){if(document.hidden)holding=true}
    function resume(){holding=false;if(!ready&&to)invite();else if(queued)publish(false)}
    function publish(force:boolean){
      if(!ready||!alive||!chosen.size)return;
      if(!owned()){queued=true;return}
      queued=false;
      const books=transferableBooks(rows,chosen);
      const readers=selectedReaders101(books,shareReaders);
      const text=JSON.stringify({books,readers});
      if(text===signature&&!force)return;
      if(text.length>24000000||new Blob([text]).size>24000000){send("large");chip.textContent="书 · 请分批";return}
      signature=text;
      send("books",{books,readers,missing:chosen.size-books.length,serial:++serial});
      chip.textContent="书 · 已发送 "+books.length+" 本";
    }
    function button(text:string,act:()=>void,primary=false){
      const b=el("button",text);b.type="button";b.style.cssText="display:block;padding:11px 14px;margin:9px 0 0;width:100%;border-radius:12px;font:600 15px system-ui;background:"+(primary?"#205965;color:white":"#e8efeb;color:#194550");
      b.onclick=act;return b
    }
    function invite(){
      if(!owned()||sub||!to)return;
      const address=el("b",to),choices=el("div","正在读取书目…"),note=el("p","请核对上面的网址和屿电显示的配对标记。仅向该页面发送你选中的书，直到断开。");
      address.style.overflowWrap="anywhere";
      const readers=el("input");readers.type="checkbox";
      const readerRow=el("label"," 同时发送绑定关系（角色姓名、全局与例外）");readerRow.prepend(readers);readerRow.style.display="block";
      const all=el("input");all.type="checkbox";
      const allRow=el("label"," 全选本次书目");allRow.prepend(all);
      let boxes:HTMLInputElement[]=[];
      all.onchange=()=>boxes.forEach(c=>c.checked=all.checked);
      const allow=button("允许本次连接",()=>{
        if(!owned()||!alive||ready)return;
        chosen=new Set(boxes.filter(c=>c.checked).map(c=>c.value));
        if(!chosen.size){note.textContent="先选一本需要同步的书。";return}
        shareReaders=readers.checked;ready=true;pane.close();document.body.append(chip);
        send("paired");publish(true);
      },true);
      pane.replaceChildren(el("strong","与屿电连接　"+key!.slice(0,6).toUpperCase()),el("br"),address,note,readerRow,allRow,choices,allow,button("取消",end));
      document.body.append(pane);pane.oncancel=end;pane.showModal();
      sub=watchCommittedBooks(list=>{
        if(!alive)return;
        rows=list;
        if(ready){if(mode!=="manual")publish(false);return}
        const selected=new Set(boxes.filter(c=>c.checked).map(c=>c.value));
        choices.replaceChildren();all.checked=false;
        if(!rows.length)choices.textContent="本机没有可用世界书，请在有存档的浏览器打开。";
        boxes=rows.map(book=>{
          const c=el("input");c.type="checkbox";c.value=book.id;c.checked=selected.has(book.id);
          const label=el("label"," "+book.name+" · "+book.entries.length+" 条");label.prepend(c);label.style.cssText="display:block;padding:9px 0;overflow-wrap:anywhere";choices.append(label);return c
        });
      },()=>{send("readError");end()});
    }
    chip.onclick=()=>{
      pane.replaceChildren(el("strong","正在连接屿电"),el("p",to),el("p","已选 "+chosen.size+" 本。"+(shareReaders?"同时发送绑定关系。":"")+"关闭或刷新后需重新连接。"),
        button("现在发送",()=>{pane.close();publish(true)},true),button("断开连接",end),button("返回",()=>pane.close()));
      pane.oncancel=()=>{};pane.showModal()
    };
    function receive(e:MessageEvent){
      const x=e.data;
      if(!alive||e.source!==peer||x?.protocol!==protocol||x.key!==key||!allowedBookPeer(e.origin))return;
      if(!to&&x.op==="hello")to=e.origin;
      if(to!==e.origin)return;
      if(x.op==="end"){end();return}
      if(["manual","ask","auto"].includes(x.mode))mode=x.mode;
      if(x.op==="hello"){send(ready?"paired":"pending");invite()}
      if(x.op==="pull"&&ready){if(!owned())send("foreground");publish(true)}
      if(x.op==="mode"&&ready&&mode!=="manual")publish(true)
    }
    window.addEventListener("settings-bindings-updated",changed);window.addEventListener("characters-updated",changed);
    window.addEventListener("message",receive);window.addEventListener("pagehide",end);
    window.addEventListener("float-owner-away",end);window.addEventListener("storage",parked);
    document.addEventListener("visibilitychange",pause);document.addEventListener("float-owner-ready",resume);
    timer=window.setInterval(()=>{if(peer.closed)end();else if(to&&!ready&&!sub)invite()},1500);
    // Empty wake-up only. The handshake, identifiers and content always use an exact origin.
    peer.postMessage({protocol,op:"knock"},"*");
    return end;
  },[]);
  return null;
}
