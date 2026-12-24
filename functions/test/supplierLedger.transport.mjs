import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-supplier-ledger-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'ledger-transport'),auth=getAuth(app),db=getFirestore(app);
const uid='acct-'+randomUUID(), supplierId='synthetic-supplier';
const create={supplierId,supplierInvoiceNo:'SYN-TEST-01',invoiceDate:'2026-12-23',dueDate:'2026-12-30',taxType:'same',notes:'synthetic',requestId:randomUUID(),items:[{productId:'',productName:'Synthetic service',hsn:'',quantity:2,unitCost:50,gstRate:5}]};
async function call(name,data,idToken){
 const headers={'Content-Type':'application/json'};if(idToken)headers.Authorization='Bearer '+idToken;
 const response=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+name,{method:'POST',headers,body:JSON.stringify({data})});
 return {ok:response.ok,body:await response.json()};
}
const denied=(r,code)=>{assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);};
try{
 denied(await call('recordSupplierInvoice',create),'UNAUTHENTICATED');
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 const custom=await auth.createCustomToken(uid);
 const response=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await response.json();assert.ok(response.ok&&idToken);
 await db.doc('suppliers/'+supplierId).set({name:'Synthetic Supplier',status:'active'});
 denied(await call('recordSupplierInvoice',create,idToken),'PERMISSION_DENIED');
 await db.doc('users/'+uid).set({role:'accounts',status:'active'});
 const r=await call('recordSupplierInvoice',create,idToken);assert.ok(r.ok,JSON.stringify(r.body));const id=r.body.result.id;
 assert.equal(r.body.result.total,105);assert.equal((await db.doc('purchaseInvoices/'+id).get()).get('netBalanceDue'),105);
 const retry=await call('recordSupplierInvoice',create,idToken);assert.ok(retry.ok);assert.equal(retry.body.result.id,id);assert.equal(retry.body.result.replayed,true);
 denied(await call('recordSupplierInvoice',{...create,requestId:randomUUID()},idToken),'ALREADY_EXISTS');
 const pay={supplierId,paymentDate:'2026-12-24',paymentMode:'UPI',referenceNo:'SYNTHETIC-REF',requestId:randomUUID(),allocations:[{invoiceId:id,amount:50}]};
 denied(await call('recordSupplierPayment',pay),'UNAUTHENTICATED');
 denied(await call('recordSupplierPayment',{...pay,allocations:[{invoiceId:id,amount:105.01}]},idToken),'FAILED_PRECONDITION');
 const p=await call('recordSupplierPayment',pay,idToken);assert.ok(p.ok,JSON.stringify(p.body));assert.equal(p.body.result.total,50);
 const repeat=await call('recordSupplierPayment',pay,idToken);assert.ok(repeat.ok);assert.equal(repeat.body.result.replayed,true);
 denied(await call('recordSupplierPayment',{...pay,requestId:randomUUID()},idToken),'ALREADY_EXISTS');
 const invoice=await db.doc('purchaseInvoices/'+id).get();assert.equal(invoice.get('paidAmount'),50);assert.equal(invoice.get('netBalanceDue'),55);
 assert.equal((await db.collection('supplierPayments').get()).size,1);assert.equal((await db.collection('stockMovements').get()).size,0);
 await db.doc('users/'+uid).update({status:'inactive'});
 denied(await call('recordSupplierPayment',pay,idToken),'PERMISSION_DENIED');
 console.log('PASS registered supplier ledger transport: active role, invoice and voucher replay, exact paise, duplicate and overpayment denial, no stock mutation');
} finally {await db.terminate();}
