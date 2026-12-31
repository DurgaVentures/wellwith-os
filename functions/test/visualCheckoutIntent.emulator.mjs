import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomUUID,createHash} from 'node:crypto';
import {Timestamp} from 'firebase-admin/firestore';
const {visualCheckoutDemoDb,reserveVisualCheckoutInTransaction,rehearseVisualCheckoutPipeline,rehearseVisualCheckoutCapture}=await import('../lib/whatsapp/visualCheckoutIntent.js');
const {quoteVisualCheckout}=await import('../lib/whatsapp/visualCheckoutQuote.js');
const {reviewVisualCodDeposit,codDepositSplit}=await import('../lib/whatsapp/visualCodDepositReview.js');
const {buildVisualCheckoutLinkRequest,buildPaymentLinkRequest,buildOwnerVerificationRequest,validVisualCheckoutReference}=await import('../lib/whatsapp/paymentLinkProvider.js');
const db=visualCheckoutDemoDb();after(()=>db.terminate());const hash=x=>createHash('sha256').update(x).digest('hex'),digest=x=>hash(JSON.stringify(x)),stamp=n=>Timestamp.fromMillis(n),now=Math.floor(Date.now()/1000)*1000,secret='synthetic-hmac-secret',merchant='acc_synthetic';
const set=(p,x)=>db.doc(p).set(x);
await set('users/owner',{role:'owner',status:'active'});await set('products/p',{status:'active',sku:'pulp',name:'Synthetic Pulp',hsnCode:'1234',onlinePrice:749,minimumOnlinePrice:700,mrp:849,gstRate:5});
let count=0;
async function fixture({returning=false}={}){
 const n=++count,scope={accountId:'12345'+n,phoneNumberId:'23456'+n},waId='9190000000'+String(n).padStart(2,'0'),customerId='buyer-'+n,leadId='lead-'+n,cid=hash(scope.phoneNumberId+':'+waId),workflowId=randomUUID(),runId=hash('run'+n),graphDigest=hash('graph'+n),runtimeDigest=hash('runtime'+n),providerProofDigest=hash('provider'+n),sc=digest(['automation-authoring-v1',scope.accountId,scope.phoneNumberId]);
 const address={name:'Synthetic Customer',address:'Synthetic road address',city:'Mangalore',state:'Karnataka',pincode:'575002'},signedAddress={...address,quantity:1,mobile:waId.slice(-10)},addressDigest=digest(signedAddress),addressEventId=hash('address-event'+n),outboundWamid='wamid.review'+n,sourceWamid='wamid.confirm'+n,messageId=hash(scope.phoneNumberId+':'+sourceWamid),eventAtMs=now-1000,nonce='confirmNonce'+n,nonceHash=hash(nonce);
 const base={scope,workflowId,version:1,epoch:1,runId,runtimeDigest,conversationId:cid,waIdHash:hash(waId)},identity={...scope,waId,conversationId:cid,customerId,leadId},input={...identity,items:[{productId:'p',quantity:1}],address,paymentMode:'prepaid'};
 await Promise.all([
  set('customers/'+customerId,{name:address.name,type:'retail',status:'active',mobile:waId.slice(-10),mobileNormalized:waId.slice(-10)}),
  set('leads/'+leadId,{leadNo:'LD-'+n,mobile:waId.slice(-10),source:'WhatsApp',customerId,whatsappConversationId:cid}),
  set('whatsappWorkflowLeadLinks/'+hash(waId.slice(-10)),{leadId}),
  set('whatsappConversations/'+cid,{phoneNumberId:scope.phoneNumberId,waId,lastInboundAt:stamp(eventAtMs)}),
  set('automationWorkflowRuntime/'+sc,{schema:1,mode:'visual_graph_v1',enabled:true,scope,workflowId,version:1,epoch:1,digest:graphDigest,runtimeDigest,executionScope:'single_verified_owner',recipientHash:hash(waId),enabledAtMs:now-100000,expiresAtMs:now+600000,activatedBy:'owner',providerProofDigest}),
  set('automationWorkflows/'+workflowId,{scopeKey:sc,scope,activationState:'active',activeVersion:1,activationEpoch:1,publishedDigest:graphDigest,publishedRuntimeDigest:runtimeDigest,publishedDraftRevision:1}),
  set('automationWorkflows/'+workflowId+'/versions/published-1',{kind:'published_review',capability:'visual_checkout_prepaid_v1',scopeKey:sc,publicationVersion:1,digest:graphDigest,runtimeDigest,sourceDraftRevision:1,createdBy:'owner'}),
  set('automationVisualCheckoutProviderProofs/'+sc,{schema:1,protocol:'visual_checkout_prepaid_v1',scope,workflowId,version:1,epoch:1,reviewed:true,merchantAccountId:merchant,providerProofDigest}),
  set('automationVisualWorkflowSessions/'+cid,{...base,lastInboundId:messageId,lastInboundAtMs:eventAtMs,expiresAtMs:now+600000}),
  set('automationVisualWorkflowClaims/'+addressEventId,{schema:2,mode:'visual_graph_v1',source:'signed_whatsapp_webhook',...base,messageId:addressEventId,eventAtMs:now-3000,sourceEvidence:{kind:'address_form',addressDigest},addressReview:{schema:1,...base,address:signedAddress,addressDigest,customerId,leadId,expiresAtMs:now+600000}}),
  set('automationVisualWorkflowClaims/'+messageId,{schema:2,mode:'visual_graph_v1',source:'signed_whatsapp_webhook',...base,messageId,eventAtMs,sourceEvidence:{kind:'button',contextWamid:outboundWamid,nonceHash}}),
  set('whatsappConversations/'+cid+'/messages/'+messageId,{direction:'inbound',phoneNumberId:scope.phoneNumberId,waId,wamid:sourceWamid,type:'interactive',content:{replyId:nonce},messageAt:stamp(eventAtMs),visualWorkflowClaimId:messageId,automationControlRevision:0}),
  set('whatsappConversations/'+cid+'/messages/'+hash(scope.phoneNumberId+':'+outboundWamid),{direction:'outbound',phoneNumberId:scope.phoneNumberId,waId,wamid:outboundWamid,messageAt:stamp(now-2000),status:'sent'})
 ]);
 if(returning)await set('sales/sale-history-'+n,{customerId,customerMobile:waId.slice(-10),status:'completed',channel:'store',paymentStatus:'paid',createdAt:stamp(now-1000000),items:[{productId:'p',unitPrice:729,quantity:1}]});
 const quote=await db.runTransaction(tx=>quoteVisualCheckout(db,tx,input));
 await set('whatsappLinearWorkflowAccepted/'+hash(scope.phoneNumberId+':'+outboundWamid),{schema:2,mode:'visual_graph_v1',...base,outboundWamid,choices:[{nonceHash,choiceId:'confirm_order'}],quoteReview:{quoteInput:input,quoteDigest:quote.quoteDigest,addressEventId,addressDigest,confirmNonceHash:nonceHash}});
 return {input,quote,c:{scope,waId,conversationId:cid,workflowId,version:1,epoch:1,runId,graphDigest,runtimeDigest,addressEventId,messageId,outboundWamid,eventAtMs,controlRevision:0,quoteDigest:quote.quoteDigest},n};
}
const reserve=c=>db.runTransaction(tx=>reserveVisualCheckoutInTransaction(db,tx,c,now));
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
 const f=await fixture();assert.equal(f.quote.totalPaise,74900);const cod=await db.runTransaction(tx=>reviewVisualCodDeposit(db,tx,f.input));assert.equal(cod.totalPaise,84900);assert.equal(cod.advanceDuePaise,10000);assert.equal(cod.collectiblePaise,74900);assert.equal(cod.advanceCapturedPaise,0);
 const [a,b]=await Promise.all([reserve(f.c),reserve(f.c)]);assert.equal(a.reference,b.reference);assert.equal([a,b].filter(x=>x.replayed).length,1);assert.ok(validVisualCheckoutReference(a.reference));
 assert.throws(()=>buildPaymentLinkRequest({reference:a.reference,totalPaise:74900,createdAtMs:now,expiresAtMs:now+600000}));assert.throws(()=>buildOwnerVerificationRequest({reference:a.reference,totalPaise:100,createdAtMs:now,expiresAtMs:now+1800000}));
 const provider=fake(f);assert.equal(await rehearseVisualCheckoutPipeline(db,a.reference,provider.provider,()=>now),'sent');assert.equal(await rehearseVisualCheckoutPipeline(db,a.reference,provider.provider,()=>now),'sent');assert.deepEqual(provider.counts(),{created:1,sent:1,recovered:0});
 assert.equal((await db.collection('customerStoreOrders').get()).size,0);
 assert.equal(await capture(a.reference,provider,provider.signed('acc_wrong')),'held');
 const wrong=provider.signed(merchant,x=>({...x,payload:{...x.payload,payment:{entity:{...x.payload.payment.entity,amount:10000}}}}));assert.equal(await capture(a.reference,provider,wrong),'held');
 const outcomes=await Promise.all([capture(a.reference,provider,provider.signed(),'evt-one'),capture(a.reference,provider,provider.signed(),'evt-one')]);assert.deepEqual(outcomes,['capture_applied','capture_applied']);
 assert.equal(await capture(a.reference,provider,provider.signed(),'evt-two'),'already_captured');
 const order=(await db.collection('customerStoreOrders').get()).docs;assert.equal(order.length,1);assert.equal(order[0].get('total'),749);assert.equal(order[0].get('status'),'paid_pending_stock_check');assert.equal(order[0].get('payment.status'),'captured');assert.equal((await db.collection('sales').get()).size,0);
});
test('returning price, unknown create recovery only, pause blocks before provider and capture quote drift review',async()=>{
 const f=await fixture({returning:true});assert.equal(f.quote.totalPaise,72900);
 const a=await reserve(f.c),mock=fake(f,{unknown:true});assert.equal(await rehearseVisualCheckoutPipeline(db,a.reference,mock.provider,()=>now),'create_unknown');
 assert.equal(await rehearseVisualCheckoutPipeline(db,a.reference,mock.provider,()=>now),'sent');assert.deepEqual(mock.counts(),{created:1,sent:1,recovered:1});
 await db.doc('products/p').update({name:'Changed product'});assert.equal(await capture(a.reference,mock,mock.signed(),'evt-drift'),'capture_review');assert.equal((await db.collection('customerStoreOrders').get()).size,1);
 const g=await fixture();const b=await reserve(g.c),blocked=fake(g);await set('whatsappConversationAutomationControls/'+g.c.conversationId,{schema:1,revision:1,mode:'paused',changedAt:stamp(now),stoppedAt:null});
 await assert.rejects(rehearseVisualCheckoutPipeline(db,b.reference,blocked.provider,()=>now));assert.equal(blocked.counts().created,0);
});
test('tampered signed address quantity, STOP and foreign provider claim fail closed; COD never writes order',async()=>{
 const f=await fixture();await db.doc('automationVisualWorkflowClaims/'+f.c.addressEventId).update({'addressReview.address.quantity':2});await assert.rejects(reserve(f.c));
 const g=await fixture();await set('whatsappAdStops/'+g.c.conversationId,{stop:true});await assert.rejects(reserve(g.c));
 const h=await fixture();const r=await reserve(h.c),mock=fake(h);await rehearseVisualCheckoutPipeline(db,r.reference,mock.provider,()=>now);await set('whatsappPaymentLinkClaims/'+hash('payment:pay_synthetic'+h.n),{reference:'wwl_foreign'});assert.equal(await capture(r.reference,mock,mock.signed(),'evt-foreign'),'held_foreign_payment');
 assert.throws(()=>codDepositSplit(10000,0));assert.throws(()=>codDepositSplit(84900,5200));assert.equal((await db.collection('customerStoreOrders').get()).size,1);
});
