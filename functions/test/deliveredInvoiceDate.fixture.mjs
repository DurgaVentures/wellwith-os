import {createHash} from 'node:crypto';
import {Timestamp} from 'firebase-admin/firestore';
import {fixture,company} from './whatsappInvoicePrint.fixture.mjs';
import {invoicePrintModel} from '../lib/whatsapp/invoicePrintModel.js';
export const sha=v=>createHash('sha256').update(v).digest('hex');
export const fixturePhone='12345678', fixtureToken='synthetic-original-media-token';
export async function seedDeliveredDate(db,saleId='sent-date-fixture',owner='fixture-owner'){
 const day=new Date(Date.now()+19800000).toISOString().slice(0,10),period=day.slice(0,7);
 const issue=Timestamp.fromMillis(Date.now()-2000),sent=Timestamp.fromMillis(Date.now()-1000),status=Timestamp.now();
 const customerId='customer-'+saleId,mobile='9000087779',waId='91'+mobile,invoiceNo='INV/DELIVERED/'+saleId;
 const wamid='wamid.'+saleId,conversationId=sha(fixturePhone+':'+waId),messageId=sha(fixturePhone+':'+wamid),attemptId=sha('attempt-'+saleId);
 const data=fixture('store');
 const sale={...data,invoiceNo,saleDate:day,invoiceIssueDate:day,createdAt:issue,invoiceIssuedAt:issue,customerMobile:mobile,customerId,
   paymentMode:'UPI',paymentStatus:'paid',paidAmount:data.total,balanceDue:0,netBalanceDue:0,transactionChannel:'store',dueDate:'',
   items:data.items.map((item,i)=>({...item,productId:'sent-product-'+i,stockQuantity:1}))};
 const pdf=Buffer.from('%PDF-1.4\n'+('Synthetic exact original attachment and invoice bytes.\n'.repeat(20))+'%%EOF');
 const pdfSha256=sha(pdf),mediaId='123456',modelDigest=sha(JSON.stringify(invoicePrintModel(sale,company)));
 const saleRef=db.doc('sales/'+saleId),archiveRef=db.doc('whatsappOriginalInvoiceDateArchives/'+saleId);
 await saleRef.set(sale);const saleVersion=(await saleRef.get()).updateTime;
 const jobRef=db.doc('whatsappInvoiceOutbox/'+saleId),attemptRef=db.doc('whatsappInvoiceSendAttempts/'+attemptId),messageRef=db.doc('whatsappConversations/'+conversationId+'/messages/'+messageId);
 const job={kind:'original',saleId,invoiceNo,customerId,state:'delivered',needsReview:false,attemptId,providerMessageId:wamid,
  providerStatusAt:status,providerStatusUpdatedAt:status,sendingAt:sent,saleVersion,modelDigest,sellerSnapshot:company,
  pdfMediaId:mediaId,pdfSha256,templateName:'wellwith_invoice_document',templateLanguage:'en'};
 const attempt={saleId,attemptId,phoneNumberId:fixturePhone,accountId:'87654321',recipientHash:sha(waId),createdAt:sent};
 const message={wamid,direction:'outbound',type:'template',content:{type:'template',name:job.templateName,language:job.templateLanguage,documentName:'Original.pdf'},status:job.state,statusAt:status,waId,phoneNumberId:fixturePhone,invoiceOutboxId:saleId,messageAt:sent};
 const reservationRef=db.doc('whatsappInvoiceOriginals/'+sha(invoiceNo));
 const auditId=sha('period-'+period),gate={period,status:'open',taxOpen:true,accountingOpen:true,auditId,updatedBy:owner,returnsReconciled:false,codReceivableVerified:false};
 await Promise.all([
  db.doc('customers/'+customerId).set({name:'Synthetic recipient',mobile,mobileNormalized:mobile,status:'active'}),
  db.doc('whatsappConversations/'+conversationId).set({waId,phoneNumberId:fixturePhone}),
  messageRef.set(message),jobRef.set(job),attemptRef.set(attempt),reservationRef.set({saleId,kind:'original',createdAt:sent}),
  db.doc('whatsappInvoiceProviderMessages/'+messageId).set({attemptId,createdAt:sent}),
  db.doc('invoiceCorrectionPeriods/'+period).set(gate),
  db.doc('invoiceCorrectionPeriodHistory/'+auditId).set({actor:owner,after:gate,reason:'Synthetic finance confirmed open accounting and GST month'}),
  ...sale.items.map((item,i)=>db.doc('inventoryMovements/'+saleId+'-'+i).set({sourceId:saleId,sourceType:'pos_sale',type:'sales_out',batchId:'batch-'+i,productId:item.productId,quantity:1,movementDate:day,referenceNo:invoiceNo,createdAt:issue}))
 ]);
 return {day,period,saleId,invoiceNo,sale,saleRef,jobRef,attemptRef,messageRef,reservationRef,archiveRef,job,attempt,message,conversationId,messageId,pdf,pdfSha256,mediaId,modelDigest,auditId};
}
export function fakeOriginalProvider(fixture,mode='ok',calls=[]){
 return async (url,opts={})=>{
  const addr=String(url);calls.push({addr,method:opts.method??'GET'});
  if((opts.method??'GET')!=='GET')throw Error('Unexpected mutation');
  if(opts.headers?.Authorization!=='Bearer '+fixtureToken)throw Error('Unexpected token');
  if(addr==='https://graph.facebook.com/v27.0/'+fixture.mediaId+'?phone_number_id='+fixturePhone){
   if(mode==='not-found')return new Response('',{status:404});
   return Response.json({id:fixture.mediaId,url:'https://lookaside.fbsbx.com/synthetic-original',mime_type:'application/pdf',file_size:fixture.pdf.length,sha256:fixture.pdfSha256});
  }
  if(addr==='https://lookaside.fbsbx.com/synthetic-original'){
   const bytes=Buffer.from(fixture.pdf);
   if(mode==='corrupt')bytes[bytes.length-10]^=1;
   return new Response(bytes,{headers:{'Content-Type':'application/pdf'}});
  }
  throw Error('Unexpected network');
 };
}
