import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {isLegacyExpenseReviewDigest,legacyExpenseReviewSnapshot} from './legacyExpenseReviewSnapshot.js';
const ROLES=new Set(['accounts','manager','owner','super_admin']);
const pending=new Set(['pending_review','awaiting_document','legacy_unreviewed']);
const allowed=(p:any)=>p?.status==='active'&&ROLES.has(p.role);
const version=(v:any)=>v&&Number.isSafeInteger(v.seconds)&&Number.isSafeInteger(v.nanoseconds)&&v.nanoseconds>=0&&v.nanoseconds<1e9?{seconds:v.seconds,nanoseconds:v.nanoseconds}:null;
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
// Existing documented approval/rejection only; no money or payment change.
export const reviewExpense=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Finance leadership access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='action,expectedVersion,expenseId,reason,requestId'||!(version(d.expectedVersion)||isLegacyExpenseReviewDigest(d.expectedVersion))||!validId(d.expenseId)||!['approved','rejected'].includes(d.action)||typeof d.reason!=='string'||d.reason.trim().length>3000||(d.action==='rejected'&&d.reason.trim().length<5)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Invalid expense review request.');
 const legacy=isLegacyExpenseReviewDigest(d.expectedVersion);
 const reviewedVersion=legacy?d.expectedVersion:version(d.expectedVersion);
 const reason=d.action==='rejected'?d.reason.trim():'Approved';
 const ref=db.collection('expenses').doc(d.expenseId),historyRef=db.collection('expenseReviewHistory').doc(createHash('sha256').update(uid+':'+d.requestId.toLowerCase()).digest('hex'));
 return db.runTransaction(async tx=>{
  const [prof,expense,receipt]=await Promise.all([tx.get(profileRef),tx.get(ref),tx.get(historyRef)]);
  const profile=prof.data(),record=expense.data();
  if(!allowed(profile))throw new HttpsError('permission-denied','Finance leadership access required.');
  if(receipt.exists){
   const old=receipt.data()!;
   if(old.expenseId!==d.expenseId||old.action!==d.action||old.reason!==reason||old.createdBy!==uid||JSON.stringify(old.expectedVersion)!==JSON.stringify(reviewedVersion))throw new HttpsError('already-exists','Review request already used.');
   return {reviewed:true,replayed:true,status:d.action};
  }
  if(!record)throw new HttpsError('not-found','Expense not found.');
  if(record.counterExpenseDuplicateVoid!=null)throw new HttpsError('failed-precondition','Duplicate-void expense is retained for audit only.');
  const rawLegacy=legacy?legacyExpenseReviewSnapshot(record):null;
  const liveLegacy=rawLegacy?'legacy-sha256:'+createHash('sha256').update(rawLegacy).digest('hex'):null;
  if(legacy?liveLegacy!==d.expectedVersion:JSON.stringify(version(record.updatedAt??record.createdAt))!==JSON.stringify(reviewedVersion))throw new HttpsError('failed-precondition','Expense changed since review. Refresh and review current evidence.');
  const current=record.reviewStatus??'legacy_unreviewed';
  if(!pending.has(current))throw new HttpsError('failed-precondition','Expense has already been reviewed. Refresh the register.');
  if(d.action==='approved'&&![record.attachmentUrl,record.supplierInvoiceNo,record.paymentReference].some(v=>typeof v==='string'&&v.trim().length>0))throw new HttpsError('failed-precondition','Approval requires an attachment, supplier invoice number or payment reference.');
  const stamp=FieldValue.serverTimestamp();
  tx.update(ref,{reviewStatus:d.action,reviewNote:d.action==='rejected'?reason:'',reviewedAt:stamp,reviewedBy:uid,updatedAt:stamp,updatedBy:uid});
  tx.create(historyRef,{expectedVersion:reviewedVersion,expenseId:d.expenseId,action:d.action,reason,createdAt:stamp,createdBy:uid,createdByName:String(profile?.displayName??'')});
  return {reviewed:true,replayed:false,status:d.action};
 });
 });
