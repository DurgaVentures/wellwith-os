import {test,after} from 'node:test';import assert from 'node:assert/strict';import {randomUUID,createHash} from 'node:crypto';import {initializeApp} from 'firebase-admin/app';import {getFirestore,FieldValue,Timestamp} from 'firebase-admin/firestore';import {recordInPersonInvoicePermission} from '../lib/whatsapp/invoiceInPersonPermission.js';import {enqueueOriginalInvoice} from '../lib/whatsapp/invoiceOutboxRuntime.js';import {createGraphInvoiceProvider,deliverQueuedInvoice} from '../lib/whatsapp/invoiceProvider.js';import {WHATSAPP_BUSINESS_ACCOUNT_ID} from '../lib/whatsapp/templateSync.js';import {storeMessageStatus} from '../lib/whatsapp/webhook.js';import {company,fixture} from './whatsappInvoicePrint.fixture.mjs';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18511');
const db=getFirestore(initializeApp({projectId:'demo-wa-invoice-provider'}));after(()=>db.terminate());
const phone='123456789012345',account=WHATSAPP_BUSINESS_ACCOUNT_ID,templateId='123456789012347',body='Your WELLWITH invoice {{1}} is attached.',stamp=FieldValue.serverTimestamp;
const entry={id:templateId,name:'invoice_pdf',language:'en',status:'APPROVED',category:'UTILITY',parameter_format:'POSITIONAL',components:[{type:'HEADER',format:'DOCUMENT'},{type:'BODY',text:body}]};
async function prepare(number){const saleId='sale-'+number,customerId='customer-'+number,mobile=String(9000023000+number);
 await db.doc('customers/'+customerId).set({status:'active',name:'Fixture customer',mobile,mobileNormalized:mobile});
 await db.doc('sales/'+saleId).set({...fixture('store'),invoiceNo:'INV-2026-27/'+String(number).padStart(6,'0'),invoiceSequenceId:'store_2026_27',invoiceSequenceNumber:number,transactionChannel:'store',customerId,customerMobile:mobile,createdBy:'cashier',paymentMode:'UPI',paymentStatus:'paid',paidAmount:105.21,balanceDue:0,dueDate:'',subtotal:105.21,createdAt:stamp(),invoiceIssuedAt:stamp()});
 await recordInPersonInvoicePermission(db,'cashier',{saleId,requestId:randomUUID(),priorRevision:0,attested:true});assert.equal((await enqueueOriginalInvoice(db,saleId)).queued,true);return {saleId,mobile};}
