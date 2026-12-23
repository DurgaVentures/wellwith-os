import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const projectId='demo-pos-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'store-cash-transport-test');
const auth=getAuth(app), db=getFirestore(app);
const endpoint='http://127.0.0.1:5001/'+projectId+'/asia-south1/storeCashCheckout';
const uid='cashier-'+randomUUID();
const order={requestId:randomUUID(),channel:'store',eventId:null,offline:false,
  saleDate:new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}),paymentMode:'Cash',
  paymentConfirmed:true,lines:[{productId:'transport-widget',quantity:1,saleUnit:'pack',expectedPaise:11800}]};
async function call(data,idToken){
  const headers={'Content-Type':'application/json'};
  if(idToken) headers.Authorization='Bearer '+idToken;
  return fetch(endpoint,{method:'POST',headers,body:JSON.stringify({data})});
}
async function denied(result, status){
  const body=await result.json();assert.equal(result.ok,false);assert.equal(body.error?.status,status);
}
try {
  await denied(await call(order),'UNAUTHENTICATED');
  await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
  const custom=await auth.createCustomToken(uid);
  const authResponse=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})
  });
  const login=await authResponse.json();assert.equal(authResponse.ok,true);assert.ok(login.idToken);
  await denied(await call(order,login.idToken),'PERMISSION_DENIED');
  await db.doc('users/'+uid).set({uid,role:'cashier',status:'active'});
  await db.doc('products/transport-widget').set({name:'Synthetic widget',sku:'POS-TEST',retailPrice:118,gstRate:18,purchaseCost:30,status:'active'});
  for(const path of ['inventoryBatches','posStockBatches'])
    await db.doc(path+'/transport-fixture').set({productId:'transport-widget',remainingQty:5,status:'active'});
  await denied(await call({...order,paymentMode:'UPI'},login.idToken),'FAILED_PRECONDITION');
  const response=await call(order,login.idToken);const first=await response.json();assert.equal(response.ok,true,JSON.stringify(first));
  const retry=await call(order,login.idToken);assert.deepEqual((await retry.json()).result,first.result);
  const {saleId,invoiceNo}=first.result;
  assert.equal((await db.doc('sales/'+saleId).get()).get('createdBy'),uid);
  assert.equal((await db.doc('inventoryBatches/transport-fixture').get()).get('remainingQty'),4);
  assert.equal((await db.collection('sales').get()).size,1);
  const status=await call({statusRequestId:order.requestId},login.idToken);
  assert.deepEqual((await status.json()).result,{status:'committed',saleId,invoiceNo});
  const customer={id:'buyer',mobile:'9876543210'};
  const saved={...order,requestId:randomUUID(),customer};
  await db.doc('customers/buyer').set({name:'Demo Buyer',status:'active',type:'retail',
    mobile:customer.mobile,mobileNormalized:customer.mobile,totalOrders:2});
  await denied(await call(saved),'UNAUTHENTICATED');
  await denied(await call({...saved,customer:{...customer,name:'Edited'}},login.idToken),'FAILED_PRECONDITION');
  const billed=await call(saved,login.idToken);
  assert.ok(billed.ok);
  const receipt=(await billed.json()).result;
  assert.deepEqual((await (await call(saved,login.idToken)).json()).result,receipt);
  assert.equal((await db.doc('sales/'+receipt.saleId).get()).get('customerId'),customer.id);
  assert.equal((await db.doc('customers/buyer').get()).get('totalOrders'),3);
  for(const path of ['inventoryBatches','posStockBatches'])
    assert.equal((await db.doc(path+'/transport-fixture').get()).get('remainingQty'),3);
  await db.doc('users/'+uid).update({status:'inactive'});
  await denied(await call(saved,login.idToken),'PERMISSION_DENIED');
  await denied(await call(order,login.idToken),'PERMISSION_DENIED');
  console.log('PASS real Functions emulator callable transport: scoped store cash, auth, replay, stock and receipt status');
} finally { await db.terminate(); }
