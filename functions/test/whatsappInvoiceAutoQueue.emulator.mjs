import {test,after} from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {initializeApp} from 'firebase-admin/app';import {getFirestore,FieldValue,Timestamp} from 'firebase-admin/firestore';import {recordInPersonInvoicePermission} from '../lib/whatsapp/invoiceInPersonPermission.js';import {captureEligibleInvoice,captureInvoiceAfterPermission} from '../lib/whatsapp/invoiceAutoQueue.js';import {company,fixture} from './whatsappInvoicePrint.fixture.mjs';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18511');
const db=getFirestore(initializeApp({projectId:'demo-wa-autoinvoice'}));after(()=>db.terminate());
const stamp=FieldValue.serverTimestamp,phone='fixture-phone',account='fixture-account',n='9000021111',enabledAt=Timestamp.fromMillis(Date.now()-20000);
const outbox=db.collection('whatsappInvoiceOutbox');
async function sale(id,number){const r=db.doc('sales/'+id);await r.set({...fixture('store'),invoiceNo:'INV-2026-27/'+String(number).padStart(6,'0'),invoiceSequenceId:'store_2026_27',invoiceSequenceNumber:number,transactionChannel:'store',customerId:'fixture',customerMobile:n,createdBy:'cashier',paymentMode:'UPI',paymentStatus:'paid',paidAmount:105.21,balanceDue:0,dueDate:'',subtotal:105.21,createdAt:stamp(),invoiceIssuedAt:stamp()});return r.get();}
test('new sale event disabled by default; same-sale permission event stages first invoice; repeat new sale event stages once',async()=>{
 await Promise.all([db.doc('businessSettings/invoice').set(company),db.doc('users/cashier').set({role:'cashier',status:'active'}),db.doc('customers/fixture').set({name:'Fixture customer',status:'active',mobile:n,mobileNormalized:n}),db.doc('whatsappInvoiceConfig/intake').set({enabled:true,version:1,phoneNumberId:phone,accountId:account,enabledAt})]);
 const first=await sale('first',1);
 await captureEligibleInvoice.run({params:{saleId:'first'},data:first});assert.equal((await outbox.get()).size,0);
 await db.doc('whatsappInvoiceConfig/delivery').set({enabled:true,version:1,phoneNumberId:phone,accountId:account,enabledAt,templateId:'fixture-template',templateName:'invoice_pdf',templateLanguage:'en',templateBody:'Your WELLWITH invoice {{1}} is attached.'});
 await captureEligibleInvoice.run({params:{saleId:'first'},data:first});assert.equal((await outbox.get()).size,0);
 await recordInPersonInvoicePermission(db,'cashier',{saleId:'first',requestId:randomUUID(),priorRevision:0,attested:true});
 const receipt=(await db.collection('whatsappInvoicePermissionReceipts').get()).docs[0];
 await captureInvoiceAfterPermission.run({params:{receiptId:receipt.id},data:receipt});assert.equal((await outbox.get()).size,1);
 const second=await sale('second',2);
 await captureEligibleInvoice.run({params:{saleId:'second'},data:second});
 await captureEligibleInvoice.run({params:{saleId:'second'},data:second});
 await captureInvoiceAfterPermission.run({params:{receiptId:receipt.id},data:receipt});
 assert.equal((await outbox.get()).size,2);
 assert.equal((await db.collection('whatsappInvoiceOriginals').get()).size,2);
 for(const d of (await outbox.get()).docs)assert.equal(d.data().state,'ready_for_delivery');
});
