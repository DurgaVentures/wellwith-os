import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomUUID,createHash} from 'node:crypto';
import {Timestamp} from 'firebase-admin/firestore';
const {visualCheckoutDemoDb,reserveVisualCheckoutInTransaction,rehearseVisualCheckoutPipeline,rehearseVisualCheckoutCapture}=await import('../lib/whatsapp/visualCheckoutIntent.js');
const {quoteVisualCheckout,checkoutDigest}=await import('../lib/whatsapp/visualCheckoutQuote.js');
const {buildPaymentLinkRequest,buildOwnerVerificationRequest}=await import('../lib/whatsapp/paymentLinkProvider.js');
const {buildVisualCheckoutLinkRequest,validVisualCheckoutReference,razorpayVisualCheckoutLinkProvider,visualCheckoutCtaPayload,sendVisualCheckoutPaymentLink}=await import('../lib/whatsapp/visualCheckoutProvider.js');
const db=visualCheckoutDemoDb();after(()=>db.terminate());const hash=x=>createHash('sha256').update(x).digest('hex'),digest=x=>hash(JSON.stringify(x)),stamp=n=>Timestamp.fromMillis(n),now=Math.floor(Date.now()/1000)*1000,secret='synthetic-hmac-secret',merchant='acc_synthetic';
const set=(p,x)=>db.doc(p).set(x);const owners=new Map();const authReader={getUser:async uid=>{if(!owners.has(uid))throw Error('Unknown synthetic owner');return {uid,disabled:false,phoneNumber:'+'+owners.get(uid),providerData:[]};},getUserByPhoneNumber:async phone=>{const pair=[...owners].find(x=>'+'+x[1]===phone);if(!pair)throw Object.assign(Error('No owner'),{code:'auth/user-not-found'});return {uid:pair[0],disabled:false,phoneNumber:phone,providerData:[]};}};
 const {visualOwnerProofDigest}=await import('../lib/whatsapp/visualOwnerPilotModel.js');
 await set('whatsappWorkflowRuntime/adInquiryEvidence',{enabled:false,prepaidEnabled:false});
