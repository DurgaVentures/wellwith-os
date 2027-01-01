import type {VerifiedStaffSession} from './verifiedStaffSession';
// Single actor, one aggregate-only entry in memory. No raw records or persistent storage.
type DisplaySummary={cards:Array<{label:string;value:string;note:string;action:string;icon:string;count?:number;partial?:boolean}>;loadedAt:string};
export function createDisplayReadCache(ttlMs=20000,now=()=>Date.now()){
 let actor:string|null=null,entry:{key:string;value:DisplaySummary;expires:number}|null=null,revision=0;
 function setSession(session:VerifiedStaffSession|null){const next=session?JSON.stringify([session.uid,session.role]):null;if(next!==actor||next===null){actor=next;entry=null;revision++;}}
 function key(session:VerifiedStaffSession|null,date:string,capabilities:readonly boolean[]){if(!session||JSON.stringify([session.uid,session.role])!==actor)return null;return JSON.stringify([actor,date,capabilities]);}
 function get(k:string|null){if(!k||!entry||entry.key!==k||now()>=entry.expires)return null;return structuredClone(entry.value);}
 function put(k:string|null,value:DisplaySummary,started:number){if(k&&actor&&started===revision)entry={key:k,value:structuredClone(value),expires:now()+ttlMs};}
 function clear(){entry=null;revision++;}
 return {setSession,key,get,put,clear,revision:()=>revision};
}
export const dashboardDisplayReadCache=createDisplayReadCache();
