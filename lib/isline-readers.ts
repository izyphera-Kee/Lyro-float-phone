// Only selected books and their default readers or exceptions leave this device.
// No raw binding slots, app IDs, role IDs, personas, chat or API fields.
import {kvGet} from "./kv-db";
import type {BindingConfig} from "./settings-types";

export function projectReaders101(config:BindingConfig,cards:{id:string,name:string}[],chosen:Set<string>){
 if(!config?.globalDefaults||!Array.isArray(config.characterBindings)||!Array.isArray(cards))return;
 const key=(x:string)=>x.normalize("NFKC").toLowerCase().trim();
 const clean=(x?:string[])=>{
  if(x===undefined)return [];
  if(!Array.isArray(x)||x.some(v=>typeof v!=="string"||!v.trim()))throw Error("invalid");
  return x
 };
 const globals=new Set(clean(config.globalDefaults.worldBookIds));
 const slots=config.characterBindings.map(b=>({id:b.characterId,ids:clean(b.defaults?.worldBookIds)}));
 const names=new Map<string,string>(),counts=new Map<string,number>();
 for(const c of cards){
  if(typeof c?.id!=="string"||!c.id||typeof c.name!=="string")continue;
  const n=c.name.trim();
  names.set(c.id,names.has(c.id)?"":n);
  counts.set(key(n),(counts.get(key(n))||0)+1);
 }
 const apps=new Set<string>();
 for(const group of [config.appDefaults,...config.characterBindings.map(b=>b.appOverrides)]){
  for(const slot of Object.values(group||{}))for(const id of clean(slot?.worldBookIds))apps.add(id)
 }
 const items=Array.from(chosen,id=>{
  const global=globals.has(id);
  const people:string[]=[];
  let issue=false;
  for(const s of slots){
   // Float falls back to global for an empty local list even without stacking.
   if(global?config.stackGlobalWorldBooks!==false||!s.ids.length||s.ids.includes(id):!s.ids.includes(id))continue;
   const name=names.get(s.id);
   if(!name||name.length>120||counts.get(key(name))!==1||people.includes(name))issue=true;
   else people.push(name)
  }
  return {id,global,people,issue,apps:apps.has(id)}
 });
 return {v:1,items}
}

export function selectedReaders101(books:unknown[],optIn?:boolean){
 if(!optIn)return;
 try{
  const data=kvGet("ai_phone_bindings_v1");
  if(!data)return;
  const cards=JSON.parse(kvGet("ai_phone_characters_v1")||"[]");
  const selected=new Set(books.map(b=>(b as {id:string}).id));
  return projectReaders101(JSON.parse(data),cards,selected)
 }catch{return}
}