await set('users/owner',{role:'owner',status:'active'});await set('products/p',{status:'active',sku:'pulp',name:'Synthetic Pulp',hsnCode:'1234',onlinePrice:749,minimumOnlinePrice:700,mrp:849,gstRate:5});
let count=0;
async function fixture({returning=false}={}){
 const n=++count,scope={accountId:'1024692244044681',phoneNumberId:'23456'+n},waId='9190000000'+String(n).padStart(2,'0'),customerId='buyer-'+n,leadId='lead-'+n,cid=hash(scope.phoneNumberId+':'+waId),workflowId=randomUUID(),runId=hash('run'+n),graphDigest=hash('graph'+n),runtimeDigest=hash('runtime'+n),jobId=hash('checkout-job'+n),providerProofDigest=hash('provider'+n),sc=digest(['automation-authoring-v1',scope.accountId,scope.phoneNumberId]);
 const address={name:'Synthetic Customer',address:'Synthetic road address',city:'Mangalore',state:'Karnataka',pincode:'575002'},signedAddress={...address,quantity:1,mobile:waId.slice(-10)},addressDigest=digest(signedAddress),addressWamid='wamid.address'+n,formContextWamid='wamid.form'+n,formResponseDigest=hash('form-response'+n),formTokenHash=hash('form-token'+n),formSchemaDigest=hash('form-schema'+n),formConfigDigest=hash('form-config'+n),addressEventId=hash(scope.phoneNumberId+':'+addressWamid),outboundWamid='wamid.review'+n,sourceWamid='wamid.confirm'+n,messageId=hash(scope.phoneNumberId+':'+sourceWamid),eventAtMs=now-1000,nonce='confirmNonce'+n,nonceHash=hash(nonce);
 const ownerUid='signed-owner-'+n;owners.set(ownerUid,waId);await set('users/'+ownerUid,{role:'super_admin',status:'active',phone:waId.slice(-10)});const ownerSnap=await db.doc('users/'+ownerUid).get(),ownerRevision=hash(ownerSnap.id+':'+ownerSnap.updateTime.seconds+':'+ownerSnap.updateTime.nanoseconds);
 const challengeId=hash('signed-challenge-'+n),challengeWamid='wamid.challenge'+n,sourceMessageId=hash(scope.phoneNumberId+':'+challengeWamid),challengeText='WW OWNER VERIFY '+n.toString(16).padStart(32,'0'),consumedAtMs=now-100000,expiresAtMs=consumedAtMs+15*60000,sourceAtMs=consumedAtMs-2000;
 const ownerProof={schema:1,challengeId,purpose:'visual_workflow_pilot',scope,ownerUid,ownerRevision,recipientHash:hash(waId),conversationId:cid,sourceMessageId,sourceAtMs,automationRevision:0,consumedAtMs,expiresAtMs};
 const ownerProofDigest=visualOwnerProofDigest(ownerProof),challengeReceiptDigest=digest([1,challengeId,ownerProof.purpose,scope.accountId,scope.phoneNumberId,ownerUid,ownerRevision,ownerProof.recipientHash,cid,sourceMessageId,sourceAtMs,0,consumedAtMs,expiresAtMs]);
 const ownerBound={ownerChallengeId:challengeId,ownerProofDigest},base={scope,workflowId,version:1,epoch:1,runId,runtimeDigest,conversationId:cid,waIdHash:hash(waId),...ownerBound},identity={...scope,waId,conversationId:cid,customerId,leadId},input={...identity,items:[{productId:'p',quantity:1}],address,paymentMode:'prepaid'};
 await Promise.all([
  set('whatsappOwnerSignedChallengeSlots/'+digest(['owner-signed-challenge-v1',scope.accountId,scope.phoneNumberId]),{schema:1,challengeId,state:'consumed',ownerUid,purpose:'visual_workflow_pilot',expiresAtMs,nonceHash:hash(challengeText)}),
  set('whatsappOwnerSignedChallengeReceipts/'+challengeId,{...ownerProof,proof:ownerProof,proofDigest:challengeReceiptDigest}),
  set('automationWorkflowRuntime/'+sc+'/ownerRuns/1',{schema:1,scopeKey:sc,workflowId,version:1,epoch:1,...ownerBound,recipientHash:hash(waId),runId}),
  set('whatsappConversations/'+cid+'/messages/'+sourceMessageId,{direction:'inbound',type:'text',wamid:challengeWamid,phoneNumberId:scope.phoneNumberId,waId,ownerSignedChallengeId:challengeId,messageAt:stamp(sourceAtMs),content:{text:challengeText}}),
  set('whatsappConversations/'+cid+'/messages/'+addressEventId,{direction:'inbound',type:'interactive',wamid:addressWamid,phoneNumberId:scope.phoneNumberId,waId,visualWorkflowClaimId:addressEventId,visualOwnerPilotEvidenceId:addressEventId,messageAt:stamp(now-3000),content:{flowResponseDigest:formResponseDigest}}),
  set('whatsappLinearWorkflowAccepted/'+hash(scope.phoneNumberId+':'+formContextWamid),{schema:2,mode:'visual_graph_v1',...base,nodeId:'address-form',outboundWamid:formContextWamid,tokenHash:formTokenHash,flowId:'123456789',schemaDigest:formSchemaDigest,configDigest:formConfigDigest}),
  set('whatsappConversations/'+cid+'/messages/'+hash(scope.phoneNumberId+':'+formContextWamid),{direction:'outbound',phoneNumberId:scope.phoneNumberId,waId,wamid:formContextWamid,status:'sent',messageAt:stamp(now-4000)}),
  set('customers/'+customerId,{name:address.name,type:'retail',status:'active',mobile:waId.slice(-10),mobileNormalized:waId.slice(-10)}),
  set('leads/'+leadId,{leadNo:'LD-'+n,mobile:waId.slice(-10),source:'WhatsApp',customerId,whatsappConversationId:cid}),
  set('whatsappWorkflowLeadLinks/'+hash(waId.slice(-10)),{leadId}),
  set('whatsappConversations/'+cid,{phoneNumberId:scope.phoneNumberId,waId,lastInboundAt:stamp(eventAtMs)}),
  set('automationWorkflowRuntime/'+sc,{schema:1,mode:'visual_graph_v1',enabled:true,scope,workflowId,version:1,epoch:1,digest:graphDigest,runtimeDigest,executionScope:'single_verified_owner',recipientHash:hash(waId),enabledAtMs:consumedAtMs,expiresAtMs,activatedBy:ownerUid,ownerChallengeId:challengeId,ownerProof,providerProofDigest:ownerProofDigest,checkoutProviderProofDigest:providerProofDigest}),
  set('automationWorkflows/'+workflowId,{scopeKey:sc,scope,activationState:'active',activeVersion:1,activationEpoch:1,publishedDigest:graphDigest,publishedRuntimeDigest:runtimeDigest,publishedDraftRevision:1}),
  set('automationWorkflows/'+workflowId+'/versions/published-1',{kind:'published_review',capability:'visual_checkout_v1',scopeKey:sc,publicationVersion:1,digest:graphDigest,runtimeDigest,sourceDraftRevision:1,createdBy:ownerUid,formAssets:[{nodeId:'address-form',binding:{flowId:'123456789',schemaDigest:formSchemaDigest,configDigest:formConfigDigest}}]}),
  set('automationVisualCheckoutProviderProofs/'+sc,{schema:1,protocol:'visual_checkout_v1',scope,workflowId,version:1,epoch:1,reviewed:true,merchantAccountId:merchant,providerProofDigest}),
  set('automationVisualWorkflowSessions/'+cid,{...base,state:'awaiting_checkout',pendingJobId:jobId,lastInboundId:messageId,lastInboundAtMs:eventAtMs,expiresAtMs:now+600000}),
  set('automationVisualWorkflowClaims/'+addressEventId,{schema:2,mode:'visual_graph_v1',source:'signed_whatsapp_webhook',...base,messageId:addressEventId,eventAtMs:now-3000,entry:{nodeId:'address-form',sourceHandle:'submitted'},sourceEvidence:{kind:'address_form',addressDigest,contextWamid:formContextWamid,tokenHash:formTokenHash,responseDigest:formResponseDigest},addressReview:{schema:1,...base,address:signedAddress,addressDigest,customerId,leadId,expiresAtMs:now+600000}}),
  set('automationVisualWorkflowClaims/'+messageId,{schema:2,mode:'visual_graph_v1',source:'signed_whatsapp_webhook',...base,state:'queued',jobId,messageId,eventAtMs,sourceEvidence:{kind:'button',contextWamid:outboundWamid,nonceHash}}),
  set('whatsappConversations/'+cid+'/messages/'+messageId,{direction:'inbound',phoneNumberId:scope.phoneNumberId,waId,wamid:sourceWamid,type:'interactive',content:{replyId:nonce},messageAt:stamp(eventAtMs),visualWorkflowClaimId:messageId,visualOwnerPilotEvidenceId:messageId,automationControlRevision:0}),
  set('whatsappConversations/'+cid+'/messages/'+hash(scope.phoneNumberId+':'+outboundWamid),{direction:'outbound',phoneNumberId:scope.phoneNumberId,waId,wamid:outboundWamid,messageAt:stamp(now-2000),status:'sent'})
 ]);
 if(returning)await set('sales/sale-history-'+n,{customerId,customerMobile:waId.slice(-10),status:'completed',channel:'store',paymentStatus:'paid',createdAt:stamp(now-1000000),items:[{productId:'p',unitPrice:729,quantity:1}]});
 const quote=await db.runTransaction(tx=>quoteVisualCheckout(db,tx,input));
 await set('whatsappLinearWorkflowAccepted/'+hash(scope.phoneNumberId+':'+outboundWamid),{schema:2,mode:'visual_graph_v1',...base,outboundWamid,choices:[{nonceHash,choiceId:'confirm_order'}],quoteReview:{schema:1,...base,productId:'p',quantity:1,paymentMode:input.paymentMode,customerId,leadId,quoteDigest:quote.quoteDigest,addressEventId,addressDigest,confirmNonceHash:nonceHash,expiresAtMs:now+600000}});
 return {input,quote,c:{scope,waId,conversationId:cid,workflowId,version:1,epoch:1,runId,graphDigest,runtimeDigest,addressEventId,messageId,outboundWamid,eventAtMs,controlRevision:0,quoteDigest:quote.quoteDigest},n};
}
const reserve=c=>db.runTransaction(tx=>reserveVisualCheckoutInTransaction(db,tx,c,now,authReader));
function fake(f,{unknown=false}={}){
 let e,link,created=0,sent=0,recovered=0;const lid='plink_synthetic'+f.n,pid='pay_synthetic'+f.n,oid='order_synthetic'+f.n;
 const createdWire=x=>({...buildVisualCheckoutLinkRequest(x),id:lid,status:'created',amount_paid:0,short_url:'https://rzp.io/rzp/fixture'+f.n,upi_link:false,created_at:Math.floor(now/1000)});
 const provider={create:async x=>{created++;e=x;link=createdWire(x);if(unknown)throw Error('unknown');return link;},recover:async r=>{recovered++;return {payment_links:link?.reference_id===r?[link]:[]};},send:async x=>{sent++;assert.equal(x.waId,f.c.waId);assert.equal(x.totalPaise,f.quote.totalPaise);return {contacts:[{wa_id:x.waId}],messages:[{id:'wamid.pay'+f.n}]};},link:async()=>paidLink(),payment:async()=>payment(),order:async()=>gateway()};
 const paidLink=()=>({...link,status:'paid',amount_paid:e.totalPaise,order_id:oid,updated_at:Math.floor(now/1000),payments:[{status:'captured',payment_id:pid,amount:e.totalPaise,method:'upi'}]});
 const payment=()=>({id:pid,order_id:oid,amount:e.totalPaise,currency:'INR',status:'captured',captured:true,amount_refunded:0,refund_status:null,method:'upi',created_at:Math.floor(now/1000)});
 const gateway=()=>({id:oid,status:'paid',amount:e.totalPaise,amount_paid:e.totalPaise,amount_due:0,currency:'INR',receipt:e.reference});
 const signed=(account=merchant,change=(x)=>x)=>{const raw=Buffer.from(JSON.stringify(change({entity:'event',event:'payment_link.paid',account_id:account,created_at:Math.floor(now/1000),payload:{payment_link:{entity:paidLink()},payment:{entity:payment()},order:{entity:gateway()}}})));return {raw,sig:createHmac('sha256',secret).update(raw).digest('hex')};};
 return {provider,signed,counts:()=>({created,sent,recovered})};
}
const capture=(r,f,wire=f.signed(),ev='evt-fixture')=>rehearseVisualCheckoutCapture(db,r,wire.raw,wire.sig,secret,ev,f.provider,now);
test('generic quote exact 749, signed context claim, link once, no order before trusted capture, replay once',async()=>{
 const f=await fixture();assert.equal(f.quote.totalPaise,74900);
 const [a,b]=await Promise.all([reserve(f.c),reserve(f.c)]);assert.equal(a.reference,b.reference);assert.equal([a,b].filter(x=>x.replayed).length,1);assert.ok(validVisualCheckoutReference(a.reference));
 assert.throws(()=>buildPaymentLinkRequest({reference:a.reference,totalPaise:74900,createdAtMs:now,expiresAtMs:now+600000}));assert.throws(()=>buildOwnerVerificationRequest({reference:a.reference,totalPaise:100,createdAtMs:now,expiresAtMs:now+1800000}));
 const provider=fake(f);assert.equal(await rehearseVisualCheckoutPipeline(db,a.reference,provider.provider,authReader,()=>now),'sent');assert.equal(await rehearseVisualCheckoutPipeline(db,a.reference,provider.provider,authReader,()=>now),'sent');assert.deepEqual(provider.counts(),{created:1,sent:1,recovered:0});
 assert.equal((await db.collection('customerStoreOrders').get()).size,0);
 assert.equal(await capture(a.reference,provider,provider.signed('acc_wrong')),'held');
 const wrong=provider.signed(merchant,x=>({...x,payload:{...x.payload,payment:{entity:{...x.payload.payment.entity,amount:10000}}}}));assert.equal(await capture(a.reference,provider,wrong),'held');
 const outcomes=await Promise.all([capture(a.reference,provider,provider.signed(),'evt-one'),capture(a.reference,provider,provider.signed(),'evt-one')]);assert.deepEqual(outcomes,['capture_applied','capture_applied']);
 assert.equal(await capture(a.reference,provider,provider.signed(),'evt-two'),'already_captured');
 const order=(await db.collection('customerStoreOrders').get()).docs;assert.equal(order.length,1);assert.equal(order[0].get('total'),749);assert.equal(order[0].get('status'),'paid_pending_stock_check');assert.equal(order[0].get('payment.status'),'captured');assert.equal((await db.collection('sales').get()).size,0);
});
test('returning price, unknown create recovery only, pause blocks before provider and capture quote drift review',async()=>{
 const f=await fixture({returning:true});assert.equal(f.quote.totalPaise,72900);
 const a=await reserve(f.c),mock=fake(f,{unknown:true});assert.equal(await rehearseVisualCheckoutPipeline(db,a.reference,mock.provider,authReader,()=>now),'create_unknown');
 assert.equal(await rehearseVisualCheckoutPipeline(db,a.reference,mock.provider,authReader,()=>now),'sent');assert.deepEqual(mock.counts(),{created:1,sent:1,recovered:1});
 await db.doc('products/p').update({name:'Changed product'});assert.equal(await capture(a.reference,mock,mock.signed(),'evt-drift'),'capture_review');assert.equal((await db.collection('customerStoreOrders').get()).size,1);
 const g=await fixture();const b=await reserve(g.c),blocked=fake(g);await set('whatsappConversationAutomationControls/'+g.c.conversationId,{schema:1,revision:1,mode:'paused',changedAt:stamp(now),stoppedAt:null});
 await assert.rejects(rehearseVisualCheckoutPipeline(db,b.reference,blocked.provider,authReader,()=>now));assert.equal(blocked.counts().created,0);
});
test('tampered signed address quantity, STOP and foreign provider claim fail closed; COD never writes order',async()=>{
 const f=await fixture();await db.doc('automationVisualWorkflowClaims/'+f.c.addressEventId).update({'addressReview.address.quantity':2});await assert.rejects(reserve(f.c));
 const g=await fixture();await set('whatsappAdStops/'+g.c.conversationId,{stop:true});await assert.rejects(reserve(g.c));
 const h=await fixture();const r=await reserve(h.c),mock=fake(h);await rehearseVisualCheckoutPipeline(db,r.reference,mock.provider,authReader,()=>now);await set('whatsappPaymentLinkClaims/'+hash('payment:pay_synthetic'+h.n),{reference:'wwl_foreign'});assert.equal(await capture(r.reference,mock,mock.signed(),'evt-foreign'),'held_foreign_payment');
 assert.equal((await db.collection('customerStoreOrders').get()).size,1);
});

