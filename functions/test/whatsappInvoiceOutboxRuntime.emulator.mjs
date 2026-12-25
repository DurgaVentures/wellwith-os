import {test,after} from 'node:test';import assert from 'node:assert/strict';import {randomUUID,createHash} from 'node:crypto';import {initializeApp} from 'firebase-admin/app';import {getFirestore,FieldValue,Timestamp} from 'firebase-admin/firestore';
import {recordInPersonInvoicePermission} from '../lib/whatsapp/invoiceInPersonPermission.js';import {enqueueOriginalInvoice} from '../lib/whatsapp/invoiceOutboxRuntime.js';import {company,fixture} from './whatsappInvoicePrint.fixture.mjs';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18511');
const db=getFirestore(initializeApp({projectId:'demo-wa-outbox-runtime'}));after(()=>db.terminate());
const stamp=FieldValue.serverTimestamp,phone='fixture-phone',account='fixture-account',n='9000031234',waId='91'+n;
const line=db.doc('whatsappInvoiceConfig/intake'),delivery=db.doc('whatsappInvoiceConfig/delivery');
const outbox=db.collection('whatsappInvoiceOutbox');
const enabledAt=Timestamp.fromMillis(Date.now()-20000);
async function sale(id,number,more={}){await db.doc('sales/'+id).set({...fixture('store'),invoiceNo:'INV-2026-27/'+String(number).padStart(6,'0'),
 invoiceSequenceId:'store_2026_27',invoiceSequenceNumber:number,transactionChannel:'store',customerId:'fixture',customerMobile:n,createdBy:'cashier',
 paymentMode:'UPI',paymentStatus:'paid',paidAmount:105.21,balanceDue:0,dueDate:'',subtotal:105.21,createdAt:stamp(),invoiceIssuedAt:stamp(),...more});}
test('disabled by default; first invoice after actual permission and repeat invoice queued once; duplicate number, STOP, and unsettled bills not staged',async()=>{
 await Promise.all([db.doc('businessSettings/invoice').set(company),db.doc('users/cashier').set({role:'cashier',status:'active'}),db.doc('customers/fixture').set({name:'Synthetic customer',mobile:n,mobileNormalized:n,status:'active'}),line.set({enabled:true,version:1,phoneNumberId:phone,accountId:account,enabledAt})]);
 await sale('first',1);assert.equal((await enqueueOriginalInvoice(db,'first')).reason,'delivery-disabled');
 await delivery.set({enabled:true,version:1,phoneNumberId:phone,accountId:account,enabledAt,templateId:'fixture-template',templateName:'invoice_pdf',templateLanguage:'en',templateBody:'Your WELLWITH invoice {{1}} is attached.'});
 assert.equal((await enqueueOriginalInvoice(db,'first')).reason,'permission');
 await recordInPersonInvoicePermission(db,'cashier',{saleId:'first',requestId:randomUUID(),priorRevision:0,attested:true});
 const [a,b]=await Promise.all([enqueueOriginalInvoice(db,'first'),enqueueOriginalInvoice(db,'first')]);assert.equal([a,b].filter(x=>x.queued).length,1);
 const x=(await outbox.doc('first').get()).data();assert.equal(x.state,'ready_for_delivery');assert.equal(x.templateName,'invoice_pdf');assert.ok(!JSON.stringify(x).includes(n));
 await sale('second',2,{stockFulfilmentStatus:'shortage_pending'});const second=await db.doc('sales/second').get();assert.equal((await enqueueOriginalInvoice(db,'second')).queued,true);assert.equal((await enqueueOriginalInvoice(db,'second')).reason,'already-recorded');const after=await db.doc('sales/second').get();assert.equal(after.data().stockFulfilmentStatus,'shortage_pending');assert.ok(after.updateTime.isEqual(second.updateTime));
 await sale('duplicate',2);assert.equal((await enqueueOriginalInvoice(db,'duplicate')).reason,'duplicate-invoice-number');
 await sale('unpaid',3,{stockFulfilmentStatus:'shortage_pending',paymentStatus:'unpaid'});assert.equal((await enqueueOriginalInvoice(db,'unpaid')).reason,'settlement-review');
 await db.doc('whatsappInvoiceStops/'+createHash('sha256').update(phone+':'+waId).digest('hex')).set({kind:'withdrawal'});
 await sale('after-stop',4,{stockFulfilmentStatus:'shortage_pending'});assert.equal((await enqueueOriginalInvoice(db,'after-stop')).reason,'stop');
 assert.equal((await outbox.get()).size,2);assert.equal((await db.collection('whatsappInvoiceOriginals').get()).size,2);
 assert.equal((await db.collection('customerStoreOrders').get()).size,0);
});
