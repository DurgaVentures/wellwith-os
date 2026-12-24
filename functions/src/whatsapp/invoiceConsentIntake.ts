import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,type Firestore,type Transaction,type DocumentData} from 'firebase-admin/firestore';

/** Server-side intake only, no sender, no consent grant, no browser entry point. */
export const INVOICE_PERMISSION_SCOPE='whatsapp_invoice_pdf_90d_v2';
export const INVOICE_PERMISSION_TEXT='I agree to receive only future WELLWITH invoice PDFs on this WhatsApp number for 90 days. No marketing. I can revoke at any time by replying STOP.';
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const validId=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(value)&&!/^__.*__$/.test(value);
const exactStop=(value:string)=>['stop','unsubscribe','stop invoices'].includes(value.trim().toLowerCase());
type IntakeGate={enabled:boolean;version:number;enabledAt:Timestamp;accountId:string;phoneNumberId:string};
type TrustedEvent={accountId:unknown;phoneNumberId:string;message:DocumentData;messageId:string;conversationId:string};
type Candidate={kind:'request'|'withdrawal';waId:string;eventAt:Timestamp};

/** Call only from the first-insert transaction of the verified signed webhook.
 * Gate must be supplied from trusted server configuration for the existing line,
 * never from the browser or from the untrusted webhook body alone.
 */
export function classifyInvoiceConsent(gate:IntakeGate|null,event:TrustedEvent,now:Timestamp):Candidate|null{
 if(!gate||gate.enabled!==true||!Number.isSafeInteger(gate.version)||gate.version<1||
    !(gate.enabledAt instanceof Timestamp)||!validId(gate.accountId)||!validId(gate.phoneNumberId)||
    event.accountId!==gate.accountId||event.phoneNumberId!==gate.phoneNumberId)return null;
 const m=event.message;
 if(m.type!=='text'||typeof m.text?.body!=='string'||typeof m.from!=='string'||!/^91[6-9][0-9]{9}$/.test(m.from)||
    typeof m.id!=='string'||!/^wamid\.[^\s/]{1,506}$/.test(m.id)||
    typeof m.timestamp!=='string'||!/^\d{10}$/.test(m.timestamp)||
    event.messageId!==hash(gate.phoneNumberId+':'+m.id)||
    event.conversationId!==hash(gate.phoneNumberId+':'+m.from))return null;
 const kind=exactStop(m.text.body)?'withdrawal':m.text.body===INVOICE_PERMISSION_TEXT?'request':null;
 if(!kind)return null;
 const at=Timestamp.fromMillis(Number(m.timestamp)*1000);
 if(at.toMillis()<gate.enabledAt.toMillis()||at.toMillis()>now.toMillis())return null;
 // Old consent must not be accepted as a fresh grant. Withdrawal stays fail-closed.
 if(kind==='request'&&now.toMillis()-at.toMillis()>86400000)return null;
 return {kind,waId:m.from,eventAt:at};
}

/** Atomic intake receipts; never creates grants or updates customer/lead records.
 * Read all relevant records before the caller starts its writes. Existing
 * immutable receipt is a no-op, and a STOP suppression cannot be cleared here.
 */
export async function captureInvoiceConsentEvidence(db:Firestore,tx:Transaction,gate:IntakeGate|null,event:TrustedEvent,now:Timestamp){
 const candidate=classifyInvoiceConsent(gate,event,now);
 if(!candidate||!gate)return 'ignored';
 const receipt=db.collection('whatsappInvoiceIntake').doc(event.messageId);
 const stop=db.collection('whatsappInvoiceStops').doc(event.conversationId);
 const [prior,suppression]=await Promise.all([tx.get(receipt),tx.get(stop)]);
 if(prior.exists)return 'duplicate';
 const base={scope:INVOICE_PERMISSION_SCOPE,messageId:event.messageId,conversationId:event.conversationId,
    source:'signed-webhook',eventAt:candidate.eventAt,activationVersion:gate.version,receivedAt:FieldValue.serverTimestamp()};
 if(candidate.kind==='withdrawal'){
    if(!suppression.exists)tx.create(stop,base);
    tx.create(receipt,{...base,kind:'withdrawal'});return 'withdrawal';
 }
 // Do not grant or clear a STOP. If identity is uncertain, expose only a review reason.
 const number=candidate.waId.slice(2);
 const aliases=[number,'0'+number,'91'+number,'+91'+number,'+91 '+number,'+91-'+number,'91 '+number,'91-'+number];
 const matchesByField=await Promise.all(['mobileNormalized','mobile','alternateMobile'].map(field=>
    tx.get(db.collection('customers').where(field,'in',aliases).limit(2))));
 const matches=new Map<string,DocumentData>();
 for(const rows of matchesByField)for(const doc of rows.docs)matches.set(doc.id,doc.data());
 const only=matches.size===1?[...matches.entries()][0]:undefined;
 const canonical=only&&only[1].status==='active'&&only[1].mobileNormalized===number&&
   typeof only[1].mobile==='string'&&aliases.includes(only[1].mobile);
 if(suppression.exists||!canonical||!only){
   tx.create(receipt,{...base,kind:'review',reason:suppression.exists?'prior_withdrawal':'identity_review_required'});
   return 'review';
 }
 tx.create(receipt,{...base,kind:'request',customerId:only[0]});
 return 'request';
}
