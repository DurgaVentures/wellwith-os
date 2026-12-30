/** Counts-only bounded private CRM roster review. Mirrors Customer CRM's
 * segment fallback; never interprets segment membership as an event assignment
 * or marketing consent. No provider or data writes. */
import type {EventSnapshot,RosterRow} from './exhibitionInstallAudiencePreviewPlan.js';
import {LEGACY_POS_EVENT_ID} from './exhibitionInstallAudiencePreviewPlan.js';
export const MAX_CRM_ROSTER=10000,MAX_CRM_EVENT_SOURCE=1000,MAX_CRM_SOURCE_TOTAL=20000;
export type CrmRosterRow={id:string;name?:unknown;mobile:unknown;mobileNormalized?:unknown;alternateMobile?:unknown;crmSegmentChannel?:unknown;acquisitionChannel?:unknown;acquisitionSource?:unknown;type?:unknown;lastInvoiceNo?:unknown;status?:unknown};
const s=(v:unknown)=>String(v??'');
export function crmExhibitionSegment(row:CrmRosterRow){
 const assigned=s(row.crmSegmentChannel).trim().toLowerCase();
 if(['store','online','b2b','exhibition'].includes(assigned))return assigned==='exhibition';
 // Exact CustomerMaster.svelte projection uses acquisitionChannel || acquisitionSource.
 const explicit=s(row.acquisitionChannel||row.acquisitionSource||'').trim().toLowerCase();
 if(explicit==='exhibition'||explicit==='exhibitions'||explicit.includes('exhibition'))return true;
 if(explicit==='b2b'||explicit.includes('wholesale')||explicit.includes('retailer')||explicit==='online'||/website|whatsapp|d2c|online|instagram|facebook|digital|meta/.test(explicit)||explicit==='store'||explicit==='retail')return false;
 return s(row.lastInvoiceNo).toUpperCase().startsWith('EX-');
}
const phone=(v:unknown)=>{if(typeof v!=='string'||!/^[+0-9 ()-]+$/.test(v.trim()))return '';let n=v.replace(/\D/g,'');if(n.length===12&&n.startsWith('91'))n=n.slice(2);if(n.length===11&&n.startsWith('0'))n=n.slice(1);return /^[6-9]\d{9}$/.test(n)?n:'';};
const id=(v:unknown)=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const validEvent=(e:EventSnapshot)=>!!e&&(id(e.id)||e.id===LEGACY_POS_EVENT_ID)&&typeof e.eventName==='string'&&e.eventName.trim()===e.eventName&&e.eventName.length>0&&e.eventName.length<=120&&/^\d{4}-\d{2}-\d{2}$/.test(e.startDate)&&/^\d{4}-\d{2}-\d{2}$/.test(e.endDate)&&e.startDate<=e.endDate&&/^[a-f0-9]{64}$/.test(e.revision);
const held=(reason:string)=>({state:'review_required' as const,reason,marketingEligible:0,sendEnabled:false,phonesExposed:false});
function contradiction(r:RosterRow,e:EventSnapshot){
 return (r.eventName!==undefined&&r.eventName!==''&&r.eventName!==e.eventName)||(r.startDate!==undefined&&r.startDate!==''&&r.startDate!==e.startDate)||(r.endDate!==undefined&&r.endDate!==''&&r.endDate!==e.endDate)||(r.venue!==undefined&&r.venue!==''&&r.venue!==e.venue)||(r.city!==undefined&&r.city!==''&&r.city!==e.city)||(r.location!==undefined&&r.location!==''&&r.location!==e.venue+', '+e.city);
}
type ExactMember={customerId:string;name:string;mobile:string;eventId:string;eventRevision:string;active:boolean;membershipSource?:{path:string;revision:string}};
function planPrivate(onMember:((m:ExactMember)=>void)|null,customers:CrmRosterRow[],events:EventSnapshot[],sources:(RosterRow&{sourcePath?:string;sourceRevision?:string})[],complete:boolean){
 if(complete!==true||!Array.isArray(customers)||!Array.isArray(events)||!Array.isArray(sources)||customers.length>MAX_CRM_ROSTER||events.length<1||events.length>51||sources.length>MAX_CRM_SOURCE_TOTAL||events.some(e=>!validEvent(e))||new Set(events.map(e=>e.id)).size!==events.length)return held('incomplete_or_invalid_manifest');
 const byId=new Map<string,CrmRosterRow>(),byPhone=new Map<string,Set<string>>();
 for(const c of customers){if(!c||!id(c.id)||byId.has(c.id))return held('ambiguous_customer_roster');byId.set(c.id,c);for(const n of [phone(c.mobile),phone(c.mobileNormalized),phone(c.alternateMobile)])if(n){const ids=byPhone.get(n)??new Set<string>();ids.add(c.id);byPhone.set(n,ids);}}
 const selected=customers.filter(crmExhibitionSegment),selectedIds=new Set(selected.map(c=>c.id)),candidateNumbers=new Set<string>();
 let missingMobile=0,invalidMobile=0,validMobileRows=0,identityHeld=0,inactive=0;
 for(const c of selected){const n=phone(c.mobile);if(!s(c.mobile).trim()){missingMobile++;continue;}if(!n){invalidMobile++;continue;}validMobileRows++;candidateNumbers.add(n);if((c.mobileNormalized!==undefined&&c.mobileNormalized!==''&&phone(c.mobileNormalized)!==n)||byPhone.get(n)?.size!==1)identityHeld++;if(s(c.status||'active')!=='active')inactive++;}
 const byEvent=new Map(events.map(e=>[e.id,e])),eventMembers=new Map(events.map(e=>[e.id,new Set<string>()])),byCustomerEvent=new Map<string,Set<string>>(),bucket=new Map<string,number>();
 let foreignIdentityRows=0,legacyRows=0,legacyExactRows=0,contradictoryRows=0,unlinkedRows=0,excludedSaleRows=0,notCrmSegmentRows=0;
 for(const row of sources){
  const e=byEvent.get(row?.eventId);if(!e||!['capture','sale','acquisition'].includes(row.source))return held('foreign_event_source');
  const key=row.source+':'+row.eventId,nRows=(bucket.get(key)??0)+1;if(nRows>MAX_CRM_EVENT_SOURCE)return held('source_cap');bucket.set(key,nRows);
  if(row.source==='sale'&&(row.channel!=='exhibition'||['cancelled','canceled','void','deleted','draft'].includes(s(row.status).toLowerCase()))){excludedSaleRows++;continue;}
  if(e.id===LEGACY_POS_EVENT_ID){legacyRows++;if(row.eventName===e.eventName&&row.startDate===e.startDate&&row.endDate===e.endDate&&((row.source==='capture'&&row.location===e.venue+', '+e.city)||(row.source==='sale'&&row.venue===e.venue&&row.city===e.city)))legacyExactRows++;continue;}
  if(contradiction(row,e)){contradictoryRows++;continue;}
  const c=row.customerId&&byId.get(row.customerId),n=phone(row.mobile);
  if(!c||!n){unlinkedRows++;continue;}
  if(phone(c.mobile)!==n||byPhone.get(n)?.size!==1||(c.mobileNormalized!==undefined&&c.mobileNormalized!==''&&phone(c.mobileNormalized)!==n)||(row.mobileNormalized!==undefined&&row.mobileNormalized!==''&&phone(row.mobileNormalized)!==n)){foreignIdentityRows++;continue;}
  if(!selectedIds.has(c.id)){notCrmSegmentRows++;continue;}
  if(!eventMembers.get(e.id)!.has(c.id))onMember?.({customerId:c.id,name:s(c.name).slice(0,150),mobile:n,eventId:e.id,eventRevision:e.revision,active:c.status==='active',...(row.sourcePath&&row.sourceRevision?{membershipSource:{path:row.sourcePath,revision:row.sourceRevision}}:{})});
  eventMembers.get(e.id)!.add(c.id);const found=byCustomerEvent.get(c.id)??new Set<string>();found.add(e.id);byCustomerEvent.set(c.id,found);
 }
 const exactAssignedCustomers=byCustomerEvent.size;
 const perEvent=events.map(e=>({eventId:e.id,eventLabel:e.eventName,eventRevision:e.revision,eventStart:e.startDate,eventEnd:e.endDate,legacy:e.id===LEGACY_POS_EVENT_ID,exactAssignedCustomers:eventMembers.get(e.id)!.size,sourceRows:{capture:bucket.get('capture:'+e.id)??0,sale:bucket.get('sale:'+e.id)??0,acquisition:bucket.get('acquisition:'+e.id)??0}}));
 return {state:'counts_only' as const,crmExhibitionRows:selected.length,validMobileRows,uniqueCandidateNumbers:candidateNumbers.size,duplicateMobileRows:validMobileRows-candidateNumbers.size,missingMobile,invalidMobile,identityHeld,inactive,exactAssignedCustomers,eventAssignmentPending:selected.length-exactAssignedCustomers,multiEventCustomers:[...byCustomerEvent.values()].filter(e=>e.size>1).length,legacyRows,legacyExactRows,legacyMappingRequired:events.some(e=>e.id===LEGACY_POS_EVENT_ID),foreignIdentityRows,contradictoryRows,unlinkedRows,excludedSaleRows,notCrmSegmentRows,perEvent,marketingEligible:0,sendEnabled:false,phonesExposed:false};
}

export function planCrmExhibitionRosterCounts(...input:Parameters<typeof planPrivate> extends [unknown,...infer Rest]?Rest:never){return planPrivate(null,...input);}
/** Server-only private exact source-membership index. Never callable output. */
export function prepareCrmExhibitionRosterMembers(...input:Parameters<typeof planCrmExhibitionRosterCounts>){const members:ExactMember[]=[];const counts=planPrivate(m=>members.push(m),...input);return {counts,members:counts.state==='counts_only'?members:[]};}
