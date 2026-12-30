// Run against a local production build with Playwright, e.g. next start -H 127.0.0.1 -p 3123.
// A new context owns the mock account and database. Block APIs and external origins.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const base = 'http://127.0.0.1:'+Number(process.env.FLOAT_TEST_PORT||3123);
(async () => {
 const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'});
 const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'});
 const errors=[];
 page.on('pageerror',err=>{errors.push(err.message);console.log(err.message.slice(0,140))});
 page.setDefaultTimeout(15000);
 await page.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.origin===base&&url.pathname==='/api/auth/me')return route.fulfill({json:{ok:true,account:{id:'local-qa',username:'fixture',status:'active'}}});
   if(url.origin!==base||url.pathname.startsWith('/api/'))return route.abort();
   if(url.pathname==='/blank')return route.fulfill({body:'<html></html>',contentType:'text/html'});
   return route.continue();
 });
 try{
 await page.goto(base+'/blank');
 await page.evaluate(async()=>{
    const now=new Date().toISOString();
    localStorage.setItem('ai_phone_characters_v1',JSON.stringify([{id:'qa',name:'测试甲',avatar:'',persona:'',createdAt:now,updatedAt:now}]));
    localStorage.setItem('momo_update_welcome_2026_11_29_v1','acknowledged');
    localStorage.setItem('ai_phone_story_floating_phone_position_v1','{"x":1,"y":0}');
    await new Promise((resolve,reject)=>{
      const req=indexedDB.open('AiPhoneStoryDB',10);
      req.onerror=()=>reject(req.error);
      req.onupgradeneeded=()=>{
        for(const [store,keys] of [['sessions',['characterId','updatedAt']],['messages',['sessionId','createdAt']]]){
          const s=req.result.createObjectStore(store,{keyPath:'id'});
          keys.forEach(k=>s.createIndex(k,k));
        }
      };
      req.onsuccess=()=>{
        const db=req.result,tx=db.transaction('sessions','readwrite');
        tx.oncomplete=()=>{db.close();resolve()};
        tx.objectStore('sessions').put({id:'qa-story',characterId:'qa',ownerType:'single',ownerId:'qa',branchId:'main',branchName:'主线剧情',createdAt:now,updatedAt:now,participantIds:['qa'],settings:{floatingPhoneEnabled:true}});
      };
    });
 });
 await page.goto(base);
 const el=s=>page.locator(s),btn=name=>page.getByRole('button',{name,exact:true});
 await el('.splash-enter-button').tap({timeout:30000});
 await el('.phone-workspace').waitFor();
 await page.waitForTimeout(600);
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('open-app',{detail:{appId:'story'}})));
 await el('.story-floating-phone-ball').waitFor();
 if(await btn('我知道了').isVisible())await btn('我知道了').tap();
 const ball=el('.story-floating-phone-ball');
 const frame=el('.story-phone-window-frame'),reader=el('.story-composer textarea');
 const cdp=await page.context().newCDPSession(page);
 const drag=async(node,dx,dy)=>{
   const r=await node.boundingBox();
   const points=t=>[{x:r.x+r.width/2+t*dx,y:r.y+r.height/2+t*dy}];
   const send=(type,touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
   await send('touchStart',points(0));
   for(let i=1;i<=6;i++)await send('touchMove',points(i/6));
   await send('touchEnd',[]);
   await page.waitForTimeout(80);
 };
 const corner=await ball.boundingBox();
 assert.ok(corner.x>300&&corner.y<80);
 await ball.tap();
 await btn('关闭悬浮小手机').tap();
 await drag(ball,-130,150);
 assert.ok((await ball.boundingBox()).x<corner.x-100);
 assert.equal(await frame.count(),0);
 await ball.tap();
 const rect=await frame.boundingBox();
 await drag(btn('移动小手机窗口'),-22,52);
 assert.ok((await frame.boundingBox()).y>rect.y+30);
 await drag(btn('拖动缩放小手机'),-68,-98);
 assert.ok((await frame.boundingBox()).height<rect.height-75);
 await btn('小窗桌面').tap();
 const apps=el('.story-phone-desktop');
 assert.ok(await apps.locator('button').count()>=21);
 await apps.getByText('收藏',{exact:true}).tap();
 const surface=el('.story-phone-surface');
 await surface.getByText(/收藏/).first().waitFor();
 await btn('小窗桌面').tap();
 await apps.getByText('日历',{exact:true}).tap();
 await btn('上下分屏').tap();
 await surface.getByText('今天',{exact:true}).first().waitFor();
 const lower=await frame.boundingBox();
 await drag(btn('拖动调整分屏'),0,-46);
 const larger=await frame.boundingBox();
 assert.ok(larger.height>lower.height+30);
 const field=await reader.boundingBox();

 assert.ok(field.y+field.height<=larger.y+1);
 await reader.tap();
 await reader.fill('测试草稿');
 await btn('收起小手机').tap();
 assert.ok(!await frame.isVisible());
 await ball.tap();
 assert.equal(await reader.inputValue(),'测试草稿');
 await page.waitForTimeout(260);
 assert.ok((await surface.innerText()).length>8);
 assert.equal(await frame.getAttribute('data-split'),'true');
 await btn('关闭悬浮小手机').tap();
 await ball.tap();
 await btn('改为浮窗').waitFor();
 assert.ok(Math.abs((await frame.boundingBox()).height-larger.height)<2);
 await page.setViewportSize({width:740,height:360});
 await page.waitForTimeout(400);
 const rotated=await frame.boundingBox();
 assert.ok(rotated.x>=0&&rotated.y>=0&&rotated.y+rotated.height<=361);
 await page.setViewportSize({width:390,height:844});
 await btn('改为浮窗').tap();
 await btn('调节小窗大小').tap();
 await btn('恢复默认').tap();
 await btn('完成').tap();
 await btn('小窗桌面').tap();
 await apps.getByText('聊天',{exact:true}).tap();
 await surface.locator('.chat-app').waitFor();
 assert.equal(await surface.getByRole('alert').count(),0);
 console.log('PASS real shell touch, drag, resize, module switch, split, minimize, rotate, restore');
 assert.deepEqual(errors,[]);
 }finally{
 await browser.close()
 }
})().catch(e=>{console.error(e);process.exitCode=1});
