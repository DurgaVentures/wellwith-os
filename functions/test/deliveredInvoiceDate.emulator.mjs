// Actual callable transport + isolated Firestore/Auth; provider GETs are all synthetic.
import assert from 'node:assert/strict';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {getAuth} from 'firebase-admin/auth';
import express from 'express';
import {seedDeliveredDate,fakeOriginalProvider,fixturePhone,fixtureToken} from './deliveredInvoiceDate.fixture.mjs';
import {retrieveSentTemplatePdf} from '../lib/whatsapp/sentTemplatePdf.js';
const projectId='demo-delivered-date';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
process.env.WHATSAPP_ACCESS_TOKEN=fixtureToken;process.env.WHATSAPP_PHONE_NUMBER_ID=fixturePhone;
const {manageWhatsAppInvoiceDelivery}=await import('../lib/whatsapp/invoiceConsentCallable.js');
const {correctInvoice}=await import('../lib/sales/correctInvoice.js');
const app=initializeApp({projectId}),db=getFirestore(app),auth=getAuth(app);
const server=express().use(express.json()).all('/'+projectId+'/asia-south1/manageWhatsAppInvoiceDelivery',manageWhatsAppInvoiceDelivery)
 .all('/'+projectId+'/asia-south1/correctInvoice',correctInvoice).listen(5001,'127.0.0.1');
