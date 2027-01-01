import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {orderLifecycleComponentDigest,ORDER_SERVICE_DISPATCH_V2_BODY} from '../lib/whatsapp/orderStageCatalogue.js';
import {orderStageTransition,rehearseOrderStage,prepareOrderStageOutbox,WHATSAPP_ORDER_STATUS_RELEASE_ENABLED} from '../lib/whatsapp/orderStatusOutboxPlan.js';
const now=1000000, mobile='9876543210', recipient='91'+mobile, hash=x=>createHash('sha256').update(x).digest('hex');
const order={customerId:'demo_customer',customerMobile:mobile,total:749,currency:'INR',status:'paid_pending_stock_check',items:[{productId:'demo_pulp',name:'Sea Buckthorn Pulp 300 ml',quantity:1}],payment:{provider:'razorpay',status:'captured',paymentId:'pay_demo123'}};
const before={...order,status:'payment_pending',payment:{provider:'razorpay',status:'created'}};
const n=orderStageTransition('demo_order',before,order);
const t={stage:'confirmation',templateId:'123456',name:'wellwith_order_received_v1',language:'en',status:'APPROVED',category:'UTILITY',componentDigest:'a'.repeat(64),reviewedDigest:'a'.repeat(64),bodySlots:3,exactBody:'Thank you for your WELLWITH order {{1}}. We have received your payment of ₹{{2}} for {{3}}. We are checking stock and will notify you when it is ready to pack.',bodyOnlyPositional:true};
t.componentDigest=t.reviewedDigest=orderLifecycleComponentDigest(t.templateId,t.name,t.language,t.category,t.exactBody);
const evidence={nowMs:now,accountId:'123456',phoneNumberId:'234567',config:{schema:1,enabled:true,version:1,accountId:'123456',phoneNumberId:'234567',stages:{confirmation:{...t,verifiedAtMs:now-100}}},enrollment:{schema:1,scope:'whatsapp_order_service',state:'granted',customerId:order.customerId,recipientHash:hash(recipient),accountId:'123456',phoneNumberId:'234567',revision:1,epoch:2,consentEvidenceDigest:'b'.repeat(64),grantedAtMs:now-1000},epoch:{schema:1,customerId:order.customerId,status:'active',epoch:2},customer:{status:'active',mobile},credential:{customerId:order.customerId,enabled:true,mustChangePin:false,mobile},preference:{whatsappServiceDeclined:false},stop:false,template:t,latest:order,consentVerified:true};
test('five actual canonical transitions and stable stage key, duplicate, invalid and backwards blocked',()=>{
 for(const [from,to,stage] of [['payment_pending','paid_pending_stock_check','confirmation'],['accepted','ready_to_pack','packing'],['ready_to_pack','packed','packed'],['packed','dispatched','dispatched'],['dispatched','delivered','delivered'],['in_transit','delivered','delivered']]){
 const prior=from==='payment_pending'?before:{...order,status:from};
 const after={...order,status:to};const x=orderStageTransition('demo_order',prior,after);assert.equal(x.stage,stage);assert.equal(x.key,orderStageTransition('demo_order',prior,after).key);assert.equal(orderStageTransition('demo_order',after,after),null);
 }
 assert.equal(orderStageTransition('demo_order',{...order,status:'delivered'},{...order,status:'packed'}),null);
 assert.equal(orderStageTransition('demo_order',before,{...order,status:'toString'}),null);
 assert.equal(orderStageTransition('demo_order',before,{...order,status:'accepted'}),null);
 assert.equal(orderStageTransition('demo_order',before,{...order,payment:{...order.payment,status:'advance_captured'}}),null);
 assert.equal(orderStageTransition('demo_order',before,{...order,customerMobile:'8765432109'}),null);
});
test('No retrospectively observed captured creation; ordinary legacy creation or COD excluded',()=>{
 assert.equal(orderStageTransition('demo_order',undefined,{...order,source:'whatsapp_razorpay_link'}),null);
 assert.equal(orderStageTransition('demo_order',{...before,source:'whatsapp_razorpay_link'},{...order,source:'whatsapp_razorpay_link'}).stage,'confirmation');
 assert.equal(orderStageTransition('demo_order',undefined,order),null);
 assert.equal(orderStageTransition('demo_order',before,{...order,status:'cod_advance_captured_pending_stock_check'}),null);
 assert.equal(orderStageTransition('demo_order',before,{...order,paymentMode:'cod_advance'}),null);
});
test('a reviewed synthetic template produces only private metadata and stable key',()=>{
 const x=rehearseOrderStage(n,evidence);assert.equal(x.eligible,true);assert.equal(x.record.state,'prepared_for_review');assert.equal(x.key,n.key);assert.equal(x.record.recipientHash,hash(recipient));assert.deepEqual(x.values,['demo_order','749.00','Sea Buckthorn Pulp 300 ml × 1']);assert.ok(!JSON.stringify(x.record).includes(recipient));assert.ok(!JSON.stringify(x.record).includes(order.payment.paymentId));
});
test('no optin by inference: missing, revoked or unrelated proof, stops and changed identity all blocked',()=>{
 const cases=[{enrollment:undefined},{consentVerified:false},{stop:true},{enrollment:{...evidence.enrollment,scope:'invoice'}},{enrollment:{...evidence.enrollment,recipientHash:'c'.repeat(64)}},{epoch:{...evidence.epoch,status:'revoked'}},{epoch:{...evidence.epoch,epoch:3}},{customer:{...evidence.customer,status:'inactive'}},{credential:undefined},{credential:{...evidence.credential,mobile:'8765432109'}},{preference:{whatsappServiceDeclined:true}},{preference:undefined}];
 for(const c of cases)assert.equal(rehearseOrderStage(n,{...evidence,...c}).eligible,false);
});
test('fresh exact provider utility definition, exact preset positional variables required in rehearsal',()=>{
 for(const template of [undefined,{...t,status:'PENDING'},{...t,category:'MARKETING'},{...t,language:'kn'},{...t,bodySlots:1},{...t,bodyOnlyPositional:false},{...t,exactBody:'Different text'},{...t,templateId:'123457'},{...t,componentDigest:'c'.repeat(64)}])assert.equal(rehearseOrderStage(n,{...evidence,template}).eligible,false);
 assert.equal(rehearseOrderStage(n,{...evidence,nowMs:now+300001}).eligible,false);
});
test('stale status, payment, config and account held; repeated stage cannot bypass release gate',async()=>{
 for(const c of [{latest:{...order,status:'accepted'}},{latest:{...order,total:750}},{latest:{...order,payment:{...order.payment,paymentId:'pay_demo456'}}},{accountId:'999999'},{config:{...evidence.config,enabled:false}}])assert.equal(rehearseOrderStage(n,{...evidence,...c}).eligible,false);
 assert.equal(WHATSAPP_ORDER_STATUS_RELEASE_ENABLED,false);
 const unexpected=()=>{throw new Error('Disabled plan must not touch storage');};
 for(const value of [n,n,null])assert.deepEqual(await prepareOrderStageOutbox(value,{readEvidence:unexpected,exists:unexpected,create:unexpected}),{queued:false,reason:'release_disabled'});
});
test('confirmation rejects unsafe product snapshot; dispatch requires actual bounded tracking values',()=>{
 for(const items of [[],[{productId:'pulp',name:'bad\ntext',quantity:1}],[{productId:'pulp',name:'demo',quantity:0}],[{productId:'pulp',name:'x'.repeat(81),quantity:1}]])assert.equal(rehearseOrderStage(n,{...evidence,latest:{...order,items}}).eligible,false);
 const d={...order,status:'dispatched',courier:'India Post',trackingNumber:'AB123456789IN'};
 const event=orderStageTransition('demo_order',{...order,status:'packed'},d);
 const dt={...t,stage:'dispatched',name:'wellwith_order_dispatched_v2',exactBody:ORDER_SERVICE_DISPATCH_V2_BODY};
 dt.componentDigest=dt.reviewedDigest=orderLifecycleComponentDigest(dt.templateId,dt.name,dt.language,dt.category,dt.exactBody);
 const de={...evidence,latest:d,dispatch:{saleId:'online_demo_order',status:'dispatched',courier:d.courier,trackingNumber:d.trackingNumber},template:dt,config:{...evidence.config,stages:{dispatched:{...dt,verifiedAtMs:now}}}};
 assert.deepEqual(rehearseOrderStage(event,de).values,['demo_order','India Post','AB123456789IN']);
 const old={...dt,name:'wellwith_order_dispatched_v1',exactBody:'Your WELLWITH order {{1}} has been dispatched. Courier: {{2}}. Tracking number: {{3}}.'};old.componentDigest=old.reviewedDigest=orderLifecycleComponentDigest(old.templateId,old.name,old.language,old.category,old.exactBody);assert.equal(rehearseOrderStage(event,{...de,template:old,config:{...de.config,stages:{dispatched:{...old,verifiedAtMs:now}}}}).eligible,false);
 assert.equal(rehearseOrderStage(event,{...de,latest:{...d,trackingNumber:''}}).eligible,false);
 assert.equal(rehearseOrderStage(event,{...de,dispatch:{...de.dispatch,saleId:'foreign'}}).eligible,false);
 assert.equal(orderStageTransition('demo_order',{...d,trackingNumber:''},d).key,event.key);
 assert.equal(orderStageTransition('demo_order',d,{...d,trackingNumber:'AB987654321IN'}),null);
});

