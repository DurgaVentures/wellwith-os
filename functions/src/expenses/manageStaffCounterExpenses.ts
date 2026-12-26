import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {activeStaff,validShiftId} from '../pos/cashierClosingSummary.js';
import {counterExpenseCategories} from './counterExpenseCategories.js';
import {moneyPaise} from '../pos/closingPayments.js';
const hash=(s:unknown)=>createHash('sha256').update(JSON.stringify(s)).digest('hex');
const validRequest=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const validRecord=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const categories=new Set<string>(counterExpenseCategories);
const finance=new Set(['owner','super_admin','manager','accounts']);
const moneyRoles=new Set(['cashier',...finance]);
// Activation is deliberately off until #541 rules protecting paid records are
// verified in production. Only the exact isolated synthetic emulator can
// exercise the fully enabled path; no browser/client input changes this flag.
const STAFF_COUNTER_PAYOUT_ENABLED=false;
const payoutEnabled=()=>STAFF_COUNTER_PAYOUT_ENABLED || (
 process.env.FUNCTIONS_EMULATOR==='true' &&
 process.env.GCLOUD_PROJECT==='demo-cashier-own-transport' &&
 process.env.FIRESTORE_EMULATOR_HOST==='127.0.0.1:8080'
);
const keys=(v:any)=>Object.keys(v).sort().join(',');
function bounded(v:unknown,n:number,required=false){if(typeof v!=='string'||v.trim().length>n||required&&!v.trim())throw new HttpsError('invalid-argument','Check the expense description and reference.');return v.trim();}
function indiaDate(){return new Date(Date.now()+19800000).toISOString().slice(0,10);}
function actorName(p:any){return String(p?.displayName??p?.name??p?.employeeName??'Staff');}
function recordOutput(id:string,d:any){
 return {id,requesterUid:String(d.requesterUid??''),requesterName:String(d.requesterName??''),amountPaise:d.amountPaise,category:d.category,description:d.description,proofReference:d.proofReference??'',status:d.status,expenseNo:d.expenseNo??'',resolutionNote:d.resolutionNote??'',createdAt:typeof d.createdAt?.toMillis==='function'?d.createdAt.toMillis():0};
}
// Employees may submit a small payment request, never a cash/expense entry. Only an
// authorized cashier who owns the active Store drawer can confirm disbursement,
// writing one canonical paid expense linked to the drawer in the same transaction.
export const manageStaffCounterExpenses=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const d=request.data,db=getFirestore(),profileRef=db.doc('users/'+uid),controlRef=db.doc('cashierShifts/active-control');
 const requests=db.collection('staffCounterExpenseRequests');
 if(!d||typeof d!=='object'||Array.isArray(d)||typeof d.action!=='string')throw new HttpsError('invalid-argument','Select an expense action.');
 return db.runTransaction(async tx=>{
  // Staff Portal asks for own rows regardless of the employee's other roles.
  // This route does not read the shared drawer or anyone else's requests.
  if(d.action==='list'&&keys(d)==='action,scope'&&d.scope==='own'){
   const profile=(await tx.get(profileRef)).data();
   if(!activeStaff(profile))throw new HttpsError('permission-denied','Active staff access required.');
   const own=await tx.get(requests.where('requesterUid','==',uid).limit(150));
   const ownRows=own.docs.map(r=>recordOutput(r.id,r.data())).sort((a,b)=>b.createdAt-a.createdAt);
   return {own:ownRows,pending:[],canPay:false,activeShiftId:null,mayReview:false,payoutsEnabled:payoutEnabled(),more:own.size===150};
  }
  const [profileSnap,controlSnap]=await Promise.all([tx.get(profileRef),tx.get(controlRef)]);
  const profile=profileSnap.data(),control=controlSnap.data();
  if(!activeStaff(profile))throw new HttpsError('permission-denied','Active staff access required.');
  const activeShiftId=control?.status==='open'&&validShiftId(control.activeShiftId)?control.activeShiftId:null;
  const active=activeShiftId?(await tx.get(db.doc('cashierShifts/'+activeShiftId))).data():null;
  const ownsDrawer=Boolean(moneyRoles.has(profile?.role)&&active?.status==='open'&&active?.cashierUid===uid);
  const enabled=payoutEnabled(),canPay=enabled&&ownsDrawer;
  if(d.action==='list'){
   if(keys(d)!=='action')throw new HttpsError('invalid-argument','Check the staff expense request.');
   // Role-restricted output, no direct Firestore list access for ordinary staff.
   const own=await tx.get(requests.where('requesterUid','==',uid).limit(150));
   const pending=ownsDrawer||finance.has(profile?.role)?await tx.get(requests.where('status','==','pending').limit(150)):null;
   const ownRows=own.docs.map(r=>recordOutput(r.id,r.data())).sort((a,b)=>b.createdAt-a.createdAt);
   const pendingRows=(pending?.docs??[]).map(r=>recordOutput(r.id,r.data())).sort((a,b)=>a.createdAt-b.createdAt);
   return {own:ownRows,pending:pendingRows,canPay,activeShiftId:canPay?activeShiftId:null,mayReview:ownsDrawer||finance.has(profile?.role),payoutsEnabled:enabled,more:own.size===150||pending?.size===150};
  }
  if(d.action==='request'){
   if(keys(d)!=='action,amount,category,description,proofReference,requestId'||!validRequest(d.requestId)||!categories.has(d.category))throw new HttpsError('invalid-argument','Select an expense category.');
   const amount=moneyPaise(d.amount),description=bounded(d.description,180,true),proof=bounded(d.proofReference,80);
   if(amount===null||amount<=0||amount>10000000)throw new HttpsError('invalid-argument','Enter a positive amount up to ₹1,00,000.');
   const requestId=hash([uid,d.requestId.toLowerCase()]),ref=requests.doc(requestId),digest=hash([amount,d.category,description,proof]);
   const prior=await tx.get(ref);
   if(prior.exists){const p=prior.data()!;if(p.requesterUid!==uid||p.requestDigest!==digest)throw new HttpsError('already-exists','Request already used with different details.');return{saved:true,id:ref.id,status:p.status,replayed:true};}
   const stamp=FieldValue.serverTimestamp();
   tx.create(ref,{requesterUid:uid,requesterName:actorName(profile),amountPaise:amount,category:d.category,description,proofReference:proof,requestDigest:digest,status:'pending',createdAt:stamp});
   return{saved:true,id:ref.id,status:'pending',replayed:false};
  }
  if(d.action==='cancel'){
   if(keys(d)!=='action,id'||!validRecord(d.id))throw new HttpsError('invalid-argument','Invalid request.');
   const ref=requests.doc(d.id),snap=await tx.get(ref),old=snap.data();
   if(!old||old.requesterUid!==uid)throw new HttpsError('permission-denied','Only the requesting employee may cancel this request.');
   if(old.status==='cancelled')return{saved:true,id:ref.id,status:'cancelled',replayed:true};
   if(old.status!=='pending')throw new HttpsError('failed-precondition','A resolved request cannot be cancelled.');
   tx.update(ref,{status:'cancelled',resolvedBy:uid,resolvedAt:FieldValue.serverTimestamp()});
   return{saved:true,id:ref.id,status:'cancelled',replayed:false};
  }
  if(d.action==='pay'){
   if(keys(d)!=='action,amountPaise,id,shiftId'||!validRecord(d.id)||!validShiftId(d.shiftId)||!Number.isSafeInteger(d.amountPaise)||d.amountPaise<=0||d.amountPaise>10000000)throw new HttpsError('invalid-argument','Invalid counter payment confirmation.');
   const ref=requests.doc(d.id),snap=await tx.get(ref),old=snap.data();
   if(!old)throw new HttpsError('not-found','Request no longer exists.');
   if(old.status==='paid'){
    if(old.paidBy===uid&&old.cashierShiftId===d.shiftId&&old.amountPaise===d.amountPaise)return{saved:true,id:ref.id,status:'paid',expenseNo:old.expenseNo,replayed:true};
    throw new HttpsError('failed-precondition','This request has already been paid. Do not pay it again.');
   }
   if(!enabled)throw new HttpsError('failed-precondition','New staff counter payouts are not active yet. Do not hand out cash from this request.');
   if(!canPay||d.shiftId!==activeShiftId)throw new HttpsError('permission-denied','Only the cashier of the current Store drawer can confirm the cash payout.');
   if(old.status!=='pending'||old.amountPaise!==d.amountPaise||!categories.has(old.category)||typeof old.description!=='string')throw new HttpsError('failed-precondition','Request changed. Refresh and review.');
   const date=indiaDate(),id=hash(['counter-expense',ref.id]),expenseNo='PC-'+date.replace(/-/g,'')+'-'+id.slice(0,10).toUpperCase(),expense=db.doc('expenses/'+id);
   const [existing,collision]=await Promise.all([tx.get(expense),tx.get(db.collection('expenses').where('expenseNo','==',expenseNo).limit(1))]);
   if(existing.exists||!collision.empty)throw new HttpsError('already-exists','Expense collision. Accounts must review before any retry.');
   const stamp=FieldValue.serverTimestamp(),amount=old.amountPaise/100,proof=String(old.proofReference??'');
   tx.create(expense,{expenseNo,expenseDate:date,businessUnit:'store',exhibitionId:'',exhibitionName:'',category:old.category,subcategory:'',allocationType:'direct',
    description:old.description,amountEntered:amount,taxableAmount:amount,totalAmount:amount,amountIncludesGst:true,gstRate:0,gstAmount:0,cgstAmount:0,sgstAmount:0,igstAmount:0,itcEligible:false,itcAmount:0,
    paymentMode:'Cash',paymentReference:'',paymentStatus:'paid',paidAmount:amount,outstandingAmount:0,expenseNature:'operating',vendorName:'',vendorGstin:'',vendorStateCode:'',supplierInvoiceNo:proof,attachmentUrl:'',attachments:[],
    reviewStatus:proof?'pending_review':'awaiting_document',reviewNote:'',status:'paid',recordedFrom:'cashier_shift',paymentSource:'store_counter',cashierShiftId:d.shiftId,staffExpenseRequestId:ref.id,requesterUid:old.requesterUid,requesterName:old.requesterName,
    createdAt:stamp,createdBy:uid,createdByName:actorName(profile),notes:'Staff request; assigned cashier confirmed physical cash disbursement.'});
   tx.update(ref,{status:'paid',expenseId:id,expenseNo,cashierShiftId:d.shiftId,paidBy:uid,paidByName:actorName(profile),resolvedAt:stamp});
   return{saved:true,id:ref.id,status:'paid',expenseNo,replayed:false};
  }
  if(d.action==='addProof'){
   if(keys(d)!=='action,expenseId,paymentReference,requestId,supplierInvoiceNo'||!validShiftId(d.expenseId)||!validRequest(d.requestId))throw new HttpsError('invalid-argument','Invalid supporting proof.');
   if(!finance.has(profile?.role))throw new HttpsError('permission-denied','Finance leadership required.');
   const supplierInvoiceNo=bounded(d.supplierInvoiceNo,80),paymentReference=bounded(d.paymentReference,100);
   if(!supplierInvoiceNo&&!paymentReference)throw new HttpsError('invalid-argument','Enter a bill number or other proof reference.');
   const ref=db.doc('expenses/'+d.expenseId),receipt=db.doc('counterExpenseProofRequests/'+hash([uid,d.requestId.toLowerCase()]));
   const [snap,prior]=await Promise.all([tx.get(ref),tx.get(receipt)]);
   const old=snap.data(),digest=hash([d.expenseId,supplierInvoiceNo,paymentReference]);
   if(prior.exists){if(prior.data()?.digest!==digest)throw new HttpsError('already-exists','Proof request already used.');return {saved:true,id:ref.id,replayed:true};}
   if(!old||(!old.cashierShiftId&&old.recordedFrom!=='cashier_shift')||!['pending_review','awaiting_document','legacy_unreviewed'].includes(String(old.reviewStatus??'legacy_unreviewed')))throw new HttpsError('failed-precondition','Counter expense is not awaiting supporting proof.');
   if(old.supplierInvoiceNo&&supplierInvoiceNo&&old.supplierInvoiceNo!==supplierInvoiceNo||old.paymentReference&&paymentReference&&old.paymentReference!==paymentReference)throw new HttpsError('failed-precondition','Existing proof cannot be replaced. Accounts must review the correction.');
   const stamp=FieldValue.serverTimestamp();
   tx.update(ref,{supplierInvoiceNo:old.supplierInvoiceNo||supplierInvoiceNo,paymentReference:old.paymentReference||paymentReference,updatedAt:stamp,updatedBy:uid});
   tx.create(receipt,{uid,expenseId:ref.id,digest,createdAt:stamp});
   return {saved:true,id:ref.id,replayed:false};
  }
  if(d.action==='decline'){
   if(keys(d)!=='action,id,reason'||!validRecord(d.id))throw new HttpsError('invalid-argument','Invalid request.');
   const reason=bounded(d.reason,180,true);
   if(!ownsDrawer&&!finance.has(profile?.role))throw new HttpsError('permission-denied','Only the cashier or finance leadership may decline a request.');
   const ref=requests.doc(d.id),old=(await tx.get(ref)).data();if(!old)throw new HttpsError('not-found','Request no longer exists.');
   if(old.status==='declined'&&old.resolvedBy===uid&&old.resolutionNote===reason)return{saved:true,id:ref.id,status:'declined',replayed:true};
   if(old.status!=='pending')throw new HttpsError('failed-precondition','This request has already been resolved.');
   tx.update(ref,{status:'declined',resolutionNote:reason,resolvedBy:uid,resolvedAt:FieldValue.serverTimestamp()});
   return{saved:true,id:ref.id,status:'declined',replayed:false};
  }
  throw new HttpsError('invalid-argument','Unknown staff expense action.');
 });
});
