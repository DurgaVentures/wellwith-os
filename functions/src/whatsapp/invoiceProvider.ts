import {recheckAutomationBeforeProvider} from './conversationAutomationControl.js';
import {createHash} from 'node:crypto';
import {type Firestore} from 'firebase-admin/firestore';
import {claimInvoiceDispatch,markInvoiceSending,recordInvoicePreSendHold,recordInvoiceSendOutcome} from './invoiceDispatchGuard.js';
import {renderInvoicePdf} from './invoicePdfRenderer.js';
import {invoiceDocumentPayload,validateInvoiceTemplate} from './invoiceTemplateTransport.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';

type Template=Parameters<typeof validateInvoiceTemplate>[0];
type Catalog=Parameters<typeof validateInvoiceTemplate>[1];
type Payload=ReturnType<typeof invoiceDocumentPayload>;
export type InvoiceProvider={
 accountId:string;phoneNumberId:string;
 catalogue:(template:Template)=>Promise<Catalog>;
 upload:(pdf:Buffer)=>Promise<string>;
 send:(payload:Payload)=>Promise<{status:'sent';providerMessageId:string}|{status:'uncertain'|'rejected'}>;
};
type Fetcher=typeof fetch;
const digits=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,64}$/.test(v);
const graph='https://graph.facebook.com/v27.0/';
/** Read compatible approved templates; caller must verify active owner first. */
export async function listEligibleInvoiceTemplates(token:string,fetcher:Fetcher=fetch){
 if(!token)throw Error('Invoice provider not configured.');
 const q=new URL(graph+WHATSAPP_BUSINESS_ACCOUNT_ID+'/message_templates');
 q.searchParams.set('fields','id,name,language,status,category,components,parameter_format');q.searchParams.set('limit','100');
 const r=await fetcher(q,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(25000)});
 if(!r.ok)throw Error('Invoice template unavailable.');
 const data=await r.json() as {data?:unknown;paging?:{next?:unknown}};
 if(!Array.isArray(data.data)||data.paging?.next)throw Error('Invoice template catalogue incomplete.');
 const compatible=[];
 for(const entry of data.data){
  if(!entry||typeof entry!=='object'||!Array.isArray(entry.components))continue;
  const body=entry.components.find((x:unknown)=>x&&typeof x==='object'&&(x as {type?:unknown}).type==='BODY')?.text;
  const t={accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,templateId:String(entry.id??''),name:String(entry.name??''),language:String(entry.language??''),body:String(body??'')};
  try{validateInvoiceTemplate(t,{accountId:t.accountId,complete:true,templates:data.data});compatible.push({templateId:t.templateId,name:t.name,language:t.language,body:t.body});}catch{/* incompatible or unapproved definitions are not selectable */}
 }
 return compatible;
}
/** Existing WhatsApp Cloud API only, no paid provider or public PDF URL. Tests
 * inject a synthetic fetch; production credentials are never read here. */
