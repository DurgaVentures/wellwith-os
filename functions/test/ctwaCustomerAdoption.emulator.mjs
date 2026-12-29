import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {createHash} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,Timestamp,FieldValue} from 'firebase-admin/firestore';
import {adoptConfirmedCtwaCustomer} from '../lib/whatsapp/ctwaCustomerAdoption.js';
import {PROPOSED_PREFILL} from '../lib/whatsapp/ctwaPrepaidConversationPlan.js';
const app=initializeApp({projectId:'demo-ctwa-prepaid'}),db=getFirestore(app),hash=x=>createHash('sha256').update(x).digest('hex'),now=Date.parse('2026-12-29T08:00:00Z'),at=now-2000;
if(!process.env.FIRESTORE_EMULATOR_HOST)throw new Error('Emulator required');
after(async()=>{await db.terminate();await deleteApp(app)});
const phone='1234',account='1024692244044681',owner='synthetic-owner',product={productId:'synthetic-product',sku:'synthetic',label:'Synthetic product',quantity:1};
const offer={mrpPaise:84900,prepaidPaise:74900,revision:1},nativeHash=hash('synthetic-native'),adId='987654321',readiness=async(_tx,input)=>input.adId===adId?({ready:true,versionHash:nativeHash,product,offer}):({ready:false,blocker:'ad_activation_review_required'});
let serial=0;
async function fixture(extra={}){
 const n=String(9000000000+(++serial)),waId='91'+n,c=hash(phone+':'+waId),inW='wamid.synthetic.in'+serial,outW='wamid.synthetic.out'+serial,eventId=hash(phone+':'+inW),contextId=hash(phone+':'+outW),leadId='lead'+serial,revision=5,ref=db.doc('whatsappAdOrderStates/'+c),conv=db.doc('whatsappConversations/'+c),replyHash=hash('reply'+serial);
 const s={paymentMode:'razorpay_link',providerBindingHash:nativeHash,offer,stage:'identity_confirmed',revision,gateVersion:1,accountId:account,waId,phoneNumberId:phone,conversationId:c,leadId,customerId:null,product,lastInboundMs:at,lastInboundId:eventId,address:{name:'Synthetic Recipient',address:'123 synthetic street',city:'Test City',state:'Karnataka',pincode:'575001'},identityConfirmedMessageId:eventId,identityConfirmedAtMs:at,identityConfirmationContextWamid:outW,identityConfirmationReplyHash:replyHash,...extra.state};
 const rows=[[ref,s],[db.doc('whatsappWorkflowRuntime/adInquiryEvidence'),{paymentMode:'razorpay_link',enabled:true,prepaidEnabled:true,prepaidProviderReady:true,providerBindingHash:nativeHash,offer,accountId:account,exactPrefill:PROPOSED_PREFILL,version:1,enabledBy:owner,enabledAt:Timestamp.fromMillis(now-10000),phoneNumberId:phone,product,adIds:[adId],...extra.gate}],[db.doc('users/'+owner),{status:'active',role:'owner'}],[conv,{waId,phoneNumberId:phone,lastInboundAt:Timestamp.fromMillis(at),lastMessageDirection:'inbound',ctwaLatestInboundId:eventId,...extra.conv}],[db.doc('whatsappAdInboundEvidence/'+eventId),{kind:'order_button',source:'signed_whatsapp_webhook',schemaVersion:1,paymentMode:'razorpay_link',providerBindingHash:nativeHash,gateVersion:1,accountId:account,phoneNumberId:phone,waIdHash:hash(waId),messageId:eventId,conversationId:c,buttonId:'ww_confirm_identity',contextMessageId:contextId,storedOutboundContext:true,eventAtMs:at,...extra.evidence}],[conv.collection('messages').doc(eventId),{adInquiryEvidenceId:eventId,direction:'inbound',type:'interactive',content:{replyId:'ww_confirm_identity'},waId,phoneNumberId:phone,wamid:inW,messageAt:Timestamp.fromMillis(at)}],[conv.collection('messages').doc(contextId),{direction:'outbound',wamid:outW,phoneNumberId:phone,waId,status:'sent',adOrderReplyHash:replyHash,adOrderStage:'identity_review'}],[db.doc('leads/'+leadId),{mobile:n,whatsappConversationId:c,...extra.lead}],[db.doc('whatsappWorkflowLeadLinks/'+hash(n)),{leadId}]];
 const b=db.batch();for(const [r,d] of rows)b.set(r,d);await b.commit();
 return {n,c,eventId,leadId,ref,conv,revision,call:()=>adoptConfirmedCtwaCustomer(db,c,revision,()=>now,readiness)};
}
test('new signed recipient creates only one atomic minimal customer; exact retry and concurrent callers',async()=>{
 const f=await fixture();
 const result=await Promise.all([f.call(),f.call()]);
 assert.equal(result.every(x=>x.state==='verified'&&x.created&&x.customerId==='online_'+f.n),true);assert.equal(result.filter(x=>x.replayed).length,1);
 const c=await db.doc('customers/online_'+f.n).get();assert.equal(c.get('name'),'Synthetic Recipient');assert.equal(c.get('mobile'),f.n);assert.equal(c.get('shippingAddress'),'');assert.equal(c.get('type'),'retail');
 assert.equal((await db.doc('leads/'+f.leadId).get()).get('customerId'),c.id);assert.equal((await f.ref.get()).get('customerId'),c.id);
 for(const collection of ['customerStoreCredentials','customerReorderOrders','sales','payments'])assert.equal((await db.collection(collection).get()).size,0);
 assert.equal((await db.doc('customerMasterAudit/ctwa_'+f.eventId).get()).exists,true);
});
test('existing unique primary identity reused without profile/name overwrite',async()=>{
 const f=await fixture();await db.doc('customers/legacy_'+f.n).set({name:'Previously recorded name',mobile:f.n,status:'active'});
 const r=await f.call();assert.equal(r.state,'verified');assert.equal(r.created,false);assert.equal(r.customerId,'legacy_'+f.n);
 assert.equal((await db.doc('customers/legacy_'+f.n).get()).get('name'),'Previously recorded name');assert.equal((await db.doc('customers/online_'+f.n).get()).exists,false);
});
test('duplicate and alternate-only matches held, no customer link',async()=>{
 const f=await fixture();await db.doc('customers/legacy_'+f.n).set({name:'Existing',mobile:f.n,status:'active'});await db.doc('customers/duplicate_'+f.n).set({name:'Other',mobile:'8000000000',alternateMobile:f.n,status:'active'});
 assert.equal((await f.call()).reason,'ambiguous_customer_identity');assert.equal((await f.ref.get()).get('customerId'),null);
 const g=await fixture();await db.doc('customers/alternate_'+g.n).set({name:'Other',mobile:'8000000001',alternateMobile:g.n,status:'active'});
 assert.equal((await g.call()).reason,'existing_customer_requires_review');
});
test('newer inbound, withdrawal, mismatched signed evidence and stale revision do not adopt',async()=>{
 const f=await fixture({conv:{lastInboundAt:Timestamp.fromMillis(at+1000)}});assert.equal((await f.call()).reason,'unverified_identity_confirmation');
 const g=await fixture();await db.doc('whatsappInvoiceStops/'+g.c).set({stopped:true});assert.equal((await g.call()).reason,'unverified_identity_confirmation');
 const h=await fixture({evidence:{buttonId:'ww_confirm_order'}});assert.equal((await h.call()).reason,'identity_evidence_mismatch');
 const i=await fixture();assert.equal((await adoptConfirmedCtwaCustomer(db,i.c,i.revision+1,()=>now,readiness)).reason,'unverified_identity_confirmation');
 for(const x of [f,g,h,i])assert.equal((await db.doc('customers/online_'+x.n).get()).exists,false);
});
test('credential conflict and lead already linked elsewhere hold',async()=>{
 const f=await fixture();await db.doc('customerStoreCredentials/online_'+f.n).set({mobile:f.n,customerId:'unrelated'});assert.equal((await f.call()).reason,'credential_identity_conflict');
 const g=await fixture({lead:{customerId:'unrelated'}});assert.equal((await g.call()).reason,'crm_customer_identity_conflict');
});

