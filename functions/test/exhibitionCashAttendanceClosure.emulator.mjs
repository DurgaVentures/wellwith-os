import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {randomUUID} from 'node:crypto';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'', /^127\.0\.0\.1:\d+$/);
const app=initializeApp({projectId:'demo-event-drawer-'+randomUUID().slice(0,8)}),db=getFirestore(app);after(()=>db.terminate());
const {openCashierShift}=await import('../lib/pos/openCashierShift.js');
const {closeCashierShift}=await import('../lib/pos/closeCashierShift.js');
const {getCashierClosingSummary}=await import('../lib/pos/cashierClosingSummary.js');
const {recordCashierPettyCash}=await import('../lib/pos/recordCashierPettyCash.js');
const {manageCashierShiftIntervention}=await import('../lib/pos/manageCashierShiftIntervention.js');
const {manageExhibitionClosure}=await import('../lib/exhibition/manageExhibitionClosure.js');
const {indiaAttendanceClock}=await import('../lib/hr/attendanceSites.js');
const {saveEventAttendanceSite,assignedExhibitionAttendanceSite,matchEventAttendanceSite}=await import('../lib/hr/exhibitionAttendanceSites.js');
const {recordStaffAttendance}=await import('../lib/hr/recordStaffAttendance.js');
const date=indiaAttendanceClock().date;
const run=(fn,uid,data)=>fn.run({auth:{uid},data});
const open=(eventId,uid,amount=100,previous=null)=>run(openCashierShift,uid,{eventId,openingCash:amount,requestId:randomUUID(),handoverVersion:1,expectedPreviousShiftId:previous,mismatchReason:''});
const baseEvent={status:'active',stockScopeVersion:1,startDate:date,endDate:date};
await Promise.all([
 db.doc('users/owner').set({role:'owner',status:'active'}),
 db.doc('users/staff-a').set({role:'cashier',status:'active'}),
 db.doc('users/staff-b').set({role:'cashier',status:'active'}),
 db.doc('staffAttendanceProfiles/staff-a').set({staffUid:'staff-a',employeeId:'EMP-A',employeeName:'Staff A',status:'active',gpsRequired:true}),
 db.doc('staffAttendanceProfiles/staff-b').set({staffUid:'staff-b',employeeId:'EMP-B',employeeName:'Staff B',status:'active',gpsRequired:true}),
 db.doc('exhibitionEvents/a').set({...baseEvent,eventName:'Expo A',staffUids:['staff-a']}),
 db.doc('exhibitionEvents/b').set({...baseEvent,eventName:'Expo B',staffUids:['staff-b']}),
 db.doc('attendanceSettings/store').set({latitude:12.1,longitude:74.1,radiusMeters:100,updatedAt:Timestamp.now()})
]);
let a,b;
test('separate event drawers coexist without Store control, staff denied cross-event',async()=>{
 await assert.rejects(open('b','staff-a'),{code:'permission-denied'});
 [a,b]=await Promise.all([open('a','staff-a'),open('b','staff-b')]);
 assert.notEqual(a.shiftId,b.shiftId);
 assert.equal((await db.doc('cashierShifts/active-control').get()).exists,false);
 assert.equal((await db.doc('exhibitionCashierControls/a').get()).get('activeShiftId'),a.shiftId);
 assert.equal((await db.doc('exhibitionCashierControls/b').get()).get('activeShiftId'),b.shiftId);
 await assert.rejects(open('a','owner'),{code:'failed-precondition'});
 await assert.rejects(run(getCashierClosingSummary,'staff-a',{eventId:'b',shiftId:a.shiftId}),{code:'permission-denied'});
});
test('event-scoped totals and petty cash exclude different event and Store; prepared attempt blocks close',async()=>{
 const now=Timestamp.now();
 await Promise.all([
 db.doc('sales/a-sale').set({channel:'exhibition',exhibitionId:'a',exhibitionScopeVersion:1,cashierShiftId:a.shiftId,exhibitionAttemptId:'attempt',exhibitionAttemptFingerprint:'a'.repeat(64),createdBy:'staff-a',invoiceNo:'EX-A',status:'completed',paymentStatus:'paid',paymentMode:'Cash',total:200,paidAmount:200,createdAt:now}),
 db.doc('sales/b-sale').set({channel:'exhibition',exhibitionId:'b',exhibitionScopeVersion:1,cashierShiftId:b.shiftId,status:'completed',paymentStatus:'paid',paymentMode:'Cash',total:300,paidAmount:300,createdAt:now}),
 db.doc('sales/store-sale').set({channel:'store',status:'completed',paymentStatus:'paid',paymentMode:'Cash',total:400,paidAmount:400,createdAt:now}),
 db.doc('exhibitionPosAttempts/attempt').set({eventId:'a',drawerId:a.shiftId,uid:'staff-a',fingerprint:'a'.repeat(64),status:'prepared'})
 ]);
 await run(recordCashierPettyCash,'staff-a',{eventId:'a',shiftId:a.shiftId,amount:25,category:'Food & staff welfare',description:'Event snack',requestId:randomUUID()});
 const s=await run(getCashierClosingSummary,'staff-a',{eventId:'a',shiftId:a.shiftId});
 assert.equal(s.shift.cash,20000);assert.equal(s.pettyCashPaise,2500);assert.equal(s.expectedCashPaise,27500);
 const payload={eventId:'a',shiftId:a.shiftId,closingCash:275,reason:'',autoBalanceVersion:1,reconciliation:{reviewDigest:s.reviewDigest,observedCard:0,observedUpi:0},requestId:randomUUID()};
 await assert.rejects(run(closeCashierShift,'staff-a',payload),e=>e.code==='failed-precondition'&&/attempt/i.test(e.message));
 await db.doc('exhibitionPosAttempts/attempt').update({status:'committed',saleId:'a-sale',invoiceNo:'EX-A'});
 const closed=await run(closeCashierShift,'staff-a',payload);
 assert.equal(closed.status,'auto_closed');
 assert.equal((await run(closeCashierShift,'staff-a',payload)).replayed,true);
 assert.equal((await db.doc('exhibitionCashierControls/b').get()).get('status'),'open');
});
test('variance requires explicit Finance review before same-event drawer reopen',async()=>{
 const s=await run(getCashierClosingSummary,'staff-b',{eventId:'b',shiftId:b.shiftId});
 const closed=await run(closeCashierShift,'staff-b',{eventId:'b',shiftId:b.shiftId,closingCash:399,reason:'One rupee cash difference at count.',autoBalanceVersion:1,reconciliation:{reviewDigest:s.reviewDigest,observedCard:0,observedUpi:0},requestId:randomUUID()});
 assert.equal(closed.status,'pending_review');
 await assert.rejects(open('b','staff-b',399,b.shiftId),{code:'failed-precondition'});
 const p=await run(manageCashierShiftIntervention,'owner',{action:'preview_event_settlement',eventId:'b',shiftId:b.shiftId});
 assert.equal(p.observedCashPaise,39900);
 const review={action:'review_event_settlement',eventId:'b',shiftId:b.shiftId,observedCard:0,observedUpi:0,reason:'Verified physical collection variance separately.',reviewDigest:p.reviewDigest,requestId:randomUUID()};
 assert.equal((await run(manageCashierShiftIntervention,'owner',review)).reviewed,true);
 assert.equal((await run(manageCashierShiftIntervention,'owner',review)).replayed,true);
 const next=await open('b','staff-b',399,b.shiftId);assert.ok(next.handover);assert.notEqual(next.shiftId,b.shiftId);
 assert.equal((await db.doc('cashierShifts/'+b.shiftId).get()).get('exhibitionSettlementReview.bankSettlementVerified'),false);
});
test('attendance uses assigned event GPS only, wrong event denied, eventId recorded',async()=>{
 const locationA={latitude:12.8,longitude:74.8,accuracy:10},locationB={latitude:12.9,longitude:74.9,accuracy:10};
 for(const [eventId,location] of [['a',locationA],['b',locationB]])await saveEventAttendanceSite(db,'owner',{action:'saveExhibitionAttendanceSite',requestId:randomUUID(),expectedVersion:null,enabled:true,eventId,siteName:'Expo '+eventId,latitude:location.latitude,longitude:location.longitude,radiusMeters:100,activeFrom:date,activeThrough:date});
 const site=await assignedExhibitionAttendanceSite(db,'staff-a',date,undefined);assert.equal(site.eventId,'a');
 assert.throws(()=>matchEventAttendanceSite(locationB,undefined,site,date),{code:'permission-denied'});
 await assert.rejects(run(recordStaffAttendance,'staff-a',{action:'check_in',date,location:locationB}),{code:'permission-denied'});
 await run(recordStaffAttendance,'staff-a',{action:'check_in',date,location:locationA});
 assert.equal((await db.doc('staffShiftSessions/staff-a_'+date.replaceAll('-','')).get()).get('checkInSite.eventId'),'a');
 await run(recordStaffAttendance,'staff-b',{action:'check_in',date,location:locationB});
 const control=await run(recordStaffAttendance,'staff-b',{action:'get_counter_status'});
 assert.equal(control.eventId,'b');assert.equal(control.counterState,'open');assert.ok(control.ownDrawerShiftId);
 const out={action:'check_out',date,location:locationB,counterProtocolVersion:1,counterException:null,requestId:randomUUID()};
 await assert.rejects(run(recordStaffAttendance,'staff-b',out),e=>e.details?.handoverRequired===true&&e.details?.drawerShiftId===control.ownDrawerShiftId);
 const exception={...out,counterException:{drawerShiftId:control.ownDrawerShiftId,reason:'Event cashier could not physically close due to handover emergency.'},requestId:randomUUID()};
 assert.equal((await run(recordStaffAttendance,'staff-b',exception)).counterExceptionRecorded,true);
 assert.equal((await run(recordStaffAttendance,'staff-b',exception)).replayed,true);
 assert.equal((await db.doc('cashierShifts/'+control.ownDrawerShiftId).get()).get('status'),'open');
 assert.equal((await db.doc('staffShiftSessions/staff-b_'+date.replaceAll('-','')).get()).get('checkOutSite.eventId'),'b');
});
test('closure blocks held bills and stock/shortages; audited variance and actual zero stock permits final close',async()=>{
 const saleRef=db.doc('sales/a-sale');
 await saleRef.update({stockFulfilmentStatus:'shortage_pending',items:[{productId:'pulp',productName:'Pulp',stockFulfilment:{status:'shortage_pending',pendingQuantity:2}}]});
 await db.doc('exhibitionHeldBills/h').set({eventId:'a',status:'held'});
 const call=(data)=>run(manageExhibitionClosure,'owner',{eventId:'a',...data});
 let p=await call({action:'preview'});assert.equal(p.pendingHeld,1);assert.equal(p.openVariances,1);
 await assert.rejects(call({action:'beginClosing',requestId:randomUUID(),reviewDigest:p.reviewDigest}),{code:'failed-precondition'});
 await db.doc('exhibitionHeldBills/h').update({status:'completed'});
 p=await call({action:'preview'});await call({action:'beginClosing',requestId:randomUUID(),reviewDigest:p.reviewDigest});
 await db.doc('inventoryBatches/lot').set({exhibitionId:'a',warehouseId:'exhibition',warehouseType:'exhibition',productId:'pulp',remainingQty:1});await db.doc('posStockBatches/lot').set({exhibitionId:'a',warehouseId:'exhibition',warehouseType:'exhibition',productId:'pulp',remainingQty:1});
 p=await call({action:'preview'});assert.equal(p.stockRemaining,1);
 await assert.rejects(call({action:'finish',requestId:randomUUID(),reviewDigest:p.reviewDigest}),{code:'failed-precondition'});
 const row=p.variances[0];await call({action:'reviewVariance',saleId:row.saleId,itemIndex:row.itemIndex,quantity:row.quantity,reviewDigest:row.reviewDigest,requestId:randomUUID(),reason:'Physical delivery counted; exact stock variance acknowledged.'});
 assert.equal((await saleRef.get()).get('stockFulfilmentStatus'),'shortage_pending');
 await Promise.all([db.doc('inventoryBatches/lot').update({remainingQty:0}),db.doc('posStockBatches/lot').update({remainingQty:0})]);
 p=await call({action:'preview'});assert.equal(p.openVariances,0);assert.equal(p.finalBlockers.length,0);
 const close={action:'finish',requestId:randomUUID(),reviewDigest:p.reviewDigest};assert.equal((await call(close)).status,'closed');assert.equal((await call(close)).replayed,true);
 assert.equal((await db.doc('exhibitionEvents/a').get()).get('stockReconciliation.noInventoryAdjustment'),true);
 assert.equal((await db.doc('exhibitionEvents/b').get()).get('status'),'active');
});
