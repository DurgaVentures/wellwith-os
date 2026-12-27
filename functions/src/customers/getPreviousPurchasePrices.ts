import {FieldPath,getFirestore,type Query,type QueryDocumentSnapshot,type Transaction} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {mergePreviousPrices} from '../customerStore/previousPurchasePricing.js';
import {repeatPurchaseUnitPrice,indiaOfferDate} from '../customerStore/quantityPricing.js';
import {summarizeLastActualPrices} from './lastActualSellingPrices.js';
import {readActualReturnEvidence} from './actualReturnEvidence.js';
const roles=new Set(['owner','super_admin','manager','cashier','accounts','marketing','inventory_manager','dispatch','hr','telecaller']);
const channels=new Set(['store','exhibition','online','b2b']);
const norm=(v:unknown)=>{let m=String(v??'').replace(/\D/g,'');if(m.length===12&&m.startsWith('91'))m=m.slice(2);if(m.length===11&&m.startsWith('0'))m=m.slice(1);return m;};
const key=(v:unknown):v is string=>typeof v==='string'&&!!v&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const date=(v:unknown)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v?v:'';
const stamp=(v:any)=>typeof v?.toMillis==='function'&&Number.isFinite(v.toMillis())?v.toMillis():0;
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0;
type Entry={id:string;data:Record<string,any>};
type Suggestion={price:number;originalPrice:number;source:'wellwith'|'vyapar';basis:'invoice'|'paid_order'|'history'};
type Candidate={price:number;date:string;timestamp:number;basis:'invoice'|'paid_order';uncertain:boolean};
const unavailable=(message:string)=>({prices:{},actualPrices:[],lookupStatus:'unavailable',message});
const MAX_SALES=2000,MAX_HISTORY=1000,MAX_ORDERS=1000,PAGE=100;

