import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-purchases-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'purchases-transport'),db=getFirestore(app),auth=getAuth(app);
async function token(role){const uid=role+'-'+randomUUID();await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(name,data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+name,{method:'POST',headers,body:JSON.stringify({data})});return{ok:r.ok,body:await r.json()};}
const deny=(r,code)=>{assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);};
try{const inv=await token('inventory_manager'),acct=await token('accounts'),cash=await token('cashier');
 await db.doc('suppliers/s1').set({name:'Synthetic supplier',status:'active'});
 await db.doc('products/p1').set({name:'Synthetic product',sku:'SYN',unit:'pcs',status:'active',expiryTracking:false});
 const input={requestId:randomUUID(),supplierId:'s1',supplierInvoiceNo:'SYN/01',invoiceDate:'2026-12-24',dueDate:'2027-01-24',taxType:'same',notes:'Synthetic',items:[{productId:'p1',quantity:3,unitCost:10.01,gstRate:5}]};
 deny(await call('recordManualPurchaseInvoice',input),'UNAUTHENTICATED');deny(await call('recordManualPurchaseInvoice',input,acct),'PERMISSION_DENIED');
 const a=await call('recordManualPurchaseInvoice',input,inv);assert.ok(a.ok,JSON.stringify(a.body));const id=a.body.result.id;
 const replay=await call('recordManualPurchaseInvoice',input,inv);assert.ok(replay.ok);assert.equal(replay.body.result.id,id);assert.equal(replay.body.result.replayed,true);
 assert.equal((await db.collection('inventoryBatches').get()).size,0);
 const before={supplierInvoiceNo:'SYN/01',invoiceDate:input.invoiceDate,dueDate:input.dueDate,notes:input.notes},metadata={...before,supplierInvoiceNo:'SYN-02',notes:'Corrected'},edit={invoiceId:id,requestId:randomUUID(),before,metadata,reason:'Synthetic typo'};
 deny(await call('editPurchaseInvoiceMetadata',edit,inv),'PERMISSION_DENIED');const edited=await call('editPurchaseInvoiceMetadata',edit,acct);assert.ok(edited.ok,JSON.stringify(edited.body));
 const editAgain=await call('editPurchaseInvoiceMetadata',edit,acct);assert.ok(editAgain.ok);assert.equal(editAgain.body.result.replayed,true);
 const now=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));
 const grn={invoiceId:id,warehouseId:'store',receivedDate:now.year+'-'+now.month+'-'+now.day,requestId:randomUUID(),lines:[{lineIndex:0,expectedProductId:'p1',batchNo:'SYN-BATCH',mfgDate:'',expiryDate:'',quantity:2,note:''}]};
 deny(await call('recordPurchaseGoodsReceipt',grn,cash),'PERMISSION_DENIED');
 const g=await call('recordPurchaseGoodsReceipt',grn,inv);assert.ok(g.ok,JSON.stringify(g.body));const gr=await call('recordPurchaseGoodsReceipt',grn,inv);assert.ok(gr.ok);assert.equal(gr.body.result.replayed,true);assert.equal(gr.body.result.receiptNo,g.body.result.receiptNo);
 for(const c of ['inventoryBatches','posStockBatches','purchaseGoodsReceipts','inventoryMovements','purchaseReceiptProgress'])assert.equal((await db.collection(c).get()).size,1);
 assert.equal((await db.collection('inventoryBatches').get()).docs[0].data().remainingQty,2);
 const invoice=(await db.doc('purchaseInvoices/'+id).get()).data();assert.equal(invoice.totalAmount,31.53);assert.equal(invoice.paidAmount,0);assert.equal(invoice.supplierInvoiceNo,'SYN-02');
 assert.equal((await db.collection('purchaseInvoices').get()).size,1);assert.equal((await db.collection('purchaseInvoiceAudit').get()).size,1);assert.equal((await db.collection('supplierPayments').get()).size,0);
 console.log('PASS registered Purchases: existing roles, canonical payable, exact correction and receipt replay, one stock posting, no payment');
}finally{await db.terminate();}
