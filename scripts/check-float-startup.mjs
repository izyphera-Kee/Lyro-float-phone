import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
const source=readFileSync(new URL("../public/sw.js",import.meta.url),"utf8");
const origin="https://example.test", handlers={}, values=new Map();
const self={location:{origin},addEventListener:(k,f)=>handlers[k]=f};
let queue=[], count=0, deny=false;
const caches={open:async name=>{
  if(deny)throw Error("unavailable");
  const key=r=>name+":"+(r.url||r);
  return {
    match:async r=>values.get(key(r))?.clone(),
    put:async(r,s)=>values.set(key(r),s)
  };
}};
const fetch=async()=>{
  count++;
  const value=queue.shift();
  if(value===0)throw TypeError("offline");
  assert.ok(value);
  return value;
};
runInNewContext(source,{self,caches,fetch,Response,URL,setTimeout:fn=>fn()});
function run(path,results,mode="navigate",method="GET",destination="document") {
  count=0; queue=results;
  let promise;
  handlers.fetch({request:{url:new URL(path,origin).href,mode,method,destination,signal:new AbortController().signal},respondWith:p=>promise=p});
  return promise;
}
const fail=(status=500)=>new Response("error",{status});
const page=text=>new Response(text,{headers:{"content-type":"text/html; charset=UTF-8"}});
const script=()=>new Response("script",{headers:{"content-type":"text/javascript"}});
const empty=await run("/",[fail(),fail()]);
assert.equal(empty.status,503);
assert.match(await empty.text(),/页面暂时没能打开/);
assert.equal(count,2);
assert.equal(values.size,0);
assert.equal(await (await run("/",[fail(),page("home")])).text(),"home");
assert.equal(count,2);
for(const status of [500,502,503,504]){
  assert.equal(await (await run("/",[fail(status),fail(status)])).text(),"home");
  assert.equal(count,2);
}
assert.equal(await (await run("/",[0,0])).text(),"home");
assert.equal(await (await run("/?review=local",[fail(),0])).text(),"home");
for(const status of [401,403,404,429]){
  assert.equal((await run("/",[fail(status)])).status,status);
  assert.equal(count,1);
}
assert.equal((await run("/float-link.html",[fail(),fail()])).status,503);
await run("/float-link.html",[page("handoff")]);
assert.equal(await (await run("/float-link.html",[fail(),fail()])).text(),"handoff");
assert.equal((await run("/float-link.html?code=test",[fail(),fail()])).status,503);
assert.equal(run("/.netlify/functions/float-link",[],"cors","POST"),undefined);
assert.equal(run("/",[],"navigate","POST"),undefined);
for(const path of ["/api/auth/me","/auth","/shortcut-run/test","https://other.invalid/","/.netlify/functions/float-link"]){
  assert.equal(run(path,[]),undefined);
  assert.equal(run(path,[],"cors","GET","script"),undefined);
}
for(const path of ["/_next/static/chunks/app/page-demo.js","/float-idle.mjs?v=41"]){
  assert.equal(await (await run(path,[fail(),script()],"cors","GET","script")).text(),"script");
  assert.equal(count,2);
  assert.equal(await (await run(path,[],"cors","GET","script")).text(),"script");
  assert.equal(count,0);
}
deny=true;
assert.equal(await (await run("/",[page("fresh")])).text(),"fresh");
assert.equal(await (await run("/_next/static/fresh.js",[script()],"cors","GET","script")).text(),"script");
assert.equal((await run("/",[fail(),fail()])).status,503);
console.log("PASS startup retries, offline, cached home and handoff separation, unavailable cache, script retries, no POST or API interception");
