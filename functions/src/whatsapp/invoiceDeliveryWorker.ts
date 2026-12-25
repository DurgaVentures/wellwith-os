import {onDocumentCreated} from 'firebase-functions/v2/firestore';
import {defineSecret} from 'firebase-functions/params';
import {getFirestore} from 'firebase-admin/firestore';
import {createGraphInvoiceProvider,deliverQueuedInvoice} from './invoiceProvider.js';
const runtime='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const ACCESS_TOKEN=defineSecret('WHATSAPP_ACCESS_TOKEN'),PHONE_NUMBER_ID=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
/** Source-only until all provider/configuration/consent and billing integrations
 * are reviewed. No scheduled scan of historical bills, only newly created jobs.
 * An uncertain message POST is terminal for automatic retries, even when the
 * event delivery itself is retried. */
export const dispatchQueuedWhatsAppInvoice=onDocumentCreated({
 document:'whatsappInvoiceOutbox/{saleId}',region:'asia-south1',serviceAccount:runtime,
 secrets:[ACCESS_TOKEN,PHONE_NUMBER_ID],timeoutSeconds:180,retry:true,maxInstances:3,
},async event=>{
 const saleId=event.params.saleId,job=event.data?.data();
 if(!job||job.state!=='ready_for_delivery'||!(job.kind==='original'&&job.saleId===saleId||job.kind==='resend'&&job.jobId===saleId&&/^resend_[a-f0-9]{64}$/.test(saleId)))return;
 const provider=createGraphInvoiceProvider(ACCESS_TOKEN.value(),PHONE_NUMBER_ID.value().trim());
 await deliverQueuedInvoice(getFirestore(),saleId,provider);
});
