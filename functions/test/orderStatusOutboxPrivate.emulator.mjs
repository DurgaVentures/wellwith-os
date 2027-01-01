import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {createHash} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {manageOrderServiceActivation} from '../lib/whatsapp/orderServiceActivation.js';
import {dispatchFutureOrderService} from '../lib/whatsapp/orderServiceDelivery.js';
import {postReviewedOrderServiceDelivery} from '../lib/whatsapp/orderServiceDeliveryProvider.js';
import {reviewPrivateOrderStage,preparePrivateOrderStage} from '../lib/whatsapp/orderStatusOutboxPrivate.js';
import {ORDER_ONLY_PERMISSION_TEXT,challengeHash} from '../lib/whatsapp/orderEnrollmentChallengePlan.js';
import {STORE_COMMUNICATION_VERSION,preferenceMobileHash} from '../lib/customerStore/communicationPreferenceModel.js';
import {orderLifecycleComponentDigest} from '../lib/whatsapp/orderStageCatalogue.js';
import {ORDER_SERVICE_TEMPLATE_SPECS} from '../lib/whatsapp/orderStageCatalogue.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from '../lib/whatsapp/templateSync.js';
if(!/^(127\.0\.0\.1|localhost):[0-9]+$/.test(process.env.FIRESTORE_EMULATOR_HOST??''))throw Error('Loopback emulator only');
const app=initializeApp({projectId:'demo-wa-order-service'}),db=getFirestore(app);
after(async()=>{await db.terminate();await deleteApp(app)});
const hash=x=>createHash('sha256').update(x).digest('hex'),now=Date.parse('2026-12-29T12:00:00Z'),paidAt=now-2000,grantAt=now-3000,phone='12345',account=WHATSAPP_BUSINESS_ACCOUNT_ID,number='9000009876',recipient='91'+number,customerId='synthetic-service-customer',orderId='synthetic-service-order',conversationId=hash(phone+':'+recipient),messageId=hash(phone+':wamid.synthetic-consent'),code='a'.repeat(22),codeHash=challengeHash(code),consentId=hash(JSON.stringify(['wa-order-service-consent-v1',account,phone,customerId,2,messageId,codeHash])),scope={nowMs:now,accountId:account,phoneNumberId:phone},base={orderId,customerId,customerMobile:number,source:'customer_store',total:749,currency:'INR',status:'paid_pending_stock_check',items:[{productId:'synthetic-pulp',name:'Synthetic Pulp',quantity:1}],payment:{provider:'razorpay',orderId:'order_synthetic1',paymentId:'pay_synthetic1',status:'captured',verifiedAt:Timestamp.fromMillis(paidAt)},paidAt:Timestamp.fromMillis(paidAt)},configRef=db.doc('whatsappOrderServiceRuntime/config'),orderRef=db.doc('customerStoreOrders/'+orderId),grantRef=db.doc('whatsappOrderServiceEnrollments/'+customerId),epochRef=db.doc('whatsappOrderIdentityEpochs/'+customerId),receiptRef=db.doc('whatsappOrderServiceConsentEvidence/'+consentId);
const stages=['confirmation','packing','packed','dispatched','delivered'];
const templates=ORDER_SERVICE_TEMPLATE_SPECS.map((spec,i)=>({stage:stages[i],name:spec.name,templateId:String(12345+i),language:'en',category:'UTILITY',status:'APPROVED',componentDigest:orderLifecycleComponentDigest(String(12345+i),spec.name,'en','UTILITY',spec.body),reviewedDigest:orderLifecycleComponentDigest(String(12345+i),spec.name,'en','UTILITY',spec.body),bodySlots:spec.examples.length,exactBody:spec.body,bodyOnlyPositional:true,source:'verified_meta_catalogue',accountId:account,phoneNumberId:phone,mappingVersion:1,verifiedAtMs:now-100}));
const cfg={schema:1,enabled:true,stopIntakeReviewed:true,version:1,enabledAtMs:now-4000,accountId:account,phoneNumberId:phone,stages:Object.fromEntries(templates.map(t=>[t.stage,t]))};
const grant={schema:1,scope:'whatsapp_order_service',state:'granted',customerId,recipientHash:hash(recipient),accountId:account,phoneNumberId:phone,revision:1,epoch:2,consentEvidenceDigest:consentId,grantedAtMs:grantAt};
const proof={source:'signed_whatsapp_exact_text',scope:grant.scope,wording:ORDER_ONLY_PERMISSION_TEXT,customerId,recipientHash:grant.recipientHash,epoch:grant.epoch,accountId:account,phoneNumberId:phone,grantedAtMs:grantAt,messageId,challengeHash:codeHash};
const pref={customerId,actorUid:'customer_'+customerId,source:'customer-store-in-app',version:STORE_COMMUNICATION_VERSION,revision:1,mobileHash:preferenceMobileHash(number),choices:{appOrder:false,appOffers:false,whatsappService:true,whatsappOffers:false}};
const eventFor=(from,to)=>({orderId,before:from==='payment_pending'?{...base,status:from,payment:{provider:'razorpay',orderId:base.payment.orderId,status:'created'}}:{...base,status:from},after:{...base,status:to},eventAtMs:now-1000});
const read=(event=eventFor('payment_pending','paid_pending_stock_check'))=>db.runTransaction(tx=>reviewPrivateOrderStage(db,tx,event,scope));
async function seed(){
 const batch=db.batch();
 const rows=[[configRef,cfg],[orderRef,base],[grantRef,grant],[epochRef,{schema:1,customerId,status:'active',epoch:2}],[receiptRef,proof],[db.doc('customers/'+customerId),{status:'active',mobile:number,mobileNormalized:number}],[db.doc('customerStoreCredentials/'+customerId),{customerId,mobile:number,enabled:true,mustChangePin:false}],[db.doc('customerStoreCommunicationPreferences/'+customerId),pref],[db.doc('whatsappConversations/'+conversationId+'/messages/'+messageId),{direction:'inbound',type:'text',phoneNumberId:phone,waId:recipient,wamid:'wamid.synthetic-consent',messageAt:Timestamp.fromMillis(grantAt),content:{text:ORDER_ONLY_PERMISSION_TEXT+' Code: '+code},orderServiceConsentEvidenceId:consentId}]];
 for(const t of templates)rows.push([db.doc('whatsappOrderServiceTemplateProof/'+t.stage),t]);
 for(const [r,v] of rows)batch.set(r,v);
 await batch.commit();
}
test('exact current signed consent / stage proof rehearsal; actual OFF path opens no transaction',async()=>{
 await seed();const event=eventFor('payment_pending','paid_pending_stock_check');
 const x=await read(event);assert.equal(x.eligible,true);assert.equal(x.record.stage,'confirmation');assert.deepEqual(x.values,[orderId,'749.00','Synthetic Pulp × 1']);
 assert.deepEqual(await preparePrivateOrderStage({runTransaction(){throw Error('OFF must not open storage')}},event,scope),{queued:false,reason:'release_disabled'});
 assert.equal((await db.collection('whatsappOrderServiceOutbox').get()).size,0);
});
test('consent missing/revoked/late, STOP, duplicate identity, stale template or no exact marker held',async()=>{
 for(const [ref,update] of [[grantRef,{grantedAtMs:paidAt}],[epochRef,{epoch:3,status:'revoked'}],[receiptRef,{wording:'Other consent'}],[configRef,{enabledAtMs:paidAt}],[db.doc('whatsappOrderServiceTemplateProof/confirmation'),{verifiedAtMs:now-999999}]]){
  await seed();await ref.update(update);assert.equal((await read()).eligible,false);
 }
 await seed();const stop=db.doc('whatsappOrderServiceStops/'+conversationId);await stop.set({stopped:true});assert.equal((await read()).eligible,false);await stop.delete();
 const duplicate=db.doc('customers/synthetic-other');await duplicate.set({mobile:'8000009999',alternateMobile:number});assert.equal((await read()).eligible,false);await duplicate.delete();
 await db.doc('whatsappConversations/'+conversationId+'/messages/'+messageId).update({orderServiceConsentEvidenceId:'different'});assert.equal((await read()).eligible,false);
});
test('real stage links, dispatch values, no inferred stage / obsolete event, CTWA receipt required',async()=>{
 await seed();const saleRef=db.doc('sales/online_'+orderId),dispatchRef=db.doc('dispatchOrders/online_'+orderId);
 await saleRef.set({source:'customer_store_order',sourceOrderId:orderId,customerId});
 for(const [from,to] of [['accepted','ready_to_pack'],['ready_to_pack','packed'],['packed','dispatched'],['dispatched','delivered']]){
  const event=eventFor(from,to),courier='India Post',trackingNumber='AB123456789IN';
  event.after={...event.after,saleId:saleRef.id,courier,trackingNumber};
  await orderRef.set(event.after);await dispatchRef.set({saleId:saleRef.id,status:to,courier,trackingNumber});
  assert.equal((await read(event)).eligible,true);
 }
 const obsolete=eventFor('ready_to_pack','packed');assert.equal((await read(obsolete)).eligible,false);
 await seed();const event=eventFor('payment_pending','paid_pending_stock_check');event.before.source=event.after.source='whatsapp_razorpay_link';await orderRef.set({...event.after,whatsappPaymentLink:{reference:'wwl_synthetic',captureReceiptId:'synthetic_captured'}});assert.equal((await read(event)).reason,'link_capture_unverified');
 await db.doc('whatsappPaymentLinkCaptureReceipts/synthetic_captured').set({source:'verified_razorpay_payment_link',outcome:'capture_applied',reference:'wwl_synthetic',orderId,paymentId:base.payment.paymentId,gatewayOrderId:base.payment.orderId,verifiedTotalPaise:74900});assert.equal((await read(event)).eligible,true);
 assert.equal((await db.collection('whatsappOrderServiceOutbox').get()).size,0);
});

