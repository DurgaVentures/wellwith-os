import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {isAutomaticallyClosed} from './automaticCounterClose.js';
import {eventDrawerScope,scopedKeys,drawerControl,drawerScopeFields,sameDrawerScope,validateEventDrawer,isReviewedExhibitionDrawer} from './exhibitionDrawer.js';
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
 const d=request.data,versioned=d?.handoverVersion===1,eventId=eventDrawerScope(d),scope=drawerScopeFields(eventId);
 if(d?.action==='list_current_handover_mismatches'){
  if(!scopedKeys(d,'action',eventId))throw new HttpsError('invalid-argument','Select current counter discrepancies only.');
  return db.runTransaction(async tx=>{
   const [profile,control]=await Promise.all([tx.get(profileRef),tx.get(drawerControl(db,eventId))]);
   if(!allowed(profile.data())||!['super_admin','owner','manager','accounts'].includes(String(profile.get('role'))))throw new HttpsError('permission-denied','Finance leadership required.');
   const c=control.data(),prior=c?.lastClosedShiftId;
   if(!idOk(prior)||c?.status!=='closed'||c.activeShiftId!==null)return {previousShiftId:null,rows:[],more:false};
   const rows=await tx.get(db.collection('cashierHandoverMismatches').where('previousShiftId','==',prior).limit(21));
   return {previousShiftId:prior,rows:rows.docs.slice(0,20).map(row=>({id:row.id,uid:row.get('uid'),actorName:row.get('actorName'),countedCash:row.get('countedCash'),expectedCash:row.get('expectedCash'),variance:row.get('variance'),reason:row.get('reason'),createdAt:row.get('createdAt')?.toMillis?.()??null})),more:rows.size>20};
  });
 }
 if(!d||typeof d!=='object'||Array.isArray(d)||!scopedKeys(d,versioned?'expectedPreviousShiftId,handoverVersion,mismatchReason,openingCash,requestId':'openingCash,requestId',eventId)||(versioned&&(d.expectedPreviousShiftId!==null&&!idOk(d.expectedPreviousShiftId)||typeof d.mismatchReason!=='string'||d.mismatchReason.trim().length>1000))||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||paise(d.openingCash)===null||Math.abs(d.openingCash*100-Math.round(d.openingCash*100))>0.00001)throw new HttpsError('invalid-argument','Enter a valid non-negative opening cash float.');
 const amount=paise(d.openingCash)!;
 const shifts=db.collection('cashierShifts'),control=drawerControl(db,eventId);
 const shift=shifts.doc(createHash('sha256').update(uid+':'+d.requestId.toLowerCase()+(eventId?':exhibition:'+eventId:'')).digest('hex'));
 const reason=versioned?d.mismatchReason.trim():'';
 const digest=versioned?createHash('sha256').update(JSON.stringify([uid,amount,d.expectedPreviousShiftId,reason])).digest('hex'):null;
 const mismatchRef=db.doc('cashierHandoverMismatches/'+shift.id);
 return db.runTransaction(async tx=>{
  const [profile,current,prior,mismatch,event]=await Promise.all([tx.get(profileRef),tx.get(control),tx.get(shift),tx.get(mismatchRef),eventId?tx.get(db.doc('exhibitionEvents/'+eventId)):Promise.resolve(null)]);
  const actor=profile.data();if(!allowed(actor))throw new HttpsError('permission-denied','Active POS staff access required.');
  if(mismatch.exists){const r=mismatch.data()!;if(!versioned||r.uid!==uid||r.digest!==digest)throw new HttpsError('already-exists','Opening request already used with different details.');return {opened:false,mismatchRecorded:true,replayed:true,mismatchId:mismatchRef.id,previousShiftId:r.previousShiftId,expectedCash:r.expectedCash,countedCash:r.countedCash};}
  if(prior.exists){
   const record=prior.data()!;
   if(!sameDrawerScope(record,eventId)||record.cashierUid!==uid||paise(record.openingCash)!==amount||(record.handoverRequestDigest??null)!==digest)throw new HttpsError('already-exists','Opening request already used with different details.');
   return {opened:true,shiftId:shift.id,replayed:true,handover:Boolean(record.handoverFromShiftId)};
  }
  validateEventDrawer(event,actor,uid,eventId,'open');
  const ctl=current.data();
  if(ctl&&!sameDrawerScope(ctl,eventId))throw new HttpsError('failed-precondition','Drawer scope mismatch.');
  if(ctl?.status==='open')throw new HttpsError('failed-precondition','A cashier shift is already open; resolve it before opening another.');
  if(ctl&&(ctl.status!=='closed'||ctl.activeShiftId!==null))throw new HttpsError('failed-precondition','Cash drawer control needs manager review.');
  const previousId=ctl?.lastClosedShiftId??null;
  if(previousId!==null&&!idOk(previousId))throw new HttpsError('failed-precondition','Previous shift reference is invalid.');
  if(versioned&&d.expectedPreviousShiftId!==previousId)throw new HttpsError('failed-precondition','Previous drawer changed. Refresh and count again.');
  let priorStatus:string|null=null;
  if(previousId){
   const previousSnap=await tx.get(shifts.doc(previousId)),previous=previousSnap.data();
   const closing=previous?.closingReconciliation;
   const expected=paise(previous?.closingCash);
   const ordinaryCount=!eventId&&versioned&&previous?.status==='pending_review'&&!previous.lastManagerEventId&&previous.closedBy===previous.cashierUid&&previous.closedAt&&closing?.shiftId===previousId&&closing?.observedCashPaise===expected&&Number.isSafeInteger(closing.observedUpiPaise)&&closing.observedUpiPaise>=0&&Number.isSafeInteger(closing.observedCardPaise)&&closing.observedCardPaise>=0;
   if(!previous||!sameDrawerScope(previous,eventId)||!((eventId?isReviewedExhibitionDrawer(previousId,previous,eventId):previous.status==='reviewed')||isAutomaticallyClosed(previousId,previous)||ordinaryCount))throw new HttpsError('failed-precondition','Previous drawer requires Accounts / Manager review before handover.');
   if(expected===null)throw new HttpsError('failed-precondition','Previous physical cash count is unavailable.');
   if(expected!==amount){
    if(!versioned||reason.length<12)throw new HttpsError('failed-precondition','Physical opening cash differs. Recount or record a detailed mismatch reason.',{handoverMismatch:true,expectedCash:expected/100,countedCash:amount/100});
    tx.create(mismatchRef,{...scope,uid,actorName:String(actor?.displayName??actor?.name??actor?.employeeName??'POS cashier'),digest,requestId:d.requestId,previousShiftId:previousId,previousShiftVersion:previousSnap.updateTime??null,expectedCash:expected/100,countedCash:amount/100,variance:(amount-expected)/100,reason,createdAt:FieldValue.serverTimestamp(),status:'recorded'});
    return {opened:false,mismatchRecorded:true,replayed:false,mismatchId:mismatchRef.id,previousShiftId:previousId,expectedCash:expected/100,countedCash:amount/100};
   }
   priorStatus=previous.status;
  }
  if(versioned&&reason)throw new HttpsError('invalid-argument','A mismatch reason is only for a different physical count. Clear the reason and confirm the matching count.');
  const stamp=FieldValue.serverTimestamp(),name=String(actor?.displayName??actor?.name??actor?.employeeName??'POS cashier');
  tx.create(shift,{...scope,cashierUid:uid,cashierName:name,status:'open',openingCash:amount/100,openedAt:stamp,openedAtClient:new Date().toISOString(),createdAt:stamp,createdBy:uid,handoverFromShiftId:previousId||null,handoverConfirmed:Boolean(previousId),handoverConfirmedBy:previousId?uid:null,...(versioned?{handoverVersion:1,handoverRequestDigest:digest,handoverPriorStatus:priorStatus,handoverPhysicalCount:amount/100}: {})});
  tx.set(control,{...scope,status:'open',activeShiftId:shift.id,lastClosedShiftId:previousId||null,updatedAt:stamp,updatedBy:uid});
  return {opened:true,shiftId:shift.id,replayed:false,handover:Boolean(previousId)};
 });
 });
