import type { shelf96 } from "./isline-shelf";

type Row = {text:string;scene:string;craft:string;cue?:string;globalCue?:string;approved?:boolean};
type Snapshot = {rows:Row[];rev?:string};
type Scope = {common?:boolean;key:string;name:string;valid:()=>boolean};
type Access = {
  read:()=>Promise<Snapshot>;
  write:(rows:Row[],rev?:string)=>Promise<void>;
  parse:(row:Row,local:boolean)=>Row;
  norm:(text:string)=>string;
};
type Link = {
  common?:boolean; code:string; device:string; paused:boolean; notify?:boolean; joined:boolean;
  rev:number; base:Record<string,string>; last?:number; joining?:boolean;
};
type Reply = {rev:number;at:number;box?:string;other?:boolean;paused?:boolean;paired?:boolean;expired?:boolean};
type Grant = (id:string)=>Promise<{sig:string;until:number}>;
export type StyleStatus = {linked:boolean;paused?:boolean;invite?:string;message:string;expired?:boolean};
export type StyleCommand = "status"|"create"|"join"|"pause"|"resume"|"end"|"auto"|"sync";

// Each local role has its own device credential in the encrypted link store.
// The base index contains fingerprints, never a second copy of a passage.
export function createStyleSync(api:ReturnType<typeof shelf96>,grant?:Grant){
  const running=new Map<string,Promise<StyleStatus>>();
  const empty=():StyleStatus=>({linked:false,message:""});
  const device=()=>api.random().slice(5);
  const error=(e:unknown)=>{
    switch((e as Error)?.message){
      case "410":return "配对已失效或被解除。本机收藏已保留。";
      case "409":return "另一端刚有变化，请再同步一次。";
      case "full":return "合并超过 100 段，请先整理。两边的收藏都保留。";
      case "conflict":return "同一段有两种修改，点「立即同步」核对。";
      case "code":return "请核对配对码。全局共用和角色专属的配对码不能混用。";
      case "stale":return "本机有新变化，请重新打开文风库。";
      default:return "暂未同步，本机收藏已保留。请联网后重试。";
    }
  };
  const status=(c:Link,message?:string):StyleStatus=>({
    linked:true,paused:c.paused,
    invite:grant&&!c.joined?(c.common?"ISG1-":"ISW1-")+c.code.slice(5):undefined,
    message:message||(c.notify?"本机已暂停，联网后通知另一端":c.paused?"已暂停":c.joining?"连接待确认":!c.joined?"等 Float 连接 · 配对码 15 分钟有效":c.last?"上次同步 "+new Date(c.last).toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit"}):"等待同步")
  });
  async function work(scope:Scope,access:Access,cmd:StyleCommand,input=""):Promise<StyleStatus>{
    const slot="prose-v1:"+scope.key;
    const common=!!scope.common,kind=common?"prose-global/1":"prose/1";
    const check=()=>{if(!scope.valid())throw Error("stale")};
    let link:Link|null=null;
    try{
      check();
      link=await api.local(slot);
      check();
      if(link&&!!link.common!==common)throw Error("code");
      if(cmd==="status")return link?status(link):empty();
      if(!link&&cmd!=="create"&&cmd!=="join")return empty();
      if(link&&(cmd==="create"||cmd==="join"))return status(link);
      if(!link&&cmd==="join"&&!(common?/^ISG1-[a-f0-9]{64}$/:/^ISW1-[a-f0-9]{64}$/).test(input.trim()))throw Error("code");
      const c:Link=link||{common,code:grant?api.random():"ISB1-"+input.trim().slice(5),device:device(),joined:false,rev:0,base:{},paused:false};
      const save=async()=>{check();await api.local(slot,c);link=c};
      const call=async(action:string,params:object={}):Promise<Reply>=>{
        check();
        const res=await api.call(c.code,"style",{action,device:c.device,...params});
        check();return res;
      };
      const seal=async(rev:number,rows:Row[],name?:string)=>api.seal(c.code,rev,JSON.stringify(
        common?{kind,rows:rows.map(row=>({text:row.text}))}:{kind,rows,name}
      ));
      const decode=async(r:Reply)=>{
        const packet=JSON.parse(await api.open(c.code,r.rev,r.box!));
        if(packet?.kind!==kind)throw Error("code");
        if(!Array.isArray(packet.rows)||packet.rows.length>100)throw Error();
        const rows:Row[]=packet.rows.map((x:Row)=>access.parse(x,true));
        if(new Set(rows.map(x=>access.norm(x.text))).size!==rows.length)throw Error();
        return {rows,name:typeof packet.name==="string"?packet.name.slice(0,100):""};
      };
      const index=async(rows:Row[])=>new Map(await Promise.all(rows.map(async row=>{
        const key=await api.hash(access.norm(row.text));
        const hash=await api.hash(JSON.stringify([row.text,row.scene,row.craft,row.cue||"",!!row.approved,...(row.globalCue?[row.globalCue]:[])]));
        return [key,{row,hash}] as const;
      })));
      const base=async(rows:Row[])=>Object.fromEntries(Array.from(await index(rows),([key,item])=>[key,item.hash]));
      if(cmd==="end"){
        try{await call("end")}catch(e){if((e as Error).message!=="410")throw e}
        check();await api.local(slot,null);return {...empty(),message:"已解除配对，保留本机收藏。"};
      }
      if(cmd==="pause"){c.paused=true;c.notify=true;await save()}
      if(c.paused&&cmd!=="resume"){
        if(c.notify){await call("pause");c.notify=false;await save()}
        return status(c);
      }
      if(cmd==="resume"){await call("resume");c.paused=false;c.notify=false;await save()}
      const local=await access.read(),rows=local.rows;
      const stable=async()=>{check();if((await access.read()).rev!==local.rev)throw Error("stale");check()};
      if(cmd==="create"){
        if(!grant)throw Error();
        const id=await api.hash("slot/1/"+await api.proof(c.code));
        const box=await seal(1,rows,scope.name),permit=await grant(id);
        await stable();
        await api.call(c.code,"start",{...permit,style:1,device:c.device,box});
        c.rev=1;c.base=await base(rows);await save();return status(c);
      }
      if(cmd==="join"&&grant)throw Error();
      for(let retry=0;retry<3;retry++){
        try{
          let r:Reply;
          if(cmd==="join"&&!link)r=await call("peek");
          else{
            try{r=await call("read",{rev:c.rev})}
            catch(e){
              if(!c.joining||(e as Error).message!=="410")throw e;
              r=await call("peek");
              if(!r.paired)c.joining=false;
            }
          }
          if(r.expired)return {...status(c,"配对码已过期，请解除后重新配对。"),expired:true,invite:undefined};
          if(r.other||r.paused)return link?status(c,r.other?"另一端已暂停":"本机已暂停"):{...empty(),message:"请先在 isline 恢复同步。"};
          if(!r.paired&&grant)return status(c);
          if(r.rev<c.rev)throw Error("stale");
          const remote=r.box?await decode(r):undefined;
          if(!r.paired&&!grant&&!link){
            check();
            if(!remote||!window.confirm(common?"合并两端的全局写法？此后同一世界的所有角色共用这次配对。移除也会同步，角色专属收藏保持独立。":"连接 isline「"+remote.name+"」和 Float「"+scope.name+"」？已有收藏将合并，之后两边的新增、修改和移除会同步。"))return empty();
          }
          const left=await index(rows);
          const right=remote?await index(remote.rows):undefined;
          if(!right&&r.rev!==c.rev)throw Error();
          const merged:Row[]=[];
          for(const key of new Set([...left.keys(),...(right?.keys()||[])])){
            const a=left.get(key),b=right?.get(key),before=c.base[key];
            let winner=a;
            if(right&&a?.hash!==b?.hash){
              if(a?.hash===before)winner=b;
              else if(b?.hash!==before){
                // Concurrent deletion and edit keep the edited copy. Enrich an
                // independently saved duplicate without losing a reviewed cue.
                if(!a||!b)winner=a||b;
                else if(!before&&(!a.row.globalCue||!b.row.globalCue||a.row.globalCue===b.row.globalCue)&&
                  (a.row.cue===b.row.cue?a.row.scene===b.row.scene&&a.row.craft===b.row.craft:!a.row.cue||!b.row.cue)){
                  const richer=a.row.cue===b.row.cue?(a.row.approved?a:b):(a.row.cue?a:b);
                  const globalCue=a.row.globalCue||b.row.globalCue;
                  winner=globalCue?{...richer,row:{...richer.row,globalCue}}:richer;
                }
                else {
                  if(cmd!=="sync"&&cmd!=="join")throw Error("conflict");
                  check();
                  const show=(x:Row)=>x.scene+" / "+x.craft+" · "+(x.cue||"通用写法")+(x.approved?" · 已启用":"")+(x.globalCue?" · 全局草稿 "+x.globalCue:"");
                  const answer=window.prompt("两边都改过这段："+a.row.text.slice(0,48)+"\n1 本机："+show(a.row)+"\n2 另一端："+show(b.row)+"\n输入 1 或 2。取消将保留两边原样。");
                  if(answer!=="1"&&answer!=="2")throw Error("conflict");
                  winner=answer==="1"?a:b;
                }
              }
            }
            if(winner)merged.push(winner.row);
          }
          if(merged.length>100)throw Error("full");
          const hashes=await base(merged);
          const differs=(other:Record<string,string>)=>Object.keys(other).length!==merged.length||Object.keys(hashes).some(k=>hashes[k]!==other[k]);
          const join=!r.paired;
          if(join||differs(remote?await base(remote.rows):c.base)){
            const box=await seal(r.rev+1,merged);
            await stable();
            if(join){c.joining=true;await save()}
            r=await call(join?"join":"write",{rev:r.rev,box});
          }
          await stable();
          if(differs(await base(rows)))await access.write(merged,local.rev);
          c.joined=true;c.joining=false;c.rev=r.rev;c.base=hashes;c.last=Date.now();
          await save();return status(c);
        }catch(e){if((e as Error).message!=="409"||retry===2)throw e}
      }
      throw Error("409");
    }catch(e){
      const msg=link?.notify?"本机已暂停，联网后再通知另一端。":error(e);
      return link?{...status(link,msg),...((e as Error).message==="410"?{expired:true,invite:undefined}:{})}:{...empty(),message:msg};
    }
  }
  function run(scope:Scope,access:Access,cmd:StyleCommand,input?:string):Promise<StyleStatus>{
    const key=scope.key,prev=running.get(key);
    const doWork=()=>work(scope,access,cmd,input);
    const next=(async():Promise<StyleStatus>=>{
      if(prev)await prev;
      try{
        if(globalThis.navigator?.locks)return await navigator.locks.request("style-v1:"+key,doWork);
        return await doWork();
      }catch{return {...empty(),message:"同步暂不可用，请检查存储权限。"}}
    })();
    running.set(key,next);
    void next.finally(()=>{if(running.get(key)===next)running.delete(key)});
    return next;
  }
  return {run,host:!!grant};
}
