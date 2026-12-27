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
 const {customerCommunicationPreferences}=await import('../lib/customerStore/communicationPreferences.js');
 const {permissionForInvoiceSale}=await import('../lib/whatsapp/invoicePermissionForSale.js');
 const auth={uid:'customer_fixture',token:{wellwithCustomer:true,customerId:'fixture'}};
 await db.doc('customerStoreCredentials/fixture').set({enabled:true,mustChangePin:false,mobile:n});
 assert.equal((await db.runTransaction(tx=>permissionForInvoiceSale(db,tx,'second',Timestamp.now()))).eligible,true);
 const declined={appOrder:false,appOffers:false,whatsappService:false,whatsappOffers:false};
 await customerCommunicationPreferences(db,{auth,data:{action:'save',version:1,expectedRevision:0,choices:declined}});
 assert.deepEqual(await db.runTransaction(tx=>permissionForInvoiceSale(db,tx,'second',Timestamp.now())),{eligible:false,reason:'stop'});
 await customerCommunicationPreferences(db,{auth,data:{action:'save',version:1,expectedRevision:1,choices:{...declined,whatsappService:true}}});
 assert.equal((await db.runTransaction(tx=>permissionForInvoiceSale(db,tx,'second',Timestamp.now()))).eligible,true);
 // A positive in-app preference alone cannot create a verified grant.
 assert.equal((await db.collection('whatsappInvoicePermissionReceipts').get()).size,1);
});