test('same owner proof is not Razorpay review; no raw address in accepted quote; exact owner marker and proof current',async()=>{
 const f=await fixture();const sc=digest(['automation-authoring-v1',f.c.scope.accountId,f.c.scope.phoneNumberId]),head=db.doc('automationWorkflowRuntime/'+sc),current=(await head.get()).data();
 await head.update({checkoutProviderProofDigest:current.providerProofDigest});await assert.rejects(reserve(f.c));await head.update({checkoutProviderProofDigest:current.checkoutProviderProofDigest});
 const source=db.doc('whatsappConversations/'+f.c.conversationId+'/messages/'+f.c.messageId);await source.update({automationSuppressed:true});await assert.rejects(reserve(f.c));await source.update({automationSuppressed:false});
 const accepted=db.doc('whatsappLinearWorkflowAccepted/'+hash(f.c.scope.phoneNumberId+':'+f.c.outboundWamid));await accepted.update({'quoteReview.quoteInput':f.input});await assert.rejects(reserve(f.c));const original=(await accepted.get()).data();delete original.quoteReview.quoteInput;await accepted.set(original);
 const actor=db.doc('users/'+current.activatedBy);await actor.update({role:'owner'});await assert.rejects(reserve(f.c));
});

test('product-neutral reviewed CTA and provider use explicit synthetic fetch and exact current amount',async()=>{
 const waId='919000000001',url='https://rzp.io/rzp/synthetic',expected={reference:'wwv_'+ 'a'.repeat(30),totalPaise:72925,createdAtMs:now,expiresAtMs:now+600000};
 const cta=visualCheckoutCtaPayload(waId,url,72925);assert.match(cta.interactive.body.text,/₹729\.25/);assert.doesNotMatch(cta.interactive.body.text,/₹749/);assert.throws(()=>visualCheckoutCtaPayload(waId,'https://wrong.invalid/pay',72925));assert.throws(()=>visualCheckoutCtaPayload(waId,url,0));
 const seen=[],fetcher=async(u,opt)=>{seen.push({u:String(u),opt});return new Response(JSON.stringify({contacts:[{wa_id:waId}],messages:[{id:'wamid.synthetic'}]}),{status:200});};
 const p=razorpayVisualCheckoutLinkProvider('rzp_live_fixture','synthetic-secret',fetcher);await p.create(expected);assert.match(seen[0].u,/api\.razorpay\.com\/v1\/payment_links$/);assert.equal(JSON.parse(seen[0].opt.body).amount,72925);assert.equal(JSON.parse(seen[0].opt.body).reference_id,expected.reference);
 const response=await sendVisualCheckoutPaymentLink('12345',waId,url,72925,'synthetic-token',fetcher);assert.equal(response.messages[0].id,'wamid.synthetic');assert.equal(JSON.parse(seen[1].opt.body).interactive.body.text,cta.interactive.body.text);
 await assert.rejects(sendVisualCheckoutPaymentLink('12345',waId,url,72925,'synthetic-token',async()=>new Response(JSON.stringify({contacts:[{wa_id:'919000000002'}],messages:[{id:'wamid.synthetic'}]}),{status:200})));
});

