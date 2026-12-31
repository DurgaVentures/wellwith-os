import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomUUID,createHash} from 'node:crypto';
import {Timestamp,getFirestore} from 'firebase-admin/firestore';
import {initializeApp} from 'firebase-admin/app';
const {visualCheckoutDemoDb,reserveVisualCheckoutInTransaction,rehearseVisualCheckoutPipeline,rehearseVisualCheckoutCapture}=await import('../lib/whatsapp/visualCheckoutIntent.js');
const {quoteVisualCheckout,checkoutDigest}=await import('../lib/whatsapp/visualCheckoutQuote.js');
const {quoteVisualFullCod}=await import('../lib/whatsapp/visualFullCodModel.js');
const {rehearseVisualFullCodConfirmation}=await import('../lib/whatsapp/visualFullCodConfirmation.js');
const {buildPaymentLinkRequest,buildOwnerVerificationRequest}=await import('../lib/whatsapp/paymentLinkProvider.js');
const {buildVisualCheckoutLinkRequest,validVisualCheckoutReference,razorpayVisualCheckoutLinkProvider,visualCheckoutCtaPayload,sendVisualCheckoutPaymentLink}=await import('../lib/whatsapp/visualCheckoutProvider.js');
const project='demo-visual-checkout-customer-transport';assert.equal(process.env.GCLOUD_PROJECT,project);assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FUNCTIONS_EMULATOR,'true');const db=getFirestore(initializeApp({projectId:project}));after(()=>db.terminate());const hash=x=>createHash('sha256').update(x).digest('hex'),digest=x=>hash(JSON.stringify(x)),stamp=n=>Timestamp.fromMillis(n),now=Math.floor(Date.now()/1000)*1000,secret='synthetic-hmac-secret',merchant='acc_synthetic';
const set=(p,x)=>db.doc(p).set(x);const owners=new Map();const authReader={getUser:async uid=>{if(!owners.has(uid))throw Error('Unknown synthetic owner');return {uid,disabled:false,phoneNumber:'+'+owners.get(uid),providerData:[]};},getUserByPhoneNumber:async phone=>{const pair=[...owners].find(x=>'+'+x[1]===phone);if(!pair)throw Object.assign(Error('No owner'),{code:'auth/user-not-found'});return {uid:pair[0],disabled:false,phoneNumber:phone,providerData:[]};}};
 const {customerActivationDigest,customerActivationPath}=await import('../lib/whatsapp/visualCheckoutCustomerExecution.js');
const {expectedMerchantReviewDigest}=await import('../lib/whatsapp/visualCheckoutMerchantReadiness.js');
const {visualCheckoutKeyBindingDigest}=await import('../lib/whatsapp/visualCheckoutIntent.js');
const {handleVisualCheckoutPaymentEvent}=await import('../lib/whatsapp/visualCheckoutCaptureRoute.js');
const keyId='rzp_live_synthetic',keyBindingDigest=visualCheckoutKeyBindingDigest(keyId);const executionScope='customer_checkout_live';
 await set('whatsappWorkflowRuntime/crmLead',{enabled:false});await set('whatsappWorkflowRuntime/adInquiryEvidence',{enabled:false,prepaidEnabled:false});
