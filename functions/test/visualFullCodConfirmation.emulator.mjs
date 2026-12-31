import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {Timestamp} from 'firebase-admin/firestore';
const {checkoutDigest}=await import('../lib/whatsapp/visualCheckoutQuote.js');
const {visualCheckoutDemoDb}=await import('../lib/whatsapp/visualCheckoutIntent.js');
const {rehearseVisualFullCodConfirmation}=await import('../lib/whatsapp/visualFullCodConfirmation.js');
const {quoteVisualFullCod,verifyFullCodQuote,fullCodAcceptanceProjection}=await import('../lib/whatsapp/visualFullCodModel.js');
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
 const ownerBound={ownerChallengeId:challengeId,ownerProofDigest},base={scope,workflowId,version:1,epoch:1,runId,runtimeDigest,conversationId:cid,waIdHash:hash(waId),...ownerBound},identity={...scope,waId,conversationId:cid,customerId,leadId},input={...identity,items:[{productId:'p',quantity:1}],address,paymentMode:'cod'};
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
  set('automationVisualWorkflowSessions/'+cid,{...base,state:'awaiting_checkout',pendingJobId:jobId,lastInboundId:messageId,lastInboundAtMs:eventAtMs,expiresAtMs:now+600000}),
  set('automationVisualWorkflowClaims/'+addressEventId,{schema:2,mode:'visual_graph_v1',source:'signed_whatsapp_webhook',...base,messageId:addressEventId,eventAtMs:now-3000,entry:{nodeId:'address-form',sourceHandle:'submitted'},sourceEvidence:{kind:'address_form',addressDigest,contextWamid:formContextWamid,tokenHash:formTokenHash,responseDigest:formResponseDigest},addressReview:{schema:1,...base,address:signedAddress,addressDigest,customerId,leadId,expiresAtMs:now+600000}}),
  set('automationVisualWorkflowClaims/'+messageId,{schema:2,mode:'visual_graph_v1',source:'signed_whatsapp_webhook',...base,state:'queued',jobId,messageId,eventAtMs,sourceEvidence:{kind:'button',contextWamid:outboundWamid,nonceHash}}),
  set('whatsappConversations/'+cid+'/messages/'+messageId,{direction:'inbound',phoneNumberId:scope.phoneNumberId,waId,wamid:sourceWamid,type:'interactive',content:{replyId:nonce},messageAt:stamp(eventAtMs),visualWorkflowClaimId:messageId,visualOwnerPilotEvidenceId:messageId,automationControlRevision:0}),
  set('whatsappConversations/'+cid+'/messages/'+hash(scope.phoneNumberId+':'+outboundWamid),{direction:'outbound',phoneNumberId:scope.phoneNumberId,waId,wamid:outboundWamid,messageAt:stamp(now-2000),status:'sent'})
 ]);
 if(returning)await set('sales/sale-history-'+n,{customerId,customerMobile:waId.slice(-10),status:'completed',channel:'store',paymentStatus:'paid',createdAt:stamp(now-1000000),items:[{productId:'p',unitPrice:729,quantity:1}]});
 const quote=await db.runTransaction(tx=>quoteVisualFullCod(db,tx,input));
 await set('whatsappLinearWorkflowAccepted/'+hash(scope.phoneNumberId+':'+outboundWamid),{schema:2,mode:'visual_graph_v1',...base,outboundWamid,choices:[{nonceHash,choiceId:'confirm_order'}],quoteReview:{schema:1,...base,productId:'p',quantity:1,paymentMode:input.paymentMode,customerId,leadId,quoteDigest:quote.quoteDigest,addressEventId,addressDigest,confirmNonceHash:nonceHash,expiresAtMs:now+600000}});
 return {input,quote,c:{scope,waId,conversationId:cid,workflowId,version:1,epoch:1,runId,graphDigest,runtimeDigest,addressEventId,messageId,outboundWamid,eventAtMs,controlRevision:0,quoteDigest:quote.quoteDigest},n};
}

const confirm=c=>db.runTransaction(tx=>rehearseVisualFullCodConfirmation(db,tx,c,now,authReader));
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

