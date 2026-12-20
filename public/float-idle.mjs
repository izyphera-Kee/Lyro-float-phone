import {readState} from "./float-db.mjs?v=31";
import {channel,checkpoint} from "./float-engine.mjs?v=31";

// All IndexedDB reads, hashing, compression and encryption run off the input thread.
let cancelled=false;
self.onmessage=async({data})=>{
  if(data.cancel){cancelled=true;return;}
  try{
    const run=async()=>{
      const pair=await readState();
      if(!pair?.seq)throw Error("pair");
      const link=await channel(pair.secret);
      if(data.check){
        const {head}=await link.head();
        if(!head)throw Error("missing");
        return {away:head.stage!=="ready" || head.to!==pair.device || head.seq!==pair.seq};
      }
      const keys=new Set(data.pending);
      return checkpoint(pair,link,k=>keys.has(k),()=>!cancelled);
    };
    // Checking ownership is read-only and can run alongside an unfinished save.
    const result=data.check ? await run() : await navigator.locks.request(
      "float-save-v3",{ifAvailable:true},lock=>lock ? run() : {retry:true}
    );
    self.postMessage(result);
  }catch{self.postMessage(cancelled?{retry:true}:{failed:true});}
};