const originalFetch=globalThis.fetch;let providerCalls=[],mode='ok';
try{
 async function token(uid,role){
  await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
  await db.doc('users/'+uid).set({role,status:'active'});
  const custom=await auth.createCustomToken(uid);
  const r=await originalFetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
  assert.ok(r.ok);return (await r.json()).idToken;
 }
 const owner=await token('fixture-owner','owner'),admin=await token('fixture-admin','super_admin'),cashier=await token('fixture-cashier','cashier');
 const f=await seedDeliveredDate(db);
 globalThis.fetch=async (url,opts)=>{if(/^http:\/\/127\.0\.0\.1:/.test(String(url)))return originalFetch(url,opts);return fakeOriginalProvider(f,mode,providerCalls)(url,opts);};
 const call=async(action,input,t=owner,endpoint='manageWhatsAppInvoiceDelivery')=>{
  const response=await originalFetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+t},body:JSON.stringify({data:endpoint==='correctInvoice'?{action,...input}:{action,input}})});
  return {ok:response.ok,body:await response.json()};
 };
 const ok=async(action,input,t=owner)=>{const r=await call(action,input,t);assert.ok(r.ok,JSON.stringify(r.body.error));return r.body.result;};
 const denied=async(action,input,t=owner,endpoint='manageWhatsAppInvoiceDelivery',code='FAILED_PRECONDITION')=>{const r=await call(action,input,t,endpoint);assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code);};
 const target={saleId:f.saleId,invoiceNo:f.invoiceNo};
 const reviewAction='ownerReviewDeliveredInvoiceDate',saveAction='ownerSaveDeliveredInvoiceDate';
 await denied('dateReview',target,owner,'correctInvoice');
 await denied(reviewAction,target,admin,'manageWhatsAppInvoiceDelivery','PERMISSION_DENIED');
 await denied(reviewAction,target,cashier,'manageWhatsAppInvoiceDelivery','PERMISSION_DENIED');
 assert.equal(providerCalls.length,0);
 for(const state of ['sent','sending','uncertain','failed','ready_for_delivery','held']){
  await f.jobRef.update({state});await denied(reviewAction,target);await f.jobRef.update({state:'delivered'});
 }
 for(const patch of [{pdfMediaId:'invalid'},{pdfSha256:'bad'},{latestResendJobId:'resend_'+('e'.repeat(64))},{modelDigest:'a'.repeat(64)},{needsReview:true}]){
  await f.jobRef.set({...f.job,...patch});await denied(reviewAction,target);await f.jobRef.set(f.job);
 }
 await f.attemptRef.set({...f.attempt,recipientHash:'f'.repeat(64)});await denied(reviewAction,target);await f.attemptRef.set(f.attempt);
 const extra=db.doc('whatsappInvoiceSendAttempts/extra');await extra.set({saleId:f.saleId});await denied(reviewAction,target);await extra.delete();
 const extraOutbox=db.doc('whatsappInvoiceOutbox/resend_extra');await extraOutbox.set({saleId:f.saleId});await denied(reviewAction,target);await extraOutbox.delete();
 await f.messageRef.update({status:'sent'});await denied(reviewAction,target);await f.messageRef.set(f.message);
 // None of those states can even GET a provider attachment.
 assert.equal(providerCalls.length,0);
 for(const failure of ['not-found','corrupt']){mode=failure;await denied(reviewAction,target);assert.equal((await f.archiveRef.get()).exists,false);}
 mode='ok';const view=await ok(reviewAction,target);
 assert.equal(view.deliveryState,'delivered');assert.match(view.deliveryProofDigest,/^[a-f0-9]{64}$/);
 assert.equal(view.pdfSha256,undefined);assert.equal(view.recipientHash,undefined);assert.equal(view.base64,undefined);
 assert.equal((await f.archiveRef.get()).exists,false);
 assert.deepEqual((await f.saleRef.get()).data(),f.sale);
 const priorDay=new Date(Date.parse(f.day)-86400000).toISOString().slice(0,10);
 const req={...target,version:view.version,originalSaleDate:f.day,saleDate:priorDay,periodAuditId:view.periodAuditId,
   reason:'Synthetic original sale date data-entry mistake',actualSaleConfirmed:true,ownerAuthorized:true,
   deliveredOriginalConfirmed:true,deliveryProofDigest:view.deliveryProofDigest};
 await denied(saveAction,{...req,deliveredOriginalConfirmed:false},owner,'manageWhatsAppInvoiceDelivery','INVALID_ARGUMENT');
 await denied(saveAction,req,admin,'manageWhatsAppInvoiceDelivery','PERMISSION_DENIED');
 await denied(saveAction,{...req,deliveryProofDigest:'0'.repeat(64)});
 await denied('dateSave',req,owner,'correctInvoice','INVALID_ARGUMENT');
 if(priorDay.slice(0,7)!==f.period){await denied(saveAction,req);console.log('First day: cross-month adjustment rejected; no writes.');}
 else{
  const originalMovement=(await db.doc('inventoryMovements/'+f.saleId+'-0').get()).data();
  const originalJob=(await f.jobRef.get()).data(),originalAttempt=(await f.attemptRef.get()).data(),originalMessage=(await f.messageRef.get()).data();
  mode='corrupt';await denied(saveAction,req);assert.equal((await f.archiveRef.get()).exists,false);
  mode='ok';const result=await ok(saveAction,req);assert.equal(result.originalPdfArchived,true);
  const after=(await f.saleRef.get()).data(),archived=(await f.archiveRef.get()).data();
  for(const field of ['invoiceNo','invoiceIssueDate','invoiceIssuedAt','createdAt','paymentMode','paidAmount','balanceDue','total','items','gstSnapshot'])
   assert.deepEqual(after[field],f.sale[field],field);
  assert.equal(after.saleDate,priorDay);assert.equal(archived.correctionId,result.receiptId);assert.equal(archived.proofDigest,view.deliveryProofDigest);
  assert.deepEqual(archived.bytes,f.pdf);assert.equal(archived.pdfSha256,f.pdfSha256);
  const audit=(await db.doc('salesEditHistory/'+result.receiptId).get()).data(),approval=(await db.doc('invoiceDateCorrectionApprovals/'+result.receiptId).get()).data();
  assert.equal(audit.archiveId,f.saleId);assert.equal(approval.archiveId,f.saleId);assert.equal(audit.before.saleDate,f.day);assert.equal(audit.after.saleDate,priorDay);
  assert.equal((await db.collection('whatsappInvoiceOutbox').where('saleId','==',f.saleId).get()).size,1);
  assert.equal((await db.collection('whatsappInvoiceSendAttempts').where('saleId','==',f.saleId).get()).size,1);
  assert.deepEqual((await f.jobRef.get()).data(),originalJob);
  assert.deepEqual((await f.attemptRef.get()).data(),originalAttempt);
  assert.deepEqual((await f.messageRef.get()).data(),originalMessage);
  assert.deepEqual((await db.doc('inventoryMovements/'+f.saleId+'-0').get()).data(),originalMovement);
  mode='not-found';const count=providerCalls.length;
  assert.deepEqual(await ok(saveAction,req),result);assert.equal(providerCalls.length,count);
  const never=async()=>{throw Error('Unexpected provider retry or render');};
  const original=await retrieveSentTemplatePdf(db,f.conversationId,f.messageId,fixturePhone,fixtureToken,never,never);
  assert.equal(original.source,'original');assert.deepEqual(Buffer.from(original.base64,'base64'),f.pdf);
  await assert.rejects(retrieveSentTemplatePdf(db,f.conversationId,'f'.repeat(64),fixturePhone,fixtureToken,never,never),/No sent PDF/);
  await f.archiveRef.update({bytes:Buffer.from('tampered')});
  await assert.rejects(retrieveSentTemplatePdf(db,f.conversationId,f.messageId,fixturePhone,fixtureToken,never,never),/preserved original invoice PDF/);
  await f.archiveRef.set(archived);
  await denied(saveAction,{...req,reason:'Conflicting alternate correction reason'});
  // Rules remain default-deny for archive, even for an active owner.
  const client=await originalFetch('http://127.0.0.1:8080/v1/projects/'+projectId+'/databases/(default)/documents/whatsappOriginalInvoiceDateArchives/'+f.saleId,{headers:{Authorization:'Bearer '+owner}});
  assert.equal(client.status,403);
 }
 assert.ok(providerCalls.every(x=>x.method==='GET'));
 console.log('Delivered original Owner review, missing/corrupt evidence, exact private archive, date-only audit/retry, no sends, immutable original viewer and client denial passed.');
}finally{globalThis.fetch=originalFetch;await new Promise(resolve=>server.close(resolve));}
