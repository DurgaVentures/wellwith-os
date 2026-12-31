/** CRM Stage 4 reporting primitives. All inputs are observed records, never estimates. */
export const CRM_STATUS_BUCKETS=['fresh','interested','no_answer_1','no_answer_2','no_answer_3_plus','busy','won','lost','cold','unknown'] as const;
export type StatusBucket=typeof CRM_STATUS_BUCKETS[number];
export type LeadEvidence={id:string;stage:unknown;callCount:unknown;disposition?:unknown;dispositionAtMs?:number;lostReason?:unknown;confirmedOrder?:boolean|null;source?:unknown;createdAtMs?:number};
export type CallEvidence={key:string;leadId:string;staffId:string|null;staffName:string;recordedAtMs:number;manualStartedAtMs?:number;outcome:string;provider:string|null;connectedReported:boolean|null;talkSeconds:number|null};
export type SaleEvidence={id:string;leadId:string;staffId:string|null;completed:boolean;grossPaise:number|null;channel:string;issuedAtMs:number|null};
export type OrderEvidence={id:string;leadId:string;confirmed:boolean};
export type Acquisition={leadId:string;source:string;adId:string|null;verified:boolean};
export const isWhatsAppLead=(d:Record<string,unknown>|undefined):boolean=>!!d&&d.source==='WhatsApp'&&typeof d.leadNo==='string'&&!d.leadNo.startsWith('PS-');
export const saleChannels=new Set(['store','online','exhibition','b2b']);
const safeInt=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0;
const knownPositive=new Set(['answered','interested','not_interested']);
const knownMissed=new Set(['busy','no_answer','switched_off']);
export function callConnection(c:CallEvidence):'reported'|'provider'|'not_connected'|'unknown'{
 // Do not infer callback was connected, and do not use manual timer as provider evidence.
 if(c.provider==='manual'){
  if(knownMissed.has(c.outcome))return 'not_connected';
  return c.connectedReported===true?'reported':c.connectedReported===false?'not_connected':'unknown';
 }
 // A future provider integration must supply its own verified evidence contract.
 if(c.provider!==null)return 'unknown';
 if(knownMissed.has(c.outcome))return 'not_connected';
 return knownPositive.has(c.outcome)?'reported':'unknown';
}
export function manualTalkSeconds(c:CallEvidence):number|null {
 return c.provider==='manual'&&safeInt(c.talkSeconds)&&c.talkSeconds<=86400?callConnection(c)==='not_connected'?0:callConnection(c)==='reported'?c.talkSeconds:null:null;
}
export function dedupeCalls(calls:readonly CallEvidence[]):CallEvidence[]{
 const map=new Map<string,CallEvidence>();
 for(const call of calls){
  if(!call.key||!call.leadId||!safeInt(call.recordedAtMs))throw new Error('Malformed call evidence');
  const existing=map.get(call.key);
  if(existing&&JSON.stringify(existing)!==JSON.stringify(call))throw new Error('Conflicting immutable call evidence');
  map.set(call.key,call);
 }
 return [...map.values()];
}
export function leadStatus(lead:LeadEvidence,recentCalls:readonly CallEvidence[],historyComplete:boolean):StatusBucket{
 // An exact accepted order or completed linked invoice wins. Legacy converted
 // labels, payment-link drafts and unverified orders do not.
 if(lead.confirmedOrder===true)return 'won';
 if(lead.confirmedOrder===null||lead.stage==='converted')return 'unknown';
 if(lead.stage==='lost')return typeof lead.lostReason==='string'&&lead.lostReason.trim().length>0?'lost':'unknown';
 if(!['new','contacted','follow_up'].includes(String(lead.stage)))return 'unknown';
 const ordered=dedupeCalls(recentCalls.filter(c=>c.leadId===lead.id)).sort((a,b)=>b.recordedAtMs-a.recordedAtMs||b.key.localeCompare(a.key));
 const latest=ordered[0];
 // Explicit disposition is independent of the call ledger; a later call supersedes
 // it. No generic answered/callback/switched-off result implies purchasing interest.
 if((lead.disposition==='cold'||lead.disposition==='interested')&&safeInt(lead.dispositionAtMs)&&(!latest||lead.dispositionAtMs>latest.recordedAtMs))return lead.disposition;
 if(!latest)return historyComplete&&lead.stage==='new'&&lead.callCount===0?'fresh':'unknown';
 if(ordered[1]?.recordedAtMs===latest.recordedAtMs&&ordered[1].outcome!==latest.outcome)return 'unknown';
 if(latest.outcome==='interested')return 'interested';
 if(latest.outcome==='not_interested')return 'lost';
 if(latest.outcome==='busy')return 'busy';
 if(latest.outcome==='no_answer'){
  let n=0;
  for(const c of ordered){if(c.outcome!=='no_answer')break;n++;}
  if(n>=3){if(n===3&&ordered[n]&&ordered[n-1].recordedAtMs===ordered[n].recordedAtMs)return 'unknown';return 'no_answer_3_plus';}
  if(n===ordered.length&&!historyComplete)return 'unknown';
  if(ordered[n]&&ordered[n-1]?.recordedAtMs===ordered[n].recordedAtMs)return 'unknown';
  return n===1?'no_answer_1':'no_answer_2';
 }
 return 'unknown';
}
export function callWorkAt(c:CallEvidence):number {
 return c.provider==='manual'&&safeInt(c.manualStartedAtMs)&&c.manualStartedAtMs<=c.recordedAtMs&&c.recordedAtMs-c.manualStartedAtMs<=86400000?c.manualStartedAtMs:c.recordedAtMs;
}
export function indiaHour(ms:number):number {
 if(!safeInt(ms))throw new Error('Invalid timestamp');
 return new Date(ms+19800000).getUTCHours();
}
export type HourlyRow={staffId:string|null;staffName:string;hour:number;attempts:number;manualReportedConnected:number;providerVerifiedConnected:number;connectionUnknown:number;manualTalkSeconds:number;knownTalkAttempts:number;unknownTalkAttempts:number;providerVerifiedTalkSeconds:number};
export function hourlyLeaderboard(calls:readonly CallEvidence[]):HourlyRow[]{
 const rows=new Map<string,HourlyRow>();
 for(const c of dedupeCalls(calls)){
  const hour=indiaHour(callWorkAt(c)),key=JSON.stringify([c.staffId,hour]);
  const r=rows.get(key)??{staffId:c.staffId,staffName:c.staffName||'Unknown staff',hour,attempts:0,manualReportedConnected:0,providerVerifiedConnected:0,connectionUnknown:0,manualTalkSeconds:0,knownTalkAttempts:0,unknownTalkAttempts:0,providerVerifiedTalkSeconds:0};
  r.attempts++;
  const conn=callConnection(c);
  if(conn==='reported')r.manualReportedConnected++;
  if(conn==='provider')r.providerVerifiedConnected++;
  if(conn==='unknown')r.connectionUnknown++;
  const talk=manualTalkSeconds(c);
  if(talk===null)r.unknownTalkAttempts++;else{r.knownTalkAttempts++;r.manualTalkSeconds+=talk;}
  rows.set(key,r);
 }
 return [...rows.values()].sort((a,b)=>a.hour-b.hour||b.attempts-a.attempts||(a.staffId??'').localeCompare(b.staffId??''));
}
export function saleContributions(rows:readonly SaleEvidence[]):SaleEvidence[]{
 const map=new Map<string,SaleEvidence>();
 for(const row of rows){
  if(!row.id||!row.leadId)throw new Error('Missing exact sale linkage');
  const prior=map.get(row.id);
  if(prior&&JSON.stringify(prior)!==JSON.stringify(row))throw new Error('Conflicting current sale evidence');
  map.set(row.id,row);
 }
 return [...map.values()].filter(x=>x.completed&&saleChannels.has(x.channel));
}
export type SourceRow={source:string;currentSource:string;verifiedAcquisition:boolean;leads:number;won:number;confirmedRequests:number;completedInvoices:number;grossPaise:number|null;unknownAmountInvoices:number;spendPaise:number|null;grossRoas:number|null};
export function sourceReport(leads:readonly LeadEvidence[],sales:readonly SaleEvidence[],acquisitions:readonly Acquisition[],orders:readonly OrderEvidence[]=[]):SourceRow[]{
 const saleRows=saleContributions(sales);
 const leadMap=new Map<string,LeadEvidence>();
 const acquisitionMap=new Map<string,Acquisition>();
 for(const l of leads){if(leadMap.has(l.id))throw new Error('Duplicate cohort lead');leadMap.set(l.id,l);}
 for(const a of acquisitions){if(acquisitionMap.has(a.leadId))throw new Error('Conflicting acquisition evidence');acquisitionMap.set(a.leadId,a);}
 const groups=new Map<string,SourceRow>();
 const uniqueOrders=new Map<string,OrderEvidence>();
 for(const order of orders){const prior=uniqueOrders.get(order.id);if(!order.id||!order.leadId||prior&&JSON.stringify(prior)!==JSON.stringify(order))throw new Error('Conflicting exact order');uniqueOrders.set(order.id,order);}
 const confirmedRequests=[...uniqueOrders.values()].filter(o=>o.confirmed);
 const salesByLead=new Map<string,SaleEvidence[]>();
 for(const s of saleRows){if(!leadMap.has(s.leadId))continue;const list=salesByLead.get(s.leadId)??[];list.push(s);salesByLead.set(s.leadId,list);}
 for(const l of leadMap.values()){
  const a=acquisitionMap.get(l.id),verified=a?.verified===true&&!!a.source;
  const currentSource='WhatsApp';
  const source=verified?a!.source:'WhatsApp · ad attribution unverified';
  const key=JSON.stringify([source,currentSource,verified]);
  const r=groups.get(key)??{source,currentSource,verifiedAcquisition:verified,leads:0,won:0,confirmedRequests:0,completedInvoices:0,grossPaise:0,unknownAmountInvoices:0,spendPaise:null,grossRoas:null};
  r.leads++;
  const linked=salesByLead.get(l.id)??[],confirmed=confirmedRequests.filter(o=>o.leadId===l.id);
  if(linked.length||confirmed.length)r.won++;
  r.confirmedRequests+=confirmed.length;
  for(const sale of linked){r.completedInvoices++;if(!safeInt(sale.grossPaise)){r.unknownAmountInvoices++;r.grossPaise=null;}else if(r.grossPaise!==null){const sum=r.grossPaise+sale.grossPaise;r.grossPaise=safeInt(sum)?sum:null;}}
  groups.set(key,r);
 }
 return [...groups.values()].sort((a,b)=>b.leads-a.leads||a.source.localeCompare(b.source));
}

