import assert from 'node:assert/strict';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {seedDeliveredDate,fakeOriginalProvider,fixturePhone,fixtureToken} from './deliveredInvoiceDate.fixture.mjs';
import {checkDeliveredDateEvidence,downloadDeliveredDatePdf} from '../lib/whatsapp/deliveredInvoiceDateEvidence.js';
import {retrieveSentTemplatePdf} from '../lib/whatsapp/sentTemplatePdf.js';
const projectId='demo-issued-ex-replacement-archive';assert.equal(process.env.GCLOUD_PROJECT,projectId);assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const db=getFirestore(initializeApp({projectId}));
try{
 const f=await seedDeliveredDate(db),proof=await db.runTransaction(async tx=>{const snap=await tx.get(f.saleRef);return checkDeliveredDateEvidence(db,tx,snap,snap.data());},{readOnly:true});
 const calls=[],bytes=await downloadDeliveredDatePdf(proof,fixturePhone,fixtureToken,fakeOriginalProvider(f,'ok',calls));assert.deepEqual(bytes,f.pdf);assert.ok(calls.every(c=>c.method==='GET'));
 const receiptId='a'.repeat(64),newId='replacement',newNo='EX-2026-27/000999',a={...proof,bytes,replacementReceiptId:receiptId,replacementSaleId:newId,replacementInvoiceNo:newNo},archive=db.doc('issuedExhibitionReplacementArchives/'+f.saleId);
 await db.runTransaction(async tx=>{
   tx.create(archive,a);
   tx.update(f.saleRef,{status:'cancelled',cancellationId:f.saleId,replacementReceiptId:receiptId,replacementSaleId:newId,replacementInvoiceNo:newNo});
   tx.create(db.doc('sales/'+newId),{channel:'exhibition',transactionChannel:'exhibition',status:'completed',invoiceNo:newNo,invoiceReplacement:{version:1,originalSaleId:f.saleId,originalInvoiceNo:f.invoiceNo,receiptId}});
   tx.create(db.doc('paidExhibitionReplacementReceipts/'+receiptId),{status:'committed',replacements:[{originalSaleId:f.saleId,originalInvoiceNo:f.invoiceNo,replacementSaleId:newId,replacementInvoiceNo:newNo}]});
   tx.create(db.doc('invoiceCancellationAudits/'+f.saleId),{cancellationType:'paid_exhibition_issued_replacement',neverSupplied:false,accountantConfirmed:true,originalPdfArchiveId:f.saleId,deliveryProofDigest:proof.proofDigest,originalPdfSha256:proof.pdfSha256,replacementReceiptId:receiptId});
 });
 const never=async()=>{throw Error('Unexpected provider or regeneration on archive retrieval');};
 const get=()=>retrieveSentTemplatePdf(db,f.conversationId,f.messageId,fixturePhone,fixtureToken,never,never);
 assert.deepEqual(Buffer.from((await get()).base64,'base64'),f.pdf);
 await archive.update({bytes:Buffer.from('tampered')});await assert.rejects(get(),/preserved issued invoice PDF/);await archive.set(a);
 await db.doc('sales/'+newId).update({'invoiceReplacement.originalSaleId':'other'});await assert.rejects(get(),/preserved issued invoice PDF/);
 assert.equal((await f.jobRef.get()).data().state,f.job.state);assert.deepEqual((await f.messageRef.get()).data(),f.message);assert.deepEqual((await f.attemptRef.get()).data(),f.attempt);
 console.log('PASS issued replacement archived original viewer validates exact links and bytes, no live provider call or regeneration, original WA records unchanged.');
}finally{await db.terminate();}
