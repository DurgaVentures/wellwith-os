import {test,after} from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {initializeApp} from 'firebase-admin/app';import {getFirestore} from 'firebase-admin/firestore';import {manageWhatsAppInbox,getWhatsAppInboundMedia} from '../lib/whatsapp/inbox.js';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18511');
const db=getFirestore(initializeApp({projectId:'demo-wa-salesdesk'}));after(()=>db.terminate());
const n='9000087777',waId='91'+n,phoneNumberId='callable-fixture',conversationId=createHash('sha256').update(phoneNumberId+':'+waId).digest('hex');
const primary=db.doc('customers/callable-context'),duplicate=db.doc('customers/callable-duplicate');
const run=(uid,data={action:'getCustomerContext',waId,conversationId})=>manageWhatsAppInbox.run({auth:uid?{uid,token:{}}:undefined,data});
test('registered callable preserves existing role scope and exact ledger on a unique customer; suppresses all ledger on ambiguity',async()=>{
 await Promise.all([
  db.doc('users/context-owner').set({status:'active',role:'owner'}),
  db.doc('users/context-telecaller').set({status:'active',role:'telecaller'}),
  db.doc('users/context-inactive').set({status:'inactive',role:'owner'}),
  db.doc('users/context-cashier').set({status:'active',role:'cashier'}),
  db.doc('whatsappConversations/'+conversationId).set({waId,phoneNumberId}),
  primary.set({mobile:n,mobileNormalized:n,status:'active',name:'Fixture customer'}),
  db.doc('sales/internal-context-fixture').set({customerId:primary.id,status:'completed',balanceDue:33,customerCreditBalance:12}),
  db.doc('customerStoreOrders/internal-context-fixture').set({customerId:primary.id,total:250,invoiceNo:'DEMO',status:'accepted',payment:{status:'captured'}})
 ]);
 for(const uid of [undefined,'context-inactive'])await assert.rejects(run(uid),/Sign in|role cannot/);
 for(const uid of ['context-owner','context-telecaller','context-cashier']) {
  const r=await run(uid);assert.equal(r.identityStatus,'verified');assert.equal(r.customer.id,primary.id);assert.equal(r.orders.length,1);assert.deepEqual(r.ledger,{outstanding:33,customerCredit:12});
 }
 const legacy=await run('context-owner',{action:'getCustomerContext',waId});assert.equal(legacy.customer.id,primary.id);
 await duplicate.set({mobile:'+91 '+n,status:'active',name:'Another customer'});
 const r=await run('context-owner');assert.equal(r.identityStatus,'review');assert.equal(r.customer,null);assert.deepEqual(r.orders,[]);assert.deepEqual(r.ledger,{outstanding:0,customerCredit:0});
 await duplicate.delete();
 const bad=await run('context-owner',{action:'getCustomerContext',waId,conversationId:'f'.repeat(64)});assert.equal(bad.identityStatus,'review');assert.equal(bad.customer,null);
});