const {rehearseFullCodStaffQueue}=await import('../lib/customerStore/onlineOrders.js');
const {initializeApp,getApps}=await import('firebase-admin/app');const {getFirestore}=await import('firebase-admin/firestore');
const defaultApp=getApps().find(x=>x.name==='[DEFAULT]')??initializeApp({projectId:'demo-wa-visual-checkout'});const defaultDb=getFirestore(defaultApp);after(()=>defaultDb.terminate());
const {recordCustomerReceipt}=await import('../lib/customers/recordCustomerReceipt.js');
test('existing staff order queue, dispatch and actual receipt callable preserve unpaid delivery and hold RTO',async()=>{
 const f=await fixture(),{orderId}=await confirm(f.c),ref=db.doc('customerStoreOrders/'+orderId),request={auth:{uid:'owner'},data:{orderId}};
 const call=data=>rehearseFullCodStaffQueue(db,{auth:{uid:'owner'},data});const list=async()=> (await call({action:'list'})).orders.find(o=>o.id===orderId);
 await assert.rejects(rehearseFullCodStaffQueue(db,{auth:{uid:'telecaller'},data:{action:'list'}}));
 let row=await list();assert.equal(row.orderType,'unpaid_cod_online_order');assert.equal(row.codCollectionState,'awaiting_collection');assert.equal(row.codCollectible,849);
 const fakeId='wac_'+hash('fake-order');await db.doc('customerStoreOrders/'+fakeId).set({...((await ref.get()).data()),visualCheckout:{confirmationDigest:hash('fake-order'),confirmationMessageId:hash('fake-event'),quoteDigest:hash('fake-price')}});assert.equal((await call({action:'list'})).orders.some(o=>o.id===fakeId),false);
 const accepted=await rehearseFullCodOnlineAcceptance(db,request),dispatchRef=db.doc('dispatchOrders/'+accepted.saleId),saleRef=db.doc('sales/'+accepted.saleId);
 const move=status=>call({action:'updateStatus',orderId,status,staffNote:'Synthetic fulfilment'});
 await dispatchRef.update({codAmount:10});await assert.rejects(move('ready_to_pack'));await dispatchRef.update({codAmount:849});
 await move('ready_to_pack');await move('packed');await move('dispatched');await move('delivered');
 row=await list();assert.equal(row.status,'delivered');assert.equal(row.codCollectionState,'awaiting_collection');assert.equal(row.codReceived,0);assert.equal((await saleRef.get()).get('paidAmount'),0);assert.equal((await ref.get()).get('payment.status'),'awaiting_collection');
 const receiptData={customerId:f.input.customerId,saleId:accepted.saleId,amount:849,paymentMode:'Bank transfer',referenceNo:'SYNTHETIC-COD-REMIT-'+f.n,requestId:randomUUID()};
 await assert.rejects(recordCustomerReceipt.run({auth:{uid:'telecaller'},data:receiptData}));
 const receipt=await recordCustomerReceipt.run({auth:{uid:'owner'},data:receiptData});assert.equal(receipt.saved,true);const replay=await recordCustomerReceipt.run({auth:{uid:'owner'},data:receiptData});assert.equal(replay.receiptId,receipt.receiptId);
 row=await list();assert.equal(row.codCollectionState,'verified_receipt');assert.equal(row.codCollectible,0);assert.equal(row.codReceived,849);assert.equal(row.codReceiptNo,receipt.receiptNo);assert.equal((await saleRef.get()).get('paymentStatus'),'paid');assert.equal((await ref.get()).get('payment.status'),'awaiting_collection');assert.equal((await dispatchRef.get()).get('codAmount'),849);
 // Synthetic terminal mirror evidence represents RTO; no finance reversal is triggered by this read.
 await ref.update({status:'returned'});row=await list();assert.equal(row.codCollectionState,'reversal_review');await assert.rejects(move('packed'));assert.equal((await saleRef.get()).get('paymentStatus'),'paid');assert.equal((await db.doc('customerReceipts/'+receipt.receiptId).get()).exists,true);
});

