import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^127\.0\.0\.1:/);
const {manageExhibitionPosAttempt}=await import('../lib/pos/manageExhibitionPosAttempt.js');
const {saveHeldPosBill}=await import('../lib/pos/saveHeldPosBill.js');
initializeApp({projectId:'demo-multi-pos-attempt-'+randomUUID().slice(0,8)});const db=getFirestore();after(()=>db.terminate());
const now=Date.now(),day=new Date(now+19800000).toISOString().slice(0,10);
for(const [uid,role] of [['owner','owner'],['A','cashier'],['B','cashier']])await db.doc('users/'+uid).set({status:'active',role});
await db.doc('products/p').set({status:'active',piecesPerPack:1});
for(const [uid,eid] of [['A','a'],['B','b']]){
 await db.doc('exhibitionEvents/'+eid).set({eventName:eid,venue:eid,city:eid,state:'Karnataka',status:'active',stockScopeVersion:1,staffUids:[uid],startDate:day,endDate:day,executionStartAt:Timestamp.fromMillis(now-3600000),executionEndAt:Timestamp.fromMillis(now+3600000)});
 await db.doc('exhibitionCashierControls/'+eid).set({eventId:eid,status:'open',activeShiftId:'drawer-'+eid});
 await db.doc('cashierShifts/drawer-'+eid).set({eventId:eid,status:'open',cashierUid:uid});
}
const line={productId:'p',qty:1,masterPrice:700,unitPrice:700,isFree:false,saleUnit:'pack'};
const makeIntent=(eid,heldBillId='')=>({eventId:eid,drawerId:'drawer-'+eid,heldBillId,requestedSaleDate:day,amountPaise:70000,paymentMode:'Cash',paymentConfirmed:true,bill:{customerName:'',customerMobile:'',alternateMobile:'',customerId:'',walkInSale:true,saleDateReason:'',creditDueDate:day,cart:[line],card:{provider:'Paytm EDC',transaction:'',rrn:'',approval:'',last4:''},splitTenders:[{method:'Cash',amount:0,reference:''},{method:'UPI',amount:0,reference:''}]}});
const run=(uid,data)=>manageExhibitionPosAttempt.run({auth:{uid},data});
const hold=(uid,data)=>saveHeldPosBill.run({auth:{uid},data});
let a,b;
test('one payment attempt per staff; different events independent; exact response-loss replay only',async()=>{
 const aReq={action:'prepare',requestId:randomUUID(),intent:makeIntent('a')},bReq={action:'prepare',requestId:randomUUID(),intent:makeIntent('b')};
 [a,b]=await Promise.all([run('A',aReq),run('B',bReq)]);assert.notEqual(a.attemptId,b.attemptId);
 assert.equal((await run('A',aReq)).attemptId,a.attemptId);assert.equal((await run('A',{action:'status'})).fingerprint,a.fingerprint);
 await assert.rejects(run('A',{...aReq,intent:{...aReq.intent,amountPaise:70001}}),{code:'invalid-argument'});
 await assert.rejects(run('A',{...aReq,requestId:randomUUID()}),{code:'failed-precondition'});
 await assert.rejects(run('B',{...aReq,requestId:randomUUID()}),{code:'failed-precondition'});
 assert.equal((await db.collection('sales').get()).size,0,'prepare never bills or collects');
});
test('owner-only exact payment resolution, original successful receipt can be acknowledged without replay',async()=>{
 await assert.rejects(run('A',{action:'cancelPrepared',attemptId:a.attemptId,paymentResolutionConfirmed:true,reason:'Cash has been physically reconciled.'}),{code:'permission-denied'});
 const canceled=await run('owner',{action:'cancelPrepared',attemptId:a.attemptId,paymentResolutionConfirmed:true,reason:'Cash has been physically reconciled.'});assert.equal(canceled.status,'cancelled');
 assert.equal((await run('A',{action:'status',requestId:a.requestId})).status,'cancelled');
 await db.doc('sales/'+b.attemptId).set({exhibitionAttemptId:b.attemptId,invoiceNo:'EX-TEST'});
 await db.doc('exhibitionPosAttempts/'+b.attemptId).update({status:'committed',saleId:b.attemptId,invoiceNo:'EX-TEST'});
 assert.equal((await run('B',{action:'acknowledge',attemptId:b.attemptId})).invoiceNo,'EX-TEST');
 assert.equal((await run('B',{action:'acknowledge',attemptId:b.attemptId})).invoiceNo,'EX-TEST');
 assert.equal((await run('B',{action:'status'})).status,'none');
 assert.equal((await run('B',{action:'status',requestId:b.requestId})).status,'committed');
 await assert.rejects(run('owner',{action:'cancelPrepared',attemptId:b.attemptId,paymentResolutionConfirmed:true,reason:'Cash has been physically reconciled.'}),{code:'failed-precondition'});
});
test('scoped held bill retains original event, claim only once, rehold exact and private list',async()=>{
 const bill={channel:'exhibition',eventId:'a',customerName:'',customerMobile:'',customerId:'',walkInSale:true,shippingAddress:'',shippingCity:'',shippingState:'',shippingPincode:'',shippingPostOffice:'',cart:[line]};
 const r=await hold('A',{requestId:randomUUID(),bill});assert.equal((await db.doc('posHeldBills/'+r.heldBillId).get()).exists,false);assert.equal((await db.doc('exhibitionHeldBills/'+r.heldBillId).get()).get('eventId'),'a');
 assert.equal((await hold('B',{action:'listForStaff'})).bills.length,0);
 const req={action:'claimExhibition',eventId:'a',heldBillId:r.heldBillId,requestId:randomUUID()};
 await assert.rejects(hold('B',req),{code:'permission-denied'});
 const result=await hold('A',req);assert.equal(result.draft.eventId,'a');assert.equal((await hold('A',req)).replayed,true);
 await assert.rejects(hold('A',{...req,requestId:randomUUID()}),{code:'failed-precondition'});
 const replacement=await hold('A',{requestId:randomUUID(),bill:{...bill,priorHeldId:r.heldBillId}});assert.notEqual(replacement.heldBillId,r.heldBillId);assert.equal((await db.doc('exhibitionHeldBills/'+r.heldBillId).get()).get('status'),'reheld');assert.equal((await hold('A',{action:'listForStaff'})).bills.length,1);
});
