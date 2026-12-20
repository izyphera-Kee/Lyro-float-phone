"use client";

import { useEffect, useState } from "react";
import { FloatReview } from "./float-review";
import { MainApp } from "@/components/main-app";

export default function HomePage() {
  const [review,setReview] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const check = () => {
      try {
        if (localStorage.getItem("float.link.parked.v1") === "1") {
          if (location.pathname === "/" && new URLSearchParams(location.search).get("review")==="local") {
            setReview(true);
            return;
          }
          if (!location.pathname.startsWith("/float-link")) window.location.replace("/float-link.html");
          else setFallback(true);
          return;
        }
      } catch { /* Original local mode remains available. */ }
      setReady(true);
    };
    check();
    window.addEventListener("pageshow", check);
    return () => window.removeEventListener("pageshow", check);
  }, []);
  if (review) return <FloatReview />;
  if (fallback) return <main style={{padding:"15vh 24px"}}>
    <p>接续页面暂时打不开。请联网后重试，或先关闭另一台 Float 再单独继续。</p>
    <button onClick={() => location.reload()}>重新加载</button>
    <button onClick={() => {localStorage.removeItem("float.link.parked.v1");location.replace("/");}}>单独使用本机</button>
  </main>;
  return ready ? <MainApp /> : null;
}
