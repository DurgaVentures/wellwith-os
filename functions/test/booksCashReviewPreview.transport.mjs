import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-books-cash-preview';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId}),db=getFirestore(app),auth=process.env.BOOKS_LOCAL_PREVIEW==='1'?null:getAuth(app);
const local=process.env.BOOKS_LOCAL_PREVIEW==='1';
if(!local)assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const {getBooksCashReviewPreview}=local?await import('../lib/books/getBooksCashReviewPreview.js'):{};
async function identity(role,status='active'){
 const uid=role+'-'+randomUUID();await db.doc('users/'+uid).set({role,status});
 if(local)return uid;
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 const custom=await auth.createCustomToken(uid),r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const body=await r.json();assert.ok(r.ok&&body.idToken);return body.idToken;
}
async function call(token,data){
 if(local){try{return {ok:true,body:{result:await getBooksCashReviewPreview.run({auth:token?{uid:token,token:{}}:undefined,data})}};}catch(e){return {ok:false,body:{error:{status:e.code.toUpperCase().replaceAll('-','_')}}};}}
 const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/getBooksCashReviewPreview',{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};
}
const deny=(r,code)=>{assert.equal(r.ok,false);assert.equal(r.body.error.status,code);};
try{
 const owner=await identity('owner'),accounts=await identity('accounts'),manager=await identity('manager'),staff=await identity('cashier'),inactive=await identity('owner','inactive');
 const id='synthetic-shift',shift=db.doc('cashierShifts/'+id),control=db.doc('cashierShifts/active-control'),date='2026-12-23',t=Timestamp.fromDate(new Date(date+'T10:30:00Z'));
 const shiftData={status:'pending_review',cashierUid:'synthetic-cashier',openingCash:100,closingCash:260,openedAt:Timestamp.fromDate(new Date(date+'T08:00:00Z')),closedAt:Timestamp.fromDate(new Date(date+'T12:00:00Z'))};
 await shift.set(shiftData);await control.set({status:'closed',activeShiftId:null,lastClosedShiftId:'newer-shift'});
 const input={shiftId:id};
 deny(await call(null,input),'UNAUTHENTICATED');
 for(const token of [manager,staff,inactive])deny(await call(token,input),'PERMISSION_DENIED');
 deny(await call(owner,{...input,action:'commit'}),'INVALID_ARGUMENT');
 const empty=await call(owner,input);assert.ok(empty.ok,JSON.stringify(empty.body));assert.equal(empty.body.result.calc.expectedCash,100);assert.equal(empty.body.result.calc.variance,160);
 const sale=(paymentMode,total,extra={})=>({status:'completed',paymentMode,total,paidAmount:total,saleDate:date,createdAt:t,items:[],...extra});
 await Promise.all([
 db.doc('sales/cash').set(sale('Cash',100)),
 db.doc('sales/exhibition').set(sale('Cash',30,{channel:'exhibition',saleDate:'2026-12-20'})),
 db.doc('sales/upi').set(sale('UPI',100)),
 db.doc('sales/credit').set(sale('Credit',200,{paidAmount:0})),
 db.doc('sales/split').set(sale('Split',50,{paymentBreakdown:[{method:'Cash',amount:20},{method:'Card',amount:30}]})),
 db.doc('customerReceipts/r').set({saleId:'credit',amount:30,paymentMode:'Cash',receiptDate:date,createdAt:t}),
 db.doc('supplierPayments/p').set({amount:5,paymentMode:'Cash',paymentDate:date,createdAt:t}),
 db.doc('expenses/e').set({totalAmount:10,paidAmount:10,paymentMode:'Cash',expenseDate:date,createdAt:t}),
 db.doc('journalEntries/j').set({entryNo:'J',entryDate:date,createdAt:t,lines:[{accountCode:'1000',debit:0,credit:5},{accountCode:'2200',debit:5,credit:0}]}),
 db.doc('customerCreditNotes/cn').set({saleId:'cash',totalAmount:15,taxableAmount:15,returnDate:date,createdAt:t})
 ]);
 const a=await call(owner,input),b=await call(owner,input),c=await call(accounts,input);
 assert.ok(a.ok&&b.ok&&c.ok,JSON.stringify([a.body,b.body,c.body]));
 assert.deepEqual(a.body.result.calc,{cashIn:180,cashOut:20,expectedCash:260,variance:0,unmatched:0,matched:7});
 assert.equal(a.body.result.evidenceStatus,'no_detected_blockers');assert.equal(a.body.result.finalWriteEligible,false);assert.equal('ready' in a.body.result,false);assert.equal(a.body.result.previewOnly,true);assert.equal(a.body.result.reviewDigest,b.body.result.reviewDigest);assert.notEqual(a.body.result.reviewDigest,c.body.result.reviewDigest);
 await db.doc('sales/no-timestamp').set({status:'completed',paymentMode:'Cash',total:1,paidAmount:1,saleDate:date,items:[]});
 const blocked=await call(owner,input);assert.equal(blocked.body.result.evidenceStatus,'uncertain');assert.equal(blocked.body.result.blockers.unmatched,1);
 await db.doc('sales/no-timestamp').delete();
 await db.doc('sales/invalid-time').set({...sale('Cash',2),createdAt:'invalid'});
 const malformed=await call(owner,input);assert.equal(malformed.body.result.evidenceStatus,'uncertain');assert.ok(malformed.body.result.blockers.invalidCashEvidence>0);
 await db.doc('sales/invalid-time').delete();
 for(const value of ['2026-12-23T10:30:00','2026-12-23','2026-02-30T10:30:00Z','12/23/2026 10:30:00']){
  await db.doc('sales/ambiguous-time').set({...sale('Cash',2),createdAt:value});
  const uncertain=await call(owner,input);assert.equal(uncertain.body.result.evidenceStatus,'uncertain');assert.equal(uncertain.body.result.finalWriteEligible,false);assert.ok(uncertain.body.result.blockers.invalidCashEvidence>0);
 }
 await db.doc('sales/ambiguous-time').delete();
 await db.doc('sales/qualified-time').set({...sale('Cash',2),createdAt:'2026-12-23T16:00:00+05:30'});
 const qualified=await call(owner,input);assert.equal(qualified.body.result.evidenceStatus,'no_detected_blockers');assert.equal(qualified.body.result.finalWriteEligible,false);assert.equal(qualified.body.result.calc.cashIn,182);
 await db.doc('sales/qualified-time').delete();
 await shift.update({openedAt:'2026-12-23T08:00:00'});
 deny(await call(owner,input),'FAILED_PRECONDITION');
 await shift.set(shiftData);
 await db.doc('sales/invalid-tender').set({...sale('cash',2),paidAmount:1});
 const ambiguous=await call(owner,input);assert.equal(ambiguous.body.result.evidenceStatus,'uncertain');assert.ok(ambiguous.body.result.blockers.ambiguousTenderEvidence>0);assert.equal(ambiguous.body.result.calc.cashIn,182);
 await db.doc('sales/invalid-tender').delete();
 await db.doc('sales/old-missing-time').set({...sale('Cash',2),createdAt:null,saleDate:'2025-01-01'});
 const legacy=await call(owner,input);assert.equal(legacy.body.result.legacyOutsideBusinessWindow,1);assert.equal(legacy.body.result.evidenceStatus,'uncertain');assert.equal(legacy.body.result.finalWriteEligible,false);assert.equal(legacy.body.result.calc.expectedCash,260);
 await db.doc('sales/old-missing-time').delete();

 assert.deepEqual((await shift.get()).data(),shiftData);
 assert.equal((await control.get()).get('lastClosedShiftId'),'newer-shift');
 // Collection cap cannot silently omit rows. The request makes no review or pointer writes.
 for(let j=0;j<1201;j+=400){const batch=db.batch();for(let i=j;i<Math.min(1201,j+400);i++)batch.set(db.doc('expenses/cap-'+i),{totalAmount:1,paymentMode:'UPI',expenseDate:date,createdAt:t});await batch.commit();}
 deny(await call(owner,input),'RESOURCE_EXHAUSTED');
 assert.equal((await shift.get()).get('status'),'pending_review');
 console.log('PASS preview-only role intersection, exact all-source cash, zero movement, invalid/missing evidence, digest actor/revisions, bounded scan, no drawer/control writes');
}finally{await db.terminate();}