test('POS one-invoice consent queues exactly today’s bill and never grants future sends',async()=>{
 const {createHash}=await import('node:crypto');
 const {permissionForInvoiceSale}=await import('../lib/whatsapp/invoicePermissionForSale.js');
 const singleCustomer='single-fixture',mobile='9000025555',waId='91'+mobile;
 const phone='123456789',account='123456790',templateId='123456791',enabledAt=Timestamp.fromMillis(Date.now()-60000);
 await Promise.all([
  db.doc('customers/'+singleCustomer).set({name:'Single bill fixture',status:'active',mobile,mobileNormalized:mobile}),
  db.doc('whatsappInvoiceConfig/intake').set({enabled:true,version:2,phoneNumberId:phone,accountId:account,enabledAt}),
  db.doc('whatsappInvoiceConfig/delivery').set({enabled:true,version:2,phoneNumberId:phone,accountId:account,enabledAt,templateId,templateName:'invoice_pdf',templateLanguage:'en',templateBody:'Your WELLWITH invoice {{1}} is attached.'}),
  db.doc('users/other-cashier').set({role:'cashier',status:'active'})
 ]);
 async function bill(id,num,channel='store',more={}){
  const ref=db.doc('sales/'+id);
  await ref.set({...fixture(channel),channel,transactionChannel:channel,...(channel==='exhibition'?{exhibitionId:'fixture-event'}:{}),
   invoiceNo:(channel==='exhibition'?'EX-':'INV-')+'2026-27/'+String(num).padStart(6,'0'),invoiceSequenceId:channel+'_2026_27',invoiceSequenceNumber:num,
   customerId:singleCustomer,customerMobile:mobile,createdBy:'cashier',paymentMode:'UPI',paymentStatus:'paid',paidAmount:105.21,balanceDue:0,dueDate:'',subtotal:105.21,createdAt:stamp(),invoiceIssuedAt:stamp(),...more});
  return ref.get();
 }
 const {inspectPosInvoiceDelivery}=await import('../lib/whatsapp/invoiceOutboxRuntime.js');
 await db.doc('users/diagnostic-owner').set({role:'owner',status:'active'});
 const first=await bill('single-first',101);
 await captureEligibleInvoice.run({params:{saleId:'single-first'},data:first});
 assert.equal((await outbox.doc('single-first').get()).exists,false);
 const diagnostic={invoiceNo:'INV-2026-27/000101'};
 await assert.rejects(inspectPosInvoiceDelivery(db,'cashier',diagnostic),/access denied/);
 assert.deepEqual(await inspectPosInvoiceDelivery(db,'diagnostic-owner',diagnostic),{state:'not_queued',reason:'permission'});
 const req={saleId:'single-first',requestId:randomUUID(),priorRevision:0,attested:true};
 await assert.rejects(recordInPersonInvoicePermission(db,'other-cashier',req,Timestamp.now(),true),/your current/);
 await assert.rejects(recordInPersonInvoicePermission(db,'cashier',{...req,attested:false},Timestamp.now(),true),/explicit/);
 const a=await recordInPersonInvoicePermission(db,'cashier',req,Timestamp.now(),true);
 assert.equal(a.recorded,true);assert.equal((await db.doc('whatsappInvoicePermissions/'+singleCustomer).get()).exists,false);
 const replay=await recordInPersonInvoicePermission(db,'cashier',req,Timestamp.now(),true);assert.equal(replay.replayed,true);
 const p=(await db.doc('whatsappInvoiceSalePermissions/single-first').get()).data();
 assert.equal(p.scope,'invoice-single');assert.equal(p.saleId,'single-first');
 const receipt=await db.doc('whatsappInvoicePermissionReceipts/'+p.evidenceId).get();
 assert.deepEqual(await inspectPosInvoiceDelivery(db,'diagnostic-owner',diagnostic),{state:'not_queued',reason:'eligible-not-queued'});
 assert.equal((await outbox.doc('single-first').get()).exists,false);
 await captureInvoiceAfterPermission.run({params:{receiptId:receipt.id},data:receipt});
 await captureInvoiceAfterPermission.run({params:{receiptId:receipt.id},data:receipt});
 assert.equal((await outbox.doc('single-first').get()).data().state,'ready_for_delivery');
 assert.deepEqual(await inspectPosInvoiceDelivery(db,'diagnostic-owner',diagnostic),{state:'ready_for_delivery',reason:null});
 const second=await bill('single-second',102,'exhibition',{stockFulfilmentStatus:'shortage_pending',stockShortageLines:[{productId:'fixture',quantity:1}]});
 const beforeStock=second.data().stockShortageLines;
 const exhibitionDiagnostic={invoiceNo:'EX-2026-27/000102'};
 assert.deepEqual(await inspectPosInvoiceDelivery(db,'diagnostic-owner',exhibitionDiagnostic),{state:'not_queued',reason:'permission'});
 await captureEligibleInvoice.run({params:{saleId:'single-second'},data:second});
 assert.equal((await outbox.doc('single-second').get()).exists,false);
 assert.equal((await db.runTransaction(tx=>permissionForInvoiceSale(db,tx,'single-second',Timestamp.now()))).eligible,false);
 const secondReq={saleId:'single-second',requestId:randomUUID(),priorRevision:0,attested:true};
 await recordInPersonInvoicePermission(db,'cashier',secondReq,Timestamp.now(),true);
 const p2=(await db.doc('whatsappInvoiceSalePermissions/single-second').get()).data();
 const receipt2=await db.doc('whatsappInvoicePermissionReceipts/'+p2.evidenceId).get();
 assert.deepEqual(await inspectPosInvoiceDelivery(db,'diagnostic-owner',exhibitionDiagnostic),{state:'not_queued',reason:'eligible-not-queued'});
 assert.equal((await outbox.doc('single-second').get()).exists,false);
 await captureInvoiceAfterPermission.run({params:{receiptId:receipt2.id},data:receipt2});
 await captureInvoiceAfterPermission.run({params:{receiptId:receipt2.id},data:receipt2});
 assert.equal((await outbox.doc('single-second').get()).exists,true);
 assert.deepEqual(await inspectPosInvoiceDelivery(db,'diagnostic-owner',exhibitionDiagnostic),{state:'ready_for_delivery',reason:null});
 const afterStock=(await second.ref.get()).data();assert.equal(afterStock.stockFulfilmentStatus,'shortage_pending');assert.deepEqual(afterStock.stockShortageLines,beforeStock);assert.equal(afterStock.total,105.21);assert.ok((await second.ref.get()).updateTime.isEqual(second.updateTime));
 const unpaid=await bill('single-unpaid',104,'exhibition',{stockFulfilmentStatus:'shortage_pending',paymentStatus:'unpaid',paidAmount:0,balanceDue:105.21});
 await captureEligibleInvoice.run({params:{saleId:unpaid.id},data:unpaid});
 assert.deepEqual(await inspectPosInvoiceDelivery(db,'diagnostic-owner',{invoiceNo:'EX-2026-27/000104'}),{state:'not_queued',reason:'settlement-review'});
 assert.equal((await outbox.doc(unpaid.id).get()).exists,false);
 console.log('PASS paid stock-pending Exhibition original queued after exact consent; no stock or sale writes; unpaid pending blocked');
 const {queueSalesRegisterInvoice}=await import('../lib/whatsapp/invoiceOutboxRuntime.js');
 const registerSale=await bill('register-send',105,'exhibition',{stockFulfilmentStatus:'shortage_pending'});
 const registerInput={saleId:registerSale.id,invoiceNo:registerSale.data().invoiceNo,customerId:singleCustomer,mobile};
 await assert.rejects(queueSalesRegisterInvoice(db,'other-cashier',registerInput),/access denied/);
 await assert.rejects(queueSalesRegisterInvoice(db,'unknown-staff',registerInput),/access denied/);
 await assert.rejects(queueSalesRegisterInvoice(db,'diagnostic-owner',{...registerInput,to:waId}),/Invalid Sales Register/);
 assert.equal((await queueSalesRegisterInvoice(db,'diagnostic-owner',{...registerInput,mobile:'9000025556'})).reason,'invoice-changed');
 assert.equal((await queueSalesRegisterInvoice(db,'diagnostic-owner',registerInput)).reason,'permission');
 assert.equal((await outbox.doc(registerSale.id).get()).exists,false);
 await recordInPersonInvoicePermission(db,'cashier',{saleId:registerSale.id,requestId:randomUUID(),priorRevision:0,attested:true},Timestamp.now(),true);
 const [registerA,registerB]=await Promise.all([queueSalesRegisterInvoice(db,'diagnostic-owner',registerInput),queueSalesRegisterInvoice(db,'cashier',registerInput)]);
 assert.equal([registerA,registerB].filter(x=>x.queued).length,1);
 assert.equal([registerA,registerB].filter(x=>x.reason==='already-recorded').length,1);
 assert.equal((await outbox.doc(registerSale.id).get()).data().templateId,templateId);
 assert.ok((await registerSale.ref.get()).updateTime.isEqual(registerSale.updateTime));
 assert.equal((await queueSalesRegisterInvoice(db,'diagnostic-owner',registerInput)).reason,'already-recorded');
 assert.equal((await queueSalesRegisterInvoice(db,'diagnostic-owner',{saleId:unpaid.id,invoiceNo:unpaid.data().invoiceNo,customerId:singleCustomer,mobile})).reason,'settlement-review');
 assert.equal((await db.doc('whatsappInvoicePermissions/'+singleCustomer).get()).exists,false);
 console.log('PASS register one-click: exact recipient, current authorized staff, existing consent, one original reservation, no sale mutation');
 const {claimInvoiceDispatch,markInvoiceSending,recordInvoiceSendOutcome}=await import('../lib/whatsapp/invoiceDispatchGuard.js');
 const {queueSalesRegisterResend}=await import('../lib/whatsapp/invoiceOutboxRuntime.js');
 const {captureInvoiceProviderStatus}=await import('../lib/whatsapp/invoiceProviderStatus.js');
 const repeat={...registerInput,requestId:randomUUID()};
 assert.equal((await queueSalesRegisterResend(db,'diagnostic-owner',repeat)).reason,'original-not-sent');
 const originalClaim=await claimInvoiceDispatch(db,registerSale.id);
 assert.ok(originalClaim.ok);assert.ok((await markInvoiceSending(db,registerSale.id,originalClaim.attemptId)).ok);
 assert.equal(await recordInvoiceSendOutcome(db,registerSale.id,originalClaim.attemptId,{status:'sent',providerMessageId:'wamid.original-fixture',recipientId:waId}),true);
 await assert.rejects(queueSalesRegisterResend(db,'other-cashier',repeat),/access denied/);
 assert.equal((await queueSalesRegisterResend(db,'diagnostic-owner',{...repeat,mobile:'9000025556'})).reason,'invoice-changed');
 const [repeatA,repeatB]=await Promise.all([queueSalesRegisterResend(db,'diagnostic-owner',repeat),queueSalesRegisterResend(db,'diagnostic-owner',repeat)]);
 assert.equal([repeatA,repeatB].filter(x=>x.queued).length,1);
 const repeatRef=(await outbox.doc(registerSale.id).get()).data().latestResendJobId;
 assert.match(repeatRef,/^resend_[a-f0-9]{64}$/);
 const repeatDoc=(await outbox.doc(repeatRef).get()).data();
 assert.equal(repeatDoc.modelDigest,(await outbox.doc(registerSale.id).get()).data().modelDigest);
 assert.equal(repeatDoc.invoiceNo,registerInput.invoiceNo);
 assert.equal((await queueSalesRegisterResend(db,'cashier',{...repeat,requestId:randomUUID()})).reason,'resend-pending');
 const repeatClaim=await claimInvoiceDispatch(db,repeatRef);assert.ok(repeatClaim.ok);
 assert.equal(repeatClaim.model.invoiceNo,originalClaim.model.invoiceNo);
 assert.ok((await markInvoiceSending(db,repeatRef,repeatClaim.attemptId)).ok);
 assert.equal(await recordInvoiceSendOutcome(db,repeatRef,repeatClaim.attemptId,{status:'sent',providerMessageId:'wamid.resend-fixture',recipientId:waId}),true);
 assert.equal((await queueSalesRegisterInvoice(db,'diagnostic-owner',registerInput)).state,'sent');
 assert.equal(await db.runTransaction(tx=>captureInvoiceProviderStatus(db,tx,account,phone,{id:'wamid.resend-fixture',recipient_id:waId,status:'delivered',timestamp:String(Math.floor(Date.now()/1000)),biz_opaque_callback_data:'ww-invoice:'+repeatClaim.attemptId})),true);
 assert.equal((await outbox.doc(repeatRef).get()).data().state,'delivered');
 assert.equal((await outbox.doc(registerSale.id).get()).data().state,'sent');
 assert.equal((await outbox.doc(registerSale.id).get()).data().providerMessageId,'wamid.original-fixture');
 assert.equal((await queueSalesRegisterResend(db,'diagnostic-owner',repeat)).reason,'already-recorded');
 const again={...repeat,requestId:randomUUID()};
 assert.equal((await queueSalesRegisterResend(db,'diagnostic-owner',again)).queued,true);
 const againRef=(await outbox.doc(registerSale.id).get()).data().latestResendJobId;
 assert.notEqual(againRef,repeatRef);
 const againClaim=await claimInvoiceDispatch(db,againRef);assert.ok(againClaim.ok);
 assert.ok((await registerSale.ref.get()).updateTime.isEqual(registerSale.updateTime));
 console.log('PASS explicit invoice resend: two independent copies, exact PDF, one request replay, concurrent lock, signed status routed independently, original preserved');
 const claim=await claimInvoiceDispatch(db,'single-second');assert.ok(claim.ok);
 const stop=db.doc('whatsappInvoiceStops/'+createHash('sha256').update(phone+':'+waId).digest('hex'));
 await stop.set({kind:'withdrawal'});
 assert.equal((await markInvoiceSending(db,'single-second',claim.attemptId)).reason,'stop');
 assert.equal((await markInvoiceSending(db,againRef,againClaim.attemptId)).reason,'stop');
 const third=await bill('single-third',103,'store',{stockFulfilmentStatus:'shortage_pending'});
 await assert.rejects(recordInPersonInvoicePermission(db,'cashier',{saleId:third.id,requestId:randomUUID(),priorRevision:0,attested:true},Timestamp.now(),true),/Opt-out/);
 assert.equal((await outbox.doc('single-third').get()).exists,false);
 assert.equal((await db.doc('whatsappInvoicePermissions/'+singleCustomer).get()).exists,false);
});