test('shared signed context proves provisional new customer without merchant or existing identity, rejects mixed or changed plan',async()=>{
 const {inspectVisualCheckoutSignedContext}=await import('../lib/whatsapp/visualCheckoutSignedProof.js');
 const f=await fixture(),sc=digest(['automation-authoring-v1',f.c.scope.accountId,f.c.scope.phoneNumberId]),ar=db.doc('automationVisualWorkflowClaims/'+f.c.addressEventId),binding=db.doc('whatsappLinearWorkflowAccepted/'+hash(f.c.scope.phoneNumberId+':'+f.c.outboundWamid));
 const av=(await ar.get()).data(),bv=(await binding.get()).data(),identityPlanDigest=hash('synthetic-unclaimed-plan'),proposedCustomerId='new-synthetic-customer',plan={identityKind:'new_unclaimed',identityPlanDigest,proposedCustomerId,existingLeadId:null};
 for(const x of [av.addressReview,bv.quoteReview]){delete x.customerId;delete x.leadId;Object.assign(x,plan);}
 const c={...f.c,quoteDigest:hash('synthetic-provisional-quote')};bv.quoteReview.quoteDigest=c.quoteDigest;await Promise.all([ar.set(av),binding.set(bv),db.doc('automationVisualCheckoutProviderProofs/'+sc).delete(),db.doc('customers/'+f.input.customerId).delete(),db.doc('leads/'+f.input.leadId).delete(),db.doc('whatsappWorkflowLeadLinks/'+hash(f.c.waId.slice(-10))).delete()]);
 const context=()=>db.runTransaction(tx=>inspectVisualCheckoutSignedContext(db,tx,c,now,'prepaid',authReader));const p=await context();assert.equal(p.identityKind,'new_unclaimed');assert.equal(p.identityPlanDigest,identityPlanDigest);assert.equal(p.proposedCustomerId,proposedCustomerId);assert.equal(p.existingLeadId,null);assert.equal(p.productId,'p');assert.equal(p.quantity,1);assert.equal(p.quoteDigest,c.quoteDigest);assert.equal(p.customerId,undefined);assert.equal((await db.doc('customers/'+proposedCustomerId).get()).exists,false);
 await assert.rejects(reserve(c));
 await binding.update({'quoteReview.identityPlanDigest':hash('foreign-plan')});await assert.rejects(context());await binding.set(bv);
 await binding.update({'quoteReview.customerId':f.input.customerId});await assert.rejects(context());await binding.set(bv);
 await binding.update({'quoteReview.existingLeadId':'foreign-lead'});await assert.rejects(context());await binding.set(bv);
 await db.doc('whatsappOrderServiceStops/'+f.c.conversationId).set({stopped:true});await assert.rejects(context());
 assert.equal((await db.doc('customers/'+proposedCustomerId).get()).exists,false);
});

