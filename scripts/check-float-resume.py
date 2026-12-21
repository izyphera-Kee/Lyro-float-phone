"""Optional mobile UI smoke test. Requires Python Playwright with Chromium,
the project dependencies and a local esbuild binary. Set CHROMIUM or ESBUILD
to override their paths. All storage and responses are simulated in a new context.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright
import subprocess
import os
from tempfile import TemporaryDirectory
os.chdir(Path(__file__).resolve().parent.parent)
s = Path('app/page.tsx').read_text(encoding='utf-8').replace('import { FloatReview } from "./float-review";', 'const FloatReview=()=> <div>REVIEW</div>;').replace('import { MainApp } from "@/components/main-app";', '')
a = Path('components/float-auto.tsx').read_text(encoding='utf-8')
s = s[:s.index('const LiveApp')] + """
import {createRoot} from "react-dom/client";
const isChatHandoffBusy=()=>false,isStoryHandoffBusy=()=>false,isFollowUpHandoffBusy=()=>false,kvKeysWithPrefix=()=>[],kvGet=()=>null;
""" + a[a.index('function enabled()'):] + """
function MainApp(){
 const [app,open]=useState(null);
 return <><FloatAuto app={app} eligible={app==="chat" || app==="story"} blocked={false}/>
 <div style={{paddingTop:110}} className={"phone-workspace"+(app?" app-open":"")} onPointerDown={()=>window.moves++}>
 {app?<><button className="page-back-btn" aria-label="返回" onClick={()=>open(null)}>返回</button>
 <div className={app==="story"?"story-composer":"chat-input-bar"}><textarea aria-label="draft" className="chat-input-textarea" />
 <div className="chat-input-actions"><button aria-label={app==="story"?"发送剧情输入":"发送"} onClick={()=>window.sends++}>发送</button></div></div>
 <button onClick={()=>window.deletes++}>删除</button></>:<>
 <button className="icon-item" data-flip-id="icon:chat" onClick={()=>open("chat")}>聊天</button>
 <button className="icon-item" data-flip-id="icon:story" onClick={()=>open("story")}>剧情</button>
 <button className="dock-item" data-flip-id="icon:settings" onClick={()=>open("settings")}>设置</button>
 <button className="icon-item" data-flip-id="icon:custom" onClick={()=>window.launches++}>应用</button>
 <button className="icon-item" data-flip-id="icon:folder" onClick={()=>window.folders++}><span className="folder-glyph-box">文件夹</span></button>
 </>}</div></>
}
""" + s[s.index('const LiveApp'):] + """
window.root=createRoot(document.querySelector("#app"));window.root.render(<HomePage/>);
"""
with TemporaryDirectory(dir='.') as tmp:
    src = Path(tmp) / 'test.tsx'
    src.write_text(s, encoding='utf-8')
    bundle = Path(tmp) / 'bundle.js'
    subprocess.run([os.environ.get('ESBUILD', 'node_modules/esbuild/bin/esbuild'), str(src), '--bundle', '--jsx=automatic', '--define:process.env.NODE_ENV="production"', '--outfile=' + str(bundle)], check=True)
    js = bundle.read_text(encoding='utf-8')
setup = """()=>{
 window.t=0;const orig=Date.now;Date.now=()=>orig()+t;
 window.h=false;Object.defineProperty(document,'hidden',{get:()=>h});
 window.hide=(v)=>{h=v;document.dispatchEvent(new Event("visibilitychange"))};
 window.fg=()=>{hide(true);hide(false)};
 window.saves=[];window.checks=[];window.launches=window.deletes=window.sends=window.folders=window.moves=0;
 window.Worker=class {
  postMessage(d){if(d.cancel){this.canceled=true;return};(d.check?checks:saves).push(this)}
  terminate(){this.ended=true}
 };
 window.ack=(v)=>checks.at(-1).onmessage({data:v});
 window.saved=v=>saves.at(-1).onmessage({data:v});
 const timer=window.setTimeout.bind(window);window.setTimeout=(fn,t,...a)=>timer(fn, t===2000||t===3000 ? 420 : t===900 ? 175 : t,...a);
 localStorage.setItem('float.link.save.v3','1');
 localStorage.setItem('float.link.error.v3','1');
 localStorage.setItem('float.link.note.v4','连接或保存中断，请检查网络。');
 localStorage.setItem('float.link.at.v3','1763011223000');
}"""
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'), args=['--no-sandbox'])
    errors = []

    def page():
        p = b.new_page(viewport={'width': 377, 'height': 756}, is_mobile=True, has_touch=True)
        p.set_default_timeout(2600)
        p.on('pageerror', lambda e: errors.append(str(e)[:150]))
        p.route('**/*', lambda r: r.fulfill(content_type='text/html', body='<meta name="viewport" content="width=device-width"><div id=app></div>'))
        p.goto('https://simulate.invalid/')
        p.evaluate(setup)
        p.add_script_tag(content=js)
        p.wait_for_function('checks.length===1')
        assert not p.get_by_text('聊天').count()
        p.evaluate('ack({away:false})')
        p.get_by_text('聊天').wait_for()
        return p
    p = page()
    e = p.evaluate
    tap = lambda name: p.get_by_text(name, exact=True).tap()
    wait = p.wait_for_function
    assert '连接中断' in p.inner_text('body')
    wait('saves.length===1')
    e('saved({at:Date.now()})')
    wait('localStorage.getItem("float.link.error.v3")===null')
    assert '已保存' in p.inner_text('body')
    print('PASS confirmed only after successful retry')
    e('fg()')
    wait('checks.length===2')
    assert e('checks[0]===checks[1]')
    tap('文件夹')
    tap('设置')
    tap('返回')
    tap('剧情')
    p.locator('textarea').fill('模拟草稿')
    tap('删除')
    tap('发送')
    assert e('folders===1 && sends===0 && deletes===0 && moves>0')
    tap('取消')
    e('ack({away:false})')
    wait('!document.querySelector("[data-progress-check]")')
    assert e('sends===0')
    print('PASS immediate local taps, guarded destructive actions and cancelled send')
    e('fg()')
    tap('发送')
    e('ack({away:false})')
    wait('sends===1')
    tap('返回')
    e('fg()')
    tap('应用')
    assert e('launches===0')
    e('ack({away:false})')
    wait('launches===1')
    print('PASS exactly one deferred send and one deferred app launch')
    e('fg()')
    tap('聊天')
    p.locator('textarea').fill('草稿')
    tap('发送')
    p.locator('textarea').fill('变更')
    e('ack({away:false})')
    assert e('sends===1')
    e('fg()')
    tap('发送')
    e('window.old=checks.at(-1);fg();old.onmessage({data:{away:false}})')
    assert e('sends===1 && old.ended && old!==checks.at(-1)')
    e('ack({away:true})')
    p.get_by_text('已换到另一台手机 · 本机只读').wait_for()
    assert e('sends===1') and p.locator('textarea').input_value() == '变更'
    print('PASS changed draft, stale check, peer takeover, draft rescue')
    p.close()
    p = page()
    e = p.evaluate
    wait = p.wait_for_function
    e('fg()')
    p.wait_for_timeout(760)
    assert e('saves.length===0')
    e('ack({failed:true})')
    wait('checks.length===3')
    e('ack({failed:true})')
    p.get_by_text('重试', exact=True).wait_for()
    assert e('!!document.querySelector("[inert]") && saves.length===0')
    tap('重试')
    e('ack({away:false})')
    wait('saves.length===1')
    e("saved({failed:true,reason:'连接或保存中断，请检查网络。'})")
    wait('!!document.querySelector("[data-float-status] button")')
    assert e('localStorage["float.link.at.v3"]==="1763011223000"')
    p.wait_for_timeout(580)
    assert e('saves.length===1')
    p.locator('[data-float-status] button').tap()
    wait('saves.length===2')
    e('saved({at:Date.now()})')
    wait('!localStorage["float.link.error.v3"]')
    print('PASS double check failure, preserved previous receipt, no retry loop, tap retry')
    tap('聊天')
    p.locator('textarea').fill('修改')
    e('hide(true)')
    wait('saves.length===3')
    e('hide(false)')
    wait('checks.length===5')
    e('saved({failed:true,reason:"连接或保存中断，请检查网络。"})')
    e('ack({away:false})')
    p.wait_for_timeout(550)
    assert e('saves.length===3')
    print('PASS leave-time save, activity cooldown on resume')
    e('t+=50000;hide(true)')
    wait('saves.length===4')
    e('root.unmount()')
    wait('saves.at(-1).ended')
    assert e('async()=>!(await navigator.locks.query()).held.some(l=>l.name==="ai-phone-cloud-backup-v1")')
    print('PASS automatic backup lock released on unmount')
    p.close()
    p = page()
    e = p.evaluate
    wait = p.wait_for_function
    tap('剧情')
    p.locator('textarea').fill('核对期间保留')
    e('hide(true)')
    wait('saves.length===1')
    e('hide(false)')
    wait('checks.length===2')
    tap('发送')
    e('saved({away:true})')
    p.get_by_text('已换到另一台手机 · 本机只读').wait_for()
    assert p.locator('textarea').input_value() == '核对期间保留' and e('sends===0 && checks.at(-1).ended')
    print('PASS save discovers peer before ownership check without losing unsent text')
    assert not errors, errors
    b.close()
