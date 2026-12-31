import {test,after} from 'node:test';import assert from 'node:assert/strict';import {initializeApp} from 'firebase-admin/app';import {getFirestore,Timestamp} from 'firebase-admin/firestore';import {createHash,randomUUID} from 'node:crypto';
import {prepareVisualCheckoutReview,bindVisualCheckoutQuote} from '../lib/whatsapp/visualCheckoutReviewBinding.js';
import {readProductPricePin} from '../lib/whatsapp/visualCheckoutProductPrice.js';
const projectId='demo-visual-checkout-authoring';if(process.env.GCLOUD_PROJECT!==projectId||!process.env.FIRESTORE_EMULATOR_HOST?.startsWith('127.0.0.1:'))throw Error('Synthetic only');
const db=getFirestore(initializeApp({projectId}));after(()=>db.terminate());const hash=s=>createHash('sha256').update(s).digest('hex'),now=Math.floor(Date.now()/1000)*1000,waId='919000000011',scope={accountId:'1024692244044681',phoneNumberId:'888'},conversationId=hash(scope.phoneNumberId+':'+waId),address={name:'Private Sample Name',address:'Private Sample Address',city:'Mangalore',state:'Karnataka',pincode:'575002',quantity:1,mobile:waId.slice(-10)},addressDigest=hash(JSON.stringify(address)),run={scope,workflowId:randomUUID(),version:1,epoch:1,runId:hash('run'),runtimeDigest:hash('runtime'),conversationId,waIdHash:hash(waId),ownerChallengeId:hash('challenge'),ownerProofDigest:hash('proof')};
const set=(p,x)=>db.doc(p).set(x);await Promise.all([set('products/p',{status:'active',sku:'sample-p',name:'Sample Product',hsnCode:'1234',onlinePrice:749,minimumOnlinePrice:700,mrp:849,gstRate:5}),set('customers/buyer',{name:address.name,type:'retail',status:'active',mobile:address.mobile,mobileNormalized:address.mobile}),set('leads/lead',{leadNo:'LD-1',mobile:address.mobile,source:'WhatsApp',customerId:'buyer',whatsappConversationId:conversationId}),set('whatsappWorkflowLeadLinks/'+hash(address.mobile),{leadId:'lead'}),set('whatsappConversations/'+conversationId,{phoneNumberId:scope.phoneNumberId,waId,lastInboundAt:Timestamp.fromMillis(now-2000)})]);
const input={run,waId,eventId:hash('event'),eventAtMs:now-1000,expiresAtMs:now+600000,now,address,addressDigest,config:{productId:'p',paymentMode:'prepaid',quantitySource:'address_form'}};
const prepare=i=>db.runTransaction(tx=>prepareVisualCheckoutReview(db,tx,i));
test('signed review uses exact current product and full COD, one private raw address envelope',async()=>{
 const pre=await prepare(input);assert.ok(pre);assert.match(pre.body,/₹749/);assert.ok(!pre.body.includes(address.name)&&!pre.body.includes(address.address)&&!pre.body.includes(address.mobile));assert.deepEqual(pre.addressReview.address,address);assert.equal(pre.addressReview.addressDigest,addressDigest);assert.equal(pre.quoteReview.productId,'p');assert.equal(pre.quoteReview.quantity,1);assert.ok(!JSON.stringify(pre.quoteReview).includes(address.address));assert.equal(pre.quoteReview.ownerChallengeId,run.ownerChallengeId);
 const cod=await prepare({...input,config:{...input.config,paymentMode:'cod'}});assert.match(cod.body,/₹849/);assert.match(cod.body,/₹0/);assert.notEqual(pre.quoteReview.quoteDigest,cod.quoteReview.quoteDigest);
 const choices=pre.buttons.map(x=>({choiceId:x.id,nonceHash:hash(x.id)}));const bound=bindVisualCheckoutQuote(pre.quoteReview,choices);assert.equal(bound.confirmNonceHash,choices[0].nonceHash);assert.equal(bindVisualCheckoutQuote(pre.quoteReview,[choices[1],choices[0],choices[2]]),null);
 assert.equal((await db.collection('automationVisualWorkflowClaims').get()).size,0);assert.equal((await db.collection('customerStoreOrders').get()).size,0);
});
test('wrong scope, address digest, recipient or missing link held; product and identity drift cannot silently quote',async()=>{
 for(const i of [{...input,addressDigest:hash('wrong')},{...input,waId:'919000000099'},{...input,run:{...run,ownerProofDigest:'x'}},{...input,expiresAtMs:now-1}])assert.equal(await prepare(i),null);
 await db.doc('whatsappWorkflowLeadLinks/'+hash(address.mobile)).delete();assert.equal(await prepare(input),null);await set('whatsappWorkflowLeadLinks/'+hash(address.mobile),{leadId:'lead'});
 await db.doc('products/p').update({status:'inactive'});await assert.rejects(prepare(input));
});
test('fresh native form signed review is private, provisional, and never grants historical pricing or writes identity',async()=>{
 await set('products/p',{status:'active',sku:'sample-p',name:'Sample Product',hsnCode:'1234',onlinePrice:749,minimumOnlinePrice:700,mrp:849,gstRate:5});
 const freshWa='919000000077', freshCid=hash(scope.phoneNumberId+':'+freshWa), freshAddr={...address,mobile:freshWa.slice(-10),quantity:2};
 await set('whatsappConversations/'+freshCid,{phoneNumberId:scope.phoneNumberId,waId:freshWa,lastInboundAt:Timestamp.fromMillis(now-1000)});
 const productPrice=readProductPricePin(await db.doc('products/p').get());
 assert.ok(productPrice);
 const current={...input,run:{...run,conversationId:freshCid,waIdHash:hash(freshWa)},waId:freshWa,address:freshAddr,addressDigest:hash(JSON.stringify(freshAddr)),productPrice};
 for(const mode of ['prepaid','cod']){
  const review=await prepare({...current,config:{...current.config,paymentMode:mode}});
  assert.ok(review);assert.equal(review.addressReview.identityKind,'new_unclaimed');assert.equal(review.quoteReview.identityKind,'new_unclaimed');
  assert.equal(review.addressReview.identityPlanDigest,review.quoteReview.identityPlanDigest);assert.equal(review.quoteReview.proposedCustomerId,'online_'+freshAddr.mobile);
  assert.equal(review.quoteReview.existingLeadId,null);assert.equal(review.quoteReview.customerId,undefined);assert.equal(review.quoteReview.leadId,undefined);assert.equal(review.quoteReview.quantity,2);
  assert.match(review.body,mode==='cod'?/₹1,698/:/₹1,498/);if(mode==='cod')assert.match(review.body,/₹0/);
  assert.ok(!JSON.stringify(review.quoteReview).includes(freshAddr.address));assert.ok(!review.body.includes(freshAddr.mobile));
  const bound=bindVisualCheckoutQuote(review.quoteReview,review.buttons.map(x=>({choiceId:x.id,nonceHash:hash(x.id)})));assert.ok(bound);assert.equal(bound.identityPlanDigest,review.quoteReview.identityPlanDigest);
 }
 assert.equal((await db.doc('customers/online_'+freshAddr.mobile).get()).exists,false);assert.equal((await db.collection('automationVisualCheckoutIdentityReceipts').get()).size,0);assert.equal((await db.collection('customerStoreOrders').get()).size,0); 
 await db.doc('products/p').update({onlinePrice:750});assert.equal(await prepare(current),null);
 const updated=readProductPricePin(await db.doc('products/p').get());await set('customers/unknown-fresh',{name:'Ambiguous legacy',mobile:freshAddr.mobile,mobileNormalized:freshAddr.mobile,status:'active',type:'retail'});
 assert.equal(await prepare({...current,productPrice:updated}),null);
});
