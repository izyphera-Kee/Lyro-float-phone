const CACHE_VERSION = "ai-phone-pwa-v13";
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;

// Reuse v13. An upgrade during a partial outage must not evict working files.
const HOME = new URL("/", self.location.origin).href;
const RECOVERY = "/float-recovery.html";
const isLink = p => /^\/float-link(?:\.html)?\/?$/.test(p);
const isRecovery = p => /^\/float-recovery(?:\.html)?\/?$/.test(p);
const isShell = p => p === "/" || isLink(p) || isRecovery(p);
const html = r => r && r.status === 200 && /^text\/html\b/i.test(r.headers.get("content-type") || "");
const retryable = r => r && [500, 502, 503, 504].includes(r.status) && !r.headers.has("retry-after");

async function lookup(store, key) {
  try { return await (await caches.open(store)).match(key); } catch { return undefined; }
}
async function keep(store, key, response) {
  try { await (await caches.open(store)).put(key, response.clone()); } catch { /* storage optional */ }
}

self.addEventListener("install", event => {
  // Do not require every icon and the homepage to be available at install time.
  event.waitUntil(self.skipWaiting());
});

async function warm(path) {
  const url = new URL(path, HOME).href;
  if (await lookup(STATIC_CACHE, url)) return;
  const r = await fetch(url, {cache:"no-cache", signal:AbortSignal.timeout(8000)});
  if (r.status === 200 && (isShell(path) ? html(r) : !html(r))) await keep(STATIC_CACHE, url, r);
}

self.addEventListener("activate", event => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener("message", event => {
  if (event.data === "float-startup-ping") event.ports[0]?.postMessage("float-startup-1");
  if (event.data === "float-warm-shell") {
    event.waitUntil(Promise.allSettled(["/", RECOVERY, "/manifest.json", "/icon-192.png", "/icon-512.png"].map(warm)));
  }
});

function isCacheableRequest(request) {
  if (request.method !== "GET") return false;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith("/api/")) return false;
  if (url.pathname.startsWith("/_next/static/")) return true;
  return ["font", "image", "script", "style", "worker"].includes(request.destination);
}

// Only GETs for the application shell or its static resources enter here.
// A network exception and an HTTP 500 follow the same bounded recovery path.
async function loadResource(request) {
  let first;
  try {
    first = await fetch(request);
    if (!retryable(first)) return first;
  } catch (error) {
    if (request.signal.aborted || self.navigator?.onLine === false) throw error;
  }
  await new Promise(resolve => setTimeout(resolve, 450));
  if (request.signal.aborted) throw new Error("cancelled");
  try { return await fetch(request, {cache:"reload"}); }
  catch (error) { if (first) return first; throw error; }
}

