import { createHash } from 'node:crypto';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
const ROLES=new Set(['super_admin','owner','manager','inventory_manager']);
const MAX_LINES=500;
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
function invalid(message:string):never{throw new HttpsError('invalid-argument',message);}
function id(value:unknown,label:string):string{if(typeof value!=='string'||!/^[a-zA-Z0-9_-]{1,150}$/.test(value))invalid('Invalid '+label+'.');return value;}
function reqId(value:unknown):string{if(typeof value!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value))invalid('Invalid save request ID.');return value.toLowerCase();}
function hasRole(profile:any):boolean{return profile?.status==='active'&&ROLES.has(String(profile.role??''));}
function date(value:unknown):string{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||Number.isNaN(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value)invalid('Invalid count date.');
 return value;
}
type InputLine={batchId:string;expectedQty:number;countedQty:number};
function inputs(value:unknown):InputLine[]{
 if(!Array.isArray(value)||!value.length||value.length>MAX_LINES)invalid('Enter 1–'+MAX_LINES+' batch lines. Large counts require separate reviewed sessions.');
 const seen=new Set<string>();return value.map((line:any)=>{
  if(!line||typeof line!=='object'||Array.isArray(line)||Object.keys(line).some(k=>!['batchId','expectedQty','countedQty'].includes(k)))invalid('Invalid count line.');
  const batchId=id(line.batchId,'batch ID');if(seen.has(batchId))invalid('Duplicate batch line.');seen.add(batchId);
  const expectedQty=line.expectedQty,countedQty=line.countedQty;
  if(typeof expectedQty!=='number'||!Number.isFinite(expectedQty)||expectedQty<=0||expectedQty>1e9||typeof countedQty!=='number'||!Number.isSafeInteger(countedQty)||countedQty<0||countedQty>1e9)invalid('Invalid counted quantity or original stock quantity.');
  return {batchId,expectedQty,countedQty};
 });
}
function bounded(value:unknown,max:number,label:string):string{const v=String(value??'');if(v.length>max)throw new HttpsError('failed-precondition','Invalid master '+label+'.');return v;}

export const saveInventoryCount=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
   const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
   const db=getFirestore();const profileRef=db.collection('users').doc(uid);
   if(!hasRole((await profileRef.get()).data()))throw new HttpsError('permission-denied','Your role cannot save inventory counts.');
   const input=request.data;
   if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['requestId','countDate','status','remarks','lines','countId','expectedUpdatedAt','expectedLastSaveRequestId'].includes(k)))invalid('Invalid count request fields.');
   const requestId=reqId(input?.requestId),countDate=date(input?.countDate);
   const status=input?.status;if(status!=='draft'&&status!=='submitted')invalid('Choose draft or submit for review.');
   const remarks=typeof input?.remarks==='string'?input.remarks.trim():'';
   if(remarks.length>4000||(status==='submitted'&&!remarks))invalid('Enter count remarks before submitting for review.');
   const lines=inputs(input?.lines);
   // Existing approval requires whole expected quantities. Do not submit a fractional
   // count that the existing approval transaction cannot safely approve.
   if(status==='submitted'&&lines.some(l=>!Number.isInteger(l.expectedQty)))invalid('A batch has fractional pack stock. Reconcile the unit quantities before submitting this count.');
   const countId=input?.countId===undefined?hash(uid+':'+requestId):id(input.countId,'count ID');
   const ref=db.collection('inventoryCounts').doc(countId);
   const fingerprint=hash(JSON.stringify({status,countDate,remarks,lines}));
   return db.runTransaction(async tx=>{
     const [staff,snap]=await Promise.all([tx.get(profileRef),tx.get(ref)]);
     if(!hasRole(staff.data()))throw new HttpsError('permission-denied','Your role cannot save inventory counts.');
     const current=snap.data();
     if(current){
       if(current.createdBy!==uid)throw new HttpsError('permission-denied','Only the draft creator can save it.');
       if(current.lastSaveRequestId===requestId){
         if(current.lastSaveFingerprint!==fingerprint)throw new HttpsError('already-exists','This request was already used. Reload the count rather than retrying changed values.');
         return {id:ref.id,status:String(current.status),updatedAt:current.updatedAt?.toMillis?.()??null,replayed:true};
       }
       if(input?.countId===undefined||current.status!=='draft')throw new HttpsError('failed-precondition','This count is no longer editable.');
       if((current.updatedAt?.toMillis?.()??null)!==input.expectedUpdatedAt||(input.expectedLastSaveRequestId!==undefined&&current.lastSaveRequestId!==input.expectedLastSaveRequestId))throw new HttpsError('failed-precondition','Count changed. Reload the draft before saving.');
     }else if(input?.countId!==undefined)throw new HttpsError('not-found','Count draft not found.');
     const batches=await tx.get(db.collection('inventoryBatches').where('remainingQty','>',0).limit(MAX_LINES+1));
     if(batches.size!==lines.length||batches.size>MAX_LINES)throw new HttpsError('failed-precondition','Active batch list changed or the count is too large. Refresh inventory and recount.');
     const byId=new Map(batches.docs.map(b=>[b.id,b.data()]));
     const canonical=lines.map(l=>{
       const batch=byId.get(l.batchId);
       if(!batch||typeof batch.remainingQty!=='number'||batch.remainingQty!==l.expectedQty)throw new HttpsError('failed-precondition','Stock changed for a counted batch. Refresh inventory and recount.');
       const productId=id(batch.productId,'inventory product ID');
       return {batchId:l.batchId,productId,productName:bounded(batch.productName,300,'product name'),sku:bounded(batch.sku,150,'SKU'),batchNo:bounded(batch.batchNo,150,'batch number'),expectedQty:l.expectedQty,countedQty:l.countedQty,variance:l.countedQty-l.expectedQty};
     });
     const updatedAt=Timestamp.now();
     const payload={status,countDate,lines:canonical,remarks,updatedAt,updatedBy:uid,lastSaveRequestId:requestId,lastSaveFingerprint:fingerprint};
     if(current)tx.update(ref,payload);
     else tx.create(ref,{...payload,createdAt:FieldValue.serverTimestamp(),createdBy:uid});
     return {id:ref.id,status,updatedAt:updatedAt.toMillis(),replayed:false};
   });
 }
);

