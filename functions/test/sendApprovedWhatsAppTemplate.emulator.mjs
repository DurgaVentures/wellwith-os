import {deploymentBatches} from '../../scripts/deploy-functions-serial.mjs';
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
process.env.WHATSAPP_ACCESS_TOKEN='synthetic-not-real';
process.env.WHATSAPP_PHONE_NUMBER_ID='999000111';
const {sendApprovedWhatsAppTemplate}=await import('../lib/whatsapp/inbox.js');
initializeApp({projectId:'demo-template-send-'+randomUUID().slice(0,8)});
const db=getFirestore();
after(()=>db.terminate());
const role='sender', data={to:'919999999999',name:'synthetic_test',language:'en'};
await db.doc('users/'+role).set({role:'marketing',status:'active'});
await db.doc('users/inactive').set({role:'marketing',status:'inactive'});
await db.doc('users/cashier').set({role:'cashier',status:'active'});
const run=(payload=data,uid=role)=>sendApprovedWhatsAppTemplate.run({data:payload,auth:uid?{uid}:undefined});
const catalog=(overrides={})=>new Response(JSON.stringify({data:[{id:'synthetic-template-id',name:'synthetic_test',language:'en',status:'APPROVED',components:[{type:'HEADER',format:'TEXT',text:'Hello'},{type:'BODY',text:'Your order is ready'},{type:'FOOTER',text:'Wellwith'},{type:'BUTTONS',buttons:[{type:'QUICK_REPLY',text:'OK'}]}],...overrides}]}),{status:200});
const count=async()=> (await db.collectionGroup('messages').get()).size;

