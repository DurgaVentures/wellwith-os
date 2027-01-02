import {permissionDenied,type VerifiedStaffSession} from './verifiedStaffSession';
// Session memory only. Exactly one verified actor, explicit compatible read
// scopes, no persistent storage, credentials or raw Firestore snapshots.
export const CUSTOMER_CACHE_TTL_MS=60000;
export const CUSTOMER_CACHE_QUIET_REFRESH_MS=30000;
export type CustomerReadScope='directory'|'ledger'|'members';
type Entry<T>={value:T;checkedAt:number};
export class StaleCustomerRead extends Error {constructor(){super('Customer workspace access or data changed. Refresh to continue.');}}
export function createCustomerWorkspaceReadCache(ttlMs=CUSTOMER_CACHE_TTL_MS,now=()=>Date.now()){
 let identity:string|null=null,revision=0;
 const entries=new Map<CustomerReadScope,Entry<unknown>>();
 const inFlight=new Map<CustomerReadScope,Promise<Entry<unknown>>>();
 const clone=<T>(value:T):T=>structuredClone(value);
 const identityOf=(session:VerifiedStaffSession|null)=>session?JSON.stringify([session.uid,session.role]):null;
 function clear(){revision++;entries.clear();inFlight.clear();}
 function setSession(session:VerifiedStaffSession|null){const next=identityOf(session);if(next!==identity||next===null){identity=next;clear();}}
 function owns(session:VerifiedStaffSession|null){return identity!==null&&identity===identityOf(session);}
 function peek<T>(session:VerifiedStaffSession|null,scope:CustomerReadScope):Entry<T>|null{
  if(!owns(session))return null;
  const entry=entries.get(scope);if(!entry)return null;
  if(now()-entry.checkedAt>=ttlMs){entries.delete(scope);return null;}
  return clone(entry as Entry<T>);
 }
 async function load<T>(session:VerifiedStaffSession,scope:CustomerReadScope,read:()=>Promise<T>,force=false):Promise<Entry<T>>{
  if(!owns(session))throw new StaleCustomerRead();
  const hit=force?null:peek<T>(session,scope);if(hit)return hit;
  const ticket=revision;
  const pending=inFlight.get(scope);if(pending){const result=await pending as Entry<T>;if(ticket!==revision||!owns(session))throw new StaleCustomerRead();return clone(result);}
  const task=(async()=>{const value=await read();if(ticket!==revision||!owns(session))throw new StaleCustomerRead();const entry={value:clone(value),checkedAt:now()};entries.set(scope,entry);return entry;})();
  inFlight.set(scope,task as Promise<Entry<unknown>>);
  try{const result=await task;if(ticket!==revision||!owns(session))throw new StaleCustomerRead();return clone(result);}finally{if(inFlight.get(scope)===task)inFlight.delete(scope);}
 }
 return {setSession,peek,load,invalidate:clear,owns};
}
export const customerWorkspaceReadCache=createCustomerWorkspaceReadCache();
export const sameCustomerActor=(a:VerifiedStaffSession|null,b:VerifiedStaffSession|null)=>!!a&&!!b&&a.uid===b.uid&&a.role===b.role;
export const shouldQuietlyRefresh=(checkedAt:number,now=Date.now())=>now-checkedAt>=CUSTOMER_CACHE_QUIET_REFRESH_MS;
export const customerCheckedLabel=(at:number)=>at?'Checked '+new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'}).format(at):'';

export const customerReadDenied=(error:unknown)=>permissionDenied(error)||['functions/permission-denied','functions/unauthenticated'].includes(String((error as {code?:unknown}|null)?.code??''));
