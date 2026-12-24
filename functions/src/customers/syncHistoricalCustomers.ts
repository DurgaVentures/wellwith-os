import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,Timestamp} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const trim=(v:unknown)=>String(v??'').trim();
function mobile(v:unknown){let m=String(v??'').replace(/\D/g,'');if(m.length===12&&m.startsWith('91'))m=m.slice(2);if(m.length===11&&m.startsWith('0'))m=m.slice(1);return m.length===10?m:'';}
const channels=new Set(['store','online','b2b','exhibition']);
const dateMs=(v:any)=>{const n=v.createdAt?.toMillis?.()??Date.parse(String(v.saleDate??''));return Number.isFinite(n)&&n>0?n:0;};
type RecordRow={id:string;v:any};
type Change={id:string;kind:'create'|'update';data:Record<string,unknown>;before?:Record<string,unknown>};
export function planHistoricalCustomers(customers:RecordRow[],sales:RecordRow[],history:RecordRow[]){
 const byId=new Map(customers.map(x=>[x.id,x])),byMobile=new Map<string,RecordRow[]>(),salesById=new Map(sales.map(x=>[x.id,x]));
 for(const c of customers){for(const m of new Set([mobile(c.v.mobileNormalized),mobile(c.v.mobile)].filter(Boolean))){const a=byMobile.get(m)??[];a.push(c);byMobile.set(m,a);}}
 let ambiguous=0,unmatched=0,skippedSales=0,reconciled=0,transferredSegments=0;
 const latest=new Map<string,RecordRow>(),newGroups=new Map<string,RecordRow[]>(),changes=new Map<string,Change>();
 const sort=(a:RecordRow,b:RecordRow)=>dateMs(a.v)-dateMs(b.v)||a.id.localeCompare(b.id);
 // Match exact customer identity, not name. A conflicting or duplicate phone is never guessed.
 function match(s:RecordRow,claimedId?:string):RecordRow|undefined{
  const m=mobile(s.v.customerMobile),direct=byId.get(claimedId??trim(s.v.customerId)),matches=m?byMobile.get(m)??[]:[];
  if(matches.length>1)return undefined;
  if(direct){const dm=mobile(direct.v.mobileNormalized??direct.v.mobile);if(m&&(!dm||dm!==m))return undefined;if(matches.length===1&&matches[0].id!==direct.id)return undefined;return direct;}
  return matches.length===1?matches[0]:undefined;
 }
 const valid=sales.filter(s=>String(s.v.status??'').toLowerCase()==='completed'&&channels.has(trim(s.v.channel).toLowerCase())&&!!trim(s.v.invoiceNo)&&dateMs(s.v)>0).sort(sort);
 for(const s of valid){
  const m=mobile(s.v.customerMobile),direct=byId.get(trim(s.v.customerId)),matches=m?byMobile.get(m)??[]:[],c=match(s);
  if(c){if(String(c.v.status??'active')==='active')latest.set(c.id,s);continue;}
  if(direct||matches.length){skippedSales++;continue;}
  if(!m||!trim(s.v.customerName)){skippedSales++;continue;}
  // If a canonical document exists but was not a valid matching profile, don't overwrite it.
  if(byId.has('mobile_'+m)){skippedSales++;continue;}
  const a=newGroups.get(m)??[];a.push(s);newGroups.set(m,a);
 }
 for(const [m,list] of newGroups){
  const first=list[0],last=list[list.length-1],f=first.v,l=last.v,channel=trim(f.channel).toLowerCase(),latestChannel=trim(l.channel).toLowerCase();
  const id='mobile_'+m;
  changes.set(id,{id,kind:'create',data:{name:trim(f.customerName),mobile:trim(f.customerMobile)||m,mobileNormalized:m,type:channel==='b2b'?'b2b':channel==='online'?'online':'retail',email:'',gstin:trim(f.customerGstin),billingAddress:trim(f.customerAddress),shippingAddress:trim(f.shippingAddress),city:trim(f.shippingCity),state:trim(f.shippingState??f.customerState),stateCode:trim(f.customerStateCode),pincode:trim(f.shippingPincode),postOffice:trim(f.shippingPostOffice),notes:'Imported from historical completed sales.',status:'active',source:'historical_sale_sync',acquisitionChannel:channel,lastPurchaseChannel:latestChannel,lastInvoiceNo:trim(l.invoiceNo),lastPurchaseAt:Timestamp.fromMillis(dateMs(l)),totalOrders:list.length}});
 }
 for(const [id,s] of latest){const c=byId.get(id)!.v,v=s.v,channel=trim(v.channel).toLowerCase(),invoiceNo=trim(v.invoiceNo);
  // Do not replace more recent recorded history or status.
  if((c.lastPurchaseAt?.toMillis?.()??0)>dateMs(v))continue;
  if(trim(c.lastPurchaseChannel).toLowerCase()===channel&&trim(c.lastInvoiceNo)===invoiceNo)continue;
  reconciled++;changes.set(id,{id,kind:'update',before:{lastPurchaseChannel:trim(c.lastPurchaseChannel),lastInvoiceNo:trim(c.lastInvoiceNo),lastPurchaseAt:c.lastPurchaseAt??null},data:{lastPurchaseChannel:channel,lastInvoiceNo:invoiceNo,lastPurchaseAt:Timestamp.fromMillis(dateMs(v))}});
 }
 const segmentIds=new Set<string>();
 for(const h of history){
  if(h.v.transferType!=='store_to_exhibition')continue;
  const s=salesById.get(trim(h.v.saleId));if(!s||String(s.v.status??'').toLowerCase()!=='completed'||trim(s.v.channel).toLowerCase()!=='exhibition'){unmatched++;continue;}
  const id=trim(h.v.after?.customerId??h.v.before?.customerId??s.v.customerId),m=mobile(s.v.customerMobile),matches=m?byMobile.get(m)??[]:[];
  if(matches.length>1){ambiguous++;continue;}
  const c=match(s,id);if(!c||String(c.v.status??'active')!=='active'){unmatched++;continue;}segmentIds.add(c.id);
 }
 for(const id of segmentIds){const c=byId.get(id)!.v;if(trim(c.crmSegmentChannel).toLowerCase()==='exhibition')continue;transferredSegments++;const previous=changes.get(id)??{id,kind:'update' as const,data:{},before:{}};previous.data.crmSegmentChannel='exhibition';previous.before={...previous.before,crmSegmentChannel:trim(c.crmSegmentChannel)};changes.set(id,previous);}
 const rows=[...changes.values()].sort((a,b)=>a.id.localeCompare(b.id));
 return {rows,summary:{created:newGroups.size,reconciled,transferredSegments,ambiguousTransferMatches:ambiguous,unmatchedTransferAudits:unmatched,skippedSales,mutationCount:rows.length,withinLimit:rows.length<=100}};
}
// Two-phase historical repair. Preview is read-only. Apply requires same reviewed digest
// and exact stable request receipt. No production invocation without owner approval.
export const syncHistoricalCustomers=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||!['preview','apply'].includes(d.action)||Object.keys(d).sort().join(',')!==(d.action==='preview'?'action':'action,requestId,reviewDigest')||(d.action==='apply'&&(typeof d.reviewDigest!=='string'||!/^[a-f0-9]{64}$/.test(d.reviewDigest)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))))throw new HttpsError('invalid-argument','Review the historical sync plan before applying.');
 const db=getFirestore(),staff=db.collection('users').doc(uid),apply=d.action==='apply',id=apply?hash(uid+':'+d.requestId.toLowerCase()):'',receipt=apply?db.collection('historicalCustomerSyncRequests').doc(id):null;
 if(!allowed((await staff.get()).data()))throw new HttpsError('permission-denied','Management approval required for historical customer sync.');
 return db.runTransaction(async tx=>{
  const [profile,prior]=await Promise.all([tx.get(staff),receipt?tx.get(receipt):Promise.resolve(null)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Management approval required for historical customer sync.');
  if(prior?.exists){const p=prior.data()!;if(p.uid!==uid||p.reviewDigest!==d.reviewDigest)throw new HttpsError('already-exists','Sync request already used.');return {applied:true,replayed:true,summary:p.summary};}
  const [customers,sales,history]=await Promise.all([tx.get(db.collection('customers').limit(5001)),tx.get(db.collection('sales').limit(5001)),tx.get(db.collection('salesEditHistory').limit(5001))]);
  if(customers.size>5000||sales.size>5000||history.size>5000)throw new HttpsError('resource-exhausted','Historical dataset exceeds safe review size. Use an indexed reviewed migration plan.');
  const rows=(s:typeof customers)=>s.docs.map(x=>({id:x.id,v:x.data()}));
  const plan=planHistoricalCustomers(rows(customers),rows(sales),rows(history)),reviewDigest=hash(JSON.stringify({uid,rows:plan.rows,summary:plan.summary}));
  if(!apply)return {applied:false,reviewDigest,summary:plan.summary};
  if(d.reviewDigest!==reviewDigest)throw new HttpsError('failed-precondition','Historical source or profile changed. Preview again before applying.');
  if(!plan.summary.withinLimit)throw new HttpsError('resource-exhausted','More than 100 changes need a separately reviewed migration batch. No customer changed.');
  const stamp=FieldValue.serverTimestamp();
  for(const c of plan.rows){const ref=db.collection('customers').doc(c.id);if(c.kind==='create')tx.create(ref,{...c.data,createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid});else tx.update(ref,{...c.data,updatedAt:stamp,updatedBy:uid});}
  tx.create(receipt!,{uid,reviewDigest,summary:plan.summary,createdAt:stamp});
  return {applied:true,replayed:false,summary:plan.summary};
 });
});
