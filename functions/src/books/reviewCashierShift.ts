import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {buildOperationalEntries,buildManualEntries,calculateCashShift} from './accountingEntries.js';
const roles=new Set(['accounts','owner','super_admin']); // Books module access, narrower than raw finance read permission.
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&v!=='active-control'&&!/^__.*__$/.test(v);
const validAmount=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&Number.isSafeInteger(Math.round(v*100))&&Math.abs(v*100-Math.round(v*100))<0.00001;
const time=(v:any,fallback:any)=>{const n=typeof v?.toMillis==='function'?v.toMillis():Date.parse(typeof fallback==='string'?fallback:'');return Number.isFinite(n)?n:null;};
const names=['sales','customerReceipts','customerCreditNotes','purchaseInvoices','supplierPayments','supplierDebitNotes','expenses','inventoryMovements','inventoryBatches','journalEntries'] as const;
// Server recalculates the exact Books preview from a consistent transaction snapshot.
// This bounded compatibility path intentionally fails closed if the old all-history report
// is too large or unbalanced. A scalable indexed accounting ledger is a separate migration.
export const reviewCashierShift=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Accounts, Owner or Super Admin access required.');
 const d=request.data,p=d?.preview;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='preview,requestId,shiftId'||!idOk(d.shiftId)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).sort().join(',')!=='cashIn,cashOut,expectedCash,matched,unmatched,variance'||![p.cashIn,p.cashOut,p.expectedCash,p.variance].every(validAmount)||p.cashIn<0||p.cashOut<0||p.unmatched!==0||!Number.isSafeInteger(p.matched)||p.matched<0)throw new HttpsError('invalid-argument','Check reconciliation preview and shift.');
 const clean={cashIn:p.cashIn,cashOut:p.cashOut,expectedCash:p.expectedCash,variance:p.variance,unmatched:p.unmatched,matched:p.matched};
 const id=hash(uid+':'+d.requestId.toLowerCase()),digest=hash(JSON.stringify({shiftId:d.shiftId,preview:clean})),shifts=db.collection('cashierShifts'),shiftRef=shifts.doc(d.shiftId),controlRef=shifts.doc('active-control'),receipt=db.collection('cashierShiftReviewRequests').doc(id);
 return db.runTransaction(async tx=>{
  const [profile,prior,shiftSnap,controlSnap]=await Promise.all([tx.get(profileRef),tx.get(receipt),tx.get(shiftRef),tx.get(controlRef)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Accounts, Owner or Super Admin access required.');
  if(prior.exists){const old=prior.data()!;if(old.uid!==uid||old.digest!==digest)throw new HttpsError('already-exists','Shift review request already used.');return {saved:true,variance:old.variance,replayed:true};}
  const s=shiftSnap.data(),control=controlSnap.data();if(!s||s.status!=='pending_review')throw new HttpsError('failed-precondition','Shift no longer awaits reconciliation.');
  const [all,...snapshots]=await Promise.all([tx.get(shifts.limit(5001)),...names.map(name=>tx.get(db.collection(name).limit(5001)))]);
  if(all.size>5000||snapshots.some(s=>s.size>5000)||all.size+snapshots.reduce((n,s)=>n+s.size,0)>10000)throw new HttpsError('resource-exhausted','Accounting history needs an indexed reconciliation audit; no review was posted.');
  const raw=(i:number)=>snapshots[i].docs.map(x=>({id:x.id,data:x.data()}));
  const built=buildOperationalEntries({sales:raw(0),receipts:raw(1),creditNotes:raw(2),purchases:raw(3),supplierPayments:raw(4),debitNotes:raw(5),expenses:raw(6),movements:raw(7),batches:raw(8)});
  if(built.warnings.length)throw new HttpsError('failed-precondition','Unbalanced accounting source entries require review before finalizing this shift.');
  const calc=calculateCashShift([...built.entries,...buildManualEntries(raw(9))],s as any);
  if(calc.variance===null||calc.unmatched>0||![calc.cashIn,calc.cashOut,calc.expectedCash,calc.variance].every(validAmount))throw new HttpsError('failed-precondition','Cash movement timestamps or amounts are incomplete. Review the source records.');
  if(Object.keys(clean).some(k=>clean[k as keyof typeof clean]!==calc[k as keyof typeof calc]))throw new HttpsError('failed-precondition','Cash reconciliation changed. Refresh and review the updated totals.');
  const closed=all.docs.filter(x=>x.id!=='active-control'&&x.data().status!=='open').map(x=>({id:x.id,ms:time(x.data().openedAt,x.data().openedAtClient)}));
  if(closed.some(x=>x.ms===null))throw new HttpsError('failed-precondition','Shift history has an incomplete open timestamp.');
  closed.sort((a,b)=>b.ms!-a.ms!);
  const stamp=FieldValue.serverTimestamp();
  tx.update(shiftRef,{status:'reviewed',expectedCash:calc.expectedCash,cashIn:calc.cashIn,cashOut:calc.cashOut,variance:calc.variance,unmatchedCashEntries:calc.unmatched,matchedCashEntries:calc.matched,reviewedAt:stamp,reviewedBy:uid});
  if(closed[0]?.id===d.shiftId&&control?.status==='closed'&&!control.activeShiftId)tx.update(controlRef,{lastClosedShiftId:d.shiftId,updatedAt:stamp,updatedBy:uid});
  tx.create(receipt,{uid,digest,shiftId:d.shiftId,variance:calc.variance,createdAt:stamp});
  return {saved:true,variance:calc.variance,replayed:false};
 });
 });
