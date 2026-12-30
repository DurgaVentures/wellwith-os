/** Owner-only bounded campaign result detail. Read-only, no provider calls. */
import {createHash} from 'node:crypto';
import type {Firestore} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {BROADCAST_MAX_RECIPIENTS,type RecipientRecord} from './exhibitionBroadcastModel.js';
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const owner=(d:any,claim:string)=>d?.status==='active'&&['owner','super_admin'].includes(claim)&&d.role===claim;
export const RESULT_GROUPS={
 delivered:['delivered','read'],
 failed:['failed','undeliverable','invalid_number','confirmed_no_account'],
 pending:['queued','sending','accepted','sent','uncertain'],
 held:['held']
} as const;
export type ResultGroup=keyof typeof RESULT_GROUPS;
const group=(v:unknown):v is ResultGroup=>typeof v==='string'&&Object.hasOwn(RESULT_GROUPS,v);
const failLabels={undeliverable:'Undeliverable · account status unknown',marketing_limit:'Marketing delivery restriction',marketing_optout:'Marketing opt-out reported',marketing_experiment:'Marketing delivery experiment',business_block:'Blocked by business',billing:'Billing issue',rate_limit:'Rate or quality limit',temporary:'Provider service interruption',template:'Template issue',media:'Media issue',authorization:'Provider authorization',window:'Messaging window expired',invalid_number:'Invalid number',no_account:'Confirmed no account',other:'Other or unspecified provider failure'} as const;
type FailureCategory=keyof typeof failLabels;
// Exact codes from Meta WhatsApp error codes; 131026 is not proof of no account.
// https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes
export function broadcastFailureCategory(r:Pick<RecipientRecord,'state'|'errorCode'>):FailureCategory{
 if(r.state==='confirmed_no_account')return 'no_account';
 if(r.state==='invalid_number')return 'invalid_number';
 const n=r.errorCode;
 if(r.state==='undeliverable'||n===131026)return 'undeliverable';
 if(n===131049)return 'marketing_limit';if(n===131050)return 'marketing_optout';if(n===130472)return 'marketing_experiment';if(n===130403)return 'business_block';if(n===131042)return 'billing';
 if(n!==undefined&&[131048,131056,130429,80007].includes(n))return 'rate_limit';
 if(n===131016)return 'temporary';
 if(n!==undefined&&[132000,132001,132012,132015,132016].includes(n))return 'template';
 if(n===131053)return 'media';if(n===131005)return 'authorization';if(n===131047)return 'window';return 'other';
}
const phone=(v:unknown)=>typeof v==='string'&&/^[+0-9 ()-]+$/.test(v.trim())?v.replace(/\D/g,'').replace(/^91(?=\d{10}$)|^0(?=\d{10}$)/,''):'';
const safeName=(v:unknown)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,150):'';
/** Server-only exact shared source selection; no browser recipient projection. */
export function validateRecordedBroadcastRows(rows:RecipientRecord[]){
 const seen=new Set<string>();
 for(const r of rows){if(!(Object.keys(RESULT_GROUPS) as ResultGroup[]).some(k=>(RESULT_GROUPS[k] as readonly string[]).includes(r.state))||!hex(r.recipientId)||!id(r.customerId)||!/^[6-9]\d{9}$/.test(r.mobile)||seen.has(r.recipientId))throw new HttpsError('failed-precondition','Recorded result identity unavailable.');seen.add(r.recipientId);}
}
export function recordedBroadcastResultRevision(rows:RecipientRecord[]){
 return createHash('sha256').update(JSON.stringify(rows.map(r=>[r.recipientId,r.state,r.errorCode??null,r.providerStatusAt??null]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))))).digest('hex');
}
export function selectBroadcastResultRecords(rows:RecipientRecord[],selectedGroup:ResultGroup,reason?:string,deliveryState?:string){
 validateRecordedBroadcastRows(rows);
 return rows.filter(r=>(RESULT_GROUPS[selectedGroup] as readonly string[]).includes(r.state)&&(!reason||broadcastFailureCategory(r)===reason)&&(!deliveryState||r.state===deliveryState)).sort((a,b)=>selectedGroup==='failed'?(broadcastFailureCategory(a).localeCompare(broadcastFailureCategory(b))||a.recipientId.localeCompare(b.recipientId)):a.recipientId.localeCompare(b.recipientId));
}
const PAGE_SIZE=25;
export async function readBroadcastResultRows(db:Firestore,uid:string,claim:string,input:{campaignId:unknown;group:unknown;page:unknown;reason?:unknown;deliveryState?:unknown;revision?:unknown}){
 if(!hex(input?.campaignId)||!group(input.group)||!Number.isSafeInteger(input.page)||Number(input.page)<1||Number(input.page)>Math.ceil(BROADCAST_MAX_RECIPIENTS/PAGE_SIZE)||input.reason!==undefined&&(input.group!=='failed'||typeof input.reason!=='string'||!Object.hasOwn(failLabels,input.reason))||input.deliveryState!==undefined&&(typeof input.deliveryState!=='string'||!(RESULT_GROUPS[input.group] as readonly string[]).includes(input.deliveryState))||input.revision!==undefined&&!hex(input.revision))throw new HttpsError('invalid-argument','Select a result page.');
 const selectedGroup=input.group,page=Number(input.page),reason=input.reason as FailureCategory|undefined,ref=db.doc('whatsappBroadcastCampaigns/'+input.campaignId);
 return db.runTransaction(async tx=>{
  const [actor,head,docs]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref),tx.get(ref.collection('recipients').limit(BROADCAST_MAX_RECIPIENTS+1))]);
  if(!owner(actor.data(),claim))throw new HttpsError('permission-denied','Refresh Owner or Super Admin sign-in.');
  if(!head.exists||docs.size>BROADCAST_MAX_RECIPIENTS||head.get('state')==='staging'||head.get('count')!==docs.size)throw new HttpsError('failed-precondition','Complete recorded campaign results unavailable.');
  const rows=docs.docs.map(d=>d.data() as RecipientRecord);validateRecordedBroadcastRows(rows);
  const counts={delivered:0,failed:0,pending:0,held:0},stateCounts:Record<string,number>={},reasons=new Map<FailureCategory,number>(),byGroup=new Map<ResultGroup,RecipientRecord[]>();
  for(const r of rows){const category=(Object.keys(RESULT_GROUPS) as ResultGroup[]).find(k=>(RESULT_GROUPS[k] as readonly string[]).includes(r.state));if(!category||!hex(r.recipientId)||!id(r.customerId)||!/^[6-9]\d{9}$/.test(r.mobile))throw new HttpsError('failed-precondition','Recorded result identity unavailable.');counts[category]++;stateCounts[r.state]=(stateCounts[r.state]??0)+1;const list=byGroup.get(category)??[];list.push(r);byGroup.set(category,list);if(category==='failed'){const k=broadcastFailureCategory(r);reasons.set(k,(reasons.get(k)??0)+1);}}
  const failureReasons=[...reasons.entries()].map(([key,count])=>({key,label:failLabels[key],count})).sort((a,b)=>b.count-a.count||a.label.localeCompare(b.label));
  const revision=recordedBroadcastResultRevision(rows);
  const base={campaignId:input.campaignId,group:selectedGroup,page,pageSize:PAGE_SIZE,counts,stateCounts,failureReasons,revision};
  if(input.revision&&input.revision!==revision)return {...base,state:'changed' as const,total:0,rows:[]};
  const filtered=selectBroadcastResultRecords(rows,selectedGroup,reason,input.deliveryState as string|undefined);
  if(page>Math.max(1,Math.ceil(filtered.length/PAGE_SIZE)))return {...base,state:'changed' as const,total:filtered.length,rows:[]};
  const slice=filtered.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE);
  const profiles=slice.length?await tx.getAll(...slice.map(r=>db.doc('customers/'+r.customerId))):[];
  const projected=slice.map((r,i)=>{const d=profiles[i],v=d?.data(),matching=!!d?.exists&&d.id===r.customerId&&[v?.mobileNormalized,v?.mobile].filter(x=>typeof x==='string'&&x.trim()).length>0&&[v?.mobileNormalized,v?.mobile].filter(x=>typeof x==='string'&&x.trim()).every(x=>phone(x)===r.mobile),failure=selectedGroup==='failed'?broadcastFailureCategory(r):null;
   return {recipientId:r.recipientId,name:matching?safeName(v?.name):'',mobile:matching?r.mobile:null,mobileSuffix:r.mobile.slice(-4),identityMatched:matching,eventLabel:safeName(r.eventLabel),state:r.state,providerStatusAt:Number.isSafeInteger(r.providerStatusAt)?r.providerStatusAt:null,errorCode:failure&&Number.isSafeInteger(r.errorCode)?r.errorCode:null,failureReason:failure?failLabels[failure]:null};
  });
  return {...base,state:'ready' as const,total:filtered.length,rows:projected};
 },{readOnly:true});
}
