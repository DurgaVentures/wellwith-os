import {test,after} from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {initializeApp} from 'firebase-admin/app';import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {editPurchaseInvoiceMetadata}=await import('../lib/purchases/editPurchaseInvoiceMetadata.js');
initializeApp({projectId:'demo-purchase-edit-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['manager','manager','active'],['accounts','accounts','active'],['inventory','inventory_manager','active'],['inactive','manager','inactive']])await db.doc('users/'+uid).set({role,status});
const before={supplierInvoiceNo:'SYN-1',invoiceDate:'2026-12-24',dueDate:'2027-01-24',notes:'Original'};
const original={...before,purchaseNo:'PUR-1',supplierId:'s1',status:'active',totalAmount:100,paidAmount:30,balanceDue:70,netBalanceDue:70,items:[{productId:'p1',quantity:1}]};
const ref=db.doc('purchaseInvoices/i1');await ref.set(original);await db.doc('purchaseInvoices/i2').set({...original,supplierInvoiceNo:'DUP-2'});
const afterMeta={...before,supplierInvoiceNo:'SYN-3',notes:'Corrected'};
const input=(extra={})=>({invoiceId:'i1',requestId:randomUUID(),before,metadata:afterMeta,reason:'Typing correction',...extra});
const run=(data,uid='accounts')=>editPurchaseInvoiceMetadata.run({data,auth:uid?{uid}:undefined});
test('deny role or invalid metadata and stale before; no audit/financial change',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const uid of ['inventory','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 for(const d of [input({reason:'bad'}),input({metadata:{...afterMeta,totalAmount:1}}),input({metadata:{...afterMeta,invoiceDate:'2026-02-30'}}),input({metadata:{...afterMeta,dueDate:'2020-01-01'}})])await assert.rejects(run(d),{code:'invalid-argument'});
 await assert.rejects(run(input({before:{...before,notes:'Stale'}})),{code:'failed-precondition'});
 await assert.rejects(run(input({metadata:{...afterMeta,supplierInvoiceNo:'dup / 2'}})),{code:'already-exists'});
 assert.deepEqual((await ref.get()).data(),original);
});
test('atomic exact audit and same-request replay; all financial fields unchanged',async()=>{
 const d=input(),rs=await Promise.all([run(d),run(d)]);assert.equal(rs.filter(r=>!r.replayed).length,1);assert.equal(rs[0].auditId,rs[1].auditId);
 const record=(await ref.get()).data();assert.equal(record.supplierInvoiceNo,'SYN-3');assert.equal(record.totalAmount,100);assert.equal(record.paidAmount,30);assert.equal(record.netBalanceDue,70);assert.deepEqual(record.items,original.items);
 const audit=(await db.collection('purchaseInvoiceAudit').get());assert.equal(audit.size,1);assert.deepEqual(audit.docs[0].data().before,before);assert.deepEqual(audit.docs[0].data().after,afterMeta);assert.equal(record.lastEditAuditId,audit.docs[0].id);
 await assert.rejects(run({...d,reason:'Other reason'}),{code:'already-exists'});
});
