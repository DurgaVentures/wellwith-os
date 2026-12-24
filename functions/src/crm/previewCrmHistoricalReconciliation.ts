import {createHash} from 'node:crypto';
import {getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

type RecordRow={id:string;data:Record<string,any>};
type Mode='pos_followup'|'exhibition_conversion';
type Row={leadId:string;action:'create'|'prepare'|'reconcile'|'skip'|'review';reason:string;invoiceCount:number;firstInvoice?:string;latestInvoice?:string;proposedValue?:number;currentValue?:number};
const manager=new Set(['super_admin','owner','manager']);
const idOk=(s:string)=>s.length>0&&s.length<=1400&&!s.includes('/')&&s!=='.'&&s!=='..';
function normalize(v:unknown){let m=String(v??'').replace(/\D/g,'');if(m.length===12&&m.startsWith('91'))m=m.slice(2);if(m.length===11&&m.startsWith('0'))m=m.slice(1);return m.length===10?m:'';}
function at(v:any){if(typeof v?.toMillis==='function')return v.toMillis();if(v&&Number.isFinite(v.seconds))return v.seconds*1000+(Number(v.nanoseconds)||0)/1e6;if(typeof v==='string'){const n=Date.parse(v);return Number.isFinite(n)?n:null;}return null;}
function cents(v:unknown){if(typeof v!=='number'||!Number.isFinite(v)||v<0)return null;const n=Math.round(v*100);return Number.isSafeInteger(n)&&Math.abs(n-v*100)<1e-5?n:null;}
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const roleAllowed=(u:any,mode:Mode)=>u?.status==='active'&&(mode==='exhibition_conversion'?u.role==='super_admin':manager.has(u.role));
type Sale={id:string;invoice:string;time:number;rawEvent:string;customerId:string;mobile:string;channel:string;value:number};
type Group={id:string;rawEvent:string;mobile:string;customerId:string;sales:Map<string,Sale>;issues:Set<string>};
export function planCrmHistoricalReconciliation(mode:Mode,sales:RecordRow[],customers:RecordRow[],leads:RecordRow[]){
 const groups=new Map<string,Group>(),invoiceOwners=new Map<string,Set<string>>(),customerByMobile=new Map<string,Set<string>>(),customerById=new Map(customers.map(c=>[c.id,c.data])),leadById=new Map(leads.map(l=>[l.id,l.data])),leadsByMobile=new Map<string,Set<string>>();
 for(const c of customers){const mobile=normalize(c.data.mobileNormalized??c.data.mobile);if(mobile){if(!customerByMobile.has(mobile))customerByMobile.set(mobile,new Set());customerByMobile.get(mobile)!.add(c.id);}}
 for(const l of leads)for(const mobile of new Set([normalize(l.data.mobile),normalize(l.data.alternateMobile)].filter(Boolean))){if(!leadsByMobile.has(mobile))leadsByMobile.set(mobile,new Set());leadsByMobile.get(mobile)!.add(l.id);}
 let invalidSales=0;
 for(const {id,data:d} of sales){
  if(String(d.status??'').toLowerCase()!=='completed'||(mode==='exhibition_conversion'&&d.channel!=='exhibition'))continue;
  const mobile=normalize(d.customerMobile),customerId=String(d.customerId??''),channel=String(d.channel??''),invoice=String(d.invoiceNo??'').trim(),time=at(d.createdAt??d.saleDate),value=cents(d.total??d.subtotal);
  const eventName=String(d.exhibitionName??''),startDate=String(d.exhibitionStartDate??''),rawEvent=String(d.exhibitionId??'')||(eventName&&startDate?eventName+'_'+startDate:'');
  const eventKey=rawEvent.toLowerCase().replace(/[^a-z0-9_-]+/g,'_').replace(/^_+|_+$/g,'').slice(0,48);
  const leadId=mode==='pos_followup'?(mobile?'pos_mobile_'+mobile:''):(eventKey&&customerId?'exh_'+eventKey+'_'+customerId:'');
  if(!leadId||!idOk(leadId)){invalidSales++;continue;}
  const g=groups.get(leadId)??{id:leadId,rawEvent,mobile,customerId,sales:new Map(),issues:new Set()};groups.set(leadId,g);
  if(mode==='exhibition_conversion'&&g.rawEvent!==rawEvent)g.issues.add('event key collision');
  if(g.customerId&&customerId&&g.customerId!==customerId)g.issues.add('conflicting customer links');
  if(!g.customerId)g.customerId=customerId;
  if(!invoice||invoice.length>150||time===null||value===null||!['store','online','b2b','exhibition'].includes(channel)||(mode==='pos_followup'&&!String(d.customerName??'').trim())){g.issues.add('invalid sale evidence');invalidSales++;continue;}
  if(customerId){const customer=customerById.get(customerId);if(!customer||(!normalize(customer.mobileNormalized??customer.mobile))||(mobile&&normalize(customer.mobileNormalized??customer.mobile)!==mobile))g.issues.add('customer identity not verified');}
  const sale={id,invoice,time,rawEvent,customerId,mobile,channel,value};
  const prior=g.sales.get(invoice);
  if(prior){
   if(prior.value!==value||prior.channel!==channel||prior.customerId!==customerId||prior.time!==time)g.issues.add('conflicting duplicate invoice');
   else if(id.localeCompare(prior.id)<0)g.sales.set(invoice,sale);
  }else g.sales.set(invoice,sale);
  if(!invoiceOwners.has(invoice))invoiceOwners.set(invoice,new Set());invoiceOwners.get(invoice)!.add(leadId);
 }
 for(const owners of invoiceOwners.values())if(owners.size>1)for(const id of owners)groups.get(id)!.issues.add('invoice linked to multiple groups');
 const rows:Row[]=[];
 for(const g of groups.values()){
  const ordered=[...g.sales.values()].sort((a,b)=>a.time-b.time||a.invoice.localeCompare(b.invoice)||a.id.localeCompare(b.id)),first=ordered[0],last=ordered.at(-1),centsTotal=ordered.reduce((sum,s)=>sum+s.value,0);
  if(!first||!last||!Number.isSafeInteger(centsTotal))g.issues.add('no reliable invoice evidence');
  const info={leadId:g.id,invoiceCount:ordered.length,firstInvoice:first?.invoice,latestInvoice:last?.invoice,proposedValue:centsTotal/100};
  const lead=leadById.get(g.id);
  const matches=customerByMobile.get(g.mobile)??new Set<string>();
  if(mode==='pos_followup'){
   if(matches.size>1)g.issues.add('duplicate customer mobile');
   if(g.customerId&&matches.size===1&&!matches.has(g.customerId))g.issues.add('customer link conflict');
   if(!g.customerId&&matches.size===1)g.customerId=[...matches][0];
   if((leadsByMobile.get(g.mobile)?.size??0)>1)g.issues.add('duplicate lead mobile');
  }
  if(g.issues.size){rows.push({...info,action:'review',reason:[...g.issues].sort().join('; ')});continue;}
  if(mode==='pos_followup'){
   const existingIds=leadsByMobile.get(g.mobile)??new Set<string>();
   if(lead&&normalize(lead.mobile)!==g.mobile){rows.push({...info,action:'review',reason:'deterministic lead ID conflicts with stored mobile'});continue;}
   if(lead&&g.customerId&&lead.customerId&&lead.customerId!==g.customerId){rows.push({...info,action:'review',reason:'existing lead customer conflict'});continue;}
   if(lead&&first?.channel==='exhibition'&&lead.source==='POS Exhibition'&&lead.stage==='new'&&String(lead.customerId??'')===g.customerId){rows.push({...info,action:'prepare',reason:'existing matching exhibition follow-up'});continue;}
   if(lead||existingIds.size){rows.push({...info,action:'skip',reason:'existing CRM lead preserved'});continue;}
   rows.push({...info,action:'create',reason:'no matching lead; proposed historical follow-up only'});
  }else{
   if(!lead){rows.push({...info,action:'skip',reason:'no matching exhibition lead'});continue;}
   if(String(lead.source??'').toLowerCase()!=='exhibition'||String(lead.customerId??'')!==g.customerId){rows.push({...info,action:'review',reason:'existing lead source or customer conflict'});continue;}
   if(!g.customerId||!customerById.has(g.customerId)){rows.push({...info,action:'review',reason:'customer identity missing'});continue;}
   const old=cents(lead.estimatedValue),currentInvoices=Array.isArray(lead.convertedInvoiceNos)?lead.convertedInvoiceNos:[];
   if(old===null||!currentInvoices.every((n:any)=>typeof n==='string')||currentInvoices.some((n:string)=>!g.sales.has(n))){rows.push({...info,action:'review',reason:'existing value/invoices require manual reconciliation'});continue;}
   const identical=lead.stage==='converted'&&old===centsTotal&&currentInvoices.length===ordered.length&&new Set(currentInvoices).size===ordered.length&&lead.latestInvoiceNo===last?.invoice;
   rows.push({...info,currentValue:old/100,action:identical?'skip':'reconcile',reason:identical?'already reconciled':'review exact unique invoice totals before applying'});
  }
 }
 rows.sort((a,b)=>a.leadId.localeCompare(b.leadId));
 const counts={create:0,prepare:0,reconcile:0,skip:0,review:0};for(const r of rows)counts[r.action]++;
 // Full-plan digest includes source and destination evidence, not merely display counts.
 const evidence={mode,rows,groups:[...groups.values()].sort((a,b)=>a.id.localeCompare(b.id)).map(g=>({id:g.id,customerId:g.customerId,sales:[...g.sales.values()].sort((a,b)=>a.invoice.localeCompare(b.invoice)),lead:leadById.get(g.id)??null}))};
 return {mode,counts,invalidSales,total:rows.length,digest:hash(evidence),rows:rows.slice(0,200),truncated:rows.length>200,readOnly:true};
}
// Review-only candidate, never executes a backfill or writes any document. No production invocation during development.
export const previewCrmHistoricalReconciliation=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),mode=request.data?.mode;
 if(!request.data||Object.keys(request.data).join(',')!=='mode'||!['pos_followup','exhibition_conversion'].includes(mode))throw new HttpsError('invalid-argument','Choose a reconciliation preview.');
 if(!roleAllowed((await db.collection('users').doc(uid).get()).data(),mode))throw new HttpsError('permission-denied','Historical sales review requires management access.');
 return db.runTransaction(async tx=>{
  const [profile,sales,customers,leads]=await Promise.all([tx.get(db.collection('users').doc(uid)),tx.get((mode==='exhibition_conversion'?db.collection('sales').where('channel','==','exhibition'):db.collection('sales')).limit(5001)),tx.get(db.collection('customers').limit(5001)),tx.get(db.collection('leads').limit(5001))]);
  if(!roleAllowed(profile.data(),mode))throw new HttpsError('permission-denied','Historical sales review requires management access.');
  if([sales,customers,leads].some(s=>s.size>5000))throw new HttpsError('resource-exhausted','Historical data exceeds the reviewed complete-scan limit. No preview or change was made.');
  const rows=(s:FirebaseFirestore.QuerySnapshot)=>s.docs.map(d=>({id:d.id,data:d.data()}));
  return planCrmHistoricalReconciliation(mode,rows(sales),rows(customers),rows(leads));
 },{readOnly:true});
});