test('residual #659 order-enrollment epoch without canonical customer is held; no recreation or grant',async()=>{
 const f=await fixture();await db.doc('whatsappOrderIdentityEpochs/online_'+f.n).set({schema:1,customerId:'online_'+f.n,status:'revoked',epoch:2});
 assert.equal((await f.call()).reason,'residual_enrollment_identity_review');assert.equal((await db.doc('customers/online_'+f.n).get()).exists,false);assert.equal((await db.doc('whatsappOrderIdentityEpochs/online_'+f.n).get()).get('epoch'),2);
});

test('missing, malformed, multiple or foreign ad selection is held before customer adoption',async()=>{
 const gate=db.doc('whatsappWorkflowRuntime/adInquiryEvidence');
 for(const ids of [null,[],[''],['0123'],['9','8'],['999999999']]){
  const f=await fixture({gate:{adIds:ids}});
  assert.equal((await f.call()).reason,'provider_not_ready');
  assert.equal((await f.ref.get()).get('customerId'),null);
  assert.equal((await db.doc('customers/online_'+f.n).get()).exists,false);
  assert.equal((await db.doc('customerMasterAudit/ctwa_'+f.eventId).get()).exists,false);
 }
 const f=await fixture();await gate.update({adIds:FieldValue.delete()});
 assert.equal((await f.call()).reason,'provider_not_ready');
 assert.equal((await db.doc('customers/online_'+f.n).get()).exists,false);
});
