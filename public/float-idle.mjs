import {readState} from "./float-db.mjs?v=43";
import {channel,checkpoint} from "./float-engine.mjs?v=66";

// All IndexedDB reads, hashing, compression and encryption run off the input thread.
let cancelled=false;
self.onmessage=async({data})=>{
  if(data.cancel){cancelled=true;return;}
  try{
    const run=async()=>{
      const pair=await readState();
      if(!pair?.seq)throw Error("pair");
      if(data.manual && (data.seq!==pair.seq || data.device!==pair.device))throw Error("changed");
      const link=await channel(pair.secret);
      if(data.check){
        const {head}=await link.head();
        if(!head)throw Error("missing");
        return {away:head.stage!=="ready" || head.to!==pair.device || head.seq!==pair.seq};
      }
      const keys=new Set(data.pending);
      const hold=data.manual===true && data.direct===true;
      let last=0;
      const refresh=data.refresh===true;
      const report=message=>{
        if(!refresh || Date.now()-last<300)return;
        last=Date.now();
        self.postMessage({progress:message});
      };
      const result=await checkpoint(pair,link,k=>keys.has(k),()=>!cancelled,hold,{refresh,report});
      if(data.manual && !result.away){
        const {head}=await link.head();
        const saved=hold?head?.held:head?.snap;
        if(head?.stage!=="ready" || head.to!==pair.device || head.seq!==pair.seq ||
           (hold && head.snap) || !saved?.id || saved.id!==pair.saved?.id || saved.at!==result.at)
          throw Error("receipt");
      }
      return result;
    };
    // Checking ownership is read-only and can run alongside an unfinished save.
    const result=data.check ? await run() : await navigator.locks.request(
      "float-save-v3",{ifAvailable:true},lock=>lock ? run() : {retry:true}
    );
    self.postMessage(result);
   }catch(e){
    // Only return a fixed reason, never record content, access tokens or request details.
    const reason=e?.name==="QuotaExceededError"?"本机空间不足。":
      e?.name==="TimeoutError"||e?.name==="TypeError"?"连接或保存中断，请检查网络。":
      e?.message==="messages-skipped"?"有聊天或剧情记录未能存入，请先检查本机记录。":
      e?.message?.includes("未写入")?"本机还有记录没有写完。":
      e?.message?.includes("超过手机")?"变化太多，请保留原机并使用常规备份。":
      e?.message?.includes("无法读取")||e?.message?.includes("未能读取")?"本机有模块尚未初始化。":
      data.manual?"手动存档未确认，请重试。":"自动保存未确认，请手动存档核对。";
    self.postMessage(cancelled?{retry:true}:{failed:true,reason});
  }
};
