import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,Timestamp} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const allowed=(p:any)=>p?.status==='active'&&['super_admin','owner','accounts'].includes(p.role);
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v)&&v!=='active-control';
const paise=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=10000000&&Math.abs(v*100-Math.round(v*100))<0.00001?Math.round(v*100):null;

// Initialize the existing empty handover pointer only. No cash or journal mutations.
export const initializeCashHandoverBaseline=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='expectedClosingCash,requestId,shiftId'||!validId(d.shiftId)||paise(d.expectedClosingCash)===null||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Review the latest reconciled shift and closing cash.');
 const db=getFirestore(),profile=db.collection('users').doc(uid),shifts=db.collection('cashierShifts'),control=shifts.doc('active-control');
 if(!allowed((await profile.get()).data()))throw new HttpsError('permission-denied','Active accounting access required.');
 const value=paise(d.expectedClosingCash)!,digest=createHash('sha256').update(JSON.stringify({shiftId:d.shiftId,value})).digest('hex');
 const receipt=db.collection('cashHandoverBaselineRequests').doc(createHash('sha256').update(uid+':'+d.requestId.toLowerCase()).digest('hex'));
 return db.runTransaction(async tx=>{
  const [actor,ctl,prior]=await Promise.all([tx.get(profile),tx.get(control),tx.get(receipt)]);
  if(!allowed(actor.data()))throw new HttpsError('permission-denied','Active accounting access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','This request was used for different details.');return {initialized:true,replayed:true,shiftId:p.shiftId,closingCash:p.closingCash};}
  const state=ctl.data();
  if(!state||state.status!=='closed'||state.activeShiftId!=null)throw new HttpsError('failed-precondition','Drawer control is not closed. Refresh and review.');
  if(state.lastClosedShiftId!=null){if(typeof state.lastClosedShiftId!=='string'||!validId(state.lastClosedShiftId))throw new HttpsError('failed-precondition','Existing handover pointer is invalid.');return {initialized:false,replayed:false,shiftId:state.lastClosedShiftId};}
  const [unreviewed,latest]=await Promise.all([
   tx.get(shifts.where('status','in',['open','pending_review']).limit(1)),
   tx.get(shifts.orderBy('openedAt','desc').limit(2))
  ]);
  // Missing or tied timestamps are not safe to guess; review the source records.
  const first=latest.docs[0],second=latest.docs[1],record=first?.data();
  const opened=record?.openedAt,secondOpened=second?.data().openedAt;
  if(!unreviewed.empty||!first||first.id!==d.shiftId||record?.status!=='reviewed'||!(opened instanceof Timestamp)||(secondOpened instanceof Timestamp&&opened.isEqual(secondOpened))||paise(record.closingCash)!==value)throw new HttpsError('failed-precondition','The latest reconciled shift or cash count changed. Refresh and review before initializing.');
  const stamp=FieldValue.serverTimestamp();
  tx.update(control,{lastClosedShiftId:first.id,updatedAt:stamp,updatedBy:uid});
  tx.create(receipt,{uid,digest,shiftId:first.id,closingCash:value/100,createdAt:stamp});
  return {initialized:true,replayed:false,shiftId:first.id,closingCash:value/100};
 });
 });
