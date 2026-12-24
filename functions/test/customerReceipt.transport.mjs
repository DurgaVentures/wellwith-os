import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-customer-receipt-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'customer-receipt-transport'),auth=getAuth(app),db=getFirestore(app);
const uid='manager-'+randomUUID(),other='other-'+randomUUID(),customerId='synthetic-customer',saleId='synthetic-invoice';
const payload={customerId,saleId,amount:25.25,paymentMode:'UPI',referenceNo:'SYNTHETIC-REF',requestId:randomUUID()};
async function token(uid){
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 const custom=await auth.createCustomToken(uid);
 const response=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await response.json();assert.ok(response.ok&&idToken);return idToken;
}
async function call(name,data,idToken){
 const headers={'Content-Type':'application/json'};if(idToken)headers.Authorization='Bearer '+idToken;
 const response=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+name,{method:'POST',headers,body:JSON.stringify({data})});
 return {ok:response.ok,body:await response.json()};
}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{
 const t=await token(uid),u=await token(other);
 await db.doc('customers/'+customerId).set({name:'Synthetic Customer',status:'active'});
 await db.doc('sales/'+saleId).set({customerId,status:'completed',total:100,creditNoteAmount:10,paidAmount:20,balanceDue:70,netBalanceDue:70,paymentMode:'Credit'});
 deny(await call('recordCustomerReceipt',payload),'UNAUTHENTICATED');
 deny(await call('recordCustomerReceipt',payload,t),'PERMISSION_DENIED');
 await db.doc('users/'+uid).set({role:'manager',status:'active'});await db.doc('users/'+other).set({role:'accounts',status:'active'});
 const lookup={kind:'customerReceipt',requestId:payload.requestId};
 assert.deepEqual((await call('lookupFinancialWriteReceipt',lookup,t)).body.result,{status:'unconfirmed'});
 deny(await call('recordCustomerReceipt',{...payload,amount:70.01},t),'FAILED_PRECONDITION');
 const r=await call('recordCustomerReceipt',payload,t);assert.ok(r.ok,JSON.stringify(r.body));const receiptNo=r.body.result.receiptNo;
 const replay=await call('recordCustomerReceipt',payload,t);assert.ok(replay.ok);assert.equal(replay.body.result.receiptNo,receiptNo);assert.equal(replay.body.result.replayed,true);
 deny(await call('recordCustomerReceipt',{...payload,requestId:randomUUID()},t),'ALREADY_EXISTS');
 assert.deepEqual((await call('lookupFinancialWriteReceipt',lookup,t)).body.result,{status:'committed',reference:receiptNo});
 assert.deepEqual((await call('lookupFinancialWriteReceipt',lookup,u)).body.result,{status:'unconfirmed'});
 deny(await call('lookupFinancialWriteReceipt',{kind:'supplierPayment',requestId:payload.requestId},t),'INVALID_ARGUMENT');
 assert.equal((await db.doc('sales/'+saleId).get()).get('netBalanceDue'),44.75);
 assert.equal((await db.collection('customerReceipts').get()).size,1);assert.equal((await db.collection('stockMovements').get()).size,0);
 await db.doc('users/'+uid).update({status:'inactive'});deny(await call('lookupFinancialWriteReceipt',lookup,t),'PERMISSION_DENIED');
 console.log('PASS registered customer receipt and scoped recovery transport: exact paise, owner-only receipt, role and duplicate denial, zero stock changes');
}finally{await db.terminate();}
