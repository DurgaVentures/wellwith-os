import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-po-lifecycle-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'po-lifecycle-transport'),auth=getAuth(app),db=getFirestore(app);
const uid='inventory-'+randomUUID(),supplierId='synthetic-supplier',productId='synthetic-product';
const items=[{productId,quantity:2,unitCost:10,gstRate:5}];
const create={action:'create',requestId:randomUUID(),supplierId,orderDate:'2026-12-23',expectedDate:'2026-12-24',notes:'Synthetic',items,issue:false};
async function call(name,data,idToken){
 const headers={'Content-Type':'application/json'};if(idToken)headers.Authorization='Bearer '+idToken;
 const response=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+name,{method:'POST',headers,body:JSON.stringify({data})});
 return {ok:response.ok,body:await response.json()};
}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
async function expect(name,body,token){const r=await call(name,body,token);assert.ok(r.ok,JSON.stringify(r.body));return r.body.result;}
try{
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 const custom=await auth.createCustomToken(uid);
 const response=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await response.json();assert.ok(response.ok&&idToken);
 deny(await call('savePurchaseOrder',create),'UNAUTHENTICATED');
 deny(await call('savePurchaseOrder',create,idToken),'PERMISSION_DENIED');
 await db.doc('users/'+uid).set({role:'inventory_manager',status:'active'});
 await db.doc('suppliers/'+supplierId).set({name:'Synthetic Supplier',status:'active'});
 await db.doc('products/'+productId).set({name:'Synthetic Product',status:'active',sku:'SYN',unit:'pcs'});
 const first=await expect('savePurchaseOrder',create,idToken);
 assert.equal(first.status,'draft');assert.equal((await expect('savePurchaseOrder',create,idToken)).replayed,true);
 const order=db.doc('purchaseOrders/'+first.orderId);
 async function version(){const v=(await order.get()).data(),ts=v.updatedAt;return {updatedSeconds:ts.seconds,updatedNanos:ts.nanoseconds,revisionCount:v.revisionCount??0};}
 const issue={requestId:randomUUID(),orderId:first.orderId,poNo:first.poNo,...await version()};
 deny(await call('issuePurchaseOrder',{...issue,requestId:null},idToken),'INVALID_ARGUMENT');
 assert.equal((await expect('issuePurchaseOrder',issue,idToken)).status,'issued');
 assert.equal((await expect('issuePurchaseOrder',issue,idToken)).replayed,true);
 const delivery={requestId:randomUUID(),orderId:first.orderId,version:await version(),receivedDate:'2026-12-24',quantities:[1],note:'Synthetic'};
 assert.equal((await expect('recordPurchaseOrderDelivery',delivery,idToken)).status,'partially_received');
 assert.equal((await expect('recordPurchaseOrderDelivery',delivery,idToken)).replayed,true);
 const convert={requestId:randomUUID(),orderId:first.orderId,version:await version(),supplierInvoiceNo:'SYN-PO-INVOICE',invoiceDate:'2026-12-24',dueDate:'2026-12-30',taxType:'same',items,acknowledgeVariance:false,varianceReason:''};
 const inv=await expect('convertPurchaseOrderInvoice',convert,idToken);
 assert.equal((await expect('convertPurchaseOrderInvoice',convert,idToken)).replayed,true);
 assert.equal((await db.doc('purchaseInvoices/'+inv.invoiceId).get()).get('totalAmount'),21);
 assert.equal((await order.get()).get('linkedPurchaseInvoiceId'),inv.invoiceId);
 assert.equal((await db.collection('purchaseInvoices').get()).size,1);
 for(const name of ['inventoryBatches','inventoryMovements','supplierPayments'])assert.equal((await db.collection(name).get()).size,0);
 await db.doc('users/'+uid).update({status:'inactive'});
 deny(await call('savePurchaseOrder',create,idToken),'PERMISSION_DENIED');
 console.log('PASS registered PO lifecycle: role checks, four exact retries, partial delivery and payable, no manual stock or payments');
}finally{await db.terminate();}
