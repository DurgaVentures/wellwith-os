import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-drawer-duplicate-void';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const local=process.env.COUNTER_VOID_LOCAL==='1';
const app=initializeApp({projectId}),db=getFirestore(app),auth=local?null:getAuth(app);
if(!local)assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const routes=local?{openCashierShift:(await import('../lib/pos/openCashierShift.js')).openCashierShift,closeCashierShift:(await import('../lib/pos/closeCashierShift.js')).closeCashierShift,getCashierClosingSummary:(await import('../lib/pos/cashierClosingSummary.js')).getCashierClosingSummary,recordCashierPettyCash:(await import('../lib/pos/recordCashierPettyCash.js')).recordCashierPettyCash,manageStaffCounterExpenses:(await import('../lib/expenses/manageStaffCounterExpenses.js')).manageStaffCounterExpenses,voidDuplicateCounterExpenses:(await import('../lib/expenses/voidDuplicateCounterExpenses.js')).voidDuplicateCounterExpenses}:null;
async function identity(role,status='active'){
 const uid=role+'-'+randomUUID();await db.doc('users/'+uid).set({role,status});
 if(local)return uid;
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 const custom=await auth.createCustomToken(uid),r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const body=await r.json();assert.ok(r.ok&&body.idToken);return body.idToken;
}
async function call(name,data,token){if(local){try{return {ok:true,body:{result:await routes[name].run({auth:token?{uid:token,token:{}}:undefined,data})}};}catch(e){return {ok:false,body:{error:{status:String(e.code).toUpperCase().replaceAll('-','_'),message:e.message}}};}} const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+name,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};}
const deny=(r,code)=>{assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error.status,code);};
const ok=(r)=>{assert.ok(r.ok,JSON.stringify(r.body));return r.body.result;};
try{
 const owner=await identity('owner'),manager=await identity('manager'),accounts=await identity('accounts'),cashier=await identity('cashier'),staff=await identity('telecaller'),inactive=await identity('owner','inactive');
 const shiftId=ok(await call('openCashierShift',{openingCash:1110,requestId:randomUUID()},cashier)).shiftId;
 const genuine=ok(await call('manageStaffCounterExpenses',{action:'request',requestId:randomUUID(),amount:100,category:'Fuel',description:'Synthetic genuine delivery',proofReference:''},staff));
 const payout=ok(await call('manageStaffCounterExpenses',{action:'pay',id:genuine.id,shiftId,amountPaise:10000},cashier));
 const petty=()=>call('recordCashierPettyCash',{shiftId,amount:100,category:'Fuel',description:'Synthetic duplicate delivery',requestId:randomUUID()},cashier);
 const a=ok(await petty()),b=ok(await petty());
 const expenseA=db.doc('expenses/'+a.id),expenseB=db.doc('expenses/'+b.id),originalA=(await expenseA.get()).data(),originalB=(await expenseB.get()).data();
 const retainedQuery=await db.collection('expenses').where('expenseNo','==',payout.expenseNo).get(),retained=retainedQuery.docs[0],originalRetained=retained.data();
 const summary=()=>call('getCashierClosingSummary',{shiftId},cashier);
 const gross=ok(await summary());assert.equal(gross.expectedCashPaise,81000);assert.equal(gross.pettyCashPaise,30000);
 const preview={action:'preview',shiftId,retainedExpenseNo:payout.expenseNo,duplicateExpenseNos:[a.expenseNo,b.expenseNo],reason:'Synthetic owner confirmed only one real payment'};
 const corr=(d,t=owner)=>call('voidDuplicateCounterExpenses',d,t);
 deny(await call('voidDuplicateCounterExpenses',preview),'UNAUTHENTICATED');
 for(const role of [manager,accounts,cashier,staff,inactive])deny(await corr(preview,role),'PERMISSION_DENIED');
 deny(await corr({...preview,duplicateExpenseNos:[payout.expenseNo]}),'INVALID_ARGUMENT');
 deny(await corr({...preview,retainedExpenseNo:a.expenseNo,duplicateExpenseNos:[b.expenseNo]}),'FAILED_PRECONDITION');
 deny(await corr({...preview,duplicateExpenseNos:['PC-20261228-FFFF00']}),'FAILED_PRECONDITION');
 deny(await corr({...preview,shiftId:'other-shift'}),'FAILED_PRECONDITION');
 await expenseB.update({status:'void'});deny(await corr(preview),'FAILED_PRECONDITION');await expenseB.update({status:'paid'});
 await expenseB.update({reviewStatus:'approved'});deny(await corr(preview),'FAILED_PRECONDITION');await expenseB.update({reviewStatus:originalB.reviewStatus});
 const proofRef=db.doc('cashierPettyCashRequests/'+b.id),proof=(await proofRef.get()).data();
 await proofRef.update({digest:'wrong'});deny(await corr(preview),'FAILED_PRECONDITION');await proofRef.set(proof);
 const first=ok(await corr(preview));assert.equal(first.recordedBeforePaise,81000);assert.equal(first.recordedAfterPaise,101000);assert.equal(first.correctionPaise,20000);assert.equal(first.pettyAfterPaise,10000);assert.equal(first.saved,false);
 assert.equal((await db.collection('counterExpenseDuplicateVoidEvents').get()).size,0);
 await expenseB.update({reviewNote:'Synthetic changed since preview'});
 deny(await corr({...preview,action:'commit',requestId:randomUUID(),reviewDigest:first.reviewDigest}),'FAILED_PRECONDITION');
 await expenseB.update({reviewNote:originalB.reviewNote});
 const next=ok(await corr(preview)),commit={...preview,action:'commit',requestId:randomUUID(),reviewDigest:next.reviewDigest};
 const [x,y]=await Promise.all([corr(commit),corr(commit)]);const x1=ok(x),y1=ok(y);assert.equal(x1.eventId,y1.eventId);assert.equal([x1,y1].filter(v=>!v.replayed).length,1);assert.equal(x1.recordedAfterPaise,101000);
 assert.equal((await db.collection('counterExpenseDuplicateVoidEvents').get()).size,1);assert.equal((await db.collection('expenses').get()).size,3);assert.equal((await db.collection('journalEntries').get()).size,0);
 for(const [ref,original] of [[expenseA,originalA],[expenseB,originalB]]){const current=(await ref.get()).data();assert.deepEqual({...current,counterExpenseDuplicateVoid:undefined},{...original,counterExpenseDuplicateVoid:undefined});assert.equal(current.counterExpenseDuplicateVoid.eventId,x1.eventId);assert.equal(current.counterExpenseDuplicateVoid.retainedExpenseNo,payout.expenseNo);}
 assert.deepEqual((await retained.ref.get()).data(),originalRetained);const shift=(await db.doc('cashierShifts/'+shiftId).get()).data();assert.equal(shift.openingCash,1110);assert.equal(shift.counterExpenseCorrectionVersion,x1.eventId);assert.equal(shift.counterExpenseCorrectionPaidPaise,20000);assert.deepEqual(shift.counterExpenseCorrectionIds.sort(),[a.id,b.id].sort());
 const net=ok(await summary());assert.equal(net.expectedCashPaise,101000);assert.equal(net.pettyCashPaise,10000);assert.equal(net.expenseEvidence.rows.length,1);assert.equal(net.expenseEvidence.rows[0].receiptNo,payout.expenseNo);
 deny(await corr({...commit,requestId:randomUUID()}),'FAILED_PRECONDITION');deny(await corr({...commit,reason:'Synthetic different approved duplicate correction'}),'ALREADY_EXISTS');
 deny(await call('closeCashierShift',{shiftId,closingCash:1010,reason:'Synthetic old close',requestId:randomUUID()},cashier),'FAILED_PRECONDITION');
 deny(await call('closeCashierShift',{shiftId,closingCash:1010,reason:'Synthetic stale totals',requestId:randomUUID(),reconciliation:{reviewDigest:gross.reviewDigest,observedUpi:0,observedCard:0}},cashier),'FAILED_PRECONDITION');
 ok(await call('closeCashierShift',{shiftId,closingCash:1010,reason:'Synthetic actual count verified',requestId:randomUUID(),reconciliation:{reviewDigest:net.reviewDigest,observedUpi:0,observedCard:0}},cashier));
 assert.equal(ok(await corr(commit)).replayed,true);deny(await corr(preview),'FAILED_PRECONDITION');
 console.log('PASS actual isolated registered duplicate void: ₹1110 opening, ₹300 gross, exact audited ₹200 duplicate void, ₹1010 recorded expected; retained all 3 original receipts, no refund/journal, owner role, prior replay, stale and closed denial.');
}finally{await db.terminate();}
