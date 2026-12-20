"use client";
import { useEffect, useRef, useState } from "react";
import { isChatHandoffBusy } from "./chat/chat-room";
import { isStoryHandoffBusy } from "./story/story-app-base";
import { isFollowUpHandoffBusy } from "@/lib/follow-up-service";
import { kvGet, kvKeysWithPrefix } from "@/lib/kv-db";

function enabled() {
  try { return localStorage.getItem("float.link.auto.v2") === "1" && localStorage.getItem("float.link.parked.v1") !== "1"; }
  catch { return false; }
}
function clearToLeave() {
  if (!enabled() || !navigator.onLine || document.hidden ||
      !document.querySelector('.phone-shell[data-active-app=""]') ||
      document.activeElement?.matches('input,textarea,select,[contenteditable],iframe') ||
      document.querySelector('[role="dialog"],[data-ui="modal"],.incoming-call-bar,[data-state="generating"]') ||
      [...document.querySelectorAll("audio,video")].some(m => !(m as HTMLMediaElement).paused)) return false;
  return !isChatHandoffBusy() && !isStoryHandoffBusy() && !isFollowUpHandoffBusy() && !kvKeysWithPrefix("chat-generating:").some(key => {
    try { return Date.now() - Number(JSON.parse(kvGet(key) || "{}").startedAt) < 300000; }
    catch { return false; }
  });
}

// This component never opens a database or sends traffic. Scanning happens only after leaving Float.
export function FloatAuto({app, eligible, blocked}: {app: string | null; eligible: boolean; blocked: boolean}) {
  const armed = useRef(false);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!navigator.locks || !enabled()) return;
    let resolve!: () => void;
    const live = new Promise<void>(r => { resolve = r; });
    void navigator.locks.request("float-live-v2", { mode:"shared" }, () => live).catch(()=>{});
    return () => resolve();
  }, []);
  useEffect(() => {
    setSeconds(0);
    if (app) {
      if (eligible && enabled()) armed.current = true;
      return;
    }
    if (blocked || !armed.current || !enabled() || !navigator.locks) return;
    let gone = false, checking = false, left = 15;
    const reset = (event?: Event) => { if ((event?.target as HTMLElement)?.closest?.("[data-cancel-handoff]")) return; left = 15; setSeconds(0); };
    const events = ["pointerdown","keydown","input","focusin","visibilitychange","wheel"];
    events.forEach(e => document.addEventListener(e,reset,true));
    const timer = window.setInterval(() => {
      if (gone || checking || !armed.current) return;
      if (!clearToLeave()) { reset(); return; }
      if (--left > 0) { if (left <= 7) setSeconds(left); return; }
      checking = true;
      void navigator.locks.request("ai-phone-cloud-backup-v1", {ifAvailable:true}, async lock => {
        if (!lock || gone) return;
        const live = (await navigator.locks.query?.())?.held?.filter(l => l.name === "float-live-v2");
        if (gone || !armed.current || (live && live.length !== 1) || left !== 0 || !clearToLeave()) return;
        sessionStorage.setItem("float.link.leave.v2", String(Date.now()));
        armed.current = false;
        location.replace("/float-link.html");
      }).catch(()=>{}).finally(()=>{ checking = false; if (!gone) reset(); });
    },1000);
    return () => { gone = true; clearInterval(timer); events.forEach(e => document.removeEventListener(e,reset,true)); };
  }, [app,eligible,blocked]);
  if (!seconds || app || blocked) return null;
  return <button type="button" data-cancel-handoff="1" style={{position:"fixed",top:"calc(env(safe-area-inset-top) + 36px)",left:"50%",transform:"translateX(-50%)",zIndex:9999,background:"#285459",color:"white",border:0,padding:"12px 20px",borderRadius:25,fontSize:15,whiteSpace:"nowrap"}}
    onPointerDown={e=>{armed.current=false;setSeconds(0);e.preventDefault();}}
    onClick={()=>{armed.current=false;setSeconds(0);}}>将自动交给另一台 · {seconds} 秒　取消</button>;
}
