import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {Timestamp} from 'firebase-admin/firestore';
const {visualCheckoutDemoDb}=await import('../lib/whatsapp/visualCheckoutIntent.js');
const {rehearseVisualFullCodConfirmation}=await import('../lib/whatsapp/visualFullCodConfirmation.js');
const {quoteVisualFullCod,verifyFullCodQuote,fullCodAcceptanceProjection}=await import('../lib/whatsapp/visualFullCodModel.js');
const db=visualCheckoutDemoDb();after(()=>db.terminate());const hash=x=>createHash('sha256').update(x).digest('hex'),digest=x=>hash(JSON.stringify(x)),stamp=n=>Timestamp.fromMillis(n),now=Math.floor(Date.now()/1000)*1000,secret='synthetic-hmac-secret',merchant='acc_synthetic';
const set=(p,x)=>db.doc(p).set(x);
await set('users/owner',{role:'owner',status:'active'});await set('products/p',{status:'active',sku:'pulp',name:'Synthetic Pulp',hsnCode:'1234',onlinePrice:749,minimumOnlinePrice:700,mrp:849,gstRate:5});
let count=0;
async function fixture({returning=false}={}){
 const n=++count,scope={accountId:'12345'+n,phoneNumberId:'23456'+n},waId='9190000000'+String(n).padStart(2,'0'),customerId='buyer-'+n,leadId='lead-'+n,cid=hash(scope.phoneNumberId+':'+waId),workflowId=randomUUID(),runId=hash('run'+n),graphDigest=hash('graph'+n),runtimeDigest=hash('runtime'+n),providerProofDigest=hash('provider'+n),sc=digest(['automation-authoring-v1',scope.accountId,scope.phoneNumberId]);
 const address={name:'Synthetic Customer',address:'Synthetic road address',city:'Mangalore',state:'Karnataka',pincode:'575002'},signedAddress={...address,quantity:1,mobile:waId.slice(-10)},addressDigest=digest(signedAddress),addressEventId=hash('address-event'+n),outboundWamid='wamid.review'+n,sourceWamid='wamid.confirm'+n,messageId=hash(scope.phoneNumberId+':'+sourceWamid),eventAtMs=now-1000,nonce='confirmNonce'+n,nonceHash=hash(nonce);
 const base={scope,workflowId,version:1,epoch:1,runId,runtimeDigest,conversationId:cid,waIdHash:hash(waId)},identity={...scope,waId,conversationId:cid,customerId,leadId},input={...identity,items:[{productId:'p',quantity:1}],address,paymentMode:'cod'};
 await Promise.all([
  set('customers/'+customerId,{name:address.name,type:'retail',status:'active',mobile:waId.slice(-10),mobileNormalized:waId.slice(-10)}),
  set('leads/'+leadId,{leadNo:'LD-'+n,mobile:waId.slice(-10),source:'WhatsApp',customerId,whatsappConversationId:cid}),
  set('whatsappWorkflowLeadLinks/'+hash(waId.slice(-10)),{leadId}),
  set('whatsappConversations/'+cid,{phoneNumberId:scope.phoneNumberId,waId,lastInboundAt:stamp(eventAtMs)}),
  set('automationWorkflowRuntime/'+sc,{schema:1,mode:'visual_graph_v1',enabled:true,scope,workflowId,version:1,epoch:1,digest:graphDigest,runtimeDigest,executionScope:'single_verified_owner',recipientHash:hash(waId),enabledAtMs:now-100000,expiresAtMs:now+600000,activatedBy:'owner',providerProofDigest}),
  set('automationWorkflows/'+workflowId,{scopeKey:sc,scope,activationState:'active',activeVersion:1,activationEpoch:1,publishedDigest:graphDigest,publishedRuntimeDigest:runtimeDigest,publishedDraftRevision:1}),
  set('automationWorkflows/'+workflowId+'/versions/published-1',{kind:'published_review',capability:'visual_checkout_full_cod_v1',scopeKey:sc,publicationVersion:1,digest:graphDigest,runtimeDigest,sourceDraftRevision:1,createdBy:'owner'}),
  set('automationVisualWorkflowSessions/'+cid,{...base,lastInboundId:messageId,lastInboundAtMs:eventAtMs,expiresAtMs:now+600000}),
  set('automationVisualWorkflowClaims/'+addressEventId,{schema:2,mode:'visual_graph_v1',source:'signed_whatsapp_webhook',...base,messageId:addressEventId,eventAtMs:now-3000,sourceEvidence:{kind:'address_form',addressDigest},addressReview:{schema:1,...base,address:signedAddress,addressDigest,customerId,leadId,expiresAtMs:now+600000}}),
  set('automationVisualWorkflowClaims/'+messageId,{schema:2,mode:'visual_graph_v1',source:'signed_whatsapp_webhook',...base,messageId,eventAtMs,sourceEvidence:{kind:'button',contextWamid:outboundWamid,nonceHash}}),
  set('whatsappConversations/'+cid+'/messages/'+messageId,{direction:'inbound',phoneNumberId:scope.phoneNumberId,waId,wamid:sourceWamid,type:'interactive',content:{replyId:nonce},messageAt:stamp(eventAtMs),visualWorkflowClaimId:messageId,automationControlRevision:0}),
  set('whatsappConversations/'+cid+'/messages/'+hash(scope.phoneNumberId+':'+outboundWamid),{direction:'outbound',phoneNumberId:scope.phoneNumberId,waId,wamid:outboundWamid,messageAt:stamp(now-2000),status:'sent'})
 ]);
 if(returning)await set('sales/sale-history-'+n,{customerId,customerMobile:waId.slice(-10),status:'completed',channel:'store',paymentStatus:'paid',createdAt:stamp(now-1000000),items:[{productId:'p',unitPrice:729,quantity:1}]});
 const quote=await db.runTransaction(tx=>quoteVisualFullCod(db,tx,input));
 await set('whatsappLinearWorkflowAccepted/'+hash(scope.phoneNumberId+':'+outboundWamid),{schema:2,mode:'visual_graph_v1',...base,outboundWamid,choices:[{nonceHash,choiceId:'confirm_order'}],quoteReview:{quoteInput:input,quoteDigest:quote.quoteDigest,addressEventId,addressDigest,confirmNonceHash:nonceHash}});
 return {input,quote,c:{scope,waId,conversationId:cid,workflowId,version:1,epoch:1,runId,graphDigest,runtimeDigest,addressEventId,messageId,outboundWamid,eventAtMs,controlRevision:0,quoteDigest:quote.quoteDigest},n};
}