test('approved template callable is included in the production function target list',()=>{
 const workflow=fs.readFileSync(new URL('../../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 const raw=workflow.match(/node scripts\/deploy-functions-serial[.]mjs deploy (functions:[^\n]+)/)?.[1].trim();
 assert.equal(deploymentBatches(raw,'full').flat().filter(target=>target==='functions:sendApprovedWhatsAppTemplate').length,1);
});
test('rejects unauthorized or invalid template sends without contacting Meta',async t=>{
 const mock=t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected request');});
 await assert.rejects(run(data,''),{code:'unauthenticated'});
 for(const uid of ['missing','inactive']) await assert.rejects(run(data,uid),{code:'permission-denied'});
 await assert.rejects(run({...data,name:'not a template'}),{code:'invalid-argument'});
 assert.equal(mock.mock.callCount(),0);
 assert.equal(await count(),0);
});
test('mock Meta acceptance records one sent template and returns acceptance receipt',async t=>{
 const fetchMock=t.mock.method(globalThis,'fetch',async(url,init)=>{
   if(init?.method!=='POST'){assert.match(String(url),/message_templates\?/);assert.equal(new URL(url).searchParams.get('name'),'synthetic_test');return catalog();}
   assert.match(String(url),/^https:\/\/graph\.facebook\.com\/v27\.0\/999000111\/messages$/);
   assert.equal(init.method,'POST');assert.deepEqual(JSON.parse(init.body).template,{name:'synthetic_test',language:{code:'en'}});
   return new Response(JSON.stringify({messages:[{id:'synthetic-wamid-1'}]}),{status:200});
 });
 const result=await run();assert.deepEqual(result,{sent:true,wamid:'synthetic-wamid-1',logged:true});
 assert.equal(fetchMock.mock.callCount(),2);assert.equal(await count(),1);
 const snap=await db.collectionGroup('messages').get();const message=snap.docs[0].data();
 assert.equal(message.type,'template');assert.equal(message.status,'sent');assert.equal(message.content.name,'synthetic_test');
 assert.equal(message.content.text,'Hello\nYour order is ready\nWellwith');
 assert.deepEqual(message.content.templateSnapshot,{templateId:'synthetic-template-id',header:'Hello',body:'Your order is ready',footer:'Wellwith',buttonLabels:['OK']});
});
test('mock Meta rejection is definitive and network failure is uncertain, with no retry',async t=>{
 const mock=t.mock.method(globalThis,'fetch',async(url,init)=>init?.method!=='POST'?catalog():new Response(JSON.stringify({error:{message:'Template is not approved'}}),{status:400}));
 await assert.rejects(run(),{code:'failed-precondition',message:'Template is not approved'});
 assert.equal(mock.mock.callCount(),2);mock.mock.restore();
 const network=t.mock.method(globalThis,'fetch',async(url,init)=>{if(init?.method!=='POST')return catalog();throw new Error('synthetic network interruption')});
 await assert.rejects(run(),{code:'unavailable'});assert.equal(network.mock.callCount(),2);
 assert.equal(await count(),1);
});
test('mock Meta accepted but inbox logging failed: report acceptance, never resend',async t=>{
 const mock=t.mock.method(globalThis,'fetch',async(url,init)=>init?.method!=='POST'?catalog():new Response(JSON.stringify({messages:[{id:'synthetic-wamid-2'}]}),{status:200}));
 t.mock.method(db,'runTransaction',async()=>{throw Error('synthetic ledger failure')});
 const result=await run();
 assert.deepEqual([result.sent,result.logged,result.wamid],[true,false,'synthetic-wamid-2']);
 assert.match(result.warning,/Do not resend/);assert.equal(mock.mock.callCount(),2);
});

test('unapproved, dynamic or media templates are rejected before external submission',async t=>{
 for(const overrides of [{status:'PENDING'},{components:[{type:'BODY',text:'Hi {{1}}'}]},{components:[{type:'HEADER',format:'IMAGE'},{type:'BODY',text:'Photo'}]}]){
  const mock=t.mock.method(globalThis,'fetch',async(url,init)=>{assert.notEqual(init?.method,'POST');return catalog(overrides)});
  await assert.rejects(run(),{code:'failed-precondition'});assert.equal(mock.mock.callCount(),1);mock.mock.restore();
 }
 assert.equal(await count(),1);
});

test('manual document attachment uploads exact PDF and binds body variable; no storage or public URL',async t=>{
 const bytes=Buffer.from('%PDF-1.4\nsynthetic document');
 const components=[{type:'HEADER',format:'DOCUMENT'},{type:'BODY',text:'Reference {{1}}'}];
 const mock=t.mock.method(globalThis,'fetch',async(url,init)=>{
  if(init?.method!=='POST')return catalog({components});
  if(String(url).endsWith('/media')){
   assert.equal(init.body.get('type'),'application/pdf');
   assert.deepEqual(Buffer.from(await init.body.get('file').arrayBuffer()),bytes);
   return new Response(JSON.stringify({id:'123456789'}));
  }
  assert.deepEqual(JSON.parse(init.body).template.components,[{type:'header',parameters:[{type:'document',document:{id:'123456789',filename:'fixture.pdf'}}]},{type:'body',parameters:[{type:'text',text:'DEMO-1'}]}]);
  return new Response(JSON.stringify({messages:[{id:'synthetic-wamid-media'}]}));
 });
 const receipt=await run({...data,bodyValues:['DEMO-1'],attachment:{name:'fixture.pdf',mimeType:'application/pdf',base64:bytes.toString('base64')}});
 assert.equal(receipt.sent,true);assert.equal(mock.mock.callCount(),3);
 const stored=(await db.collectionGroup('messages').where('wamid','==','synthetic-wamid-media').get()).docs[0].data();
 assert.equal(stored.content.text,'Reference DEMO-1');assert.equal(stored.content.documentName,'fixture.pdf');assert.equal(stored.content.attachmentType,'document');
 assert.equal(stored.content.base64,undefined);
});
test('missing, mismatched or invalid attachment rejected before upload; invoice template cannot bypass original queue',async t=>{
 const mock=t.mock.method(globalThis,'fetch',async(url,init)=>{assert.notEqual(init?.method,'POST');return catalog({components:[{type:'HEADER',format:'DOCUMENT'},{type:'BODY',text:'Reference {{1}}'}]});});
 const valid={...data,bodyValues:['REF']};
 await assert.rejects(run(valid),{code:'failed-precondition'});
 await assert.rejects(run({...valid,attachment:{name:'bad.pdf',mimeType:'application/pdf',base64:Buffer.from('not-a-pdf').toString('base64')}}),{code:'failed-precondition'});
 await assert.rejects(run({...valid,attachment:{name:'x.png',mimeType:'image/png',base64:'YWJj'}}),{code:'failed-precondition'});
 await assert.rejects(run({...valid,name:'wellwith_invoice_document'}),{code:'failed-precondition'});
 assert.equal(mock.mock.callCount(),3);
});
test('invoice attachment selects only verified customer, queues original once, honors STOP and automatic deduplication',async()=>{
 const {createHash}=await import('node:crypto');
 const {FieldValue,Timestamp}=await import('firebase-admin/firestore');
 const {company,fixture}=await import('./whatsappInvoicePrint.fixture.mjs');
 const {recordInPersonInvoicePermission}=await import('../lib/whatsapp/invoiceInPersonPermission.js');
 const {enqueueOriginalInvoice}=await import('../lib/whatsapp/invoiceOutboxRuntime.js');
 const phone='999000111',n='9000021111',waId='91'+n,account='123456789',templateId='98765',hash=s=>createHash('sha256').update(s).digest('hex'),conversationId=hash(phone+':'+waId),enabledAt=Timestamp.fromMillis(Date.now()-60000);
 await Promise.all([db.doc('businessSettings/invoice').set(company),db.doc('users/sale-staff').set({role:'cashier',status:'active'}),db.doc('customers/invoice-customer').set({name:'Fixture customer',status:'active',mobile:n,mobileNormalized:n}),db.doc('whatsappConversations/'+conversationId).set({phoneNumberId:phone,waId}),db.doc('whatsappInvoiceConfig/intake').set({enabled:true,version:1,phoneNumberId:phone,accountId:account,enabledAt}),db.doc('whatsappInvoiceConfig/delivery').set({enabled:true,version:1,phoneNumberId:phone,accountId:account,enabledAt,templateId,templateName:'wellwith_invoice_document',templateLanguage:'en',templateBody:'Your WELLWITH invoice {{1}} is attached.'})]);
 const stamp=FieldValue.serverTimestamp;
 async function sale(id,num){await db.doc('sales/'+id).set({...fixture('store'),invoiceNo:'INV-2026-27/'+String(num).padStart(6,'0'),invoiceSequenceId:'store_2026_27',invoiceSequenceNumber:num,transactionChannel:'store',customerId:'invoice-customer',customerMobile:n,createdBy:'sale-staff',paymentMode:'UPI',paymentStatus:'paid',paidAmount:105.21,balanceDue:0,dueDate:'',subtotal:105.21,createdAt:stamp(),invoiceIssuedAt:stamp()});}
 await sale('invoice-first',81);
 const input={to:waId,conversationId,templateId,name:'wellwith_invoice_document',language:'en'};
 const list=await run({...input,action:'listInvoiceAttachments'});assert.equal(list.invoices[0].id,'invoice-first');
 const queue={...input,action:'queueInvoiceAttachment',saleId:'invoice-first'};
 let preview=await run({...queue,action:'previewInvoiceAttachment'});assert.equal(preview.eligible,false);assert.equal(preview.reason,'permission');
 assert.equal((await db.collection('whatsappInvoiceOutbox').get()).size,0);
 await assert.rejects(run(queue),{code:'failed-precondition'});
 await assert.rejects(run({...queue,conversationId:'0'.repeat(64)}),{code:'invalid-argument'});
 await assert.rejects(run({...queue,templateId:'other'}),{code:'failed-precondition'});
 await recordInPersonInvoicePermission(db,'sale-staff',{saleId:'invoice-first',requestId:randomUUID(),priorRevision:0,attested:true});
 const [manual,auto]=await Promise.all([run(queue),enqueueOriginalInvoice(db,'invoice-first')]);
 assert.equal(Number(manual.queued)+Number(auto.queued),1);
 assert.equal((await run(queue)).alreadyRecorded,true);
 await sale('invoice-second',82);
 const second=db.doc('sales/invoice-second');
 await second.update({stockFulfilmentStatus:'shortage_pending',dispatchStatus:'packing'});
 assert.equal((await enqueueOriginalInvoice(db,'invoice-second')).reason,'sale-review');
 const next={...queue,saleId:'invoice-second'};
 await assert.rejects(run(next),{code:'failed-precondition'});
 const review=await run({...next,action:'previewInvoiceAttachment'});
 assert.equal(review.eligible,true);assert.equal(review.stockPending,true);assert.match(review.reviewVersion,/^[a-f0-9]{64}$/);
 assert.equal((await db.collection('whatsappInvoiceOutbox').get()).size,1);
 await second.update({dispatchStatus:'packed'});
 await assert.rejects(run({...next,reviewVersion:review.reviewVersion}),{code:'failed-precondition'});
 const fresh=await run({...next,action:'previewInvoiceAttachment'});assert.equal(fresh.eligible,true);assert.notEqual(fresh.reviewVersion,review.reviewVersion);
 await assert.rejects(run({...next,reviewVersion:'0'.repeat(64)}),{code:'failed-precondition'});
 const received=await run({...next,reviewVersion:fresh.reviewVersion});assert.equal(received.queued,true);
 assert.equal((await db.doc('whatsappInvoiceOutbox/invoice-second').get()).data().manualReviewed,true);
 const duplicate=await run({...next,reviewVersion:fresh.reviewVersion});assert.equal(duplicate.alreadyRecorded,true);
 const {claimInvoiceDispatch}=await import('../lib/whatsapp/invoiceDispatchGuard.js');assert.equal((await claimInvoiceDispatch(db,'invoice-second')).ok,true);
 await sale('invoice-edited',83);await db.doc('sales/invoice-edited').update({lastEditHistoryId:'edited'});
 const edited=await run({...queue,saleId:'invoice-edited',action:'previewInvoiceAttachment'});assert.equal(edited.reason,'edited-invoice');
 await sale('invoice-third',84);
 const third={...queue,saleId:'invoice-third'},thirdReview=await run({...third,action:'previewInvoiceAttachment'});assert.equal(thirdReview.eligible,true);
 await db.doc('whatsappInvoiceStops/'+conversationId).set({state:'stopped'});
 assert.equal((await run({...third,action:'previewInvoiceAttachment'})).reason,'stop');
 await assert.rejects(run({...third,reviewVersion:thirdReview.reviewVersion}),{code:'failed-precondition'});
 assert.equal((await db.collection('whatsappInvoiceOutbox').get()).size,2);
});

test('audited chat consent: owner/manager and manager-assigned telecaller only; actual yes, exact identity, STOP, no auto-send at capture',async()=>{
 const {createHash}=await import('node:crypto');
 const {FieldValue,Timestamp}=await import('firebase-admin/firestore');
 const {company,fixture}=await import('./whatsappInvoicePrint.fixture.mjs');
 const {manageWhatsAppInbox}=await import('../lib/whatsapp/inbox.js');
 const {captureInvoiceAfterPermission}=await import('../lib/whatsapp/invoiceAutoQueue.js');
 const {enqueueOriginalInvoice}=await import('../lib/whatsapp/invoiceOutboxRuntime.js');
 const {permissionForInvoiceSale}=await import('../lib/whatsapp/invoicePermissionForSale.js');
 const hash=s=>createHash('sha256').update(s).digest('hex');
 const phone='999000111',n='9000022222',waId='91'+n,account='123456789',templateId='98765',conversationId=hash(phone+':'+waId);
 const enabledAt=Timestamp.fromMillis(Date.now()-60000),stamp=FieldValue.serverTimestamp;
 const customerId='chat-consent-fixture',saleId='chat-consent-first';
 await Promise.all([
  db.doc('businessSettings/invoice').set(company),
  db.doc('users/chat-owner').set({role:'owner',status:'active'}),
  db.doc('users/chat-manager').set({role:'manager',status:'active'}),
  db.doc('users/chat-caller').set({role:'telecaller',status:'active'}),
  db.doc('users/chat-other').set({role:'telecaller',status:'active'}),
  db.doc('customers/'+customerId).set({status:'active',mobile:n,mobileNormalized:n,name:'Synthetic consent customer'}),
  db.doc('whatsappConversations/'+conversationId).set({phoneNumberId:phone,waId}),
  db.doc('whatsappInvoiceConfig/intake').set({enabled:true,version:1,phoneNumberId:phone,accountId:account,enabledAt}),
  db.doc('whatsappInvoiceConfig/delivery').set({enabled:true,version:1,phoneNumberId:phone,accountId:account,enabledAt,templateId,templateName:'wellwith_invoice_document',templateLanguage:'en',templateBody:'Your WELLWITH invoice {{1}} is attached.'})]);
 async function sale(id,num){await db.doc('sales/'+id).set({...fixture('store'),invoiceNo:'INV-2026-27/'+String(num).padStart(6,'0'),invoiceSequenceId:'store_2026_27',invoiceSequenceNumber:num,transactionChannel:'store',customerId,customerMobile:n,createdBy:'sale-staff',paymentMode:'UPI',paymentStatus:'paid',paidAmount:105.21,balanceDue:0,dueDate:'',subtotal:105.21,createdAt:stamp(),invoiceIssuedAt:stamp()});}
 await sale(saleId,91);
 const input={to:waId,conversationId,templateId,name:'wellwith_invoice_document',language:'en',saleId};
 const preview={...input,action:'previewInvoiceAttachment'};
 const record={...input,action:'recordInvoiceChatPermission',priorRevision:0,requestId:randomUUID(),attested:true,method:'phone_call'};
 const assign=(uid,assigneeUid)=>manageWhatsAppInbox.run({auth:{uid},data:{action:'assign',conversationId,assigneeUid}});
 const grant=db.doc('whatsappInvoicePermissions/'+customerId);
 assert.equal((await run(preview,'chat-owner')).permissionCapture.canRecord,true);
 assert.equal((await run(preview,'chat-manager')).permissionCapture.canRecord,true);
 assert.equal((await run(preview,'chat-caller')).permissionCapture.canRecord,false);
 await assert.rejects(run(record,'chat-caller'),{code:'permission-denied'});
 await assert.rejects(run(record,'sender'),{code:'permission-denied'});
 await assert.rejects(run({...record,attested:false},'chat-owner'),{code:'failed-precondition'});
 await assert.rejects(run({...record,method:'guessed'},'chat-owner'),{code:'failed-precondition'});
 await assign('chat-caller','chat-caller');
 assert.equal((await run(preview,'chat-caller')).permissionCapture.canRecord,false);
 await assert.rejects(run(record,'chat-caller'),{code:'permission-denied'});
 await assign('chat-manager','chat-caller');
 assert.equal((await run(preview,'chat-caller')).permissionCapture.canRecord,true);
 assert.equal((await run(preview,'chat-other')).permissionCapture.canRecord,false);
 await assign('chat-caller','chat-caller'); // a self-assignment invalidates the trusted assignment timestamp
 await assert.rejects(run(record,'chat-caller'),{code:'permission-denied'});
 await assign('chat-owner','chat-caller');
 await assert.rejects(run({...record,priorRevision:1},'chat-caller'),{code:'failed-precondition'});
 await assert.rejects(run({...record,saleId:'invoice-first'},'chat-caller'),{code:'failed-precondition'});
 assert.equal((await grant.get()).exists,false);
 const result=await run(record,'chat-caller');assert.equal(result.recorded,true);assert.equal(result.revision,1);
 const replay=await run(record,'chat-caller');assert.equal(replay.replayed,true);
 await assert.rejects(run({...record,method:'in_person'},'chat-caller'),{code:'failed-precondition'});
 const g=(await grant.get()).data();assert.equal(g.source,'staff-chat-attestation');assert.equal(g.actor,'chat-caller');assert.equal(g.actorRole,'telecaller');assert.equal(g.verbalMethod,'phone_call');assert.equal(g.waId,waId);assert.equal(g.assignment.authorizedByUid,'chat-owner');assert.equal(g.expiresAt.toMillis()-g.verifiedAt.toMillis(),90*86400000);
 const receipt=await db.doc('whatsappInvoicePermissionReceipts/'+g.evidenceId).get();
 await captureInvoiceAfterPermission.run({params:{receiptId:receipt.id},data:receipt});
 assert.equal((await db.doc('whatsappInvoiceOutbox/'+saleId).get()).exists,false);
 const ready=await run(preview,'chat-caller');assert.equal(ready.eligible,true);
 const send=await run({...input,action:'queueInvoiceAttachment',reviewVersion:ready.reviewVersion},'chat-caller');assert.equal(send.queued,true);
 assert.equal((await run({...input,action:'queueInvoiceAttachment',reviewVersion:ready.reviewVersion},'chat-caller')).alreadyRecorded,true);
 await sale('chat-consent-future',92);
 assert.equal((await enqueueOriginalInvoice(db,'chat-consent-future')).queued,true);
 await sale('chat-consent-stop',93);await db.doc('whatsappInvoiceStops/'+conversationId).set({state:'stopped'});
 const stopped=await run({...preview,saleId:'chat-consent-stop'},'chat-caller');assert.equal(stopped.reason,'stop');
 await assert.rejects(run({...record,saleId:'chat-consent-stop',requestId:randomUUID(),priorRevision:1},'chat-owner'),{code:'failed-precondition'});
 assert.equal((await db.doc('whatsappInvoiceOutbox/chat-consent-stop').get()).exists,false);
 const stoppedProof=await db.runTransaction(tx=>permissionForInvoiceSale(db,tx,'chat-consent-future',Timestamp.now()));assert.equal(stoppedProof.reason,'stop');
});
test('owner and manager can record real agreement in an unassigned verified conversation without sending',async()=>{
 const {createHash}=await import('node:crypto');
 const {FieldValue,Timestamp}=await import('firebase-admin/firestore');
 const {fixture}=await import('./whatsappInvoicePrint.fixture.mjs');
 const hash=s=>createHash('sha256').update(s).digest('hex'),phone='999000111',stamp=FieldValue.serverTimestamp;
 for(const [actor,suffix] of [['chat-owner','4'],['chat-manager','5']]){
  const n='900002222'+suffix,waId='91'+n,conversationId=hash(phone+':'+waId),customerId='chat-direct-'+suffix,saleId='chat-direct-sale-'+suffix,num=100+Number(suffix);
  await Promise.all([db.doc('customers/'+customerId).set({status:'active',mobile:n,mobileNormalized:n,name:'Synthetic consent customer'}),db.doc('whatsappConversations/'+conversationId).set({phoneNumberId:phone,waId})]);
  await db.doc('sales/'+saleId).set({...fixture('store'),invoiceNo:'INV-2026-27/'+String(num).padStart(6,'0'),invoiceSequenceId:'store_2026_27',invoiceSequenceNumber:num,transactionChannel:'store',customerId,customerMobile:n,createdBy:'sale-staff',paymentMode:'UPI',paymentStatus:'paid',paidAmount:105.21,balanceDue:0,dueDate:'',subtotal:105.21,createdAt:stamp(),invoiceIssuedAt:stamp()});
  const input={to:waId,conversationId,templateId:'98765',name:'wellwith_invoice_document',language:'en',saleId};
  const record={...input,action:'recordInvoiceChatPermission',priorRevision:0,requestId:randomUUID(),attested:true,method:'in_person'};
  assert.equal((await run(record,actor)).recorded,true);
  const grant=(await db.doc('whatsappInvoicePermissions/'+customerId).get()).data();assert.equal(grant.actor,actor);assert.equal(grant.assignment,null);
  assert.equal((await run({...input,action:'previewInvoiceAttachment'},actor)).eligible,true);
  assert.equal((await db.doc('whatsappInvoiceOutbox/'+saleId).get()).exists,false);
 }
});


test('invoice picker lists historical and other-channel bills without extending transport eligibility',async()=>{
 const {createHash}=await import('node:crypto');
 const {Timestamp}=await import('firebase-admin/firestore');
 const {fixture}=await import('./whatsappInvoicePrint.fixture.mjs');
 const phone='999000111',n='9000023333',waId='91'+n,account='123456789',templateId='98765',conversationId=createHash('sha256').update(phone+':'+waId).digest('hex'),customerId='invoice-history-fixture';
 const now=Date.now(),issued=Timestamp.fromMillis(now-1000),old=Timestamp.fromMillis(now-2*86400000),enabledAt=Timestamp.fromMillis(now-60000);
 await Promise.all([
  db.doc('customers/'+customerId).set({name:'Synthetic history',status:'active',mobile:n,mobileNormalized:n}),
  db.doc('whatsappConversations/'+conversationId).set({phoneNumberId:phone,waId}),
  db.doc('whatsappInvoiceConfig/intake').set({enabled:true,version:1,phoneNumberId:phone,accountId:account,enabledAt}),
  db.doc('whatsappInvoiceConfig/delivery').set({enabled:true,version:1,phoneNumberId:phone,accountId:account,enabledAt,templateId,templateName:'wellwith_invoice_document',templateLanguage:'en',templateBody:'Your WELLWITH invoice {{1}} is attached.'})
 ]);
 const refs=[...Array.from({length:205},(_,i)=>({id:'history-old-'+i,date:old,channel:'store',paymentStatus:'paid'})),{id:'history-current',date:issued,channel:'exhibition',paymentStatus:'paid'},{id:'history-unpaid',date:issued,channel:'store',paymentStatus:'unpaid'},{id:'history-online',date:issued,channel:'online',paymentStatus:'paid'},{id:'history-b2b',date:issued,channel:'b2b',paymentStatus:'paid'}];
 await Promise.all(refs.map(x=>db.doc('sales/'+x.id).set({...fixture('store'),customerId,customerMobile:n,invoiceNo:x.id,channel:x.channel,invoiceIssuedAt:x.date,createdAt:x.date,status:'completed',paymentStatus:x.paymentStatus})));
 await db.doc('sales/history-foreign').set({customerId:'other-customer',invoiceNo:'PRIVATE',createdAt:issued});
 const input={to:waId,conversationId,templateId,name:'wellwith_invoice_document',language:'en'};
 const before=(await db.collection('whatsappInvoiceOutbox').get()).size;
 const list=(await run({...input,action:'listInvoiceAttachments'})).invoices;
 assert.equal(list.length,209);assert.equal(list.some(x=>x.id==='history-foreign'),false);
 assert.equal(list.filter(x=>x.state==='available').length,1);
 assert.equal(list.find(x=>x.id==='history-current').state,'available');
 assert.ok(list.slice(4).every(x=>x.state==='history-only'));
 for(const saleId of ['history-old-0','history-unpaid','history-online','history-b2b']){
  const preview=await run({...input,action:'previewInvoiceAttachment',saleId});
  assert.equal(preview.eligible,false);
  await assert.rejects(run({...input,action:'queueInvoiceAttachment',saleId}),{code:'failed-precondition'});
 }
 assert.equal((await db.collection('whatsappInvoiceOutbox').get()).size,before);
});

test('cashier may send an approved existing template, not create a Meta template',async t=>{const {manageWhatsAppTemplates}=await import('../lib/whatsapp/inbox.js');const f=t.mock.method(globalThis,'fetch',async(url,init)=>init?.method!=='POST'?catalog():new Response(JSON.stringify({messages:[{id:'synthetic-cashier-send'}]})));await assert.rejects(manageWhatsAppTemplates.run({data:{action:'create'},auth:{uid:'cashier'}}),{code:'permission-denied'});assert.equal(f.mock.callCount(),0);const r=await run(data,'cashier');assert.equal(r.sent,true);assert.equal(f.mock.callCount(),2);});

test('native payment request name and button fail closed before any send or media upload',async t=>{
 const before=await count(),mock=t.mock.method(globalThis,'fetch',async(url,init)=>{
  assert.notEqual(init?.method,'POST');return catalog({components:[{type:'BODY',text:'Fixture'},{type:'BUTTONS',buttons:[{type:'PAYMENT_REQUEST',text:'Review and Pay'}]}]});
 });
 await assert.rejects(run({...data,name:'wellwith_order_payment_v1'}),{code:'failed-precondition',message:/Payment sending is not enabled/});assert.equal(mock.mock.callCount(),0);
 await assert.rejects(run(),{code:'failed-precondition',message:/Payment sending is not enabled/});assert.equal(mock.mock.callCount(),1);assert.equal(await count(),before);
});
