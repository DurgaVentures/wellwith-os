import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-cashier-own-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'cashier-own-transport'),db=getFirestore(app),auth=getAuth(app);
const uid='inventory-'+randomUUID(),cashier='cashier-'+randomUUID();
async function token(uid,role){await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(name,data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+name,{method:'POST',headers,body:JSON.stringify({data})});return{ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{
 const t=await token(uid,'cashier'),c=await token(cashier,'accounts'),staffId='staff-'+randomUUID(),staff=await token(staffId,'telecaller');
 const d={openingCash:100.12,requestId:randomUUID()};
 deny(await call('openCashierShift',d),'UNAUTHENTICATED');
 deny(await call('openCashierShift',{...d,openingCash:0.001},t),'INVALID_ARGUMENT');
 const [a,b]=await Promise.all([call('openCashierShift',d,t),call('openCashierShift',d,t)]);assert.ok(a.ok&&b.ok,JSON.stringify([a.body,b.body]));assert.equal(a.body.result.shiftId,b.body.result.shiftId);
 const shiftId=a.body.result.shiftId;deny(await call('openCashierShift',{...d,requestId:randomUUID()},c),'FAILED_PRECONDITION');
 const petty={shiftId,amount:12.34,category:'Other',description:'Synthetic purpose',requestId:randomUUID()};
 deny(await call('recordCashierPettyCash',petty,c),'PERMISSION_DENIED');
 const [p,q]=await Promise.all([call('recordCashierPettyCash',petty,t),call('recordCashierPettyCash',petty,t)]);assert.ok(p.ok&&q.ok,JSON.stringify([p.body,q.body]));assert.equal(p.body.result.id,q.body.result.id);
 const exp=db.doc('expenses/'+p.body.result.id);assert.equal((await exp.get()).data().totalAmount,12.34);
 // Staff requests don't move money. Only this drawer's assigned cashier can
 // record physical payout once, and the original expense remains the source.
 const staffRequest={action:'request',requestId:randomUUID(),amount:3.50,category:'Other',description:'Synthetic staff expense',proofReference:'FIX-PROOF'};
 deny(await call('manageStaffCounterExpenses',staffRequest),'UNAUTHENTICATED');
 deny(await call('manageStaffCounterExpenses',{...staffRequest,requesterUid:cashier},staff),'INVALID_ARGUMENT');
 const req=await call('manageStaffCounterExpenses',staffRequest,staff);assert.ok(req.ok,JSON.stringify(req.body));
 const reqId=req.body.result.id;assert.equal((await call('manageStaffCounterExpenses',staffRequest,staff)).body.result.id,reqId);
 assert.equal((await db.collection('expenses').get()).size,1);
 const pendingSummary=await call('getCashierClosingSummary',{shiftId},t);assert.ok(pendingSummary.ok);assert.equal(pendingSummary.body.result.expenseEvidence.totalCount,1);assert.equal(pendingSummary.body.result.expenseEvidence.totalPaidPaise,1234);assert.equal(pendingSummary.body.result.expenseEvidence.bySource.staff_request.count,0);
 const staffList=await call('manageStaffCounterExpenses',{action:'list'},staff);assert.ok(staffList.ok);assert.equal(staffList.body.result.canPay,false);assert.equal(staffList.body.result.own.length,1);assert.deepEqual(staffList.body.result.pending,[]);
 const portalView=await call('manageStaffCounterExpenses',{action:'list',scope:'own'},t);
 assert.ok(portalView.ok,JSON.stringify(portalView.body));assert.deepEqual(portalView.body.result.own,[]);assert.deepEqual(portalView.body.result.pending,[]);assert.equal(portalView.body.result.canPay,false);assert.equal(portalView.body.result.mayReview,false);assert.equal(portalView.body.result.activeShiftId,null);
 const financePortalView=await call('manageStaffCounterExpenses',{action:'list',scope:'own'},c);
 assert.ok(financePortalView.ok);assert.deepEqual(financePortalView.body.result.pending,[]);assert.equal(financePortalView.body.result.mayReview,false);
 deny(await call('manageStaffCounterExpenses',{action:'cancel',id:reqId},t),'PERMISSION_DENIED');
 const staffPortalList=await call('manageStaffCounterExpenses',{action:'list',scope:'own'},staff);
 assert.ok(staffPortalList.ok);assert.equal(staffPortalList.body.result.own[0].id,reqId);assert.deepEqual(staffPortalList.body.result.pending,[]);
 deny(await call('manageStaffCounterExpenses',{action:'list',scope:'all'},staff),'INVALID_ARGUMENT');
 const pay={action:'pay',id:reqId,shiftId,amountPaise:350};
 deny(await call('manageStaffCounterExpenses',pay,staff),'PERMISSION_DENIED');deny(await call('manageStaffCounterExpenses',pay,c),'PERMISSION_DENIED');
 const [paidA,paidB]=await Promise.all([call('manageStaffCounterExpenses',pay,t),call('manageStaffCounterExpenses',pay,t)]);
 assert.ok(paidA.ok&&paidB.ok,JSON.stringify([paidA.body,paidB.body]));assert.equal(paidA.body.result.expenseNo,paidB.body.result.expenseNo);
 const paidExpense=(await db.collection('expenses').where('staffExpenseRequestId','==',reqId).get()).docs[0];assert.equal(paidExpense.data().totalAmount,3.5);assert.equal(paidExpense.data().cashierShiftId,shiftId);assert.equal(paidExpense.data().paymentMode,'Cash');
 const proof={action:'addProof',expenseId:paidExpense.id,requestId:randomUUID(),supplierInvoiceNo:'FIX-PROOF',paymentReference:'FIX-REFERENCE'};
 deny(await call('manageStaffCounterExpenses',proof,staff),'PERMISSION_DENIED');assert.ok((await call('manageStaffCounterExpenses',proof,c)).ok);assert.equal((await call('manageStaffCounterExpenses',proof,c)).body.result.replayed,true);
 assert.equal((await paidExpense.ref.get()).data().totalAmount,3.5);
 // Actual collection timestamps, not backdated invoice dates. Credit/COD is
 // counted only through a linked receipt; other channels excluded from Store.
 const cashSale={channel:'store',status:'completed',paymentMode:'Cash',total:20,paidAmount:20,paymentStatus:'paid',saleDate:'2025-01-01',saleDateCorrectionId:'synthetic-date-correction',createdAt:Timestamp.now()};
 const splitSale={channel:'store',status:'completed',paymentMode:'Split',total:50,paidAmount:50,paymentStatus:'paid',paymentBreakdown:[{method:'Cash',amount:10},{method:'UPI',amount:25},{method:'Card',amount:15}],createdAt:Timestamp.now()};
 await db.doc('sales/cash').set(cashSale);await db.doc('sales/split').set(splitSale);
 await db.doc('sales/other').set({...cashSale,channel:'exhibition'});
 await db.doc('sales/credit').set({channel:'store',status:'completed',paymentMode:'Credit',total:100,paidAmount:8,paymentStatus:'partial',customerId:'syn',invoiceNo:'CREDIT',createdAt:Timestamp.fromMillis(Date.now()-86400000)});
 await db.doc('customerReceipts/syn').set({saleId:'credit',customerId:'syn',invoiceNo:'CREDIT',amount:8,paymentMode:'UPI',createdAt:Timestamp.now()});
 deny(await call('getCashierClosingSummary',{shiftId},staff),'PERMISSION_DENIED');
 const ps=await call('getCashierClosingSummary',{shiftId},t);assert.ok(ps.ok,JSON.stringify(ps.body));
 const summary=ps.body.result;assert.deepEqual(summary.shift,{cash:3000,upi:3300,card:1500,bank:0});assert.equal(summary.pettyCashPaise,1584);assert.equal(summary.expectedCashPaise,11428);assert.equal(summary.otherCashMovements,1);
 const leaderSummary=await call('getCashierClosingSummary',{shiftId},c);assert.ok(leaderSummary.ok);assert.deepEqual(leaderSummary.body.result.expenseEvidence,summary.expenseEvidence);assert.equal(leaderSummary.body.result.reviewDigest,summary.reviewDigest);
 const evidence=summary.expenseEvidence;
 assert.equal(evidence.totalCount,2);assert.equal(evidence.totalPaidPaise,1584);assert.equal(evidence.omittedCount,0);assert.equal(evidence.omittedPaidPaise,0);assert.equal(evidence.uncertainCount,0);assert.equal(evidence.uncertainPaidPaise,0);
 assert.deepEqual(evidence.bySource,{direct:{count:1,paidPaise:1234},staff_request:{count:1,paidPaise:350},legacy_unknown:{count:0,paidPaise:0}});
 assert.deepEqual(evidence.rows.map(x=>x.source).sort(),['direct','staff_request']);
 for(const row of evidence.rows){assert.deepEqual(Object.keys(row).sort(),['category','paidAt','paidPaise','paymentEvidence','receiptNo','source']);assert.equal(row.paymentEvidence,'recorded_paid');assert.match(row.receiptNo,/^PC-\d{8}-[A-F0-9]{6,10}$/);assert.ok(Number.isSafeInteger(row.paidAt)&&row.paidAt>0);}
 const oldCheck={shiftId,closingCash:114.28,reconciliation:{reviewDigest:summary.reviewDigest,observedUpi:33,observedCard:15},reason:'Other exhibition cash excluded',requestId:randomUUID()};
 await db.doc('sales/newcash').set({...cashSale,total:1,paidAmount:1,createdAt:Timestamp.now()});
 deny(await call('closeCashierShift',oldCheck,t),'FAILED_PRECONDITION');
 assert.equal((await db.doc('cashierShifts/'+shiftId).get()).data().status,'open');
 const ps2=await call('getCashierClosingSummary',{shiftId},t);assert.ok(ps2.ok);assert.equal(ps2.body.result.expectedCashPaise,11528);
 const cls={...oldCheck,closingCash:115.28,reconciliation:{...oldCheck.reconciliation,reviewDigest:ps2.body.result.reviewDigest},requestId:randomUUID()};
 deny(await call('closeCashierShift',{...cls,reason:''},t),'INVALID_ARGUMENT');
 deny(await call('closeCashierShift',cls,c),'PERMISSION_DENIED');
 const [x,y]=await Promise.all([call('closeCashierShift',cls,t),call('closeCashierShift',cls,t)]);assert.ok(x.ok&&y.ok,JSON.stringify([x.body,y.body]));assert.equal([x,y].filter(v=>!v.body.result.replayed).length,1);
 const shift=db.doc('cashierShifts/'+shiftId);
 assert.equal((await shift.get()).data().status,'pending_review');assert.equal((await shift.get()).data().closeRequestId,undefined);assert.deepEqual((await shift.get()).data().closingReconciliation.variances,{cashPaise:0,upiPaise:0,cardPaise:0});
 assert.equal((await db.doc('cashierShifts/active-control').get()).data().status,'closed');
 assert.equal(Object.hasOwn((await shift.get()).data().closingReconciliation,'expenseEvidence'),false,'transient evidence must not be persisted');
 await shift.update({closingCash:90,status:'reviewed'});await exp.update({totalAmount:13,description:'Synthetic adjustment'});
 assert.ok((await call('closeCashierShift',cls,t)).body.result.replayed);assert.ok((await call('recordCashierPettyCash',petty,t)).body.result.replayed);
 assert.equal((await shift.get()).data().closingCash,90);assert.equal((await exp.get()).data().totalAmount,13);
 assert.equal((await db.collection('expenses').get()).size,2);assert.equal((await db.collection('sales').get()).size,5);assert.equal((await db.collection('journalEntries').get()).size,0);assert.ok((await call('manageStaffCounterExpenses',pay,t)).body.result.replayed);
 // Finance emergency close and correction over the real authenticated registered transport.
 const managerShift='manager-intervention';await db.doc('cashierShifts/'+managerShift).set({cashierUid:uid,status:'open',openingCash:25,openedAt:Timestamp.now()});
 await db.doc('cashierShifts/active-control').set({status:'open',activeShiftId:managerShift,lastClosedShiftId:shiftId});
 const mgr={action:'preview',kind:'emergency_close',shiftId:managerShift,closingCash:0,reason:'Synthetic emergency reviewed count'};
 deny(await call('manageCashierShiftIntervention',mgr,t),'PERMISSION_DENIED');
 const preview=await call('manageCashierShiftIntervention',mgr,c);assert.ok(preview.ok,JSON.stringify(preview.body));assert.equal(preview.body.result.electronicReviewRequired,true);
 const commit={...mgr,action:'commit',requestId:randomUUID(),reviewDigest:preview.body.result.reviewDigest};
 const [ma,mb]=await Promise.all([call('manageCashierShiftIntervention',commit,c),call('manageCashierShiftIntervention',commit,c)]);assert.ok(ma.ok&&mb.ok,JSON.stringify([ma.body,mb.body]));assert.equal([ma,mb].filter(r=>!r.body.result.replayed).length,1);
 assert.equal((await db.doc('cashierShifts/'+managerShift).get()).data().closingCash,0);assert.equal((await db.doc('cashierShifts/'+managerShift).get()).data().closingReconciliation,undefined);
 const correct={...mgr,kind:'cash_count_correction',closingCash:5,reason:'Synthetic manager corrected actual count'};
 const cp=await call('manageCashierShiftIntervention',correct,c);assert.ok(cp.ok,JSON.stringify(cp.body));
 const cc=await call('manageCashierShiftIntervention',{...correct,action:'commit',requestId:randomUUID(),reviewDigest:cp.body.result.reviewDigest},c);assert.ok(cc.ok,JSON.stringify(cc.body));
 assert.equal((await db.doc('cashierShifts/'+managerShift).get()).data().status,'pending_review');assert.equal((await db.doc('cashierShifts/'+managerShift).get()).data().closingCash,5);assert.equal((await db.doc('cashierShifts/'+managerShift).collection('managerEvents').get()).size,2);
 assert.equal((await db.collection('journalEntries').get()).size,0);assert.equal((await db.collection('expenses').get()).size,2);
 const rotatePrevious='rotate-pending',rotateRef=db.doc('cashierShifts/'+rotatePrevious);
 const priorData={cashierUid:uid,status:'pending_review',openingCash:100,closingCash:100,closedBy:uid,closedAt:Timestamp.now(),closingReconciliation:{shiftId:rotatePrevious,observedCashPaise:10000,observedUpiPaise:0,observedCardPaise:0}};
 await rotateRef.set(priorData);await db.doc('cashierShifts/active-control').set({status:'closed',activeShiftId:null,lastClosedShiftId:rotatePrevious});
 const v={handoverVersion:1,expectedPreviousShiftId:rotatePrevious,mismatchReason:'',openingCash:100,requestId:randomUUID()};
 const mismatch={...v,openingCash:98,mismatchReason:'Physical recount differs by two rupees.',requestId:randomUUID()};
 const bad=await call('openCashierShift',mismatch,staff);assert.ok(bad.ok&&bad.body.result.mismatchRecorded);assert.equal(bad.body.result.opened,false);assert.ok((await call('openCashierShift',mismatch,staff)).body.result.replayed);
 const rotated=await call('openCashierShift',v,staff);assert.ok(rotated.ok&&rotated.body.result.opened,JSON.stringify(rotated.body));assert.ok((await call('openCashierShift',v,staff)).body.result.replayed);
 const newShiftId=rotated.body.result.shiftId;assert.equal((await rotateRef.get()).get('status'),'pending_review');
 deny(await call('recordCashierPettyCash',{shiftId:newShiftId,amount:1,category:'Fuel',description:'Synthetic fuel',requestId:randomUUID()},t),'PERMISSION_DENIED');
 const summaryEmpty=await call('getCashierClosingSummary',{shiftId:newShiftId},staff);assert.ok(summaryEmpty.ok);assert.equal(summaryEmpty.body.result.expectedCashPaise,10000);assert.deepEqual(summaryEmpty.body.result.expenseEvidence.rows,[]);assert.equal(summaryEmpty.body.result.expenseEvidence.totalPaidPaise,0);
 const fuel=await call('recordCashierPettyCash',{shiftId:newShiftId,amount:1,category:'Fuel',description:'Synthetic fuel',requestId:randomUUID()},staff);assert.ok(fuel.ok&&fuel.body.result.recorded);
 const summaryPaid=await call('getCashierClosingSummary',{shiftId:newShiftId},staff);assert.ok(summaryPaid.ok);assert.equal(summaryPaid.body.result.expectedCashPaise,9900);
 assert.equal((await db.collection('expenses').get()).size,3);assert.equal((await db.collection('journalEntries').get()).size,0);
 // More linked rows than the display cap, plus unsupported legacy/unrelated/unpaid request.
 const batch=db.batch();for(let k=0;k<31;k++)batch.create(db.doc('expenses/syn-old-'+k),{cashierShiftId:newShiftId,createdAt:Timestamp.now(),expenseDate:new Date().toISOString().slice(0,10),paymentMode:'Cash',totalAmount:1,...(k===0?{status:'paid',paymentStatus:'paid'}:{paidAmount:1,...(k===1?{status:'void',paymentStatus:'paid'}:k===2?{status:'reversed',paymentStatus:'reversed'}:k===3?{status:'rejected',paymentStatus:'rejected'}:{})}),category:'Synthetic private legacy text',description:'Synthetic private text',expenseNo:'not-a-PC-reference'});
 batch.create(db.doc('expenses/syn-unrelated'),{cashierShiftId:'other-shift',createdAt:Timestamp.now(),paymentMode:'Cash',totalAmount:99,paidAmount:99});
 await batch.commit();
 const bounded=await call('getCashierClosingSummary',{shiftId:newShiftId},staff);assert.ok(bounded.ok,JSON.stringify(bounded.body));const bEvidence=bounded.body.result.expenseEvidence;
 assert.equal(bounded.body.result.pettyCashPaise,3200);assert.equal(bounded.body.result.expectedCashPaise,6800);assert.equal(bEvidence.rows.length,30);assert.equal(bEvidence.totalCount,32);assert.equal(bEvidence.totalPaidPaise,3200);assert.equal(bEvidence.omittedCount,2);assert.equal(bEvidence.omittedPaidPaise,200);assert.equal(bEvidence.uncertainCount,31);assert.equal(bEvidence.uncertainPaidPaise,3100);assert.equal(bEvidence.rows.reduce((sum,r)=>sum+r.paidPaise,0)+bEvidence.omittedPaidPaise,3200);
 assert.deepEqual(bEvidence.bySource,{direct:{count:1,paidPaise:100},staff_request:{count:0,paidPaise:0},legacy_unknown:{count:31,paidPaise:3100}});
 assert.ok(bEvidence.rows.filter(r=>r.source==='legacy_unknown').every(r=>r.receiptNo===null&&r.category==='Unclassified'&&r.paymentEvidence==='status_unclear'&&Object.keys(r).sort().join(',')==='category,paidAt,paidPaise,paymentEvidence,receiptNo,source'));

 // Synthetic admin-only marker, reader-first stage: no production writer.
 const corrected='synthetic-corrected-open';await db.doc('cashierShifts/'+corrected).set({status:'open',cashierUid:uid,openingCash:1110,openedAt:Timestamp.now()});
 await db.doc('cashierShifts/active-control').set({status:'open',activeShiftId:corrected,lastClosedShiftId:newShiftId});
 const genuine=await call('manageStaffCounterExpenses',{action:'request',requestId:randomUUID(),amount:100,category:'Fuel',description:'Synthetic true payout',proofReference:''},staff);assert.ok(genuine.ok);
 const payout=await call('manageStaffCounterExpenses',{action:'pay',id:genuine.body.result.id,shiftId:corrected,amountPaise:10000},t);assert.ok(payout.ok);
 const duplicateA=await call('recordCashierPettyCash',{shiftId:corrected,amount:100,category:'Fuel',description:'Synthetic duplicate one',requestId:randomUUID()},t);
 const duplicateB=await call('recordCashierPettyCash',{shiftId:corrected,amount:100,category:'Fuel',description:'Synthetic duplicate two',requestId:randomUUID()},t);assert.ok(duplicateA.ok&&duplicateB.ok);
 const gross=await call('getCashierClosingSummary',{shiftId:corrected},t);assert.ok(gross.ok);assert.equal(gross.body.result.expectedCashPaise,81000);assert.equal(gross.body.result.pettyCashPaise,30000);
 const correctionVersion='a'.repeat(64),markBatch=db.batch();
 for(const duplicate of [duplicateA,duplicateB])markBatch.update(db.doc('expenses/'+duplicate.body.result.id),{counterExpenseDuplicateVoid:{version:1,eventId:correctionVersion,shiftId:corrected,expenseNo:duplicate.body.result.expenseNo,retainedExpenseNo:payout.body.result.expenseNo,paidPaise:10000}});
 markBatch.update(db.doc('cashierShifts/'+corrected),{counterExpenseCorrectionVersion:correctionVersion});await markBatch.commit();
 const net=await call('getCashierClosingSummary',{shiftId:corrected},t);assert.ok(net.ok,JSON.stringify(net.body));assert.equal(net.body.result.expectedCashPaise,101000);assert.equal(net.body.result.pettyCashPaise,10000);assert.equal(net.body.result.expenseEvidence.rows.length,1);assert.equal(net.body.result.expenseEvidence.rows[0].receiptNo,payout.body.result.expenseNo);
 for(const duplicate of [duplicateA,duplicateB]){const record=(await db.doc('expenses/'+duplicate.body.result.id).get()).data();assert.equal(record.totalAmount,100);assert.equal(record.paidAmount,100);assert.equal(record.status,'paid');deny(await call('manageStaffCounterExpenses',{action:'addProof',expenseId:duplicate.body.result.id,requestId:randomUUID(),supplierInvoiceNo:'SYN-PROOF',paymentReference:''},c),'FAILED_PRECONDITION');}
 deny(await call('closeCashierShift',{shiftId:corrected,closingCash:1010,reason:'Synthetic no summary',requestId:randomUUID()},t),'FAILED_PRECONDITION');
 deny(await call('closeCashierShift',{shiftId:corrected,closingCash:1010,reason:'Synthetic stale gross summary',reconciliation:{reviewDigest:gross.body.result.reviewDigest,observedUpi:0,observedCard:0},requestId:randomUUID()},t),'FAILED_PRECONDITION');
 const newClose={shiftId:corrected,closingCash:1010,reason:'Synthetic exact duplicate void review',reconciliation:{reviewDigest:net.body.result.reviewDigest,observedUpi:0,observedCard:0},requestId:randomUUID()};
 assert.ok((await call('closeCashierShift',newClose,t)).ok);assert.ok((await call('closeCashierShift',newClose,t)).body.result.replayed);
 assert.equal((await db.doc('cashierShifts/'+corrected).get()).data().closingCash,1010);
 console.log('PASS synthetic marked duplicate readers preserve receipts, expected 810 -> 1010, no stale/no-summary corrected close');
 // New versioned policy; all the following records are in this demo emulator.
 // Clear synthetic financial inputs from prior fixture scenarios to isolate each drawer.
 async function scenario(name,seed=async()=>{},opening=100,openedAt=Timestamp.now()){
  for(const collection of ['sales','customerReceipts','expenses','supplierPayments','journalEntries'])await db.recursiveDelete(db.collection(collection));
  const id='auto-'+name,ref=db.doc('cashierShifts/'+id);
  await ref.set({cashierUid:uid,status:'open',openingCash:opening,openedAt});
  await db.doc('cashierShifts/active-control').set({status:'open',activeShiftId:id,lastClosedShiftId:corrected});
  await seed(id);
  const q=await call('getCashierClosingSummary',{shiftId:id},t);assert.ok(q.ok,JSON.stringify(q.body));
  return {id,ref,summary:q.body.result,body:{shiftId:id,closingCash:q.body.result.expectedCashPaise/100,reconciliation:{reviewDigest:q.body.result.reviewDigest,observedUpi:q.body.result.shift.upi/100,observedCard:q.body.result.shift.card/100},reason:'Synthetic counter checks complete',requestId:randomUUID(),autoBalanceVersion:1}};
 }
 async function expectReview(context,reasonCode,body=context.body){
  const result=await call('closeCashierShift',body,t);assert.ok(result.ok,JSON.stringify(result.body));assert.equal(result.body.result.status,'pending_review');
  const value=(await context.ref.get()).data();assert.equal(value.automaticCounterReview.outcome,'review_required');assert.ok(value.automaticCounterReview.reasons.includes(reasonCode),JSON.stringify(value.automaticCounterReview));assert.equal(value.status,'pending_review');assert.equal(value.reviewedBy,undefined);assert.equal(value.automaticCounterReview.bankSettlementVerified,false);
 }
 const old=await scenario('legacy-client');
 const {autoBalanceVersion:ignore,...legacy}=old.body;
 assert.equal((await call('closeCashierShift',legacy,t)).body.result.status,'pending_review');
 assert.equal((await old.ref.get()).get('automaticCounterReview'),undefined);
 const modern=await scenario('balanced',async id=>{
   await db.doc('sales/modern-split').set({channel:'store',status:'completed',paymentMode:'Split',paymentStatus:'paid',paidAmount:70,total:70,balanceDue:0,paymentBreakdown:[{method:'Cash',amount:30},{method:'UPI',amount:25},{method:'Card',amount:15}],createdAt:Timestamp.now()});
   assert.ok((await call('recordCashierPettyCash',{shiftId:id,amount:10,category:'Fuel',description:'Synthetic paid fuel',requestId:randomUUID()},t)).ok);
 });
 assert.equal(modern.summary.expectedCashPaise,12000);assert.equal(modern.summary.automaticCloseEvidence.unclearSourceCount,0);
 deny(await call('closeCashierShift',modern.body,c),'PERMISSION_DENIED');
 deny(await call('closeCashierShift',{...modern.body,autoBalanceVersion:2},t),'INVALID_ARGUMENT');
 const {reconciliation:omit,...incomplete}=modern.body;deny(await call('closeCashierShift',incomplete,t),'INVALID_ARGUMENT');
 const [autoA,autoB]=await Promise.all([call('closeCashierShift',modern.body,t),call('closeCashierShift',modern.body,t)]);
 assert.ok(autoA.ok&&autoB.ok,JSON.stringify([autoA.body,autoB.body]));assert.equal([autoA,autoB].filter(v=>!v.body.result.replayed).length,1);
 assert.equal(autoA.body.result.status,'auto_closed');assert.equal(autoB.body.result.status,'auto_closed');
 const autoRecord=(await modern.ref.get()).data();
 assert.equal(autoRecord.status,'auto_closed');assert.equal(autoRecord.closingCash,120);assert.equal(autoRecord.openingCash,100);assert.equal(autoRecord.closedBy,uid);assert.equal(autoRecord.reviewedBy,undefined);assert.equal(autoRecord.reviewedAt,undefined);assert.equal(autoRecord.expectedCash,undefined);
 assert.deepEqual(autoRecord.automaticCounterReview,{version:1,scope:'store_drawer_checks',outcome:'balanced',reviewDigest:modern.summary.reviewDigest,reasons:[],unclearSourceCount:0,bankSettlementVerified:false});
 assert.deepEqual(autoRecord.closingReconciliation.variances,{cashPaise:0,upiPaise:0,cardPaise:0});assert.equal(autoRecord.closingReconciliation.automaticCloseEvidence,undefined);assert.equal(autoRecord.closingReconciliation.expenseEvidence,undefined);
 assert.equal((await db.doc('cashierShifts/active-control').get()).get('lastClosedShiftId'),modern.id);
 const take={openingCash:120,requestId:randomUUID(),handoverVersion:1,expectedPreviousShiftId:modern.id,mismatchReason:''};
 const handover=await call('openCashierShift',take,staff);assert.ok(handover.ok&&handover.body.result.opened,JSON.stringify(handover.body));
 assert.equal((await db.doc('cashierShifts/'+handover.body.result.shiftId).get()).get('handoverPriorStatus'),'auto_closed');
 assert.ok((await call('closeCashierShift',modern.body,t)).body.result.replayed);assert.deepEqual((await modern.ref.get()).data(),autoRecord);
 deny(await call('closeCashierShift',{...modern.body,closingCash:121},t),'ALREADY_EXISTS');
 const mismatchAuto=await scenario('offset-tender',async()=>{await db.doc('sales/check').set({channel:'store',status:'completed',paymentMode:'UPI',paymentStatus:'paid',paidAmount:10,total:10,createdAt:Timestamp.now()});});
 await expectReview(mismatchAuto,'tender_difference',{...mismatchAuto.body,closingCash:101,reconciliation:{...mismatchAuto.body.reconciliation,observedUpi:9}});
 const bank=await scenario('unchecked-bank',async()=>{await db.doc('sales/bank').set({channel:'store',status:'completed',paymentMode:'Bank transfer',paymentStatus:'paid',paidAmount:5,total:5,createdAt:Timestamp.now()});});
 await expectReview(bank,'bank_or_cheque_unchecked');
 const unknown=await scenario('unknown-payment',async()=>{await db.doc('sales/unknown').set({channel:'store',status:'completed',paymentMode:'unknown',paymentStatus:'paid',paidAmount:5,total:5,createdAt:Timestamp.now()});});
 await expectReview(unknown,'unresolved_payment');
 const oldAmount=await scenario('legacy-paid-source',async()=>{await db.doc('sales/legacy').set({channel:'store',status:'completed',paymentMode:'Cash',total:5,createdAt:Timestamp.now()});});
 assert.equal(oldAmount.summary.unresolvedPayments,0);assert.equal(oldAmount.summary.automaticCloseEvidence.unclearSourceCount,1);await expectReview(oldAmount,'unclear_source_evidence');
 const uncertainExpense=await scenario('unclear-expense',async id=>{await db.doc('expenses/unclear').set({cashierShiftId:id,paymentMode:'Cash',totalAmount:5,paidAmount:5,createdAt:Timestamp.now(),status:'reversed',paymentStatus:'reversed',businessUnit:'store',recordedFrom:'cashier_shift',paymentSource:'store_counter',createdBy:uid,expenseNo:'PC-20261228-ABCDEF'});});
 assert.equal(uncertainExpense.summary.expenseEvidence.uncertainCount,1);await expectReview(uncertainExpense,'unclear_source_evidence');
 const cancelledPaid=await scenario('cancelled-payment',async()=>{await db.doc('sales/cancelled').set({channel:'store',status:'cancelled',paymentMode:'Cash',paymentStatus:'paid',paidAmount:5,total:5,createdAt:Timestamp.now()});});await expectReview(cancelledPaid,'unclear_source_evidence');
 const malformedCash=await scenario('malformed-cash-source',async()=>{await db.doc('supplierPayments/unknown').set({paymentMode:'Cash',amount:'invalid',createdAt:Timestamp.now()});});await expectReview(malformedCash,'unclear_source_evidence');
 const correctedAuto=await scenario('corrected',async id=>{await db.doc('cashierShifts/'+id).update({counterExpenseCorrectionVersion:'a'.repeat(64)});});
 await expectReview(correctedAuto,'counter_correction');
 const cross=await scenario('cross-day',async()=>{},100,Timestamp.fromMillis(Date.now()-86400000));await expectReview(cross,'cross_day');
 const stale=await scenario('stale');await db.doc('sales/new').set({channel:'store',status:'completed',paymentMode:'Cash',paymentStatus:'paid',paidAmount:5,total:5,createdAt:Timestamp.now()});
 deny(await call('closeCashierShift',stale.body,t),'FAILED_PRECONDITION');assert.equal((await stale.ref.get()).get('status'),'open');
 console.log('PASS versioned exact auto-closed drawer, legacy pending, individual tender mismatch, unknown and unchecked bank, unclear expense/source, corrected and cross-day pending, authenticated replay and handover; no human review or settlement invented.');

 console.log('PASS own drawer, staff request/payment role separation, exact idempotent payouts and proof, split/credit/other-channel closing, stale review denial, exact closure replay, no duplicate journals');
}finally{await db.terminate();}