const json=(o,status=200)=>new Response(JSON.stringify(o),{status,headers:{'Content-Type':'application/json'}});
function synthetic(s,{stop=false,change=false,timeout=false,paginated=false,pause=false}={}){
 const calls=[];let catalogues=0;
 const fetcher=async(url,opts)=>{
  const u=new URL(url);assert.equal(u.origin,'https://graph.facebook.com');assert.equal(opts.headers.Authorization,'Bearer synthetic-only-token');assert.equal(opts.redirect,'error');
  calls.push([u.pathname,opts.method??'GET']);
  if(u.pathname.endsWith('/message_templates')){
   assert.equal(u.pathname,'/v27.0/'+account+'/message_templates');assert.equal(u.searchParams.get('name'),'invoice_pdf');catalogues++;
   return json({data:[{...entry,status:change&&catalogues===2?'PAUSED':'APPROVED'}],...(paginated?{paging:{next:'https://example.test/no'}}:{})});
  }
  if(u.pathname.endsWith('/media')){
   assert.equal(u.pathname,'/v27.0/'+phone+'/media');const f=opts.body;
   assert.equal(f.get('messaging_product'),'whatsapp');assert.equal(f.get('type'),'application/pdf');const pdf=Buffer.from(await f.get('file').arrayBuffer());assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
   if(stop)await db.doc('whatsappInvoiceStops/'+createHash('sha256').update(phone+':91'+s.mobile).digest('hex')).set({kind:'withdrawal'});
   if(pause)await db.doc('whatsappConversationAutomationControls/'+createHash('sha256').update(phone+':91'+s.mobile).digest('hex')).set({schema:1,mode:'paused',revision:1,changedAt:Timestamp.now(),stoppedAt:null});
   return json({id:'12345'});
  }
  if(u.pathname.endsWith('/messages')){
   assert.equal(u.pathname,'/v27.0/'+phone+'/messages');const p=JSON.parse(opts.body);assert.equal(p.to,'91'+s.mobile);assert.equal(p.type,'template');assert.equal(p.template.components[0].parameters[0].document.id,'12345');assert.equal(p.template.components[1].parameters[0].text.startsWith('INV-'),true);
   if(timeout)throw Error('synthetic provider timeout');return json({messages:[{id:'wamid.synthetic-'+s.saleId}]});
  }
  throw Error('Unexpected fetch');
 };
 return {provider:createGraphInvoiceProvider('synthetic-only-token',phone,fetcher),calls};
}
test('strict fake Graph request path, PDF upload, final permission/template check, timeout never resends',async()=>{
 const enabledAt=Timestamp.fromMillis(Date.now()-20000);
 await Promise.all([db.doc('businessSettings/invoice').set(company),db.doc('users/cashier').set({role:'cashier',status:'active'}),db.doc('whatsappInvoiceConfig/intake').set({enabled:true,version:1,phoneNumberId:phone,accountId:account,enabledAt}),db.doc('whatsappInvoiceConfig/delivery').set({enabled:true,version:1,phoneNumberId:phone,accountId:account,enabledAt,templateId,templateName:'invoice_pdf',templateLanguage:'en',templateBody:body})]);
 const a=await prepare(1),A=synthetic(a);assert.equal((await deliverQueuedInvoice(db,a.saleId,A.provider)).outcome,'sent');assert.equal(A.calls.filter(x=>x[0].endsWith('/messages')).length,1);assert.equal((await deliverQueuedInvoice(db,a.saleId,A.provider)).outcome,'blocked');assert.equal(A.calls.length,4);
 const sentA=(await db.doc('whatsappInvoiceOutbox/'+a.saleId).get()).data();
 const ac=createHash('sha256').update(phone+':91'+a.mobile).digest('hex'),am=createHash('sha256').update(phone+':'+sentA.providerMessageId).digest('hex');const inboxMessage=db.doc('whatsappConversations/'+ac+'/messages/'+am);const inbox=(await inboxMessage.get()).data();assert.ok(inbox.content.text.includes('Invoice PDF attached'));assert.equal(inbox.content.mediaId,undefined);assert.equal(inbox.invoiceOutboxId,a.saleId);
 const statusA={id:sentA.providerMessageId,recipient_id:'91'+a.mobile,status:'delivered',timestamp:String(Math.floor(Date.now()/1000))};await storeMessageStatus(phone,statusA,account);assert.equal((await db.doc('whatsappInvoiceOutbox/'+a.saleId).get()).data().state,'delivered');
 await storeMessageStatus(phone,{...statusA,status:'sent'},account);assert.equal((await db.doc('whatsappInvoiceOutbox/'+a.saleId).get()).data().state,'delivered');assert.equal((await inboxMessage.get()).data().status,'delivered');
 const b=await prepare(2),B=synthetic(b,{stop:true});assert.equal((await deliverQueuedInvoice(db,b.saleId,B.provider)).reason,'permission');assert.equal(B.calls.filter(x=>x[0].endsWith('/messages')).length,0);
 const c=await prepare(3),C=synthetic(c,{change:true});assert.equal((await deliverQueuedInvoice(db,c.saleId,C.provider)).reason,'template');assert.equal(C.calls.filter(x=>x[0].endsWith('/messages')).length,0);
 const d=await prepare(4),D=synthetic(d,{timeout:true});assert.equal((await deliverQueuedInvoice(db,d.saleId,D.provider)).outcome,'uncertain');assert.equal((await deliverQueuedInvoice(db,d.saleId,D.provider)).outcome,'blocked');assert.equal(D.calls.filter(x=>x[0].endsWith('/messages')).length,1);
 const uncertain=(await db.doc('whatsappInvoiceOutbox/'+d.saleId).get()).data();const callback={id:'wamid.synthetic-timeout',recipient_id:'91'+d.mobile,status:'read',timestamp:String(Math.floor(Date.now()/1000)),biz_opaque_callback_data:'ww-invoice:'+uncertain.attemptId};
 await storeMessageStatus(phone,{...callback,recipient_id:'919000000000',timestamp:String(Number(callback.timestamp)-1)},account);assert.equal((await db.doc('whatsappInvoiceOutbox/'+d.saleId).get()).data().state,'uncertain');
 await storeMessageStatus(phone,callback,account);assert.equal((await db.doc('whatsappInvoiceOutbox/'+d.saleId).get()).data().state,'read');
 await storeMessageStatus(phone,{...callback,status:'failed'},account);assert.equal((await db.doc('whatsappInvoiceOutbox/'+d.saleId).get()).data().state,'read');const dc=createHash('sha256').update(phone+':91'+d.mobile).digest('hex'),dm=createHash('sha256').update(phone+':'+callback.id).digest('hex');assert.equal((await db.doc('whatsappConversations/'+dc+'/messages/'+dm).get()).data().status,'read');
 const z=await prepare(6),Z=synthetic(z,{pause:true});assert.equal((await deliverQueuedInvoice(db,z.saleId,Z.provider)).reason,'automation');assert.equal(Z.calls.filter(x=>x[0].endsWith('/messages')).length,0);
 const e=await prepare(5),E=synthetic(e,{paginated:true});assert.equal((await deliverQueuedInvoice(db,e.saleId,E.provider)).reason,'template');assert.equal(E.calls.length,1);
});
