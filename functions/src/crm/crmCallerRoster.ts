/** Bounded explicit caller eligibility, independent of the primary Auth role.
 * Absent config preserves historical telecaller-only routing. Explicit empty
 * roster is a pause, never a fallback. No user/role/attendance mutation. */
import type {DocumentData} from 'firebase-admin/firestore';
export type CallerRosterEntry={uid:string;available:boolean;allowExhibition:boolean};
export type CallerRoster={kind:'legacy'}|{kind:'configured';entries:CallerRosterEntry[]}|{kind:'invalid'};
export const callerRoles=new Set(['telecaller','cashier','owner','super_admin']);
export const callerUid=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
export function parseCallerRoster(value:unknown):CallerRoster{
 if(value===undefined)return {kind:'legacy'};
 if(!Array.isArray(value)||value.length>50||value.some(x=>!x||typeof x!=='object'||Object.keys(x).sort().join(',')!=='allowExhibition,available,uid'||!callerUid(x.uid)||typeof x.available!=='boolean'||typeof x.allowExhibition!=='boolean')||new Set(value.map(x=>x.uid)).size!==value.length)return {kind:'invalid'};
 return {kind:'configured',entries:value.map(x=>({uid:x.uid,available:x.available,allowExhibition:x.allowExhibition})).sort((a,b)=>a.uid.localeCompare(b.uid))};
}
export function activeCallerRole(profile:DocumentData|undefined){return profile?.status==='active'&&callerRoles.has(profile.role);}
export function callerMayReceiveManualAssignment(profile:DocumentData|undefined,uid:string,roster:CallerRoster){
 if(!activeCallerRole(profile))return false;
 return roster.kind==='legacy'?profile!.role==='telecaller':roster.kind==='configured'&&roster.entries.some(x=>x.uid===uid);
}
