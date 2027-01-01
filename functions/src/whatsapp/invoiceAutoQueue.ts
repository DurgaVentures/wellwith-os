import {onDocumentCreated} from 'firebase-functions/v2/firestore';
import {getFirestore} from 'firebase-admin/firestore';
import {INVOICE_PERMISSION_SCOPE} from './invoiceConsentIntake.js';
import {SINGLE_INVOICE_SCOPE,SINGLE_INVOICE_SOURCE} from './invoiceInPersonPermission.js';
import {enqueueOriginalInvoice} from './invoiceOutboxRuntime.js';
const runtime='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
/** New sale only, never a historical scan. Delivery is disabled until the
 * server-only config is intentionally enabled. Outbox staging is idempotent. */
export const captureEligibleInvoice=onDocumentCreated({document:'sales/{saleId}',region:'asia-south1',serviceAccount:runtime,retry:true},async event=>{
 const saleId=event.params.saleId;
 if(!id(saleId)||event.data?.data().status!=='completed'||event.data?.data().channelCorrectionId)return;
 const at=event.data?.createTime?.toMillis();if(!at)return;await enqueueOriginalInvoice(getFirestore(),saleId,undefined,undefined,false,undefined,at);
});
/** The first invoice can follow actual staff-attested permission recorded just
 * after billing. Existing customer permissions do not renew on every sale. */
export const captureInvoiceAfterPermission=onDocumentCreated({document:'whatsappInvoicePermissionReceipts/{receiptId}',region:'asia-south1',serviceAccount:runtime,retry:true},async event=>{
 const r=event.data?.data();
 if(!r||r.attested!==true||!id(r.saleId)||!((r.source==='staff-in-person'&&r.scope===INVOICE_PERMISSION_SCOPE)||(r.source===SINGLE_INVOICE_SOURCE&&r.scope===SINGLE_INVOICE_SCOPE)))return;
 const at=event.data?.createTime?.toMillis();if(!at)return;await enqueueOriginalInvoice(getFirestore(),r.saleId,undefined,undefined,false,undefined,at);
});