test('independent declared calling/WhatsApp contacts: exact authenticated snapshot, blank skipped, alternate declared recipient distinct from detailed identity; old identity and dedup preserved',async()=>{
 const {declaredOrderContact,readOrderContact,orderContactDigest,sameOrderContactRetry}=await import('../lib/customerStore/orderContactSnapshot.js');
 const claim=(whatsappMobile,callingMobile='9000000002')=>declaredOrderContact({schema:1,callingMobile,whatsappMobile,accepted:true},order.customerId,'customer_'+order.customerId,now-4000);
 assert.equal(declaredOrderContact(undefined,order.customerId,'legacy',now),null);
 for(const invalid of [{schema:1,callingMobile:'',whatsappMobile:'',accepted:true},{schema:1,callingMobile:'9000000002',whatsappMobile:'bad',accepted:true},{schema:1,callingMobile:'9000000002',whatsappMobile:'',accepted:false}])assert.throws(()=>declaredOrderContact(invalid,order.customerId,'customer_'+order.customerId,now));
 assert.throws(()=>declaredOrderContact({schema:1,callingMobile:'9000000002',whatsappMobile:'',accepted:true},order.customerId,'other',now));
 for(const c of [claim(''),claim('9000000003')]){
  assert.equal(readOrderContact({...order,orderContact:c}).kind,'declared');
  const candidate=orderStageTransition('demo_order',{...before,orderContact:c},{...order,orderContact:c});if(!c.whatsappMobile)assert.equal(candidate,null);else{assert.equal(candidate.recipient,'91'+c.whatsappMobile);assert.equal(candidate.key,n.key);assert.equal(rehearseOrderStage(candidate,evidence).eligible,false,'Alternate declaration cannot use detailed proof');}
  assert.equal(orderStageTransition('demo_order',before,{...order,orderContact:c}),null);
  assert.equal(sameOrderContactRetry({...order,orderContact:c},claim(mobile),mobile),false);
 }
 const good=claim('+91 '+mobile),next={...order,orderContact:good},prior={...before,orderContact:good};
 assert.equal(good.callingMobile,'9000000002');assert.equal(good.whatsappMobile,mobile);assert.equal(next.customerMobile,mobile);
 assert.equal(orderStageTransition('demo_order',prior,next).key,n.key);
 assert.equal(orderStageTransition('demo_order',prior,{...next,orderContact:{...good,callingMobile:'9000000003'}}),null);
 assert.equal(orderStageTransition('demo_order',prior,{...next,orderContact:{...good,verified:true}}),null);
 assert.equal(sameOrderContactRetry(next,{...good,declaredAtMs:now},mobile),true);
 assert.notEqual(orderContactDigest(good),orderContactDigest({...good,callingMobile:'9000000003'}));
 assert.equal(sameOrderContactRetry(order,claim(mobile,mobile),mobile),true);
 assert.equal(sameOrderContactRetry(order,claim('',mobile),mobile),false);
});