test('private proposed config, consent proof, grant and outbox denied to unauthenticated REST clients',async()=>{
 const host=process.env.FIRESTORE_EMULATOR_HOST,base='http://'+host+'/v1/projects/demo-wa-order-service/databases/(default)/documents/';
 for(const path of ['whatsappOrderServiceRuntime/config','whatsappOrderServiceEnrollments/'+customerId,'whatsappOrderServiceConsentEvidence/'+consentId,'whatsappOrderServiceTemplateProof/confirmation','whatsappOrderServiceOutbox/not-existing']){
  const response=await fetch(base+path);assert.equal(response.status,403,path);
 }
 const response=await fetch(base+'whatsappOrderServiceOutbox/unauthorized',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({fields:{state:{stringValue:'sent'}}})});assert.equal(response.status,403);
 assert.equal((await db.doc('whatsappOrderServiceOutbox/unauthorized').get()).exists,false);
});

test('default OFF, explicit current owner activation and exact future transition only; fresh provider and single reserved POST, pause prevents sends',async()=>{
 await seed();
 const act=db.doc('whatsappOrderServiceRuntime/activation'),intake=db.doc('whatsappOrderServiceRuntime/enrollment'),actor='synthetic-order-owner';
 await db.doc('users/'+actor).set({role:'owner',status:'active'});
 await configRef.set({...cfg,enabled:false});await act.delete();await intake.delete();
 const live={rows:templates.map(t=>({stage:t.stage,name:t.name,templateId:t.templateId,language:t.language,componentDigest:t.componentDigest,state:'matched'})),contactMobile:'919000001234'};
 let reads=0,posts=0;
 const provider={read:async()=>{reads++;return live;},post:async(x,guard)=>postReviewedOrderServiceDelivery('fixture-token',x,guard,async(url,options)=>{posts++;assert.equal(String(url),'https://graph.facebook.com/v27.0/'+phone+'/messages');assert.equal(options.redirect,'error');const body=JSON.parse(options.body);assert.equal(body.to,recipient);assert.equal(body.template.name,templates[stages.indexOf(x.stage)].name);return Response.json({contacts:[{wa_id:recipient}],messages:[{id:'wamid.synthetic-stage'}]});})};
 const event=eventFor('payment_pending','paid_pending_stock_check'),dispatch=e=>dispatchFutureOrderService(db,e,scope,provider,()=>now);
 const {declaredOrderContact}=await import('../lib/customerStore/orderContactSnapshot.js');
 for(const whatsappMobile of ['', '9000001234']){
  const c=declaredOrderContact({schema:1,callingMobile:'9000002222',whatsappMobile,accepted:true},customerId,'customer_'+customerId,paidAt-1000);
  const declared={...event,before:{...event.before,orderContact:c},after:{...event.after,orderContact:c}};
  assert.equal((await dispatch(declared)).reason,whatsappMobile?'off':'no_current_transition');assert.equal(reads,0);assert.equal(posts,0);
 }

 assert.equal((await dispatch(event)).reason,'off');assert.equal(reads,0);assert.equal(posts,0);
 const call=(data,role='owner',owner=actor)=>manageOrderServiceActivation(db,owner,role,data,scope,async()=>live,()=>now-4000);
 await assert.rejects(()=>call({action:'status'},'cashier'));
 const review=await call({action:'review'});assert.equal(review.automationEnabled,false);assert.equal((await act.get()).exists,false);
 const enable={action:'enable',confirmed:true,expectedVersion:review.version,expectedGeneration:review.generation,reviewToken:review.reviewToken,reviewedAtMs:review.reviewedAtMs};
 const enabled=await call(enable);assert.equal(enabled.automationEnabled,true);assert.equal((await call(enable)).replayed,true);assert.equal((await intake.get()).get('intakeEnabled'),true);
 // Fresh provider projection, not a five-minute-old saved mapping timestamp.
 const stale=now-900000;
 await configRef.update({'stages.confirmation.verifiedAtMs':stale});await db.doc('whatsappOrderServiceTemplateProof/confirmation').update({verifiedAtMs:stale});
 const oldEvent={...event,eventAtMs:now-5000};assert.equal((await dispatch(oldEvent)).reason,'off');
 const outcomes=await Promise.all([dispatch(event),dispatch(event)]);assert.equal(outcomes.filter(r=>r.state==='accepted').length,1);assert.equal(posts,1);assert.equal((await dispatch(event)).reason,'duplicate');assert.equal(posts,1);
 const receipt=(await db.collection('whatsappOrderServiceOutbox').get()).docs[0];assert.equal(receipt.get('state'),'accepted');assert.equal(receipt.get('wamid'),'wamid.synthetic-stage');assert.equal(receipt.get('recipientHash'),hash(recipient));assert.equal(receipt.get('recipient'),undefined);
 const paused=await call({action:'pause',confirmed:true,expectedGeneration:enabled.generation});assert.equal(paused.automationEnabled,false);assert.equal((await intake.get()).get('intakeEnabled'),true);
 const reread=reads;const later=eventFor('accepted','ready_to_pack');assert.equal((await dispatch(later)).reason,'off');assert.equal(reads,reread);assert.equal(posts,1);
});
test('a withdrawal after reservation and unknown provider response never produce automatic replay',async()=>{
 await seed();const act=db.doc('whatsappOrderServiceRuntime/activation'),generation=3;
 const actor='synthetic-order-owner';await db.doc('users/'+actor).set({role:'owner',status:'active'});await configRef.update({enabledBy:actor});await act.set({schema:1,enabled:true,generation,mappingVersion:1,enabledAtMs:cfg.enabledAtMs,accountId:account,phoneNumberId:phone,contactMobile:'919000001234',enabledBy:actor});
 const event=eventFor('ready_to_pack','packed'),saleId='online_'+orderId;event.after={...event.after,saleId};
 await db.doc('sales/'+saleId).set({source:'customer_store_order',sourceOrderId:orderId,customerId});await db.doc('dispatchOrders/'+saleId).set({saleId,status:'packed'});await orderRef.set(event.after);
 const live={rows:templates.map(t=>({stage:t.stage,name:t.name,templateId:t.templateId,language:t.language,componentDigest:t.componentDigest,state:'matched'})),contactMobile:'919000001234'};
 let postCount=0;const stop=db.doc('whatsappOrderServiceStops/'+conversationId);
 const provider={read:async()=>live,post:async(x,guard)=>{await stop.set({stopped:true});return postReviewedOrderServiceDelivery('fixture-token',x,guard,async()=>{postCount++;throw Error('unexpected POST');});}};
 const dispatch=()=>dispatchFutureOrderService(db,event,scope,provider,()=>now);
 assert.equal((await dispatch()).state,'held');assert.equal(postCount,0);await stop.delete();assert.equal((await dispatch()).reason,'duplicate');
 const later=eventFor('packed','dispatched');later.after={...later.after,saleId,courier:'India Post',trackingNumber:'AB123456789IN'};await orderRef.set(later.after);await db.doc('dispatchOrders/'+saleId).set({saleId,status:'dispatched',courier:'India Post',trackingNumber:'AB123456789IN'});
 const unknownProvider={read:async()=>live,post:async(x,guard)=>postReviewedOrderServiceDelivery('fixture-token',x,guard,async()=>{postCount++;throw Error('timeout');})};
 const run=()=>dispatchFutureOrderService(db,later,scope,unknownProvider,()=>now);assert.equal((await run()).state,'unknown');assert.equal(postCount,1);assert.equal((await run()).reason,'duplicate');assert.equal(postCount,1);
});