const confirm=c=>db.runTransaction(tx=>rehearseVisualFullCodConfirmation(db,tx,c,now));
test('full COD uses active MRP, no advance or capture; exact signed confirmation creates one unpaid order and one receipt',async()=>{
 const f=await fixture({returning:true});assert.equal(f.quote.totalPaise,84900);assert.equal(f.quote.advancePaise,0);assert.equal(f.quote.collectiblePaise,84900);assert.ok(verifyFullCodQuote(f.quote));
 const pair=await Promise.all([confirm(f.c),confirm(f.c)]);assert.equal(pair[0].orderId,pair[1].orderId);assert.equal(pair.filter(x=>x.replayed).length,1);
 const o=(await db.doc('customerStoreOrders/'+pair[0].orderId).get()).data();assert.equal(o.status,'cod_pending_stock_check');assert.equal(o.total,849);assert.deepEqual(o.payment,{provider:'cod',method:'cod',status:'awaiting_collection',paidPaise:0,collectiblePaise:84900});assert.equal(o.paidAt,undefined);assert.equal(o.payment.orderId,undefined);assert.equal(o.payment.paymentId,undefined);
 const a=fullCodAcceptanceProjection(o,84900);assert.deepEqual(a.sale,{paymentMode:'COD',paymentStatus:'unpaid',paidAmount:0,balanceDue:849,sourcePaymentId:null});assert.deepEqual(a.dispatch,{codAmount:849,shippingCharge:0});
 assert.throws(()=>fullCodAcceptanceProjection({...o,paidAt:stamp(now)},84900));assert.throws(()=>fullCodAcceptanceProjection({...o,payment:{...o.payment,status:'captured'}},84900));assert.throws(()=>fullCodAcceptanceProjection(o,74900));assert.throws(()=>fullCodAcceptanceProjection({...o,payment:{...o.payment,paidPaise:10000}},84900));
 assert.equal((await db.collection('automationVisualCodConfirmationReceipts').get()).size,1);assert.equal((await db.collection('sales').where('sourceOrderId','==',pair[0].orderId).get()).size,0);assert.equal((await db.doc('dispatchOrders/online_'+pair[0].orderId).get()).exists,false);
});
test('changed price, STOP, forged contextual signed address and inactive graph reject without creating any additional order',async()=>{
 const f=await fixture();await db.doc('products/p').update({mrp:850});await assert.rejects(confirm(f.c));await db.doc('products/p').update({mrp:849});
 const stopped=await fixture();await db.doc('automationVisualWorkflowStops/'+stopped.c.conversationId).set({stopped:true});await assert.rejects(confirm(stopped.c));
 const tampered=await fixture();await db.doc('automationVisualWorkflowClaims/'+tampered.c.addressEventId).update({'addressReview.address.quantity':2});await assert.rejects(confirm(tampered.c));
 const inactive=await fixture();await db.doc('automationWorkflows/'+inactive.c.workflowId).update({activationState:'paused'});await assert.rejects(confirm(inactive.c));
 assert.equal((await db.collection('automationVisualCodConfirmationReceipts').get()).size,1);assert.equal((await db.collection('customerStoreOrders').get()).size,1);
});
test('actual MRP change is respected only in a new reviewed quote; no invented delivery fee',async()=>{
 await db.doc('products/p').update({mrp:899});const f=await fixture();assert.equal(f.quote.totalPaise,89900);assert.equal(f.quote.collectiblePaise,89900);
 await db.doc('products/p').update({mrp:499});await assert.rejects(db.runTransaction(tx=>quoteVisualFullCod(db,tx,f.input)));await db.doc('products/p').update({mrp:849});
});