// Equality filter + document-ID cursor is complete even for old rows with no
// createdAt field. Fetch one extra row at the bound; never use partial data.
async function all(tx:Transaction,q:Query,max:number):Promise<QueryDocumentSnapshot[]>{
 const out:QueryDocumentSnapshot[]=[];let last:QueryDocumentSnapshot|undefined;
 while(true){
  let page=q.orderBy(FieldPath.documentId()).limit(Math.min(PAGE,max+1-out.length));
  if(last)page=page.startAfter(last);
  const snap=await tx.get(page);
  if(!snap.size)return out;
  out.push(...snap.docs);
  if(out.length>max)throw new HttpsError('resource-exhausted','Full purchase history exceeds the reviewed lookup limit.');
  if(snap.size<Math.min(PAGE,max+1-(out.length-snap.size)))return out;
  last=snap.docs.at(-1);
 }
}
const rows=(docs:QueryDocumentSnapshot[]):Entry[]=>docs.map(s=>({id:s.id,data:s.data()}));
const belongs=(v:Record<string,any>,seg:'retail'|'b2b')=>{const channel=String(v.channel??v.transactionChannel??'').toLowerCase();return channels.has(channel)&&(channel==='b2b')===(seg==='b2b');};
export const getPreviousPurchasePrices=onCall({cors:callableCors,region:'asia-south1',timeoutSeconds:120,serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const d=request.data,db=getFirestore();
 if(!d||Object.keys(d).sort().join(',')!=='channel,customerId'||!key(d.customerId)||!channels.has(d.channel))throw new HttpsError('invalid-argument','Select a customer and billing channel.');
 try{return await db.runTransaction(async tx=>{
  const actor=await tx.get(db.doc('users/'+uid));
  if(actor.get('status')!=='active'||!roles.has(actor.get('role')))throw new HttpsError('permission-denied','Billing staff only.');
  const customer=await tx.get(db.doc('customers/'+d.customerId)),m=norm(customer.get('mobile'));
  if(!customer.exists||String(customer.get('status')??'active')!=='active'||! /^[6-9]\d{9}$/.test(m)||norm(customer.get('mobileNormalized')??m)!==m)return unavailable('Customer identity cannot be verified. Review the registered customer.');
  const seg=d.channel==='b2b'?'b2b':'retail',mobiles=[m,'+91'+m,'91'+m,'0'+m];
  const [salesDocs,histDocs,ordersDocs]=await Promise.all([
   all(tx,db.collection('sales').where('customerId','==',customer.id),MAX_SALES),
   all(tx,db.collection('previousPurchases').where('customerId','==',customer.id),MAX_HISTORY),
   seg==='retail'?all(tx,db.collection('customerStoreOrders').where('customerId','==',customer.id),MAX_ORDERS):Promise.resolve([])]);
  // Mobile-only legacy invoices never silently cross customer IDs. The
  // registered ID remains authoritative; unlinked history is flagged instead.
  const legacy=await Promise.all(mobiles.map(v=>all(tx,db.collection('sales').where('customerMobile','==',v),MAX_SALES)));
  const legacyReview=legacy.flat().some(r=>!r.get('customerId')&&norm(r.get('customerMobile'))===m&&belongs(r.data(),seg));
  const allSales=rows(salesDocs),orders=rows(ordersDocs);
  const invoiceCounts=new Map<string,number>();
  for(const {data:v} of allSales)if(typeof v.invoiceNo==='string'&&v.invoiceNo)invoiceCounts.set(v.invoiceNo,(invoiceCounts.get(v.invoiceNo)??0)+1);
  // Preserve global duplicate-number rejection, but scope actual-price
  // ambiguity and return review to the requested billing segment only.
  const scoped=allSales.filter(s=>belongs(s.data,seg));
  const duplicateInvoice=scoped.some(s=>(invoiceCounts.get(s.data.invoiceNo)??0)>1);
  const sales=scoped.filter(s=>(invoiceCounts.get(s.data.invoiceNo)??0)<=1);
  let malformedInvoice=false;const malformedProducts=new Set<string>();
  // Ignore genuinely unpaid/cancelled/free records, but don't infer a reusable
  // price when an otherwise eligible paid invoice has incomplete provenance.
  for(const {data:v} of sales){
   const total=Number(v.total??v.subtotal??0);
   if(v.status!=='completed'||!(v.paymentStatus==='paid'||total>0&&Number(v.paidAmount)>=total))continue;
   if(!Array.isArray(v.items)){malformedInvoice=true;continue;}
   const paidLines=v.items.filter((i:any)=>i&&i.isFree!==true&&i.lineType!=='free_item');
   if(!paidLines.length)continue;
   if(!date(v.saleDate)||typeof v.invoiceNo!=='string'||!v.invoiceNo){malformedInvoice=true;continue;}
   const online=String(v.channel??v.transactionChannel??'').toLowerCase()==='online'&&v.source==='customer_store_order'&&key(v.sourceOrderId);
   for(const line of paidLines){
    if(!key(line.productId)){malformedInvoice=true;continue;}
    const unit=line.saleUnit??(online?'pack':''),paise=positive(line.unitPrice)?Math.round(line.unitPrice*100):0;
    if(!['pack','piece'].includes(unit)||!positive(line.quantity)||!paise||!Number.isSafeInteger(paise)||Math.abs(line.unitPrice*100-paise)>0.00001||!positive(line.lineTotal)||Math.abs(Math.round(line.quantity*paise)-Math.round(line.lineTotal*100))>1)malformedProducts.add(line.productId);
   }
  }

  const history=rows(histDocs).filter(h=>h.data.segment===seg);
  const returns=await readActualReturnEvidence(db,tx,sales.map(s=>s.id));
  for(const s of sales){
   // A credit marker with missing canonical evidence must never silently
   // become an automatically reusable price.
   const v=s.data,credit=v.lastCreditNoteId||v.lastSalesReturnId||Number(v.creditNoteAmount??0)>0;
   if(credit&&!returns.has(s.id))returns.set(s.id,{productIds:new Set(),unknown:true,stockQty:new Map(),proven:false});
   const evidence=returns.get(s.id);
   if(evidence&&v.creditNoteByProduct&&typeof v.creditNoteByProduct==='object'){
    for(const [p,amount] of Object.entries(v.creditNoteByProduct))if(Number(amount)>0&&!evidence.productIds.has(p)){evidence.productIds.add(p);evidence.proven=false;}
   }
  }
  const actual=summarizeLastActualPrices(customer.id,sales,history,returns);
  const actualPrices=actual.rows.filter(r=>r.segment===seg);
  const productIds=new Set<string>([...actualPrices.map(x=>x.productId),...history.map(x=>x.data.productId),...orders.flatMap(x=>Array.isArray(x.data.items)?x.data.items.map((i:any)=>i.productId??i.id):[])].filter(key));
  if(productIds.size>500)return unavailable('This customer has more products than the reviewed lookup limit. Review purchase history manually.');
  const products=productIds.size?await tx.getAll(...[...productIds].map(id=>db.doc('products/'+id))):[];
  const byId=new Map(products.map(s=>[s.id,s]));
  const candidates=new Map<string,Candidate>();
  function add(id:string,c:Candidate){
   const old=candidates.get(id),order=old?c.date.localeCompare(old.date):1;
   const rank=order||(!old?1:c.timestamp&&old.timestamp?Math.sign(c.timestamp-old.timestamp):0);
   if(!old||rank>0)candidates.set(id,c);
   else if(rank===0&&(old.price!==c.price||old.uncertain!==c.uncertain))old.uncertain=true;
  }
  // Reuse #557's exact-linked reducer to choose the latest eligible actual
  // invoice/segment/unit; history only fills missing trusted suggestions.
  for(const row of actualPrices){
   if(row.unit!=='pack'||row.source!=='wellwith')continue;
   const p=byId.get(row.productId),s=sales.find(x=>x.data.invoiceNo===row.invoiceNo);
   const item=s?.data.items?.find((i:any)=>i.productId===row.productId&&
    (i.saleUnit==='pack'||(i.saleUnit==null&&s.data.channel==='online'&&s.data.source==='customer_store_order'))&&Math.round(Number(i.unitPrice)*100)===row.pricePaise);
   if(!s||!p?.exists||!item)continue;
   const trusted=String(s.data.channel??s.data.transactionChannel??'').toLowerCase()==='online'&&s.data.source==='customer_store_order'&&key(s.data.sourceOrderId);
   const price=repeatPurchaseUnitPrice(item,trusted);
   add(row.productId,{price,date:row.date,timestamp:stamp(s.data.createdAt),basis:'invoice',uncertain:!!row.returnNote||!positive(price)});
  }
  // An order associated with any linked invoice cannot override that invoice,
  // including cancelled/returned invoices. A captured pre-invoice order may
  // inform the existing pack suggestion, but is not an actual billed price.
  const linked=new Set(allSales.filter(s=>s.data.source==='customer_store_order'&&key(s.data.sourceOrderId)).map(s=>s.data.sourceOrderId));
  if(seg==='retail')for(const {id,data:v} of orders){
   if(linked.has(id)||v.customerId!==customer.id||!['paid_pending_stock_check','completed','delivered'].includes(String(v.status??'').toLowerCase())||String(v.payment?.status??'').toLowerCase()!=='captured'||!Array.isArray(v.items))continue;
   if(v.saleId||v.invoiceNo)continue;
   const ts=stamp(v.createdAt);if(!ts)continue;
   for(const line of v.items){
    const id=String(line.productId??line.id??'');
    if(!byId.get(id)?.exists||line.saleUnit==='piece'||line.isFree===true||line.lineType==='free_item'||!positive(line.quantity)||!positive(line.unitPrice))continue;
    const price=repeatPurchaseUnitPrice(line,true);
    add(id,{price,date:indiaOfferDate(new Date(ts)),timestamp:ts,basis:'paid_order',uncertain:!positive(price)});
   }
  }
  // Preserve the old pack-only history fallback including exact master-unit
  // comparison. Block fallback where actual evidence was uncertain.
  const latest=new Map<string,{price:number;timestamp:number}>();
  for(const [id,c] of candidates)latest.set(id,{price:c.uncertain?NaN:c.price,timestamp:c.timestamp});
  for(const r of actualPrices)if(r.unit==='pack'&&r.source==='wellwith'&&!latest.has(r.productId))latest.set(r.productId,{price:NaN,timestamp:0});
  // The original helper consumes QuerySnapshot; all pages were fully read.
  const segmentHistory=histDocs.filter(h=>h.get('segment')===seg);
  const historical={size:segmentHistory.length,docs:segmentHistory} as unknown as FirebaseFirestore.QuerySnapshot;
  mergePreviousPrices(historical,products,latest,seg);
  const prices:Record<string,Suggestion>={};
  for(const [id,v] of latest){
   // The shared reducer reports conflicts without keys. Do not return any
   // suggested prices when a conflicting latest record cannot be isolated.
   if(actual.ambiguousPrices||duplicateInvoice||legacyReview||malformedInvoice)break;
   if(malformedProducts.has(id))continue;
   const p=byId.get(id),c=candidates.get(id);
   if(!p?.exists||p.get('status')!=='active'||!positive(v.price))continue;
   const floor=seg==='b2b'?Math.max(0,Number(p.get('b2bPrice')??0)):Math.max(0,Number(p.get('minimumOnlinePrice')??0));
   const adjusted=Math.max(v.price,Number.isFinite(floor)?floor:0);
   prices[id]={price:adjusted,originalPrice:v.price,source:c?'wellwith':'vyapar',basis:c?.basis??'history'};
  }
  // This billing callable has broader established staff roles than Customer
  // Master's owner/manager/Accounts summary. Expose ONLY the same customer's
  // requested-segment product/unit and pricing evidence required for billing,
  // not invoice number, date, channel, quantities or return details.
  const safeActual=actualPrices.map(r=>({productId:r.productId,unit:r.unit,unitLabel:r.unitLabel,pricePaise:r.pricePaise,source:r.source,reviewRequired:!!r.returnNote||malformedInvoice||malformedProducts.has(r.productId)}));
  return {prices,actualPrices:safeActual,lookupStatus:legacyReview||actual.ambiguousPrices||duplicateInvoice||malformedInvoice||malformedProducts.size?'review':'complete',message:legacyReview?'Unlinked mobile-only invoices require customer identity review. Verified linked prices are shown; automatic suggestions are paused.':actual.ambiguousPrices||duplicateInvoice?'Some prices have conflicting latest records; automatic suggestions are paused pending review.':malformedInvoice||malformedProducts.size?'Some paid invoice details could not be verified; automatic suggestions for affected prices are paused.':''};
 },{readOnly:true});}catch(error){
  if(error instanceof HttpsError&&['permission-denied','unauthenticated','invalid-argument'].includes(error.code))throw error;
  if(error instanceof HttpsError&&error.code==='resource-exhausted')return unavailable(error.message);
  throw error;
 }
});
