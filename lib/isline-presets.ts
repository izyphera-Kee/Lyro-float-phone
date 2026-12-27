// Explicit opt-in. Project only the preset documents referenced by supported slots.
// No raw character IDs, account data, model settings or other binding fields.
import type {BindingConfig,BindingSlot,PresetConfig} from "./settings-types";
import {normalizePromptScopeTags} from "./content-tag-utils";

const lanes106 = {chat:"chat",story:"story",group_chat:"group",moments:"social",checkphone:"desk"} as const;

export function projectPresets106(config:BindingConfig,cards:{id:string,name:string}[],rows:PresetConfig[]){
 if(!config?.globalDefaults||!Array.isArray(config.characterBindings)||!Array.isArray(cards))throw Error("presets");
 const names=new Map<string,string>(),count=new Map<string,number>();
 const key=(s:string)=>s.normalize("NFKC").toLowerCase().trim();
 for(const c of cards){
  if(!c?.id||typeof c.name!=="string")continue;
  const name=c.name.trim();
  names.set(c.id,names.has(c.id)?"":name);
  count.set(key(name),(count.get(key(name))||0)+1)
 }
 const links:{name:string,lane:string,id:string,ambiguous:boolean}[]=[];
 let skipped=0;
 function slots(base:BindingSlot|undefined,apps:BindingConfig["appDefaults"],actor?:string){
  const add=(lane:string,id?:string)=>{
   if(!id)return;
   const name=actor===undefined?"":names.get(actor);
   if(name===undefined||actor!==undefined&&(!name||name.length>120)){skipped++;return}
   if(typeof id!=="string"||id.length>220||!id.trim())throw Error("presets");
   links.push({name,lane,id,ambiguous:!!name&&count.get(key(name))!==1})
  };
  add("*",base?.presetId);
  for(const [app,slot] of Object.entries(apps||{})){
   if(!slot?.presetId)continue;
   const lane=Object.prototype.hasOwnProperty.call(lanes106,app)?lanes106[app as keyof typeof lanes106]:undefined;
   if(!lane||actor!==undefined&&lane==="group"){skipped++;continue}
   add(lane,slot.presetId)
  }
 }
 slots(config.globalDefaults,config.appDefaults);
 for(const c of config.characterBindings){
  if(!c?.characterId){skipped++;continue}
  slots(c.defaults,c.appOverrides,c.characterId)
 }
 const wanted=new Set(links.map(l=>l.id));
 if(wanted.size>100||links.length>4000)throw Error("presets");
 let size=0;
 const packs=rows.filter(p=>wanted.has(p.id)).map(p=>{
  if(!Array.isArray(p.prompts)||p.prompts.length>500)throw Error("presets");
  const order=new Map<string,{pos:number,on:boolean}>();
  for(const o of p.prompt_order||[])if(o?.identifier&&!order.has(o.identifier)){
   order.set(o.identifier,{pos:order.size,on:o.enabled!==false})
  }
  const seen=new Set<string>();
  const entries=p.prompts.map((r,i)=>{
   if(!r||typeof r.content!=="string"||r.content.length>60000||(size+=r.content.length)>4000000)throw Error("presets");
   if(r.identifier&&seen.has(r.identifier))throw Error("presets");
   seen.add(r.identifier);
   const o=order.get(r.identifier);
   const legacy=[...(r.featureTag?[r.featureTag]:[]),...(r.followUpOnly?(r.featureTag?["followup"]:["chat","followup"]):[])];
   const tags=normalizePromptScopeTags(r.tags?.length?r.tags:legacy)||[];
   return {pos:o?.pos??order.size+i,title:String(r.name||"条目 "+(i+1)).slice(0,160),text:r.content,
    on:r.enabled!==false,ordered:o?.on??null,marker:!!r.marker,role:String(r.role||"system").slice(0,32),tags}
  }).sort((a,b)=>a.pos-b.pos);
  return {id:p.id,name:String(p.name||"未命名预设").slice(0,120),entries}
 });
 if(wanted.size!==packs.length||new Set(packs.map(p=>p.id)).size!==packs.length)throw Error("presets");
 return {v:1,packs,links,skipped}
}
