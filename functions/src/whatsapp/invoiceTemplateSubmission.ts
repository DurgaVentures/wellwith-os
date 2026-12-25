import PDFDocument from 'pdfkit';
import {FieldValue,type Firestore} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
const META_APP_ID='29570161746008651'; // existing configured public Meta app reference
const graph='https://graph.facebook.com/v27.0/';
export const INVOICE_TEMPLATE={name:'wellwith_invoice_document',language:'en',body:'Your WELLWITH invoice {{1}} is attached.\n\nThank you for shopping with WELLWITH!'} as const;
type CatalogueEntry={id?:unknown;name?:unknown;language?:unknown;status?:unknown;category?:unknown;parameter_format?:unknown;components?:{type?:unknown;format?:unknown;text?:unknown}[]};
type Result={state:'not_submitted'|'pending'|'approved'|'rejected'|'review'|'unconfirmed'|'upload_failed';name:string;language:string};
const result=(state:Result['state']):Result=>({state,name:INVOICE_TEMPLATE.name,language:INVOICE_TEMPLATE.language});
const owner=(p:any)=>p?.status==='active'&&['owner','super_admin'].includes(p.role);
// This sample contains no real customer, transaction, account, or payment information.
export async function syntheticInvoiceTemplatePdf():Promise<Buffer>{
 const pdf=new PDFDocument({size:'A4',margin:48,info:{Title:'WELLWITH synthetic invoice template example',CreationDate:new Date('2026-01-01T00:00:00Z'),ModDate:new Date('2026-01-01T00:00:00Z')}});
 const chunks:Buffer[]=[];const done=new Promise<Buffer>((resolve,reject)=>{pdf.on('data',chunk=>chunks.push(Buffer.from(chunk)));pdf.on('error',reject);pdf.on('end',()=>resolve(Buffer.concat(chunks)));});
 pdf.fontSize(24).text('WELLWITH - Invoice example');pdf.moveDown().fontSize(12).text('SAMPLE ONLY - NOT A TAX INVOICE OR PAYMENT REQUEST');pdf.moveDown().text('Invoice: INV-SAMPLE-001').text('Customer: Example Customer').text('Item: Example product | Quantity: 1').text('Illustrative amount: INR 100.00');
 pdf.moveDown().text('This fictional document is provided solely for Meta template review.');pdf.end();return done;
}
export function createInvoiceTemplateSubmissionProvider(token:string,fetcher:typeof fetch=fetch){
 if(!token)throw new HttpsError('failed-precondition','WhatsApp connection unavailable.');
 const options={redirect:'error' as const,signal:AbortSignal.timeout(25000),headers:{Authorization:'Bearer '+token}};
 return {
  async catalogue():Promise<CatalogueEntry[]>{
   const q=new URL(graph+WHATSAPP_BUSINESS_ACCOUNT_ID+'/message_templates');
   q.searchParams.set('name',INVOICE_TEMPLATE.name);q.searchParams.set('fields','id,name,language,status,category,components,parameter_format');q.searchParams.set('limit','100');
   const r=await fetcher(q,options);if(!r.ok)throw new HttpsError('failed-precondition','Meta template catalogue unavailable.');
   const v=await r.json() as {data?:unknown;paging?:{next?:unknown}};
   if(!Array.isArray(v.data)||v.paging?.next)throw new HttpsError('failed-precondition','Meta template catalogue incomplete.');
   return v.data;
  },
  async upload(){
   const pdf=await syntheticInvoiceTemplatePdf(),q=new URL(graph+META_APP_ID+'/uploads');
   q.searchParams.set('file_name','wellwith_invoice_example.pdf');q.searchParams.set('file_length',String(pdf.length));q.searchParams.set('file_type','application/pdf');
   const s=await fetcher(q,{...options,method:'POST'});if(!s.ok)throw Error('Sample upload session unavailable.');
   const {id}=await s.json() as {id?:unknown};
   // Meta returns upload:<opaque session> (possibly followed by an opaque signature query).
   // The response is not a URL. Only allow a single upload path at our fixed Graph origin.
   if(typeof id!=='string'||!/^upload:[a-zA-Z0-9_+=:.-]+(?:\?sig=[a-zA-Z0-9_+=:.-]+)?$/.test(id)||id.length>2048)throw Error('Sample upload session invalid.');
   const url=new URL(graph+id);if(url.origin!=='https://graph.facebook.com'||!url.pathname.startsWith('/v27.0/upload:'))throw Error('Invalid upload target.');
   const u=await fetcher(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),headers:{Authorization:'OAuth '+token,file_offset:'0','Content-Type':'application/octet-stream'},body:new Uint8Array(pdf)});
   if(!u.ok)throw Error('Sample upload failed.');
   const {h}=await u.json() as {h?:unknown};if(typeof h!=='string'||!h||h.length>4096||/[\s\x00-\x1f]/.test(h))throw Error('Sample handle not confirmed.');
   return h;
  },
  async submit(handle:string){
   const body={name:INVOICE_TEMPLATE.name,language:INVOICE_TEMPLATE.language,category:'UTILITY',parameter_format:'POSITIONAL',components:[{type:'HEADER',format:'DOCUMENT',example:{header_handle:[handle]}},{type:'BODY',text:INVOICE_TEMPLATE.body,example:{body_text:[['INV-SAMPLE-001']]}}]};
   const r=await fetcher(graph+WHATSAPP_BUSINESS_ACCOUNT_ID+'/message_templates',{...options,method:'POST',headers:{...options.headers,'Content-Type':'application/json'},body:JSON.stringify(body)});
   if(!r.ok)return false;
   const v=await r.json() as {id?:unknown};return typeof v.id==='string'&&/^\d{1,64}$/.test(v.id);
  }
 };
}
type Provider=ReturnType<typeof createInvoiceTemplateSubmissionProvider>;
function observed(entries:CatalogueEntry[]):Result|null{
 const found=entries.filter(x=>x?.name===INVOICE_TEMPLATE.name&&x.language===INVOICE_TEMPLATE.language);
 if(!found.length)return null;
 const t=found[0];
 if(found.length!==1||t.category!=='UTILITY'||(t.parameter_format!==undefined&&t.parameter_format!=='POSITIONAL')||!Array.isArray(t.components)||t.components.length!==2||!t.components.some(c=>c.type==='HEADER'&&c.format==='DOCUMENT'&&!c.text)||!t.components.some(c=>c.type==='BODY'&&c.text===INVOICE_TEMPLATE.body))return result('review');
 return result(t.status==='APPROVED'?'approved':t.status==='PENDING'?'pending':t.status==='REJECTED'?'rejected':'review');
}
export async function invoiceTemplateSubmission(db:Firestore,uid:string,submit:boolean,provider:Provider):Promise<Result>{
 const staff=db.doc('users/'+uid),state=db.doc('whatsappInvoiceConfig/invoiceTemplateSubmission');
 if(!owner((await staff.get()).data()))throw new HttpsError('permission-denied','Only active Owner or Super Admin can prepare the invoice template.');
 const existing=observed(await provider.catalogue());if(existing)return existing;
 if(!submit){const last=(await state.get()).data();return result(last?.state==='upload_failed'?'upload_failed':last?'unconfirmed':'not_submitted');}
 const claimed=await db.runTransaction(async tx=>{
  const [p,last]=await Promise.all([tx.get(staff),tx.get(state)]);
  if(!owner(p.data()))throw new HttpsError('permission-denied','Only active Owner or Super Admin can prepare the invoice template.');
  if(last.exists&&last.data()?.state!=='upload_failed')return false;
  tx.set(state,{state:'preparing',name:INVOICE_TEMPLATE.name,language:INVOICE_TEMPLATE.language,actorUid:uid,updatedAt:FieldValue.serverTimestamp()});return true;
 });
 if(!claimed)return result('unconfirmed');
 let handle:string;
 try{handle=await provider.upload();}catch{await state.update({state:'upload_failed',updatedAt:FieldValue.serverTimestamp()});return result('upload_failed');}
 // Recheck the role and exact catalogue before any submission; no duplicate POST
 // after an ambiguous provider response, even if the browser reloads.
 let current:Result|null;
 try{current=observed(await provider.catalogue());}catch{await state.update({state:'upload_failed',updatedAt:FieldValue.serverTimestamp()});return result('upload_failed');}
 if(current){await state.update({state:'observed',updatedAt:FieldValue.serverTimestamp()});return current;}
 await db.runTransaction(async tx=>{
  const [p,last]=await Promise.all([tx.get(staff),tx.get(state)]);
  if(!owner(p.data())||last.data()?.state!=='preparing'||last.data()?.actorUid!==uid)throw new HttpsError('permission-denied','Invoice template submission authorization changed.');
  tx.update(state,{state:'submitting',updatedAt:FieldValue.serverTimestamp()});
 });
 try{await provider.submit(handle);}catch{/* no automatic retry after attempted POST */}
 try{const after=observed(await provider.catalogue());if(after){await state.update({state:'observed',updatedAt:FieldValue.serverTimestamp()});return after;}}catch{/* preserve the lock */}
 await state.update({state:'unconfirmed',updatedAt:FieldValue.serverTimestamp()});return result('unconfirmed');
}