test('bound customer history includes every channel, old rows, unlinked requests and exact customer only',async()=>{
 const {Timestamp}=await import('firebase-admin/firestore');
 const n='9000087778',waId='91'+n,conversationId=createHash('sha256').update(phoneNumberId+':'+waId).digest('hex'),customerId='history-customer';
 const date=i=>Timestamp.fromMillis(1700000000000+i*1000);
 await Promise.all([
  db.doc('customers/'+customerId).set({mobile:n,mobileNormalized:n,status:'active',name:'History fixture'}),
  db.doc('whatsappConversations/'+conversationId).set({waId,phoneNumberId}),
  ...Array.from({length:105},(_,i)=>db.doc('sales/history-'+i).set({customerId,channel:['store','online','exhibition','b2b'][i%4],invoiceNo:'H-'+i,total:10,createdAt:date(i),status:'completed',balanceDue:1,...(i===1?{source:'customer_store_order',sourceOrderId:'history-app-linked'}:{})})),
  ...Array.from({length:12},(_,i)=>db.doc('customerStoreOrders/history-app-'+i).set({customerId,total:20,createdAt:date(200+i),status:'new',payment:{status:'created'}})),
  db.doc('customerStoreOrders/history-app-linked').set({customerId,total:10,saleId:'history-1',createdAt:date(1)}),
  db.doc('customerReorderOrders/history-reorder').set({customerId,total:30,createdAt:date(300),status:'pending_review',source:'whatsapp_staff'}),
  db.doc('sales/history-legacy').set({customerId,invoiceNo:'LEGACY',channel:'store',total:5,date:'2020-01-01',status:'completed'}),
  db.doc('sales/history-other').set({customerId:'someone-else',invoiceNo:'PRIVATE',total:999,createdAt:date(400)})
 ]);
 const result=await run('context-owner',{action:'getCustomerContext',waId,conversationId});
 assert.equal(result.history.length,119);
 assert.equal(result.history[0].id,'history-reorder');
 assert.equal(result.history.at(-1).id,'history-legacy');
 assert.equal(result.history.filter(x=>x.kind==='sale').length,106);
 for(const channel of ['store','online','exhibition','b2b','whatsapp'])assert.ok(result.history.some(x=>x.channel===channel));
 assert.equal(result.history.some(x=>['history-other','history-app-linked'].includes(x.id)),false);
 assert.equal(result.ledger.outstanding,105);
 assert.equal((await run('context-owner',{action:'getCustomerContext',waId})).history,undefined);
 const wrong=await run('context-owner',{action:'getCustomerContext',waId,conversationId:'f'.repeat(64)});
 assert.equal(wrong.identityStatus,'review');assert.equal(wrong.history,undefined);
});

test('bounded name-only resolution uses the existing identity and staff policy, never exposes a conflicting name',async()=>{
 const args={action:'resolveCustomerNames',conversations:[{id:conversationId,waId}]};
 for(const uid of [undefined,'context-inactive'])await assert.rejects(run(uid,args),/Sign in|role cannot/);
 for(const uid of ['context-owner','context-telecaller','context-cashier']){
  assert.deepEqual(await run(uid,args),{names:[{id:conversationId,waId,identityStatus:'verified',name:'Fixture customer'}]});
 }
 await duplicate.set({mobile:n,mobileNormalized:n,status:'active',name:'Conflicting name'});
 const conflict=await run('context-owner',args);assert.deepEqual(conflict,{names:[{id:conversationId,waId,identityStatus:'review',name:''}]});
 await duplicate.delete();
 const mismatch=await run('context-owner',{...args,conversations:[{id:conversationId,waId:'919000087776'}]});
 assert.equal(mismatch.names[0].name,'');assert.equal(mismatch.names[0].identityStatus,'review');
 await assert.rejects(run('context-owner',{...args,conversations:Array(13).fill(args.conversations[0])}),/Invalid conversation name lookup/);
});

test('media endpoint denies unauthenticated and inactive profiles before touching provider credentials',async()=>{for(const uid of [undefined,'context-inactive'])await assert.rejects(getWhatsAppInboundMedia.run({auth:uid?{uid,token:{}}:undefined,data:{conversationId,messageId:'f'.repeat(64)}}),/Sign in|role cannot/);});


