import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-paired-return-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'paired-return-transport'),auth=getAuth(app),db=getFirestore(app);
const uid='owner-'+randomUUID(),saleId='synthetic-sale',dispatchId='synthetic-dispatch',sourceMovementId='synthetic-movement',batchId='synthetic-batch',productId='synthetic-product';
const rto={requestId:randomUUID(),dispatchId,sourceMovementId,quantity:3,condition:'sealed_intact',disposition:'saleable',receivedDate:'2026-12-24',remarks:'Synthetic physical RTO'};
const ret={requestId:randomUUID(),saleId,sourceMovementId,quantity:3,returnDate:'2026-12-24',reason:'Customer changed mind',disposition:'restock',note:'Synthetic return',unitPrice:10,gstRate:5};
async function call(name,data,token){
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+name,{method:'POST',headers,body:JSON.stringify({data})});
 return {ok:r.ok,body:await r.json()};
}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 const custom=await auth.createCustomToken(uid);
 const response=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await response.json();assert.ok(response.ok&&idToken);
 deny(await call('recordRtoStockReceipt',rto),'UNAUTHENTICATED');
 deny(await call('createSalesReturn',ret,idToken),'PERMISSION_DENIED');
 await db.doc('users/'+uid).set({role:'owner',status:'active'});
 await db.doc('sales/'+saleId).set({channel:'online',status:'completed',invoiceNo:'SYN-RETURN-INV',customerId:'synthetic-customer',saleDate:'2026-12-23',total:50,paidAmount:0,balanceDue:50,netBalanceDue:50,creditNoteAmount:0,customerCreditBalance:0,paymentMode:'Credit',items:[{productId,productName:'Synthetic Product',quantity:5,unitPrice:10,lineTotal:50,gstRate:5,unit:'pcs'}]});
 await db.doc('dispatchOrders/'+dispatchId).set({saleId,invoiceNo:'SYN-RETURN-INV',status:'returned',rtoStatus:'received',rtoReceivedCondition:'sealed_intact',rtoStockDisposition:'restock_after_check'});
 await db.doc('inventoryMovements/'+sourceMovementId).set({type:'sales_out',sourceId:saleId,referenceNo:'SYN-RETURN-INV',batchId,productId,productName:'Synthetic Product',sku:'SYN',quantity:5});
 const batch={productId,productName:'Synthetic Product',sku:'SYN',batchNo:'SYN-B',warehouseId:'online',warehouseType:'online',expiryDate:'2099-01-01',remainingQty:2,status:'active'};
 await db.doc('inventoryBatches/'+batchId).set(batch);await db.doc('posStockBatches/'+batchId).set(batch);
 const results=await Promise.all([call('recordRtoStockReceipt',rto,idToken),call('createSalesReturn',ret,idToken)]);
 assert.equal(results.filter(x=>x.ok).length,1);deny(results.find(x=>!x.ok),'FAILED_PRECONDITION');
 const winner=results[0].ok?['recordRtoStockReceipt',rto]:['createSalesReturn',ret];
 const rr=await call(winner[0],winner[1],idToken);assert.ok(rr.ok,JSON.stringify(rr.body));assert.equal(rr.body.result.replayed,true);
 assert.equal((await db.doc('inventoryBatches/'+batchId).get()).get('remainingQty'),5);
 assert.equal((await db.doc('posStockBatches/'+batchId).get()).get('remainingQty'),5);
 const a=(await db.doc('rtoStockReceiptProgress/'+sourceMovementId).get()).get('receivedQty')??0;
 const b=(await db.doc('salesReturnProgress/'+sourceMovementId).get()).get('returnedQty')??0;assert.equal(a+b,3);
 assert.equal((await db.collection('customerCreditNotes').get()).size,b?1:0);assert.equal((await db.collection('customerReceipts').get()).size,0);
 await db.doc('users/'+uid).update({status:'inactive'});deny(await call(winner[0],winner[1],idToken),'PERMISSION_DENIED');
 console.log('PASS paired return transport: role checks, reciprocal concurrent allocation, one stock update, exact replay and no payment');
}finally{await db.terminate();}
