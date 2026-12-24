import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
function paise(v:unknown):number|null{
 if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>10000000)return null;
 const n=Math.round(v*100);return Number.isSafeInteger(n)?n:null;
}
// Existing POS staff drawer opening with exact paise validation.
export const openCashierShift=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Active POS staff access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='openingCash,requestId'||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||paise(d.openingCash)===null||Math.abs(d.openingCash*100-Math.round(d.openingCash*100))>0.00001)throw new HttpsError('invalid-argument','Enter a valid non-negative opening cash float.');
 const amount=paise(d.openingCash)!;
 const shifts=db.collection('cashierShifts'),control=shifts.doc('active-control');
 const shift=shifts.doc(createHash('sha256').update(uid+':'+d.requestId.toLowerCase()).digest('hex'));
 return db.runTransaction(async tx=>{
  const [profile,current,prior]=await Promise.all([tx.get(profileRef),tx.get(control),tx.get(shift)]);
  const actor=profile.data();if(!allowed(actor))throw new HttpsError('permission-denied','Active POS staff access required.');
  if(prior.exists){
   const record=prior.data()!;
   if(record.cashierUid!==uid||paise(record.openingCash)!==amount)throw new HttpsError('already-exists','Opening request already used with different details.');
   return {opened:true,shiftId:shift.id,replayed:true,handover:Boolean(record.handoverFromShiftId)};
  }
  const ctl=current.data();
  if(ctl?.status==='open')throw new HttpsError('failed-precondition','A cashier shift is already open; resolve it before opening another.');
  if(ctl&&(ctl.status!=='closed'||ctl.activeShiftId!==null))throw new HttpsError('failed-precondition','Cash drawer control needs manager review.');
  const previousId=ctl?.lastClosedShiftId??null;
  if(previousId!==null&&!idOk(previousId))throw new HttpsError('failed-precondition','Previous shift reference is invalid.');
  if(previousId){
   const previous=(await tx.get(shifts.doc(previousId))).data();
   if(!previous||previous.status!=='reviewed')throw new HttpsError('failed-precondition','Previous cashier shift must be reconciled before opening the drawer.');
   const expected=paise(previous.closingCash);
   if(expected===null||expected!==amount)throw new HttpsError('failed-precondition','Opening float must match the previous verified closing cash.');
  }
  const stamp=FieldValue.serverTimestamp(),name=String(actor?.displayName??actor?.name??actor?.employeeName??'POS cashier');
  tx.create(shift,{cashierUid:uid,cashierName:name,status:'open',openingCash:amount/100,openedAt:stamp,openedAtClient:new Date().toISOString(),createdAt:stamp,createdBy:uid,handoverFromShiftId:previousId||null,handoverConfirmed:Boolean(previousId),handoverConfirmedBy:previousId?uid:null});
  tx.set(control,{status:'open',activeShiftId:shift.id,lastClosedShiftId:previousId||null,updatedAt:stamp,updatedBy:uid});
  return {opened:true,shiftId:shift.id,replayed:false,handover:Boolean(previousId)};
 });
 });