const {rehearseFullCodOnlineAcceptance}=await import('../lib/customerStore/acceptOnlineOrder.js');
test('existing shared ONL acceptance transaction creates exactly one unpaid invoice, stock deduction and full COD dispatch',async()=>{
 const f=await fixture();const {orderId}=await confirm(f.c);const ref=db.doc('customerStoreOrders/'+orderId),before=(await ref.get()).data();
 await set('users/telecaller',{role:'telecaller',status:'active'});await assert.rejects(rehearseFullCodOnlineAcceptance(db,{auth:{uid:'telecaller'},data:{orderId}}));
 const request={auth:{uid:'owner'},data:{orderId}};await ref.update({items:[{...before.items[0],unitPrice:800,lineTotal:800}],total:800,subtotal:800,'payment.collectiblePaise':80000});await assert.rejects(rehearseFullCodOnlineAcceptance(db,request));await ref.set(before);
 const batch={productId:'p',status:'active',remainingQty:2,batchNo:'synthetic',expiryDate:'2031-12-31',receivedDate:'2026-12-01',warehouseType:'online',warehouseId:'online'};await set('posStockBatches/cod-batch',batch);await set('inventoryBatches/cod-batch',batch);
 const pair=await Promise.all([rehearseFullCodOnlineAcceptance(db,request),rehearseFullCodOnlineAcceptance(db,request)]);assert.equal(pair[0].saleId,pair[1].saleId);assert.equal(pair[0].invoiceNo,pair[1].invoiceNo);assert.match(pair[0].invoiceNo,/^ONL-/);
 const o=(await ref.get()).data(),sale=(await db.doc('sales/'+pair[0].saleId).get()).data(),dispatch=(await db.doc('dispatchOrders/'+pair[0].saleId).get()).data();assert.equal(o.status,'accepted');assert.equal(o.payment.status,'awaiting_collection');assert.equal(sale.paymentMode,'COD');assert.equal(sale.paymentStatus,'unpaid');assert.equal(sale.paidAmount,0);assert.equal(sale.balanceDue,849);assert.equal(sale.total,849);assert.equal(sale.sourcePaymentId,null);assert.equal(dispatch.codAmount,849);assert.equal(dispatch.status,'pending');assert.equal((await db.doc('posStockBatches/cod-batch').get()).get('remainingQty'),1);assert.equal((await db.doc('inventoryBatches/cod-batch').get()).get('remainingQty'),1);
 assert.equal((await db.collection('sales').where('sourceOrderId','==',orderId).get()).size,1);assert.equal((await ref.collection('statusHistory').get()).size,1);assert.equal((await db.doc('customers/'+f.input.customerId).get()).get('lastPurchaseAt'),undefined);assert.equal((await db.collection('customerReceipts').get()).size,0);
});
