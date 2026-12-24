import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-purchase-return-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'purchase-return-transport'),auth=getAuth(app),db=getFirestore(app);
const invUid='inventory-'+randomUUID(),acctUid='accounts-'+randomUUID();
async function token(uid,role){
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 await db.doc('users/'+uid).set({role,status:'active'});
 const custom=await auth.createCustomToken(uid);
 const response=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await response.json();assert.ok(response.ok&&idToken);return idToken;
}
async function call(data,idToken){
 const headers={'Content-Type':'application/json'};if(idToken)headers.Authorization='Bearer '+idToken;
 const response=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/createPurchaseReturn',{method:'POST',headers,body:JSON.stringify({data})});
 return {ok:response.ok,body:await response.json()};
}
const deny=(r,code)=>{assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);};
try{
 const t=await token(invUid,'inventory_manager'),a=await token(acctUid,'accounts');
 await db.doc('purchaseInvoices/inv').set({status:'active',supplierId:'supplier',supplierName:'Synthetic supplier',purchaseNo:'PUR-SYN',supplierInvoiceNo:'SYN',totalAmount:105,paidAmount:100,balanceDue:5,purchaseReturnAmount:0,netBalanceDue:5,taxType:'same',items:[{productId:'p',quantity:10,unitCost:10,gstRate:5,unit:'pcs'}]});
 const batch={productId:'p',productName:'Synthetic product',sku:'SYN',batchNo:'SYN',remainingQty:5,status:'active',warehouseType:'store',warehouseId:'store',expiryDate:'2099-01-01',purchaseInvoiceId:'inv',supplierId:'supplier',goodsReceiptId:'receipt',unitCost:10};
 await db.doc('inventoryBatches/batch').set(batch);await db.doc('posStockBatches/batch').set(batch);
 await db.doc('purchaseGoodsReceipts/receipt').set({purchaseInvoiceId:'inv',batchId:'batch',productId:'p',lineIndex:0,quantity:5,receivedDate:'2026-12-23'});
 const d={requestId:randomUUID(),batchId:'batch',invoiceId:'inv',receiptId:'receipt',quantity:2,returnDate:'2026-12-24',reason:'Quality rejection',supplierReference:'SYN',note:'Synthetic return',unitCost:10,gstRate:5};
 deny(await call(d),'UNAUTHENTICATED');deny(await call(d,a),'PERMISSION_DENIED');deny(await call({...d,quantity:6},t),'FAILED_PRECONDITION');
 const r=await call(d,t);assert.ok(r.ok,JSON.stringify(r.body));
 const again=await call(d,t);assert.ok(again.ok);assert.equal(again.body.result.replayed,true);assert.equal(again.body.result.returnNo,r.body.result.returnNo);
 assert.equal((await db.doc('inventoryBatches/batch').get()).get('remainingQty'),3);
 assert.equal((await db.doc('posStockBatches/batch').get()).get('remainingQty'),3);
 const inv=(await db.doc('purchaseInvoices/inv').get()).data();assert.equal(inv.netBalanceDue,-16);assert.equal(inv.paidAmount,100);assert.equal(inv.balanceDue,5);
 assert.equal((await db.collection('supplierDebitNotes').get()).size,1);assert.equal((await db.collection('purchaseReturns').get()).size,1);assert.equal((await db.collection('supplierPayments').get()).size,0);
 deny(await call({...d,quantity:1},t),'ALREADY_EXISTS');
 console.log('PASS registered purchase return: role checks, exact replay, stock mirror and unpaid debit note, no payment initiation');
}finally{await db.terminate();}