test('canonical adoption receipt consumes signed provisional terms without mutating accepted quote and captures once',async()=>{
 const {visualCheckoutAdoptionId}=await import('../lib/whatsapp/visualCheckoutAdoptionReceipt.js');
 const f=await fixture(),ar=db.doc('automationVisualWorkflowClaims/'+f.c.addressEventId),binding=db.doc('whatsappLinearWorkflowAccepted/'+hash(f.c.scope.phoneNumberId+':'+f.c.outboundWamid)),av=(await ar.get()).data(),bv=(await binding.get()).data();
 const identityPlanDigest=hash('provisional-approved-plan-'+f.n),proposedCustomerId='online_'+f.c.waId.slice(-10),existingLeadId=f.input.leadId,plan={identityKind:'new_unclaimed',identityPlanDigest,proposedCustomerId,existingLeadId};
 for(const x of [av.addressReview,bv.quoteReview]){delete x.customerId;delete x.leadId;Object.assign(x,plan);}
 const line=f.quote.lines[0],terms={schema:1,productId:line.productId,sku:line.sku,name:line.name,productRevision:line.productRevision,quantity:1,paymentMode:'prepaid',unitPaise:line.unitPaise,gstRate:line.gstRate,hsn:line.hsn,subtotalPaise:line.linePaise,shippingPaise:0,totalPaise:line.linePaise,paidNowPaise:line.linePaise,collectiblePaise:0},addressDigest=av.addressReview.addressDigest,c={...f.c,quoteDigest:checkoutDigest(['visual-new-customer-provisional-quote-v1',identityPlanDigest,addressDigest,terms])};
 bv.quoteReview.quoteDigest=c.quoteDigest;await Promise.all([ar.set(av),binding.set(bv),db.doc('customers/'+f.input.customerId).delete()]);
 await assert.rejects(reserve(c)); // no canonical adoption yet
 await Promise.all([set('customers/'+proposedCustomerId,{name:f.input.address.name,type:'retail',status:'active',mobile:c.waId.slice(-10),mobileNormalized:c.waId.slice(-10)}),db.doc('leads/'+existingLeadId).update({customerId:proposedCustomerId})]);
 const receiptId=visualCheckoutAdoptionId(c),receiptRef=db.doc('automationVisualCheckoutIdentityReceipts/'+receiptId),receipt={schema:1,fingerprint:checkoutDigest(['visual-new-adoption-proof-v1',c,identityPlanDigest,proposedCustomerId,existingLeadId,addressDigest,line.productId,1,'prepaid']),customerId:proposedCustomerId,leadId:existingLeadId,quoteDigest:c.quoteDigest,addressDigest,identityPlanDigest,terms,confirmationMessageId:c.messageId,addressEventId:c.addressEventId,workflowId:c.workflowId,runId:c.runId,createdAt:stamp(now)};
 await receiptRef.set({...receipt,terms:{...terms,unitPaise:terms.unitPaise-1}});await assert.rejects(reserve(c));await receiptRef.set(receipt);
 const result=await reserve(c),i=(await db.doc('automationVisualCheckoutIntents/'+result.reference).get()).data();assert.equal(i.adoptionProof.receiptId,receiptId);assert.equal(i.confirmation.quoteDigest,c.quoteDigest);assert.notEqual(i.quote.quoteDigest,c.quoteDigest);assert.equal(i.quote.customerId,proposedCustomerId);assert.deepEqual((await binding.get()).data().quoteReview,bv.quoteReview);
 const mock=fake(f);await rehearseVisualCheckoutPipeline(db,result.reference,mock.provider,authReader,()=>now);assert.equal(await capture(result.reference,mock,mock.signed(),'evt-adoption-'+f.n),'capture_applied');
 const order=(await db.doc('customerStoreOrders/wav_'+result.reference.slice(4)).get()).data();assert.equal(order.customerId,proposedCustomerId);assert.equal(order.visualCheckout.signedQuoteDigest,c.quoteDigest);assert.equal(order.visualCheckout.quoteDigest,i.quote.quoteDigest);assert.equal(order.visualCheckout.adoptionReceiptId,receiptId);
});
test('native address response digest and accepted form token are rechecked',async()=>{
 const f=await fixture(),address=db.doc('whatsappConversations/'+f.c.conversationId+'/messages/'+f.c.addressEventId),a=(await address.get()).data(),claim=(await db.doc('automationVisualWorkflowClaims/'+f.c.addressEventId).get()).data(),form=db.doc('whatsappLinearWorkflowAccepted/'+hash(f.c.scope.phoneNumberId+':'+claim.sourceEvidence.contextWamid));
 await address.update({'content.flowResponseDigest':hash('tampered')});await assert.rejects(reserve(f.c));await address.set(a);
 await form.update({tokenHash:hash('foreign')});await assert.rejects(reserve(f.c));
});