export function createGraphInvoiceProvider(accessToken:string,phoneNumberId:string,fetcher:Fetcher=fetch):InvoiceProvider{
 if(!accessToken||!digits(phoneNumberId))throw Error('Invoice provider not configured.');
 const accountId=WHATSAPP_BUSINESS_ACCOUNT_ID;
 const headers={Authorization:'Bearer '+accessToken};
 const options={headers,redirect:'error' as const,signal:AbortSignal.timeout(25000)};
 return {accountId,phoneNumberId,
  async catalogue(t){
   if(t.accountId!==accountId)throw Error('Invoice WABA mismatch.');
   const q=new URL(graph+accountId+'/message_templates');
   q.searchParams.set('name',t.name);q.searchParams.set('fields','id,name,language,status,category,components,parameter_format');q.searchParams.set('limit','100');
   const r=await fetcher(q,{...options,signal:AbortSignal.timeout(25000)});if(!r.ok)throw Error('Invoice template unavailable.');
   const data=await r.json() as {data?:unknown;paging?:{next?:unknown}};
   if(!Array.isArray(data.data)||data.paging?.next)throw Error('Invoice template catalogue incomplete.');
   return {accountId,complete:true,templates:data.data};
  },
  async upload(pdf){
   if(pdf.length<100||pdf.length>10*1024*1024||pdf.subarray(0,5).toString()!=='%PDF-')throw Error('Invalid invoice document.');
   const f=new FormData();f.set('messaging_product','whatsapp');f.set('type','application/pdf');f.set('file',new Blob([new Uint8Array(pdf)],{type:'application/pdf'}),'invoice.pdf');
   const r=await fetcher(graph+phoneNumberId+'/media',{method:'POST',...options,signal:AbortSignal.timeout(30000),body:f});
   if(!r.ok)throw Error('Invoice upload rejected.');const d=await r.json() as {id?:unknown};
   if(!digits(d.id))throw Error('Invoice upload not confirmed.');return d.id;
  },
  async send(payload){
   // A single provider POST. No blind retry on a timeout, 5xx or malformed success.
   try{
    const r=await fetcher(graph+phoneNumberId+'/messages',{method:'POST',redirect:'error',headers:{...headers,'Content-Type':'application/json'},signal:AbortSignal.timeout(30000),body:JSON.stringify(payload)});
    if(!r.ok)return {status:r.status>=400&&r.status<500?'rejected':'uncertain'};
    const d=await r.json() as {messages?:{id?:unknown}[]};
    const id=d.messages?.[0]?.id;return typeof id==='string'&&/^wamid\.[^\s/]{1,506}$/.test(id)?{status:'sent',providerMessageId:id}:{status:'uncertain'};
   }catch{return {status:'uncertain'};}
  }
 };
}
/** Worker orchestration, not registered in Functions yet. No external access
 * until an enabled server gate and exact sale/consent claim exist. */
export async function deliverQueuedInvoice(db:Firestore,saleId:string,provider:InvoiceProvider,render=renderInvoicePdf){
 const claim=await claimInvoiceDispatch(db,saleId);if(!claim.ok)return {outcome:'blocked',reason:claim.reason} as const;
 const hold=async(reason:'line'|'template'|'pdf'|'upload'|'permission'|'automation')=>{await recordInvoicePreSendHold(db,saleId,claim.attemptId,reason);return {outcome:'held',reason} as const;};
 if(provider.phoneNumberId!==claim.phoneNumberId||provider.accountId!==claim.template.accountId)return hold('line');
 try{validateInvoiceTemplate(claim.template,await provider.catalogue(claim.template));}catch{return hold('template');}
 let pdf:Buffer;try{pdf=await render(claim.model);}catch{return hold('pdf');}
 if(claim.automation&&!await recheckAutomationBeforeProvider(db,claim.automation.conversationId,claim.automation.revision,claim.automation.eventAtMs))return hold('automation');
 let mediaId:string;try{mediaId=await provider.upload(pdf);if(!/^\d{1,40}$/.test(mediaId))return hold('upload');}catch{return hold('upload');}
 try{validateInvoiceTemplate(claim.template,await provider.catalogue(claim.template));}catch{return hold('template');}
 const go=await markInvoiceSending(db,saleId,claim.attemptId,undefined,{mediaId,sha256:createHash('sha256').update(pdf).digest('hex')});
 if(!go.ok)return hold(go.reason==='conversation-automation-paused'?'automation':'permission');
 // No network access inside the transaction. If a crash occurs here, the
 // sending state is terminal for automatic retry; reconcile before resending.
 let result:Awaited<ReturnType<InvoiceProvider['send']>>;
 try{result=await provider.send(invoiceDocumentPayload(go.template,go.waId,mediaId,go.invoiceNo,claim.attemptId));}
 catch{result={status:'uncertain'};}
 await recordInvoiceSendOutcome(db,saleId,claim.attemptId,result.status==='sent'?{...result,recipientId:go.waId}:result);
 return {outcome:result.status} as const;
}