test('per-conversation Pause after stage reservation blocks provider POST; resume does not replay',async()=>{
 await seed();const actor='synthetic-order-owner',act=db.doc('whatsappOrderServiceRuntime/activation');
 await db.doc('users/'+actor).set({role:'owner',status:'active'});await configRef.update({enabledBy:actor});await act.set({schema:1,enabled:true,generation:7,mappingVersion:1,enabledAtMs:cfg.enabledAtMs,accountId:account,phoneNumberId:phone,contactMobile:'919000001234',enabledBy:actor});
 const event=eventFor('accepted','ready_to_pack'),saleId='online_'+orderId;event.after={...event.after,saleId};
 await db.doc('sales/'+saleId).set({source:'customer_store_order',sourceOrderId:orderId,customerId});await db.doc('dispatchOrders/'+saleId).set({saleId,status:'ready_to_pack'});await orderRef.set(event.after);
 const live={rows:templates.map(t=>({stage:t.stage,name:t.name,templateId:t.templateId,language:t.language,componentDigest:t.componentDigest,state:'matched'})),contactMobile:'919000001234'};
 const control=db.doc('whatsappConversationAutomationControls/'+conversationId);let posts=0;
 const provider={read:async()=>live,post:async(x,guard)=>{await control.set({schema:1,mode:'paused',revision:1,changedAt:Timestamp.now(),stoppedAt:null});return postReviewedOrderServiceDelivery('fixture-token',x,guard,async()=>{posts++;throw Error('unexpected POST');});}};
 const dispatch=()=>dispatchFutureOrderService(db,event,scope,provider,()=>now);
 assert.equal((await dispatch()).state,'held');assert.equal(posts,0);
 await control.set({schema:1,mode:'running',revision:2,changedAt:Timestamp.now(),stoppedAt:null});
 assert.notEqual((await dispatch()).state,'accepted');assert.equal(posts,0);
});

