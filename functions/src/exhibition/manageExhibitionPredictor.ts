import {createHash} from 'node:crypto';
import {FieldPath,FieldValue,getFirestore,type Query,type QueryDocumentSnapshot,type Transaction} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {eventDays,isDate,isPlan,noSources,reconcileEvidence,needsProductMasterCost,type Raw,type Plan} from './exhibitionPredictorMath.js';
const roles=new Set(['owner','super_admin','manager']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const planKeys=['rentTotalPaise','rentPaidPaise','transportPaise','hotelPerNightPaise','hotelNights','otherFixedPaise','otherDailyPaise','desiredProfitTotalPaise','marginBasisPoints'] as const;
const canonicalPlan=(p:Plan):Plan=>Object.fromEntries(planKeys.map(k=>[k,p[k]])) as Plan;
const exactKeys=(p:any,keys:string)=>p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).sort().join(',')===keys;
class SourceCap extends Error{}
const PAGE=200,SALE_CAP=3000,CREDIT_CAP=3000,EXPENSE_CAP=3000,PRODUCT_CAP=500;
async function allRows(tx:Transaction,input:Query,max:number):Promise<Raw[]>{
 const query=input.orderBy(FieldPath.documentId()),rows:Raw[]=[];let cursor:QueryDocumentSnapshot|undefined;
 for(;;){
  const next=cursor?query.startAfter(cursor):query;
  // Read one extra to prove exact completeness at the cap.
  const snap=await tx.get(next.limit(Math.min(PAGE,max-rows.length+1)));
  if(rows.length+snap.size>max)throw new SourceCap();
  rows.push(...snap.docs.map(d=>({id:d.id,data:d.data()})));
  if(snap.size<Math.min(PAGE,max-(rows.length-snap.size)+1))return rows;
  cursor=snap.docs.at(-1);
  if(!cursor)return rows;
 }
}
const eventData=(id:string,v:any)=>{
 if(!v||typeof v.eventName!=='string'||!v.eventName.trim()||v.isPosConfig===true||!['active','closed','planned','draft','upcoming'].includes(v.status)||!eventDays(v.startDate,v.endDate).length)throw new HttpsError('failed-precondition','Exhibition event or dates require review (maximum 120 days).');
 return {id,eventName:v.eventName,startDate:v.startDate as string,endDate:v.endDate as string,status:v.status as string};
};
const readPlan=(v:any,eventId:string)=>{
 if(!v)return null;
 if(v.eventId!==eventId||!isPlan(v.plan)||!Number.isSafeInteger(v.version)||v.version<1||!isDate(v.eventStartDate)||!isDate(v.eventEndDate))throw new HttpsError('failed-precondition','Saved exhibition plan requires review.');
 return {version:v.version as number,plan:canonicalPlan(v.plan),eventStartDate:v.eventStartDate,eventEndDate:v.eventEndDate};
};
// Planning metadata only. Neither action writes any sale, expense, payment,
// inventory, accounting or existing event document. Default-denied collections.
export const manageExhibitionPredictor=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',timeoutSeconds:120},
 async request=>{
  const uid=request.auth?.uid;
  if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
  const db=getFirestore(),profileRef=db.collection('users').doc(uid);
  if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Exhibition management access is required.');
  const d=request.data;
  if(!d||typeof d!=='object'||!validId(d.eventId))throw new HttpsError('invalid-argument','Select a canonical exhibition.');
  const eventRef=db.collection('exhibitionEvents').doc(d.eventId),planRef=db.collection('exhibitionPredictorPlans').doc(d.eventId);
  if(d.action==='load'){
   if(!exactKeys(d,'action,asOf,eventId')||!isDate(d.asOf)||d.asOf>today())throw new HttpsError('invalid-argument','Use a valid review date, no later than today in India.');
   return db.runTransaction(async tx=>{
    const [profile,eventSnap,planSnap]=await Promise.all([tx.get(profileRef),tx.get(eventRef),tx.get(planRef)]);
    if(!allowed(profile.data()))throw new HttpsError('permission-denied','Exhibition management access is required.');
    if(!eventSnap.exists)throw new HttpsError('not-found','Exhibition event not found.');
    const event=eventData(eventSnap.id,eventSnap.data()),saved=readPlan(planSnap.data(),event.id);
    let evidence;
    try{
     const sales=await allRows(tx,db.collection('sales').where('exhibitionId','==',event.id),SALE_CAP);
     const saleIds=sales.filter(s=>s.data.exhibitionId===event.id&&s.data.channel==='exhibition').map(s=>s.id);
     const notes:Raw[]=[];
     for(let i=0;i<saleIds.length;i+=30)notes.push(...await allRows(tx,db.collection('customerCreditNotes').where('saleId','in',saleIds.slice(i,i+30)),CREDIT_CAP-notes.length));
     const expenses=await allRows(tx,db.collection('expenses').where('exhibitionId','==',event.id),EXPENSE_CAP);
     // Read only exact Product Master IDs referenced by eligible missing-cost lines.
     // These are forecast inputs, never written back to an invoice or inventory.
     const productIds=new Set<string>();
     for(const {data:s} of sales){
      if(s.exhibitionId!==event.id||s.channel!=='exhibition'||s.status!=='completed'||!isDate(s.saleDate)||s.saleDate<event.startDate||s.saleDate>event.endDate||s.saleDate>d.asOf||!Array.isArray(s.items))continue;
      for(const item of s.items)if(validId(item?.productId)&&needsProductMasterCost(item,s))productIds.add(item.productId);
     }
     const products=new Map<string,Record<string,any>>();
     if(productIds.size<=PRODUCT_CAP){
      const ids=[...productIds].sort();
      for(let i=0;i<ids.length;i+=100){
       const refs=ids.slice(i,i+100).map(id=>db.collection('products').doc(id));
       for(const product of await tx.getAll(...refs))if(product.exists){const v=product.data()!;products.set(product.id,{purchaseCost:v.purchaseCost,piecesPerPack:v.piecesPerPack});}
      }
     }
     evidence=reconcileEvidence(event,d.asOf,sales,notes,expenses,products);
    }catch(e){evidence=noSources(d.asOf,e instanceof SourceCap?'Source limit reached. No partial sales/profit totals calculated.':'Event source evidence unavailable. Retry before using recovery targets.');}
    return {event,saved,evidence,planPeriodMatches:!saved||saved.eventStartDate===event.startDate&&saved.eventEndDate===event.endDate};
   },{readOnly:true});
  }
  if(d.action!=='save'||!exactKeys(d,'action,eventEndDate,eventId,eventStartDate,expectedVersion,plan,requestId')||!isDate(d.eventStartDate)||!isDate(d.eventEndDate)||!Number.isSafeInteger(d.expectedVersion)||d.expectedVersion<0||d.expectedVersion>=1000000||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!isPlan(d.plan))throw new HttpsError('invalid-argument','Enter valid plan amounts. An optional fallback margin must be between 0% and 100%.');
  const plan=canonicalPlan(d.plan),requestId=d.requestId.toLowerCase(),requestRef=planRef.collection('requests').doc(hash(uid+':'+requestId));
  const digest=hash(JSON.stringify([uid,d.eventId,d.eventStartDate,d.eventEndDate,d.expectedVersion,plan]));
  return db.runTransaction(async tx=>{
   const [profile,eventSnap,current,prior]=await Promise.all([tx.get(profileRef),tx.get(eventRef),tx.get(planRef),tx.get(requestRef)]);
   if(!allowed(profile.data()))throw new HttpsError('permission-denied','Exhibition management access is required.');
   if(!eventSnap.exists)throw new HttpsError('not-found','Exhibition event not found.');
   if(prior.exists){const receipt=prior.data()!;if(receipt.digest!==digest||receipt.uid!==uid)throw new HttpsError('already-exists','This plan request ID was already used with another payload.');return receipt.result;}
   const event=eventData(eventSnap.id,eventSnap.data());
   if(event.status==='closed')throw new HttpsError('failed-precondition','Closed exhibition plans are read-only.');
   if(event.startDate!==d.eventStartDate||event.endDate!==d.eventEndDate)throw new HttpsError('failed-precondition','Exhibition dates changed. Refresh before saving.');
   const previous=readPlan(current.data(),event.id);
   if((previous?.version??0)!==d.expectedVersion)throw new HttpsError('aborted','Plan changed on another device. Reload before saving.');
   const version=d.expectedVersion+1,revisionRef=planRef.collection('revisions').doc(String(version));
   const result={saved:true,version,plan,eventStartDate:event.startDate,eventEndDate:event.endDate};
   const record={eventId:event.id,version,plan,eventStartDate:event.startDate,eventEndDate:event.endDate,updatedBy:uid,updatedAt:FieldValue.serverTimestamp()};
   tx.set(planRef,record);
   tx.create(revisionRef,{...record,requestId});
   tx.create(requestRef,{uid,digest,result,createdAt:FieldValue.serverTimestamp()});
   return result;
  });
 });
