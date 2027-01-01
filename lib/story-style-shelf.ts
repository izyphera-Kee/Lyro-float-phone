// One shelf per local identity, world and cast. Never put sample text into messages.
export function createStyleShelf() {
  type Sample = { text: string; scene: string; craft: string };
  type Shelf = { enabled: boolean; rows: Sample[] };
  type Scope = {
    key: string; name: string; valid: () => boolean;
    pack?: (text: string) => Promise<unknown>;
    unpack?: (value: unknown) => Promise<string>;
  };
  const scenes: Record<string, [string, RegExp]> = {
    jealousy: ["吃醋", /吃醋|醋意|大度|排到后|只陪|酸溜溜|情敌|别的男|别的女|反悔/],
    reunion: ["想念与重逢", /再见到|重逢|想你|好久|出差|好想|接机|回来啦|想念/],
    repair: ["争执与和好", /对不起|争吵|吵架|生气|原谅|和好|冷战|委屈|道歉|误会/],
    occasion: ["特别的日子", /新年|零点|烟花|跨年|生日|纪念日|求婚|倒数|祝福/],
    care: ["照顾与余温", /疼不疼|毛巾|睡着|发烧|睡吧|心疼|平复|安顿|余温|掖好|照顾/],
    close: ["亲密", /亲吻|吻|拥抱|贴近|抱紧|亲我|脸颊|颈窝|嘴唇|耳垂|心跳|亲亲|被窝|怀里|贴着|喘息/],
    tension: ["暧昧与试探", /试探|暧昧|脸红|喜欢我|告白|牵手|心动|耳红|表白/],
    daily: ["日常", /吃饭|午饭|晚饭|早饭|回家|下班|上班|买菜|起床|外卖|早餐|早安/]
  };
  const techniques: Record<string, [string, RegExp, string, string]> = {
    rethink:["心里改了主意",/以前|才发现|原以为|本来|一直以为|原本以为/,
      "Let a recent consequence change a belief this character once acted on. Show the new choice in their own voice.",
      "Let one private doubt change what the character finally asks for. Keep the reason personal to this relationship."],
    setting:["环境推动情节",/窗外|灯光|烟花|手机|屏幕|震动|门铃|钟声|倒数/,
      "Let a change in the surroundings interrupt a thought and redirect the next decision. Use only what is present.",
      "Return to a detail already in the scene when its meaning changes for this character. Let it alter the conversation."],
    mixed:["两种心思并存",/心虚|夹着|舍不得|一边.*一边|明明|偏偏|又怕|忍不住/,
      "Let two conflicting feelings show through different choices of words and gestures. Leave the contradiction for the reader.",
      "Let a small act of care reveal a private concern that the speaker's tone almost hides."],
    memory:["旧事影响当下",/前天|昨天|上次|那天|记得|说好|约定|答应|还没.*散/,
      "If a shared event is established, show its effect on a small decision now. Keep the memory brief and specific.",
      "Let a familiar habit change slightly because of what happened earlier. Leave the backstory implicit."],
    tempo:["语气慢慢变化",/渐渐|逐渐|慢慢|散了|起初|停了|顿了|半晌|安静|低下头/,
      "Let a change in composure alter sentence rhythm and the next gesture. Stay with the instant it happens.",
      "Carry the previous mood into the next ordinary action. Let the next line sound different because of it."],
    subtext:["对白和心声",/「|」|“|”|\*|开口|心里/,
      "Let the speaker pursue a specific wish in everyday Chinese. Reveal a private motive the spoken line leaves out.",
      "Give a familiar joke a new implication rooted in this relationship. Let the speaker risk a little honesty."],
    detail:["细节与反应",/./,
      "Stay with one detail this character would notice. Follow its immediate consequence into the next action without recapping.",
      "Keep physical continuity. Let one observed change affect the viewpoint character's timing and next words."]
  };
  const own=(obj:object,k:unknown): k is string=>typeof k==="string" && Object.hasOwn(obj,k);
  function detect(text:string) {
    return {scene:Object.keys(scenes).find(k=>scenes[k][1].test(text))||"daily",
      craft:Object.keys(techniques).find(k=>techniques[k][1].test(text))||"detail"};
  }
  function parse(item:Partial<Sample>):Sample {
    const text=typeof item?.text==="string"?item.text.trim():"";
    if(!text||text.length>1200) throw Error("每段请保留 1 至 1200 个字符。");
    const auto=detect(text);
    return {text,scene:own(scenes,item.scene)?item.scene:auto.scene,craft:own(techniques,item.craft)?item.craft:auto.craft};
  }
  function readFile(raw:string):Sample[]{
    const obj=JSON.parse(raw);
    if(obj?.format!=="story-style/1"||!Array.isArray(obj.rows)||!obj.rows.length||obj.rows.length>100)throw Error("请选择文风库选段包。");
    return obj.rows.map(parse);
  }
  const norm=(s:string)=>s.replace(/[\s*「」“”]+/g,"");
  function merge(base:Sample[],incoming:Sample[]){
    const set=new Set(base.map(x=>norm(x.text)));
    const add=incoming.filter(x=>{const id=norm(x.text);if(!id||set.has(id))return false;set.add(id);return true});
    if(base.length+add.length>100)throw Error("已达到 100 段上限，请先整理。");
    return [...add,...base];
  }
  function hydrogen(model:string){
    return /^(?:[\w.-]+\/)*(?:gemini-4-)?hydrogen(?:[-_.:](?:c|preview|latest|low|medium|high|xhigh|thinking|\d+))*$/i.test(String(model||"").trim())&&!/neon/i.test(model);
  }
  function choose(shelf:Shelf, model:string, previous:string, recent:string, turn:number){
    if(!hydrogen(model)||!shelf.enabled||!shelf.rows.length)return "";
    // The previous turn is weaker evidence. Ignore unclassified scenes.
    const a=recent.trim().slice(-520),b=previous.slice(-360);
    if(/逐字|原样输出|只做翻译|只翻译|只校对|照抄|保留原文|用英文写|英文回答/.test(a))return "";
    const tags=Object.keys(scenes);
    // Compare short phrases locally within a scene. Cap the bonus so long clips don't win by length.
    const pairs=new Set(Array.from(a.matchAll(/(?=([一-龥]{2}))/g),m=>m[1]));
    const main=tags.find(k=>scenes[k][1].test(a));
    const pool=shelf.rows.map(row=>{
      const re=scenes[row.scene][1];
      let score=row.scene===main?12:re.test(a)?8:!main&&re.test(b)?5:0;
      if(!score)return {row,score};
      if(re.test(b))score++;
      if(row.craft!=="detail"&&techniques[row.craft][1].test(a))score++;
      let overlap=0;
      for(const pair of pairs)if(row.text.includes(pair)&&++overlap===3)break;
      return {row,score:score+overlap*0.5};
    });
    const max=Math.max(...pool.map(v=>v.score));
    if(!max)return "";
    const options=[...new Set(pool.filter(v=>v.score===max).map(v=>v.row.craft))];
    const i=Math.abs(Math.trunc(turn)||0),craft=options[i%options.length];
    // Bounded vocabulary only: never concatenate an excerpt, label or imported instruction.
    return "Style only. "+techniques[craft][2+(Math.floor(i/options.length)%2)];
  }
  type Stored={rev:string;data:unknown};
  async function transaction(scope:Scope,change?:Stored,rev?:string){
    const db=await new Promise<IDBDatabase>((ok,no)=>{
      const r=indexedDB.open("story-style-local-v1",1);
      r.onupgradeneeded=()=>r.result.createObjectStore("shelf");
      r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);r.onblocked=()=>no(Error("请关闭另一个窗口再试。"));
    });
    try{return await new Promise<Stored|undefined>((ok,no)=>{
      const tx=db.transaction("shelf",change?"readwrite":"readonly"),bucket=tx.objectStore("shelf");
      const query=bucket.get(scope.key);
      tx.onabort=()=>no(Error("文风库已变化，请重新打开。"));
      tx.oncomplete=()=>ok(change||query.result);
      query.onsuccess=()=>{
        if(!change)return;
        if(!scope.valid()||query.result?.rev!==rev){tx.abort();return}
        bucket.put(change,scope.key);
      };
    })}finally{db.close()}
  }
  async function read(scope:Scope){
    const entry=await transaction(scope);
    if(!entry)return {shelf:{enabled:true,rows:[]} as Shelf,rev:undefined as string|undefined};
    const value=JSON.parse(scope.unpack?await scope.unpack(entry.data):String(entry.data));
    const shelf:Shelf={enabled:value.enabled===true,rows:value.rows.map(parse)};
    return {shelf,rev:entry.rev};
  }
  async function hint(scope:Scope,model:string,previous:string,recent:string,turn:number){
    if(!hydrogen(model)||typeof indexedDB==="undefined")return "";
    try{
      const {shelf}=await read(scope);
      return scope.valid()?choose(shelf,model,previous,recent,turn):"";
    }catch{return ""}
  }
  let dismiss: (()=>void)|undefined;
  function hide(){dismiss?.()}
  async function open(scope:Scope,excerpt=""){
    hide();
    const dialog=document.createElement("dialog");
    dialog.setAttribute("aria-label","剧情文风库");
    dialog.style.cssText="margin:auto;padding:0;border:0;border-radius:20px;background:#faf7ee;color:#293c36;width:min(92vw,440px);max-height:88dvh;overflow:auto;overscroll-behavior:contain;box-shadow:0 18px 64px #14261e55";
    document.body.append(dialog);
    const surface=document.createElement("div");dialog.append(surface);const root=surface.attachShadow({mode:"open"});
    root.innerHTML=`<style>
    :host::backdrop{background:#11272180}
    *{box-sizing:border-box}section{padding:18px 18px 22px;font:15px/1.6 system-ui,sans-serif;color:#293c36;overflow-wrap:anywhere;text-align:left}
    header,footer,.line{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
    h2{font:normal 27px/1.2 Pen,KaiTi,serif;letter-spacing:.09em;margin:0}
    header{padding-bottom:12px;border-bottom:1px solid #d0d7cb}small,summary{color:#626f62;font-size:13px}
    button,select,textarea{appearance:auto;font:inherit;color:inherit;cursor:pointer;padding:9px 12px;border:1px solid #c8d1c5;background:#fffef8;border-radius:10px;min-height:44px;max-width:100%}
    button:active{transform:scale(.98)}button:disabled{opacity:.5}button.main{background:#245647;color:white;border-color:#245647}
    .line{margin:12px 0} label{display:block;flex:1 1 124px;font-size:14px} select{display:block;width:100%;margin-top:4px}
    textarea{width:100%;cursor:text;resize:vertical;line-height:1.7;font-size:16px;padding:12px;margin:12px 0 0;min-height:110px;max-height:34dvh}
    article{border-left:2px solid #b47753;padding:1px 0 1px 12px;margin:17px 0}article div{white-space:pre-wrap;margin:6px 0;user-select:text}
    summary{cursor:pointer;padding:10px 0}output{display:block;color:#994b29}footer button{flex:1}p{margin:8px 0}input{max-width:100%;accent-color:#245647}
    @media(prefers-reduced-motion:no-preference){section{animation:appear .21s ease-out}@keyframes appear{from{opacity:0;transform:translateY(9px)}}}
    </style><section><header><h2>文风库</h2><button type="button">关闭</button></header>
    <p></p><output role="status"></output><main></main>
    <details><summary>怎么参考 · 本机保存</summary>只给当前身份和角色的 Hydrogen 剧情附加至多一条英文写法提示。按近况匹配场景和写法，没匹配就跳过。选段本身只存在本机这个浏览器，独立于原消息，删除原消息后要在这里另删。清除网站数据会丢失收藏。旧版世界书请在绑定页单独停用。</details></section>`;
    const main=root.querySelector("main")!,notice=root.querySelector("output")!;
    root.querySelector("p")!.textContent=scope.name;
    const end=()=>{clearInterval(watch);if(dismiss===end)dismiss=undefined;dialog.remove()};
    const watch=setInterval(()=>{if(!scope.valid()||!dialog.isConnected)end()},500);
    dismiss=end;
    root.querySelector("button")!.onclick=end;dialog.onclose=end;
    dialog.showModal();
    const live=()=>dialog.isConnected&&scope.valid();
    const say=(text:string)=>{notice.textContent=text;dialog.scrollTop=0};
    say("正在打开…");
    let state:Awaited<ReturnType<typeof read>>;
    try{state=await read(scope)}catch{say("本机文风库无法读取，请检查存储权限或解锁状态。");return}
    if(!live()){end();return}
    const el=<K extends keyof HTMLElementTagNameMap>(parent:HTMLElement,tag:K,text="",cls="")=>{
      const n=document.createElement(tag);n.textContent=text;n.className=cls;parent.append(n);return n;
    };
    function button(parent:HTMLElement,title:string,run:()=>void,cls=""){
      const btn=el(parent,"button",title,cls);btn.type="button";btn.onclick=run;return btn;
    }
    function select(parent:HTMLElement,title:string,dict:Record<string,[string,...unknown[]]>,selected:string){
      const node=el(el(parent,"label",title),"select");
      for(const k of Object.keys(dict)){
        const opt=el(node,"option",dict[k][0]);opt.value=k;opt.selected=k===selected;
      }
      return node;
    }
    let busy=false;
    async function save(next:Shelf,msg:string){
      if(!live()||busy)return;
      busy=true;main.inert=true;
      try{
        const raw=JSON.stringify(next),data=scope.pack?await scope.pack(raw):raw;
        const rev=crypto.randomUUID();
        await transaction(scope,{rev,data},state.rev);
        if(live()){state={shelf:next,rev};list(msg)}
      }catch{say("保存失败。请检查空间或重新打开，原收藏仍保留。")}
      finally{busy=false;main.inert=false}
    }
    function edit(text:string,item?:Sample){
      main.replaceChildren();say("");
      const area=el(main,"textarea");area.setAttribute("aria-label","选段正文");area.rows=7;area.value=text;
      const bar=el(main,"div","","line"),count=el(bar,"small");
      button(bar,"只留选中文字",()=>{
        if(area.selectionEnd<=area.selectionStart){say("先在正文里选中想留下的几句。");return}
        area.value=area.value.slice(area.selectionStart,area.selectionEnd);sync();say("");
      });
      const fields=el(main,"div","","line"),auto=item||detect(text);
      const scene=select(fields,"场景",scenes,auto.scene),craft=select(fields,"喜欢的写法",techniques,auto.craft);
      let manual=!!item;
      scene.onchange=craft.onchange=()=>{manual=true};
      const info=el(main,"small","选段留在本机。可改写、删减，或选中一段后点「只留选中文字」。");
      const actions=el(main,"footer");actions.style.marginTop="12px";
      button(actions,"看收藏",()=>list());
      const submit=button(actions,item?"保存修改":"收藏这段",()=>{
        try{
          const row=parse({text:area.value,scene:scene.value,craft:craft.value});
          const rest=state.shelf.rows.filter(r=>r!==item);
          const rows=merge(rest,[row]);
          if(rest.length===rows.length){say("这段已经收藏过了。");return}
          void save({...state.shelf,rows},item?"已保存":"已收藏 · "+scenes[row.scene][0]);
        }catch(e){say((e as Error).message)}
      },"main");
      function sync(){
        const size=area.value.trim().length;count.textContent=size+" / 1200";
        submit.disabled=!size||size>1200;
        info.style.color=size>1200?"#994b29":"";
        if(!manual){const s=detect(area.value);scene.value=s.scene;craft.value=s.craft}
      }
      area.oninput=sync;sync();
    }
    function list(msg=""){
      main.replaceChildren();say(msg);
      const {enabled,rows}=state.shelf;
      const bar=el(main,"div","","line");el(bar,"strong","收藏 "+rows.length+" 段");
      const toggle=button(bar,enabled?"自动参考 · 开":"自动参考 · 关",()=>void save({enabled:!enabled,rows},enabled?"已停用自动参考":"已开启，仅 Hydrogen 剧情生效"),enabled?"main":"");
      toggle.setAttribute("aria-pressed",String(enabled));
      const ops=el(main,"footer");
      button(ops,"粘贴新片段",()=>edit(""));
      const file=el(main,"input");file.type="file";file.accept=".json,application/json";file.hidden=true;
      button(ops,"导入选段包",()=>file.click());
      file.onchange=async()=>{
        const f=file.files?.[0];if(!f)return;
        try{
          if(f.size>600000)throw Error();
          const rowsIn=readFile(await f.text());
          if(!live()||!file.isConnected)return;
          const next=merge(rows,rowsIn),delta=next.length-rows.length;
          if(!delta){say("这些片段都已收藏。");return}
          if(window.confirm("将 "+delta+" 段加入「"+scope.name+"」的本机文风库？请确认当前角色。"))void save({enabled,rows:next},"已加入 "+delta+" 段");
        }catch{say("请检查选段包格式和剩余名额，最多收藏 100 段。")}
        finally{file.value=""}
      };
      if(!rows.length){el(main,"p","长按一段喜欢的剧情，选「文风库」就能收藏。");return}
      const filter=select(main,"按场景查看",{all:["全部"],...scenes},"all");
      const body=el(main,"div");
      const paint=()=>{
        body.replaceChildren();
        for(const row of rows.filter(x=>filter.value==="all"||filter.value===x.scene)){
          const card=el(body,"article");
          el(card,"small",scenes[row.scene][0]+"　/　"+techniques[row.craft][0]);
          el(card,"div",row.text.length>85?row.text.slice(0,85)+"…":row.text);
          const ops=el(card,"footer");
          button(ops,"查看与编辑",()=>edit(row.text,row));
          button(ops,"移除",()=>{if(window.confirm("从文风库移除这段？原剧情会保留。"))void save({enabled,rows:rows.filter(x=>x!==row)},"已移除")});
        }
        if(!body.childElementCount)el(body,"p","这个场景还没有收藏。");
      };
      filter.onchange=paint;paint();
    }
    if(excerpt)edit(excerpt);else list();
  }
  return {open,hide,hint,choose,detect,readFile,merge,hydrogen};
}
export const styleShelf=createStyleShelf();