await set('users/owner',{role:'owner',status:'active'});await set('products/p',{status:'active',sku:'pulp',name:'Synthetic Pulp',hsnCode:'1234',onlinePrice:749,minimumOnlinePrice:700,mrp:849,gstRate:5});
let count=0;
async function fixture({returning=false,paymentMode='prepaid'}={}){
 const n=++count,scope={accountId:'1024692244044681',phoneNumberId:'23456'+n},waId='9190000000'+String(n).padStart(2,'0'),customerId='buyer-'+n,leadId='lead-'+n,cid=hash(scope.phoneNumberId+':'+waId),workflowId=randomUUID(),runId=hash('run'+n),graphDigest=hash('graph'+n),runtimeDigest=hash('runtime'+n),jobId=hash('checkout-job'+n),sc=digest(['automation-authoring-v1',scope.accountId,scope.phoneNumberId]);
 const address={name:'Synthetic Customer',address:'Synthetic road address',city:'Mangalore',state:'Karnataka',pincode:'575002'},signedAddress={...address,quantity:1,mobile:waId.slice(-10)},addressDigest=digest(signedAddress),addressWamid='wamid.address'+n,formContextWamid='wamid.form'+n,formResponseDigest=hash('form-response'+n),formTokenHash=hash('form-token'+n),formSchemaDigest=hash('form-schema'+n),formConfigDigest=hash('form-config'+n),addressEventId=hash(scope.phoneNumberId+':'+addressWamid),outboundWamid='wamid.review'+n,sourceWamid='wamid.confirm'+n,messageId=hash(scope.phoneNumberId+':'+sourceWamid),eventAtMs=now-1000,nonce='confirmNonce'+n,nonceHash=hash(nonce);
 const ownerUid='synthetic-admin-'+n;await set('users/'+ownerUid,{role:'super_admin',status:'active'});
 const consumedAtMs=now-100000,merchantBase={schema:1,source:'credential_verified_owner_attested_account',accountEvidence:'owner_attested_expected',reviewed:true,scope,workflowId,expectedVersion:1,expectedRuntimeDigest:runtimeDigest,ownerUid,merchantAccountId:merchant,keyBindingDigest,credentialProofId:hash('credential-id'+n),credentialProofDigest:hash('credential-proof'+n),receiptEventDigest:hash('old-event'+n)},providerProofDigest=expectedMerchantReviewDigest(merchantBase);
 const activationBase={schema:1,executionScope,scope,workflowId,version:1,epoch:1,graphDigest,runtimeDigest,activatedBy:ownerUid,enabledAtMs:consumedAtMs,merchantAccountId:merchant,keyBindingDigest,providerProofDigest},customerActivationProofDigest=customerActivationDigest(activationBase),activation={...activationBase,activationProofDigest:customerActivationProofDigest};
 const ownerBound={executionScope,customerActivationProofDigest},base={scope,workflowId,version:1,epoch:1,runId,runtimeDigest,conversationId:cid,waIdHash:hash(waId),...ownerBound},identity={...scope,waId,conversationId:cid,customerId,leadId},input={...identity,items:[{productId:'p',quantity:1}],address,paymentMode};
 await Promise.all([
  set(customerActivationPath(scope,1),{...activation,createdAt:stamp(consumedAtMs)}),
  set(customerActivationPath(scope,1)+'/runs/'+runId,{schema:1,scopeKey:sc,workflowId,version:1,epoch:1,...ownerBound,runId,conversationId:cid,waIdHash:hash(waId),initialMessageId:hash('initial'+n),assignNodeId:'assign',followUpNodeId:'followup'}),
  set('whatsappConversations/'+cid+'/messages/'+addressEventId,{direction:'inbound',type:'interactive',wamid:addressWamid,phoneNumberId:scope.phoneNumberId,waId,visualWorkflowClaimId:addressEventId,visualCustomerCheckoutEvidenceId:addressEventId,messageAt:stamp(now-3000),content:{flowResponseDigest:formResponseDigest}}),
  set('whatsappLinearWorkflowAccepted/'+hash(scope.phoneNumberId+':'+formContextWamid),{schema:2,mode:'visual_graph_v1',...base,nodeId:'address-form',outboundWamid:formContextWamid,tokenHash:formTokenHash,flowId:'123456789',schemaDigest:formSchemaDigest,configDigest:formConfigDigest}),
  set('whatsappConversations/'+cid+'/messages/'+hash(scope.phoneNumberId+':'+formContextWamid),{direction:'outbound',phoneNumberId:scope.phoneNumberId,waId,wamid:formContextWamid,status:'sent',messageAt:stamp(now-4000)}),
  set('customers/'+customerId,{name:address.name,type:'retail',status:'active',mobile:waId.slice(-10),mobileNormalized:waId.slice(-10)}),
  set('leads/'+leadId,{leadNo:'LD-'+n,mobile:waId.slice(-10),source:'WhatsApp',customerId,whatsappConversationId:cid}),
  set('whatsappWorkflowLeadLinks/'+hash(waId.slice(-10)),{leadId}),
  set('whatsappConversations/'+cid,{phoneNumberId:scope.phoneNumberId,waId,lastInboundAt:stamp(eventAtMs)}),
  set('automationWorkflowRuntime/'+sc,{schema:1,mode:'visual_graph_v1',enabled:true,scope,workflowId,version:1,epoch:1,digest:graphDigest,runtimeDigest,executionScope,enabledAtMs:consumedAtMs,activatedBy:ownerUid,customerActivationProofDigest,checkoutProviderProofDigest:providerProofDigest}),
  set('automationWorkflows/'+workflowId,{scopeKey:sc,scope,activationState:'active',activeVersion:1,activationEpoch:1,publishedDigest:graphDigest,publishedRuntimeDigest:runtimeDigest,publishedDraftRevision:1}),
  set('automationWorkflows/'+workflowId+'/versions/published-1',{kind:'published_review',capability:'visual_checkout_v1',scopeKey:sc,publicationVersion:1,digest:graphDigest,runtimeDigest,sourceDraftRevision:1,createdBy:ownerUid,formAssets:[{nodeId:'address-form',binding:{flowId:'123456789',schemaDigest:formSchemaDigest,configDigest:formConfigDigest}}]}),
  set('automationVisualCheckoutProviderProofs/'+sc,{...merchantBase,providerProofDigest,version:1,epoch:1}),
  set('automationVisualWorkflowSessions/'+cid,{...base,state:'awaiting_checkout',pendingJobId:jobId,lastInboundId:messageId,lastInboundAtMs:eventAtMs,expiresAtMs:now+600000}),
  set('automationVisualWorkflowClaims/'+addressEventId,{schema:2,mode:'visual_graph_v1',source:'signed_whatsapp_webhook',...base,messageId:addressEventId,eventAtMs:now-3000,entry:{nodeId:'address-form',sourceHandle:'submitted'},sourceEvidence:{kind:'address_form',addressDigest,contextWamid:formContextWamid,tokenHash:formTokenHash,responseDigest:formResponseDigest},addressReview:{schema:1,...base,address:signedAddress,addressDigest,customerId,leadId,expiresAtMs:now+600000}}),
  set('automationVisualWorkflowClaims/'+messageId,{schema:2,mode:'visual_graph_v1',source:'signed_whatsapp_webhook',...base,state:'queued',jobId,messageId,eventAtMs,sourceEvidence:{kind:'button',contextWamid:outboundWamid,nonceHash}}),
  set('whatsappConversations/'+cid+'/messages/'+messageId,{direction:'inbound',phoneNumberId:scope.phoneNumberId,waId,wamid:sourceWamid,type:'interactive',content:{replyId:nonce},messageAt:stamp(eventAtMs),visualWorkflowClaimId:messageId,visualCustomerCheckoutEvidenceId:messageId,automationControlRevision:0}),
  set('whatsappConversations/'+cid+'/messages/'+hash(scope.phoneNumberId+':'+outboundWamid),{direction:'outbound',phoneNumberId:scope.phoneNumberId,waId,wamid:outboundWamid,messageAt:stamp(now-2000),status:'sent'})
 ]);
 if(returning)await set('sales/sale-history-'+n,{customerId,customerMobile:waId.slice(-10),status:'completed',channel:'store',paymentStatus:'paid',createdAt:stamp(now-1000000),items:[{productId:'p',unitPrice:729,quantity:1}]});
 const quote=await db.runTransaction(tx=>paymentMode==='cod'?quoteVisualFullCod(db,tx,input):quoteVisualCheckout(db,tx,input));
 await set('whatsappLinearWorkflowAccepted/'+hash(scope.phoneNumberId+':'+outboundWamid),{schema:2,mode:'visual_graph_v1',...base,outboundWamid,choices:[{nonceHash,choiceId:'confirm_order'}],quoteReview:{schema:1,...base,productId:'p',quantity:1,paymentMode:input.paymentMode,customerId,leadId,quoteDigest:quote.quoteDigest,addressEventId,addressDigest,confirmNonceHash:nonceHash,expiresAtMs:now+600000}});
 return {input,quote,c:{scope,waId,conversationId:cid,workflowId,version:1,epoch:1,runId,graphDigest,runtimeDigest,addressEventId,messageId,outboundWamid,eventAtMs,controlRevision:0,quoteDigest:quote.quoteDigest,...ownerBound},n,activation,sc};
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
const capture=(r,f,wire=f.signed(),ev='evt-fixture')=>rehearseVisualCheckoutCapture(db,r,wire.raw,wire.sig,secret,ev,f.provider,now,keyId);

test('exact customer live provenance, key binding, stop after link and provider capture replay',async()=>{
 const f=await fixture(),a=await reserve(f.c),provider=fake(f);
 await assert.rejects(rehearseVisualCheckoutPipeline(db,a.reference,provider.provider,authReader,()=>now,'rzp_live_wrongkey'));
 assert.deepEqual(provider.counts(),{created:0,sent:0,recovered:0});
 assert.equal(await rehearseVisualCheckoutPipeline(db,a.reference,provider.provider,authReader,()=>now,keyId),'sent');
 assert.deepEqual(provider.counts(),{created:1,sent:1,recovered:0});
 assert.equal((await db.collection('customerStoreOrders').get()).size,0);
 await set('automationWorkflowRuntime/'+f.sc,{enabled:false,epoch:2});
 await db.doc('automationWorkflows/'+f.c.workflowId).update({activationState:'off',activeVersion:null,activationEpoch:2});
 const wire=provider.signed(),event=JSON.parse(wire.raw.toString('utf8')),calls=[];
 const fetcher=async (url,opts)=>{assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(opts.headers.Authorization,'Basic '+Buffer.from(keyId+':synthetic-secret').toString('base64'));const path=new URL(url).pathname;calls.push(path);const id=path.split('/').at(-1),v=path.includes('/payment_links/')?await provider.provider.link(id):path.includes('/payments/')?await provider.provider.payment(id):await provider.provider.order(id);return new Response(JSON.stringify(v),{status:200});};
 assert.equal(await handleVisualCheckoutPaymentEvent(db,event,wire.raw,wire.sig,secret,'evt-wrong-key',now,{keyId:'rzp_live_wrongkey',keySecret:'synthetic-secret',fetcher}),'provider_unavailable');assert.equal(calls.length,0);
 const wrong=provider.signed('acc_wrong');assert.equal(await handleVisualCheckoutPaymentEvent(db,JSON.parse(wrong.raw.toString()),wrong.raw,wrong.sig,secret,'evt-wrong-account',now,{keyId,keySecret:'synthetic-secret',fetcher}),'held');assert.equal(calls.length,0);
 const captureOne=()=>handleVisualCheckoutPaymentEvent(db,event,wire.raw,wire.sig,secret,'evt-live-capture',now,{keyId,keySecret:'synthetic-secret',fetcher});
 assert.deepEqual(await Promise.all([captureOne(),captureOne()]),['capture_applied','capture_applied']);assert.equal((await db.collection('customerStoreOrders').get()).size,1);assert.equal(calls.length,6);
 const order=(await db.collection('customerStoreOrders').get()).docs[0];assert.equal(order.get('payment.status'),'captured');assert.equal(order.get('visualCheckout.customerActivationProofDigest'),f.activation.activationProofDigest);
});
test('customer provenance cannot be fabricated and pause blocks new link',async()=>{
 const f=await fixture();const key='automationVisualWorkflowClaims/'+f.c.messageId;
 await db.doc(key).update({customerActivationProofDigest:hash('foreign')});await assert.rejects(reserve(f.c));await db.doc(key).update({customerActivationProofDigest:f.c.customerActivationProofDigest});
 const a=await reserve(f.c),provider=fake(f);await set('automationVisualWorkflowStops/'+f.c.conversationId,{stopped:true});
 await assert.rejects(rehearseVisualCheckoutPipeline(db,a.reference,provider.provider,authReader,()=>now,keyId));assert.deepEqual(provider.counts(),{created:0,sent:0,recovered:0});
});

test('customer live COD creates one unpaid order, gross collectible and no Razorpay evidence',async()=>{
 const f=await fixture({paymentMode:'cod'});assert.equal(f.quote.totalPaise,84900);assert.equal(f.quote.advancePaise,0);
 const confirm=()=>db.runTransaction(tx=>rehearseVisualFullCodConfirmation(db,tx,f.c,now,authReader));
 const pair=await Promise.all([confirm(),confirm()]);assert.equal(pair[0].orderId,pair[1].orderId);assert.equal(pair.filter(x=>x.replayed).length,1);
 const order=(await db.doc('customerStoreOrders/'+pair[0].orderId).get()).data();assert.equal(order.status,'cod_pending_stock_check');assert.equal(order.payment.status,'awaiting_collection');assert.equal(order.payment.paidPaise,0);assert.equal(order.payment.collectiblePaise,84900);assert.equal(order.payment.paymentId,undefined);assert.equal(order.visualCheckout.customerActivationProofDigest,f.activation.activationProofDigest);
 const receipt=(await db.doc('automationVisualCodConfirmationReceipts/'+order.visualCheckout.confirmationDigest).get()).data();assert.equal(receipt.customerActivationProofDigest,f.activation.activationProofDigest);
});
test('captured funds with foreign immutable activation are held for review rather than order',async()=>{
 const f=await fixture(),a=await reserve(f.c),provider=fake(f);assert.equal(await rehearseVisualCheckoutPipeline(db,a.reference,provider.provider,authReader,()=>now,keyId),'sent');
 await db.doc(customerActivationPath(f.c.scope,f.c.epoch)).update({merchantAccountId:'acc_foreign'});
 const w=provider.signed();assert.equal(await capture(a.reference,provider,w,'evt-altered-activation'),'capture_review');
 assert.equal((await db.doc('customerStoreOrders/wav_'+a.reference.slice(4)).get()).exists,false);
 const intent=(await db.doc('automationVisualCheckoutIntents/'+a.reference).get()).data();assert.equal(intent.reviewReason,'activation_review');
});