test('verified paid Exhibition replacement never queues automatically, even after permission; explicit authorized register send still uses consent',async()=>{
 const {enqueueOriginalInvoice,queueSalesRegisterInvoice}=await import('../lib/whatsapp/invoiceOutboxRuntime.js');
 const customer='replacement-fixture',mobile='9000026666',phone='fixture-replacement-phone',account='fixture-replacement-account',templateId='fixture-replacement-template',enabledAt=Timestamp.fromMillis(Date.now()-20000);
 await Promise.all([
  db.doc('businessSettings/invoice').set(company),db.doc('users/replacement-admin').set({role:'super_admin',status:'active'}),db.doc('customers/'+customer).set({name:'Synthetic replacement customer',status:'active',mobile,mobileNormalized:mobile}),
  db.doc('whatsappInvoiceConfig/intake').set({enabled:true,version:9,phoneNumberId:phone,accountId:account,enabledAt}),
  db.doc('whatsappInvoiceConfig/delivery').set({enabled:true,version:9,phoneNumberId:phone,accountId:account,enabledAt,templateId,templateName:'invoice_pdf',templateLanguage:'en',templateBody:'Your WELLWITH invoice {{1}} is attached.'})
 ]);
 const oldId='replacement-old',newId='replacement-new',receiptId='a'.repeat(64),oldNo='INV-2026-27/000701',newNo='EX-2026-27/000701';
 await db.doc('sales/'+oldId).set({channel:'store',status:'cancelled',invoiceNo:oldNo,cancellationId:oldId,replacementSaleId:newId,replacementInvoiceNo:newNo,replacementReceiptId:receiptId,total:105.21,paidAmount:105.21,paymentMode:'UPI'});
 await db.doc('paidExhibitionReplacementReceipts/'+receiptId).set({status:'committed',replacements:[{originalSaleId:oldId,originalInvoiceNo:oldNo,replacementSaleId:newId,replacementInvoiceNo:newNo}]});
 const ref=db.doc('sales/'+newId);
 await ref.set({...fixture('exhibition'),channel:'exhibition',transactionChannel:'exhibition',exhibitionId:'fixture-event',invoiceNo:newNo,invoiceSequenceId:'exhibition_2026_27',invoiceSequenceNumber:701,customerId:customer,customerMobile:mobile,createdBy:'replacement-admin',paymentMode:'UPI',paymentStatus:'paid',paidAmount:105.21,balanceDue:0,dueDate:'',subtotal:105.21,createdAt:stamp(),invoiceIssuedAt:stamp(),invoiceReplacement:{version:1,receiptId,originalSaleId:oldId,originalInvoiceNo:oldNo}});
 const newSale=await ref.get();
 const forged=db.doc('sales/replacement-forged');await forged.set({...newSale.data(),invoiceNo:'EX-2026-27/000702',invoiceSequenceNumber:702});
 assert.equal((await enqueueOriginalInvoice(db,forged.id)).reason,'replacement-link-review');
 await captureEligibleInvoice.run({params:{saleId:newId},data:newSale});assert.equal((await outbox.doc(newId).get()).exists,false);
 const req={saleId:newId,invoiceNo:newNo,customerId:customer,mobile};
 assert.equal((await queueSalesRegisterInvoice(db,'replacement-admin',req)).reason,'permission');
 await recordInPersonInvoicePermission(db,'replacement-admin',{saleId:newId,requestId:randomUUID(),priorRevision:0,attested:true},Timestamp.now(),true);
 const grant=(await db.doc('whatsappInvoiceSalePermissions/'+newId).get()).data(),permissionReceipt=await db.doc('whatsappInvoicePermissionReceipts/'+grant.evidenceId).get();
 await captureInvoiceAfterPermission.run({params:{receiptId:permissionReceipt.id},data:permissionReceipt});
 assert.equal((await outbox.doc(newId).get()).exists,false);assert.equal((await enqueueOriginalInvoice(db,newId)).reason,'replacement-manual-review');
 const result=await queueSalesRegisterInvoice(db,'replacement-admin',req);assert.equal(result.queued,true);assert.equal((await outbox.doc(newId).get()).data().state,'ready_for_delivery');
 assert.ok((await ref.get()).updateTime.isEqual(newSale.updateTime));assert.equal((await outbox.doc(oldId).get()).exists,false);
});
