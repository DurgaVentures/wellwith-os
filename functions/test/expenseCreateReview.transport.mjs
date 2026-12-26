import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-expense-create-review';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'expense-create-review'),db=getFirestore(app),auth=getAuth(app);
const uid='inventory-'+randomUUID(),cashier='cashier-'+randomUUID();
async function token(uid,role){await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(name,data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+name,{method:'POST',headers,body:JSON.stringify({data})});return{ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{
 const t=await token(uid,'accounts'),c=await token(cashier,'cashier');
 await db.doc('expenseCategories/syn').set({businessUnit:'store',category:'Utilities',subcategories:['Power']});
 const d={mode:'create',expenseId:'',expected:null,requestId:randomUUID(),form:{date:'2026-12-24',unit:'store',categoryId:'syn',subcategory:'Power',exhibitionId:'',description:'Synthetic expense',amount:75.25,supplierInvoiceNo:'SYN-INVOICE',paymentReference:''}};
 deny(await call('saveExpenseEntry',d),'UNAUTHENTICATED');deny(await call('saveExpenseEntry',d,c),'PERMISSION_DENIED');
 const [a,b]=await Promise.all([call('saveExpenseEntry',d,t),call('saveExpenseEntry',d,t)]);assert.ok(a.ok&&b.ok,JSON.stringify([a.body,b.body]));assert.equal(a.body.result.id,b.body.result.id);
 const expenseId=a.body.result.id,ref=db.doc('expenses/'+expenseId),old=(await ref.get()).data();assert.equal(old.totalAmount,75.25);assert.equal(old.reviewStatus,'pending_review');assert.equal(old.paymentMode,'UPI');
 const v=old.createdAt,rev={expenseId,requestId:randomUUID(),action:'approved',reason:'',expectedVersion:{seconds:v.seconds,nanoseconds:v.nanoseconds}};
 deny(await call('reviewExpense',rev,c),'PERMISSION_DENIED');
 const [x,y]=await Promise.all([call('reviewExpense',rev,t),call('reviewExpense',rev,t)]);assert.ok(x.ok&&y.ok,JSON.stringify([x.body,y.body]));assert.equal([x,y].filter(r=>!r.body.result.replayed).length,1);
 const record=(await ref.get()).data();assert.equal(record.reviewStatus,'approved');assert.equal(record.totalAmount,75.25);assert.equal(record.paidAmount,75.25);assert.equal((await db.collection('expenseReviewHistory').get()).size,1);assert.equal((await db.collection('expenses').get()).size,1);assert.equal((await db.collection('journalEntries').get()).size,0);
 deny(await call('saveExpenseEntry',{...d,mode:'edit',expenseId,expected:{},requestId:randomUUID()},t),'INVALID_ARGUMENT');
 const {legacyExpenseReviewSnapshot}=await import('../lib/expenses/legacyExpenseReviewSnapshot.js');
 const legacy={expenseNo:'LEGACY-FIXTURE',totalAmount:55,paidAmount:20,outstandingAmount:35,reviewStatus:'legacy_unreviewed',supplierInvoiceNo:'SYN-LEGACY',description:'Old synthetic record'};
 const legacyRef=db.doc('expenses/legacy-synthetic');await legacyRef.set(legacy);
 const legacyData={expenseId:legacyRef.id,requestId:randomUUID(),action:'approved',reason:'',expectedVersion:'legacy-sha256:'+createHash('sha256').update(legacyExpenseReviewSnapshot(legacy)).digest('hex')};
 deny(await call('reviewExpense',legacyData,c),'PERMISSION_DENIED');
 await legacyRef.update({totalAmount:56});deny(await call('reviewExpense',legacyData,t),'FAILED_PRECONDITION');await legacyRef.set(legacy);
 const approved=await call('reviewExpense',legacyData,t);assert.ok(approved.ok,JSON.stringify(approved.body));
 assert.equal((await call('reviewExpense',legacyData,t)).body.result.replayed,true);
 const final=(await legacyRef.get()).data();assert.equal(final.totalAmount,55);assert.equal(final.paidAmount,20);assert.equal(final.outstandingAmount,35);assert.equal(final.reviewStatus,'approved');

 const unpaid={...d,requestId:randomUUID(),form:{...d.form,paymentMode:'Unpaid',description:'Synthetic unpaid'}};
 const unpaidResult=await call('saveExpenseEntry',unpaid,t);assert.ok(unpaidResult.ok,JSON.stringify(unpaidResult.body));
 const unpaidRecord=(await db.doc('expenses/'+unpaidResult.body.result.id).get()).data();assert.equal(unpaidRecord.paidAmount,0);assert.equal(unpaidRecord.outstandingAmount,75.25);assert.equal(unpaidRecord.paymentStatus,'unpaid');
 const cash={...d,requestId:randomUUID(),form:{...d.form,paymentMode:'Cash',description:'Synthetic external cash'}};
 const cashResult=await call('saveExpenseEntry',cash,t);assert.ok(cashResult.ok,JSON.stringify(cashResult.body));
 const cashRecord=(await db.doc('expenses/'+cashResult.body.result.id).get()).data();assert.equal(cashRecord.paymentMode,'Cash');assert.equal(cashRecord.paymentSource,'other_cash');assert.equal(cashRecord.cashierShiftId,undefined);
 deny(await call('saveExpenseEntry',{...cash,requestId:randomUUID(),form:{...cash.form,paymentMode:'counter_cash'}},t),'INVALID_ARGUMENT');
 // Deployment staging must not enable staff cash payouts in any other environment,
 // even a different demo project with a valid assigned cashier.
 const countBefore=(await db.collection('expenses').get()).size;
 await db.doc('cashierShifts/active-control').set({status:'open',activeShiftId:'staged'});
 await db.doc('cashierShifts/staged').set({status:'open',cashierUid:cashier,openingCash:25,openedAt:Timestamp.now()});
 const staffRequest=await call('manageStaffCounterExpenses',{action:'request',requestId:randomUUID(),amount:2,category:'Other',description:'Payout gate test',proofReference:''},c);
 assert.ok(staffRequest.ok,JSON.stringify(staffRequest.body));
 const listing=await call('manageStaffCounterExpenses',{action:'list'},c);assert.ok(listing.ok);assert.equal(listing.body.result.payoutsEnabled,false);assert.equal(listing.body.result.canPay,false);
 deny(await call('manageStaffCounterExpenses',{action:'pay',id:staffRequest.body.result.id,shiftId:'staged',amountPaise:200},c),'FAILED_PRECONDITION');
 assert.equal((await db.collection('expenses').get()).size,countBefore);
 console.log('PASS registered expense create and review: roles, canonical sequence and exact retry, unchanged monetary values');
}finally{await db.terminate();}