test('sent PDF lookup binds message, line, recipient, attempt and verified original model; old invoice copy never resends',async()=>{
 const {retrieveSentTemplatePdf}=await import('../lib/whatsapp/sentTemplatePdf.js');
 const {invoicePrintModel}=await import('../lib/whatsapp/invoicePrintModel.js');
 const {fixture,company}=await import('./whatsappInvoicePrint.fixture.mjs');
 const sha=v=>createHash('sha256').update(v).digest('hex');
 const phone='12345678',mobile='9000087779',recipient='91'+mobile,conv=sha(phone+':'+recipient),wamid='wamid.synthetic_sent',msg=sha(phone+':'+wamid),attempt='a'.repeat(64),customerId='sent-pdf-fixture',saleId='sent-pdf-sale';
 const sale={...fixture('store'),customerId,customerMobile:mobile};
 const model=invoicePrintModel(sale,company),pdf=Buffer.from('%PDF-'+ 'synthetic fixture '.repeat(10)),expected=sha(pdf);
 const messageRef=db.doc('whatsappConversations/'+conv+'/messages/'+msg),jobRef=db.doc('whatsappInvoiceOutbox/'+saleId),saleRef=db.doc('sales/'+saleId);
 await Promise.all([
  db.doc('customers/'+customerId).set({mobile,mobileNormalized:mobile,status:'active',name:'Sent PDF fixture'}),
  db.doc('whatsappConversations/'+conv).set({waId:recipient,phoneNumberId:phone}),
  messageRef.set({wamid,direction:'outbound',type:'template',content:{type:'template',name:'wellwith_invoice_document',language:'en',documentName:'Invoice.pdf',text:'[Invoice PDF attached]'},status:'delivered',waId:recipient,phoneNumberId:phone,invoiceOutboxId:saleId}),
  jobRef.set({kind:'original',saleId,customerId,invoiceNo:sale.invoiceNo,attemptId:attempt,providerMessageId:wamid,state:'delivered',templateName:'wellwith_invoice_document',templateLanguage:'en',modelDigest:sha(JSON.stringify(model)),sellerSnapshot:company}),
  db.doc('whatsappInvoiceProviderMessages/'+msg).set({attemptId:attempt}),
  db.doc('whatsappInvoiceSendAttempts/'+attempt).set({attemptId:attempt,saleId,phoneNumberId:phone,recipientHash:sha(recipient)}),
  saleRef.set(sale)
 ]);
 let calls=0;
 const failFetch=async()=>{calls++;throw Error('Unexpected network');};
 const render=async m=>{assert.deepEqual(m,model);return pdf;};
 const old=await retrieveSentTemplatePdf(db,conv,msg,phone,'synthetic-token',failFetch,render);
 assert.equal(old.source,'verified-copy');assert.equal(old.base64,pdf.toString('base64'));assert.equal(calls,0);
 await assert.rejects(retrieveSentTemplatePdf(db,conv,'f'.repeat(64),phone,'synthetic-token',failFetch,render),/No sent PDF/);
 await assert.rejects(retrieveSentTemplatePdf(db,conv,msg,'87654321','synthetic-token',failFetch,render),/No sent PDF/);
 await saleRef.update({customerAddress:'Different address'});await assert.rejects(retrieveSentTemplatePdf(db,conv,msg,phone,'synthetic-token',failFetch,render),/details have changed/);
 await saleRef.set(sale);
 await jobRef.update({pdfMediaId:'123456',pdfSha256:expected});
 let requests=0;
 const provider=async url=>{requests++;if(String(url).startsWith('https://graph.facebook.com/'))return Response.json({id:'123456',url:'https://lookaside.fbsbx.com/test',mime_type:'application/pdf',file_size:pdf.length,sha256:expected});assert.equal(String(url),'https://lookaside.fbsbx.com/test');return new Response(pdf,{headers:{'Content-Type':'application/pdf'}});};
 const original=await retrieveSentTemplatePdf(db,conv,msg,phone,'synthetic-token',provider,render);
 assert.equal(original.source,'original');assert.equal(original.base64,pdf.toString('base64'));assert.equal(requests,2);
 await jobRef.update({pdfSha256:'b'.repeat(64)});await assert.rejects(retrieveSentTemplatePdf(db,conv,msg,phone,'synthetic-token',provider,render),/integrity check failed/);
 const manualWamid='wamid.manual_pdf',manualId=sha(phone+':'+manualWamid),manualRef=db.doc('whatsappConversations/'+conv+'/messages/'+manualId);
 await manualRef.set({wamid:manualWamid,direction:'outbound',type:'template',content:{type:'template',name:'demo',language:'en',documentName:'Manual.pdf',attachmentType:'document'},status:'sent',waId:recipient,phoneNumberId:phone});
 await assert.rejects(retrieveSentTemplatePdf(db,conv,manualId,phone,'synthetic-token',failFetch,render),/not retained/);
 await manualRef.update({'content.mediaId':'123456','content.mediaSha256':expected});
 assert.equal((await retrieveSentTemplatePdf(db,conv,manualId,phone,'synthetic-token',provider,render)).source,'original');
 for(const uid of [undefined,'context-inactive'])await assert.rejects(getWhatsAppInboundMedia.run({auth:uid?{uid,token:{}}:undefined,data:{conversationId:conv,messageId:msg,direction:'outbound'}}),/Sign in|role cannot/);
 assert.equal((await saleRef.get()).data().customerAddress,sale.customerAddress);
});
