import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller']);
const allowed=(u:any)=>u?.status==='active'&&roles.has(u.role);
const idOk=(s:unknown):s is string=>typeof s==='string'&&s.length>0&&s.length<=150&&!s.includes('/')&&s!=='.'&&s!=='..'&&!/^__.*__$/.test(s);
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const version=(v:any)=>v&&Number.isSafeInteger(v.seconds)&&Number.isSafeInteger(v.nanoseconds)&&v.nanoseconds>=0&&v.nanoseconds<1e9?{seconds:v.seconds,nanoseconds:v.nanoseconds}:null;
// Review-only, non-destructive archive. Resume is not an invoice and does not consume stock.
// Legacy deletes must be separately retired before production activation; checkout linkage/reload recovery still needs review.
export const transitionHeldPosBill=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','Active staff profile required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='action,expectedVersion,heldBillId,requestId'||!['resume','discard'].includes(d.action)||!idOk(d.heldBillId)||!version(d.expectedVersion)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Review the held bill before confirming.');
 const expected=version(d.expectedVersion),digest=hash({action:d.action,heldBillId:d.heldBillId,expected}),receipt=db.collection('posHeldTransitionRequests').doc(hash(uid+':'+d.requestId.toLowerCase())),held=db.collection('posHeldBills').doc(d.heldBillId),targetStatus=d.action==='resume'?'resumed':'discarded';
 return db.runTransaction(async tx=>{
  const [profile,prior,snap]=await Promise.all([tx.get(actor),tx.get(receipt),tx.get(held)]);
  const staff=profile.data(),bill=snap.data();
  if(!allowed(staff))throw new HttpsError('permission-denied','Active staff profile required.');
  if(!bill)throw new HttpsError('not-found','Held bill is no longer available.');
  if(staff!.role==='telecaller'&&bill.channel!=='online')throw new HttpsError('permission-denied','Telecaller drafts must use the online channel.');
  if(prior.exists){
   const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Held bill action already used.');
   if(bill.status!==targetStatus||bill.lastTransitionRequestId!==receipt.id||bill.transitionedBy!==uid)throw new HttpsError('failed-precondition','Held bill archival state changed. Review before proceeding.');
   return {saved:true,status:targetStatus,heldBillId:held.id,replayed:true};
  }
  if(bill.status!=='held'||JSON.stringify(version(bill.updatedAt))!==JSON.stringify(expected))throw new HttpsError('failed-precondition','Held bill changed or was already processed. Refresh.');
  if(!['store','online','b2b','exhibition'].includes(bill.channel))throw new HttpsError('failed-precondition','Held bill channel invalid.');
  if(d.action==='resume'){
   if(!Array.isArray(bill.cart)||!bill.cart.length||bill.cart.length>200)throw new HttpsError('failed-precondition','Held bill cart invalid.');
   const products=new Map<string,FirebaseFirestore.DocumentData>();
   for(const line of bill.cart){
    if(!line||!idOk(line.productId)||!Number.isSafeInteger(line.qty)||line.qty<1||line.qty>10000||typeof line.masterPrice!=='number'||!Number.isFinite(line.masterPrice)||line.masterPrice<0||typeof line.unitPrice!=='number'||!Number.isFinite(line.unitPrice)||line.unitPrice<0||!['pack','piece'].includes(line.saleUnit))throw new HttpsError('failed-precondition','Held bill line invalid.');
    if(!products.has(line.productId)){
     const p=(await tx.get(db.collection('products').doc(line.productId))).data();
     if(!p||p.status!=='active')throw new HttpsError('failed-precondition','A held product is no longer active.');
     products.set(line.productId,p);
    }
    if(line.saleUnit==='piece'&&(!Number.isInteger(products.get(line.productId)?.piecesPerPack)||Number(products.get(line.productId)?.piecesPerPack)<2))throw new HttpsError('failed-precondition','Product no longer supports piece billing.');
   }
  }
  const stamp=FieldValue.serverTimestamp();
  tx.update(held,{status:targetStatus,transitionedBy:uid,transitionedAt:stamp,lastTransitionRequestId:receipt.id,updatedAt:stamp,updatedBy:uid});
  tx.create(receipt,{uid,digest,heldBillId:held.id,action:d.action,status:targetStatus,createdAt:stamp});
  return {saved:true,status:targetStatus,heldBillId:held.id,replayed:false};
 });
});