test('Canvas order-status graph claims the existing stage receipt once with mock provider and exact binding',async()=>{
 const {randomUUID}=await import('node:crypto');const {manageAutomationWorkflowDraft}=await import('../lib/whatsapp/automationWorkflowDrafts.js');const {manageBusinessWorkflowRoute}=await import('../lib/whatsapp/businessAutomationRoute.js');const {businessStageRecipe,BUSINESS_RUNTIME_CAPABILITY}=await import('../lib/whatsapp/businessAutomationGraph.js');
 await seed();await db.doc('whatsappConversationAutomationControls/'+conversationId).delete();const actor='synthetic-order-owner',workflowId=randomUUID(),bindingScope={accountId:account,phoneNumberId:phone};await db.doc('users/'+actor).set({role:'owner',status:'active'});await configRef.update({enabledBy:actor});await db.doc('whatsappOrderServiceRuntime/activation').set({schema:1,enabled:true,generation:9,mappingVersion:1,enabledAtMs:cfg.enabledAtMs,accountId:account,phoneNumberId:phone,contactMobile:'919000001234',enabledBy:actor});
 const graph=businessStageRecipe(),call=data=>manageAutomationWorkflowDraft(db,actor,'owner',bindingScope,data);await call({action:'save',workflowId,requestId:randomUUID(),expectedRevision:0,graph});const r=await call({action:'reviewPublication',workflowId,expectedRevision:1});assert.deepEqual(r.issues,[]);const published=await call({action:'publish',workflowId,requestId:randomUUID(),expectedRevision:1,expectedDigest:r.digest,expectedPublicationVersion:0,expectedCapability:BUSINESS_RUNTIME_CAPABILITY,confirmed:true});
 await db.doc('automationBusinessRouteRelease/order_service').set({schema:1,kind:'order_service',scope:bindingScope,scopeKey:hash(JSON.stringify(['automation-authoring-v1',account,phone])),adapterRevision:'business_canvas_adapter_v1',verified:true,verifiedExports:['notifyWhatsAppOrderService']});
 await db.doc('automationBusinessRouteRelease/order_service_stage_v2').set({schema:1,kind:'order_service',scope:bindingScope,scopeKey:hash(JSON.stringify(['automation-authoring-v1',account,phone])),adapterRevision:'business_canvas_stage_adapter_v2',verified:true,verifiedExports:['manageAutomationWorkflowDrafts','manageWhatsAppOrderServiceActivation','manageWhatsAppOrderServiceMapping','notifyWhatsAppOrderService']});
 await manageBusinessWorkflowRoute(db,actor,'owner',bindingScope,{action:'activateBusinessWorkflow',workflowId,kind:'order_service',expectedGeneration:0,expectedVersion:published.publicationVersion,expectedDigest:r.digest,confirmed:true},()=>now-2000);
 const event=eventFor('dispatched','delivered'),saleId='online_'+orderId;event.after={...event.after,saleId,courier:'India Post',trackingNumber:'AB123456789IN'};await db.doc('sales/'+saleId).set({source:'customer_store_order',sourceOrderId:orderId,customerId});await db.doc('dispatchOrders/'+saleId).set({saleId,status:'delivered',courier:'India Post',trackingNumber:'AB123456789IN'});await orderRef.set(event.after);
 const live={rows:templates.map(t=>({stage:t.stage,name:t.name,templateId:t.templateId,language:t.language,componentDigest:t.componentDigest,state:'matched'})),contactMobile:'919000001234'};let posts=0;
 const provider={read:async()=>live,post:async(x,guard)=>postReviewedOrderServiceDelivery('fixture-token',x,guard,async()=>{posts++;return Response.json({contacts:[{wa_id:recipient}],messages:[{id:'wamid.canvas-delivered-fixture'}]});})};
 const outcomes=await Promise.all([dispatchFutureOrderService(db,event,scope,provider,()=>now),dispatchFutureOrderService(db,event,scope,provider,()=>now)]);assert.equal(outcomes.filter(x=>x.state==='accepted').length,1,JSON.stringify(outcomes));assert.equal(posts,1);const rows=await db.collection('whatsappOrderServiceOutbox').where('stage','==','delivered').get();assert.equal(rows.size,1);assert.equal(rows.docs[0].get('businessWorkflowDigest'),r.digest);assert.equal(rows.docs[0].get('businessWorkflowGeneration'),1);assert.equal((await dispatchFutureOrderService(db,event,scope,provider,()=>now)).reason,'duplicate');assert.equal(posts,1);
 // Actual new-order event through persisted v2 graph, not a visual simulation.
 const confirmation=eventFor('payment_pending','paid_pending_stock_check'),confirmationKey=hash(JSON.stringify(['wa-order-stage-v1',orderId,'confirmation'])),confirmationReceipt=db.doc('whatsappOrderServiceOutbox/'+confirmationKey);
 await confirmationReceipt.delete();await orderRef.set(confirmation.after);await grantRef.set({...grant,state:'revoked'});
 assert.equal((await dispatchFutureOrderService(db,confirmation,scope,provider,()=>now)).reason,'no_verified_consent');assert.equal(posts,1);assert.equal((await confirmationReceipt.get()).exists,false);
 await grantRef.set(grant);
 const alternate={...templates[0],templateId:'456789',name:'compatible_received_alternate',componentDigest:orderLifecycleComponentDigest('456789','compatible_received_alternate','en','UTILITY',templates[0].exactBody)};alternate.reviewedDigest=alternate.componentDigest;
 await configRef.update({'stages.confirmation':alternate});await db.doc('whatsappOrderServiceTemplateProof/confirmation').set(alternate);
 const selectedProvider={read:async()=>({...live,compatible:[...live.rows,{...alternate,state:'matched'}]}),post:async(x,guard)=>{assert.equal(x.name,alternate.name);assert.deepEqual(x.values,[orderId,'749.00','Synthetic Pulp × 1']);return postReviewedOrderServiceDelivery('fixture-token',x,guard,async()=>{posts++;return Response.json({contacts:[{wa_id:recipient}],messages:[{id:'wamid.canvas-confirmation-fixture'}]});});}};
 const newOrder=await dispatchFutureOrderService(db,confirmation,scope,selectedProvider,()=>now);assert.equal(newOrder.state,'accepted',JSON.stringify(newOrder));assert.equal(posts,2);assert.equal((await confirmationReceipt.get()).get('templateName'),alternate.name);
 assert.equal((await dispatchFutureOrderService(db,confirmation,scope,selectedProvider,()=>now)).reason,'duplicate');assert.equal(posts,2);
 // Separate synthetic captured orders: one static variant for the declared
 // alternate contact, exact same Canvas stage receipt, no full detail.
 const {DECLARED_ORDER_NOTICE_SPECS,projectDeclaredOrderNoticeCatalogue}=await import('../lib/whatsapp/orderStageCatalogue.js');
 const {declaredOrderContact}=await import('../lib/customerStore/orderContactSnapshot.js');
 const target='9000007777',wa='91'+target,spec=DECLARED_ORDER_NOTICE_SPECS[0];
 const rowsFor=status=>DECLARED_ORDER_NOTICE_SPECS.map((s,i)=>({id:String(55321+i),name:s.name,status,category:'UTILITY',language:'en',components:[{type:'BODY',text:s.body}]}));
 const pending=projectDeclaredOrderNoticeCatalogue({data:rowsFor('PENDING')}),approved=projectDeclaredOrderNoticeCatalogue({data:rowsFor('APPROVED')});
 let noticePosts=0,noticeReads=0;
 const providerFor=(noticeRows,result='accepted')=>({read:async()=>{noticeReads++;return {...live,noticeRows}},post:async(x,guard)=>{assert.equal(x.variant,'declared_notice');assert.equal(x.name,spec.name);assert.deepEqual(x.values,[]);return postReviewedOrderServiceDelivery('fixture-token',x,guard,async(_url,options)=>{noticePosts++;const body=JSON.parse(options.body);assert.equal(body.to,wa);assert.equal(body.template.components,undefined);assert.ok(!JSON.stringify(body.template).includes(orderId));if(result==='unknown')throw Error('synthetic timeout');if(result==='rejected')return Response.json({error:{code:131026}},{status:400});return Response.json({contacts:[{wa_id:wa}],messages:[{id:'wamid.synthetic-declared-notice'}]});});}});
 const prepareNotice=async(id,selected=target)=>{const contact=declaredOrderContact({schema:1,callingMobile:'9000008888',whatsappMobile:selected,accepted:true},customerId,'customer_'+customerId,paidAt-1000);const e={...confirmation,orderId:id,before:{...confirmation.before,orderContact:contact},after:{...confirmation.after,orderContact:contact}};await db.doc('customerStoreOrders/'+id).set(e.after);return e;};
 const noticeDispatch=(e,p)=>dispatchFutureOrderService(db,e,scope,p,()=>now);
 const firstPending=await prepareNotice('notice-pending');assert.equal((await noticeDispatch(firstPending,providerFor(pending))).reason,'unverified_template');assert.equal(noticePosts,0);
 const blank=await prepareNotice('notice-blank','');assert.equal((await noticeDispatch(blank,providerFor(approved))).reason,'no_current_transition');assert.equal(noticePosts,0);
 const fresh=await prepareNotice('notice-valid');assert.equal((await noticeDispatch(fresh,providerFor(approved))).state,'accepted');assert.equal(noticePosts,1);assert.equal((await noticeDispatch(fresh,providerFor(approved))).reason,'duplicate');assert.equal(noticePosts,1);
 const stopRef=db.doc('whatsappOrderServiceStops/'+hash(phone+':'+wa));await stopRef.set({schema:1});const stopped=await prepareNotice('notice-stopped');const readsBefore=noticeReads;assert.equal((await noticeDispatch(stopped,providerFor(approved))).reason,'declared_withdrawn');assert.equal(noticeReads,readsBefore);assert.equal(noticePosts,1);await stopRef.delete();
 const rejected=await prepareNotice('notice-rejected');assert.equal((await noticeDispatch(rejected,providerFor(approved,'rejected'))).state,'rejected');assert.equal((await noticeDispatch(rejected,providerFor(approved))).reason,'duplicate');assert.equal(noticePosts,2);
 const unknown=await prepareNotice('notice-unknown');assert.equal((await noticeDispatch(unknown,providerFor(approved,'unknown'))).state,'unknown');assert.equal((await noticeDispatch(unknown,providerFor(approved))).reason,'duplicate');assert.equal(noticePosts,3);
 await manageBusinessWorkflowRoute(db,actor,'owner',bindingScope,{action:'pauseBusinessWorkflow',workflowId,kind:'order_service',expectedGeneration:1,confirmed:true},()=>now+1);
 const heldEvent={...eventFor('accepted','ready_to_pack'),eventAtMs:now+2};assert.equal((await dispatchFutureOrderService(db,heldEvent,scope,provider,()=>now+3)).reason,'workflow_held');assert.equal(posts,2);
});