test('full COD shares exact owner proof but takes no merchant payment review; signed marker required',async()=>{
 const f=await fixture();const sc=digest(['automation-authoring-v1',f.c.scope.accountId,f.c.scope.phoneNumberId]);await db.doc('automationVisualCheckoutProviderProofs/'+sc).delete();
 const src=db.doc('whatsappConversations/'+f.c.conversationId+'/messages/'+f.c.addressEventId);await src.update({visualOwnerPilotEvidenceId:'not-exact'});await assert.rejects(confirm(f.c));await src.update({visualOwnerPilotEvidenceId:f.c.addressEventId});const o=await confirm(f.c);assert.ok(o.orderId.startsWith('wac_'));
});

test('signed provisional COD adoption receipt -> canonical unpaid order, exact zero advance and original signed digest',async()=>{
 const {visualCheckoutAdoptionId}=await import('../lib/whatsapp/visualCheckoutAdoptionReceipt.js');
 const f=await fixture(),ar=db.doc('automationVisualWorkflowClaims/'+f.c.addressEventId),binding=db.doc('whatsappLinearWorkflowAccepted/'+hash(f.c.scope.phoneNumberId+':'+f.c.outboundWamid)),av=(await ar.get()).data(),bv=(await binding.get()).data();
 const identityPlanDigest=hash('synthetic-cod-adoption-'+f.n),proposedCustomerId='online_'+f.c.waId.slice(-10),existingLeadId=f.input.leadId,plan={identityKind:'new_unclaimed',identityPlanDigest,proposedCustomerId,existingLeadId};
 for(const x of [av.addressReview,bv.quoteReview]){delete x.customerId;delete x.leadId;Object.assign(x,plan);}
 const line=f.quote.lines[0],terms={schema:1,productId:line.productId,sku:line.sku,name:line.name,productRevision:line.productRevision,quantity:1,paymentMode:'cod',unitPaise:line.unitPaise,gstRate:line.gstRate,hsn:line.hsn,subtotalPaise:line.linePaise,shippingPaise:0,totalPaise:line.linePaise,paidNowPaise:0,collectiblePaise:line.linePaise},addressDigest=av.addressReview.addressDigest,c={...f.c,quoteDigest:checkoutDigest(['visual-new-customer-provisional-quote-v1',identityPlanDigest,addressDigest,terms])};
 bv.quoteReview.quoteDigest=c.quoteDigest;await Promise.all([ar.set(av),binding.set(bv),db.doc('customers/'+f.input.customerId).delete()]);await assert.rejects(confirm(c));
 await Promise.all([set('customers/'+proposedCustomerId,{name:f.input.address.name,type:'retail',status:'active',mobile:c.waId.slice(-10),mobileNormalized:c.waId.slice(-10)}),db.doc('leads/'+existingLeadId).update({customerId:proposedCustomerId})]);
 const receiptId=visualCheckoutAdoptionId(c),receiptRef=db.doc('automationVisualCheckoutIdentityReceipts/'+receiptId),receipt={schema:1,fingerprint:checkoutDigest(['visual-new-adoption-proof-v1',c,identityPlanDigest,proposedCustomerId,existingLeadId,addressDigest,line.productId,1,'cod']),customerId:proposedCustomerId,leadId:existingLeadId,quoteDigest:c.quoteDigest,addressDigest,identityPlanDigest,terms,confirmationMessageId:c.messageId,addressEventId:c.addressEventId,workflowId:c.workflowId,runId:c.runId,createdAt:stamp(now)};
 await receiptRef.set({...receipt,terms:{...terms,paidNowPaise:10000}});await assert.rejects(confirm(c));await receiptRef.set(receipt);
 const orders=await Promise.all([confirm(c),confirm(c)]);assert.equal(orders[0].orderId,orders[1].orderId);assert.equal(orders.filter(x=>x.replayed).length,1);const o=(await db.doc('customerStoreOrders/'+orders[0].orderId).get()).data();assert.equal(o.customerId,proposedCustomerId);assert.equal(o.visualCheckout.adoptionReceiptId,receiptId);assert.equal(o.visualCheckout.signedQuoteDigest,c.quoteDigest);assert.notEqual(o.visualCheckout.quoteDigest,c.quoteDigest);assert.equal(o.payment.paidPaise,0);assert.equal(o.payment.collectiblePaise,84900);
});
