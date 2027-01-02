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
await db.doc('products/p').set({status:'active',piecesPerPack:15});
await db.doc('businessSettings/warehouseLocations').set({channelIsolation:{version:1,status:'active'},locations:{exhibition:{id:'exhibition',type:'exhibition',status:'active'}}});
const seedLot=async(eid,qty=10,id='lot-'+eid,expiryDate='2099-01-01')=>{for(const path of ['inventoryBatches','posStockBatches'])await db.doc(path+'/'+id).set({productId:'p',status:'active',warehouseId:'exhibition',warehouseType:'exhibition',exhibitionId:eid,remainingQty:qty,expiryDate});};
for(const [uid,eid] of [['A','a'],['B','b']]){
 await db.doc('exhibitionEvents/'+eid).set({eventName:eid,venue:eid,city:eid,state:'Karnataka',status:'active',stockScopeVersion:1,staffUids:[uid],startDate:day,endDate:day,executionStartAt:Timestamp.fromMillis(now-3600000),executionEndAt:Timestamp.fromMillis(now+3600000)});
 await db.doc('exhibitionCashierControls/'+eid).set({eventId:eid,status:'open',activeShiftId:'drawer-'+eid});
 await db.doc('cashierShifts/drawer-'+eid).set({eventId:eid,status:'open',cashierUid:uid});
 await seedLot(eid);
}
const line={productId:'p',qty:1,masterPrice:700,unitPrice:700,isFree:false,saleUnit:'pack'};
const makeIntent=(eid,heldBillId='')=>({eventId:eid,drawerId:'drawer-'+eid,heldBillId,requestedSaleDate:day,amountPaise:70000,paymentMode:'Cash',paymentConfirmed:true,bill:{customerName:'',customerMobile:'',alternateMobile:'',customerId:'',walkInSale:true,saleDateReason:'',creditDueDate:day,cart:[line],card:{provider:'Paytm EDC',transaction:'',rrn:'',approval:'',last4:''},splitTenders:[{method:'Cash',amount:0,reference:''},{method:'UPI',amount:0,reference:''}]}});
const run=(uid,data)=>manageExhibitionPosAttempt.run({auth:{uid},data});
const hold=(uid,data)=>saveHeldPosBill.run({auth:{uid},data});
let a,b;
test('one payment attempt per staff; different events independent; exact response-loss replay only',async()=>{
 const aReq={action:'prepare',requestId:randomUUID(),intent:makeIntent('a')},bReq={action:'prepare',requestId:randomUUID(),intent:makeIntent('b')};
 [a,b]=await Promise.all([run('A',aReq),run('B',bReq)]);assert.notEqual(a.attemptId,b.attemptId);assert.equal(a.stockAllocationRequiredVersion,1);assert.equal(b.stockAllocationRequiredVersion,1);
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

test('one physical event float supports independently attributed simultaneous owner and assigned staff attempts, with no wider drawer rights',async()=>{
 const eid='shared-karavali',ajith='ajith-fixture',sam='samrajya-fixture',staff='second-assigned-fixture',outsider='other-event-fixture',inactive='inactive-fixture';
 const {openCashierShift}=await import('../lib/pos/openCashierShift.js');
 const {closeCashierShift}=await import('../lib/pos/closeCashierShift.js');
 const {getCashierClosingSummary}=await import('../lib/pos/cashierClosingSummary.js');
 const {recordCashierPettyCash}=await import('../lib/pos/recordCashierPettyCash.js');
 const fn=(f,uid,data)=>f.run({auth:{uid},data});
 for(const [uid,role,status] of [[ajith,'cashier','active'],[sam,'owner','active'],[staff,'cashier','active'],[outsider,'cashier','active'],[inactive,'cashier','inactive']])await db.doc('users/'+uid).set({role,status});
 await db.doc('exhibitionEvents/'+eid).set({eventName:eid,venue:eid,city:eid,state:'Karnataka',status:'active',stockScopeVersion:1,staffUids:[ajith,staff,inactive],startDate:day,endDate:day,executionStartAt:Timestamp.fromMillis(now-3600000),executionEndAt:Timestamp.fromMillis(now+3600000)});
 await seedLot(eid);
 const openReq={eventId:eid,openingCash:100,requestId:randomUUID(),handoverVersion:1,expectedPreviousShiftId:null,mismatchReason:''};
 const opened=await fn(openCashierShift,ajith,openReq),drawerId=opened.shiftId;
 assert.equal((await fn(openCashierShift,ajith,openReq)).shiftId,drawerId);
 for(const uid of [sam,staff])await assert.rejects(fn(openCashierShift,uid,{...openReq,requestId:randomUUID()}),{code:'failed-precondition'});
 const request=(mode='Cash')=>({action:'prepare',requestId:randomUUID(),intent:{...makeIntent(eid),drawerId,paymentMode:mode,bill:{...makeIntent(eid).bill,splitTenders:mode==='Split'?[{method:'Cash',amount:200,reference:''},{method:'UPI',amount:500,reference:''}]:[]}}});
 for(const [uid,code] of [[outsider,'failed-precondition'],[inactive,'permission-denied']])await assert.rejects(run(uid,request()),{code});
 await assert.rejects(run(staff,{...request(),intent:{...request().intent,drawerId:'drawer-b'}}),{code:'failed-precondition'});
 const cash=request('Cash'),upi=request('UPI');
 const [cashA,upiB]=await Promise.all([run(ajith,cash),run(sam,upi)]);
 assert.notEqual(cashA.attemptId,upiB.attemptId);assert.equal(cashA.uid,ajith);assert.equal(upiB.uid,sam);assert.equal(cashA.drawerId,drawerId);assert.equal(upiB.drawerId,drawerId);
 assert.equal((await run(ajith,cash)).attemptId,cashA.attemptId);await assert.rejects(run(ajith,request()),{code:'failed-precondition'});
 const first=await fn(getCashierClosingSummary,ajith,{eventId:eid,shiftId:drawerId});
 const closeReq={eventId:eid,shiftId:drawerId,closingCash:100,reason:'',autoBalanceVersion:1,reconciliation:{reviewDigest:first.reviewDigest,observedCard:0,observedUpi:0},requestId:randomUUID()};
 await assert.rejects(fn(closeCashierShift,ajith,closeReq),{code:'failed-precondition'});
 await assert.rejects(fn(closeCashierShift,staff,closeReq),{code:'permission-denied'});
 await assert.rejects(fn(recordCashierPettyCash,staff,{eventId:eid,shiftId:drawerId,amount:25,category:'Food & staff welfare',description:'Fixture expense',requestId:randomUUID()}),{code:'permission-denied'});
 // Synthetic Admin fixtures model committed receipts; the independent rules test executes the real client transaction and sequence allocator.
 const post=async(attempt,number,mode,split)=>{
  const invoiceNo='EX-SHARED-'+number;
  await db.doc('sales/'+attempt.attemptId).set({channel:'exhibition',exhibitionId:eid,exhibitionScopeVersion:1,cashierShiftId:drawerId,exhibitionAttemptId:attempt.attemptId,exhibitionAttemptFingerprint:attempt.fingerprint,createdBy:attempt.uid,invoiceNo,status:'completed',paymentStatus:'paid',paymentMode:mode,total:700,paidAmount:700,createdAt:Timestamp.now(),...(split?{paymentBreakdown:split}:{})});
  await db.doc('exhibitionPosAttempts/'+attempt.attemptId).update({status:'committed',saleId:attempt.attemptId,invoiceNo});
  await assert.rejects(run(attempt.uid===sam?ajith:sam,{action:'acknowledge',attemptId:attempt.attemptId}),{code:'permission-denied'});
  assert.equal((await run(attempt.uid,{action:'acknowledge',attemptId:attempt.attemptId})).invoiceNo,invoiceNo);
 };
 await Promise.all([post(cashA,1,'Cash'),post(upiB,2,'UPI')]);
 const [card,split]=await Promise.all([run(ajith,request('Card')),run(staff,request('Split'))]);
 await Promise.all([post(card,3,'Card'),post(split,4,'Split',[{method:'Cash',amount:200},{method:'UPI',amount:500}])]);
 const s=await fn(getCashierClosingSummary,ajith,{eventId:eid,shiftId:drawerId});
 assert.deepEqual(s.shift,{cash:90000,upi:120000,card:70000,bank:0});assert.equal(s.expectedCashPaise,100000);assert.equal(s.unresolvedPayments,0);
 assert.equal((await db.collection('cashierShifts').where('eventId','==',eid).get()).size,1);assert.equal((await db.doc('cashierShifts/'+drawerId).get()).get('openingCash'),100);
 const finalClose={...closeReq,closingCash:1000,reconciliation:{reviewDigest:s.reviewDigest,observedCard:700,observedUpi:1200},requestId:randomUUID()};
 assert.equal((await fn(closeCashierShift,ajith,finalClose)).status,'auto_closed');
 await assert.rejects(run(sam,request()),{code:'failed-precondition'});
 assert.equal((await db.doc('exhibitionCashierControls/'+eid).get()).get('status'),'closed');
});

test('new stock check rejects depleted, wrong event/shared, expired and drift; legacy paid receipt stays immutable; exact piece available succeeds',async()=>{
 await seedLot('a',0);await seedLot('',99,'shared');await seedLot('a',99,'expired','2000-01-01');
 const request={action:'prepare',requestId:randomUUID(),intent:{...makeIntent('a'),paymentConfirmed:false,paymentMode:'Credit'}};
 const before=(await db.collection('exhibitionPosAttempts').get()).size;
 await assert.rejects(run('A',request),{code:'failed-precondition'});
 assert.equal((await db.collection('exhibitionPosAttempts').get()).size,before);
 await seedLot('a',1);await db.doc('posStockBatches/lot-a').update({remainingQty:0.5});await assert.rejects(run('A',request),{code:'failed-precondition'});
 const paid={...request,requestId:randomUUID(),intent:makeIntent('a')};const pending=await run('A',paid);assert.equal(pending.stockReviewRequired,true);assert.equal((await run('A',{action:'status'})).attemptId,pending.attemptId);assert.equal((await run('A',paid)).stockReviewRequired,true);
 await seedLot('a',1);assert.equal((await run('A',paid)).stockReviewRequired,false);
 await run('owner',{action:'cancelPrepared',attemptId:pending.attemptId,paymentResolutionConfirmed:true,reason:'Synthetic original payment review resolved.'});
 await seedLot('a',0.93333333);const pieceIntent=makeIntent('a');pieceIntent.bill={...pieceIntent.bill,cart:[{...line,saleUnit:'piece',qty:14,unitPrice:50,masterPrice:50}]};
 const pieceReq={...request,requestId:randomUUID(),intent:pieceIntent};const p=await run('A',pieceReq);assert.equal(p.stockAllocationRequiredVersion,1);
 await seedLot('a',0);assert.equal((await run('A',pieceReq)).attemptId,p.attemptId,'existing exact payment remains recoverable after stock changed');
 assert.equal((await run('A',{action:'status'})).status,'prepared');
 await run('owner',{action:'cancelPrepared',attemptId:p.attemptId,paymentResolutionConfirmed:true,reason:'Synthetic payment reconciliation complete.'});
 // Existing trusted attempt is replayed as-is; no new version or stock rewrite.
 const legacy={uid:'A',eventId:'a',drawerId:'drawer-a',requestId:randomUUID(),status:'prepared',intent:makeIntent('a')};
 const {createHash}=await import('node:crypto');const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;const hash=v=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
 const aid='expo_'+hash(['A',legacy.requestId.toLowerCase()]);legacy.fingerprint=hash(legacy.intent);
 await db.doc('exhibitionPosAttempts/'+aid).set({...legacy,createdAt:Timestamp.now()});await db.doc('exhibitionPosAttemptControls/A').set({attemptId:aid});
 const original=await run('A',{action:'prepare',requestId:legacy.requestId,intent:legacy.intent});assert.equal(original.attemptId,aid);assert.equal(original.stockAllocationRequiredVersion,undefined);
});
