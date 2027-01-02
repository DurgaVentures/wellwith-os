import type {VerifiedStaffSession} from './verifiedStaffSession';
// Single actor, one aggregate-only entry in memory. No raw records or persistent storage.
type DisplaySummary={cards:Array<{label:string;value:string;note:string;action:string;icon:string;count?:number;partial?:boolean}>;loadedAt:string};
export function createDisplayReadCache(ttlMs=20000,now=()=>Date.now(),onInvalidate=()=>{}){
 let actor:string|null=null,entry:{key:string;value:DisplaySummary;expires:number}|null=null,revision=0;
 function setSession(session:VerifiedStaffSession|null){const next=session?JSON.stringify([session.uid,session.role]):null;if(next!==actor||next===null){actor=next;entry=null;revision++;onInvalidate();}}
 function key(session:VerifiedStaffSession|null,date:string,capabilities:readonly boolean[]){if(!session||JSON.stringify([session.uid,session.role])!==actor)return null;return JSON.stringify([actor,date,capabilities]);}
 function get(k:string|null){if(!k||!entry||entry.key!==k||now()>=entry.expires)return null;return structuredClone(entry.value);}
 function put(k:string|null,value:DisplaySummary,started:number){if(k&&actor&&started===revision)entry={key:k,value:structuredClone(value),expires:now()+ttlMs};}
 function clear(){entry=null;revision++;onInvalidate();}
 return {setSession,key,get,put,clear,revision:()=>revision};
}
// A separate aggregate-only directory cache: no customer, supplier, payroll,
// invoice or stock records and no persistence. Exact verified session identity
// plus revision prevents cross-role reuse and stale response publication.
type DirectoryCounts={customers:number;suppliers:number;loadedAt:string};
export function createReportDirectoryCountCache(ttlMs=20000,now=()=>Date.now()){
 let session:VerifiedStaffSession|null=null,entry:{counts:DirectoryCounts;expires:number}|null=null,revision=0;
 function get(actor:VerifiedStaffSession|null){
  if(!actor||actor!==session||!entry||now()>=entry.expires)return null;
  return {...entry.counts};
 }
 function put(actor:VerifiedStaffSession|null,counts:DirectoryCounts,started:number){
  if(!actor||started!==revision||!Number.isSafeInteger(counts.customers)||counts.customers<0||counts.customers>=5000||!Number.isSafeInteger(counts.suppliers)||counts.suppliers<0||counts.suppliers>=5000||typeof counts.loadedAt!=='string'||!counts.loadedAt)return;
  session=actor;entry={counts:{customers:counts.customers,suppliers:counts.suppliers,loadedAt:counts.loadedAt},expires:now()+ttlMs};
 }
 function clear(){entry=null;session=null;revision++;}
 return {get,put,clear,revision:()=>revision};
}
export const reportDirectoryCountCache=createReportDirectoryCountCache();
export const dashboardDisplayReadCache=createDisplayReadCache(20000,()=>Date.now(),()=>reportDirectoryCountCache.clear());