async function networkFirst(request) {
  const url = new URL(request.url);
  let response;
  try { response = await loadResource(request); }
  catch (e) { if (request.signal.aborted) throw e; }
  if (response && response.status < 500) {
    if (html(response) && !url.search && !response.redirected) {
      await keep(RUNTIME_CACHE, request, response);
      if (url.pathname === "/") await keep(STATIC_CACHE, HOME, response);
    }
    return response;
  }
  // Keep the URL, origin and normal phone-ownership check. Do not substitute
  // a home page for the handoff page, or cache a pairing link or API response.
  if (!url.search || (url.pathname === "/" && url.search === "?review=local")) {
    const key = url.pathname === "/" ? HOME : request;
    const prior = await lookup(RUNTIME_CACHE, key);
    if (html(prior)) return prior;
    const saved = await lookup(STATIC_CACHE, key);
    if (html(saved)) return saved;
  }
  return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>Float · 暂时无法加载</title>
    <body style="margin:12vh auto;padding:22px;max-width:430px;background:#f6faf8;color:#213e3b;font:16px/1.7 system-ui">
    <h2>页面暂时没能打开</h2><p>服务器暂时没有响应或网络中断。请保留原来的应用和网站数据，稍后再试。</p>
    <p>如果正在换机，先在原机核对进度。</p>
    <a style="display:inline-block;padding:12px 25px;border-radius:16px;background:#15665f;color:white;text-decoration:none"
      href="${isLink(url.pathname) ? "/float-link.html" : "/"}">重新打开</a></body></html>`,
    {status:503, headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}});
}

async function cacheFirst(request) {
  const cached = await lookup(RUNTIME_CACHE, request);
  if (cached) return cached;
  const path = new URL(request.url).pathname;
  const critical = path.startsWith("/_next/static/") || /^\/float-[a-z-]+\.mjs$/.test(path);
  const response = critical ? await loadResource(request) : await fetch(request);
  if (response.status === 200 && !(critical && html(response))) {
    const copy = response.clone();
    caches.open(RUNTIME_CACHE).then(cache=>cache.put(request, copy)).catch(()=>{});
  }
  return response;
}

// 离线推送：App 被杀后由系统唤起 SW 弹通知。payload 由服务端 JSON 编码。
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (error) {
    data = { body: event.data ? event.data.text() : "" };
  }
  const declarative = data.web_push === 8030 && data.notification && typeof data.notification === "object"
    ? data.notification
    : null;
  const notificationData = declarative && declarative.data && typeof declarative.data === "object"
    ? declarative.data
    : data;
  const title = (declarative && declarative.title) || data.title || "小手机";
  event.waitUntil((async () => {
    if (notificationData.type === "chat_outbox") {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const visible = windows.filter((client) => client.visibilityState === "visible");
      if (visible.length > 0) {
        visible.forEach((client) => client.postMessage({ type: "push_outbox_ready" }));
        return;
      }
    }
    // 来电推送：页面可见时直接进页面振铃（来电横幅），不弹系统通知
    if (notificationData.type === "incoming_call") {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const visible = windows.filter((client) => client.visibilityState === "visible");
      if (visible.length > 0) {
        visible.forEach((client) => client.postMessage({
          type: "incoming_call_push",
          sessionId: notificationData.sessionId || "",
          callTs: notificationData.callTs || 0,
        }));
        visible.forEach((client) => client.postMessage({ type: "push_outbox_ready" }));
        return;
      }
    }
    await self.registration.showNotification(title, {
      body: (declarative && declarative.body) || data.body || "",
      icon: (declarative && declarative.icon) || data.icon || "/icon-192.png",
      badge: (declarative && declarative.badge) || "/icon-192.png",
      tag: (declarative && declarative.tag) || data.tag || `push-${Date.now()}`,
      data: {
        url: (declarative && declarative.navigate) || notificationData.url || "/",
        type: notificationData.type || "",
        commandId: notificationData.commandId || "",
        sessionId: notificationData.sessionId || "",
        callTs: notificationData.callTs || 0,
      },
    });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const notificationData = event.notification.data || {};
  const targetUrl = notificationData.url || "/";
  if (notificationData.type === "shortcut_command") {
    // iOS silently ignores custom URL schemes passed to clients.openWindow().
    event.waitUntil((async () => {
      const absoluteUrl = new URL(targetUrl, self.location.origin).href;
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      // 有活窗口：不导航（navigate 会杀掉 SPA，回来一片空白、进行中的生成全断）。
      // 交给页面自己 location 到 /shortcut-run——302 到 shortcuts:// 属于外部 App
      // 启动，WebKit 不会卸载当前页面，聊天界面与本地生成原地保留。
      for (const client of windows) {
        if ("focus" in client) {
          client.postMessage({ type: "run_shortcut", url: absoluteUrl });
          return client.focus();
        }
      }
      // App 已被杀：没有页面可保，开新窗口走 /shortcut-run 跳转
      return self.clients.openWindow(absoluteUrl);
    })());
    return;
  }
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          if (notificationData.type === "chat_outbox") {
            client.postMessage({ type: "push_outbox_ready" });
          }
          if (notificationData.type === "incoming_call") {
            // 有活窗口：不导航（会杀掉 SPA），交给页面弹来电横幅 + 合并 outbox
            client.postMessage({
              type: "incoming_call_push",
              sessionId: notificationData.sessionId || "",
              callTs: notificationData.callTs || 0,
            });
            client.postMessage({ type: "push_outbox_ready" });
          }
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    if (isShell(url.pathname)) event.respondWith(networkFirst(request));
    return;
  }
  if (/^\/(?:\.netlify|api|auth|verify|shortcut-run)(?:\/|$)/.test(url.pathname)) return;
  if (isCacheableRequest(request)) event.respondWith(cacheFirst(request));
});
