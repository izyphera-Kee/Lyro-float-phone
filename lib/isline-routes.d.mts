import type { shelf96 } from './isline-shelf'
import type { kvGet,kvUpdatePersistedEntries,isKvHydrated } from './kv-db'
export function mountRoutes108(owner:string, api:typeof shelf96, read:typeof kvGet, write:typeof kvUpdatePersistedEntries, ready:typeof isKvHydrated):undefined|(()=>void)
export function reveal108<T>(kind:string,value:T):T
export function store108(kind:string,value:unknown,commit:(json:string)=>void):void
export function openPrivateRoutes(owner:string):string
