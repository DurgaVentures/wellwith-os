import assert from 'node:assert/strict';
import {randomUUID,createHmac,createHash} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from '../lib/whatsapp/templateSync.js';
import {PROPOSED_PREFILL} from '../lib/whatsapp/ctwaPrepaidConversationPlan.js';
const project='demo-ctwa-registered',phone='999000111',hash=x=>createHash('sha256').update(x).digest('hex'),secret='synthetic-ctwa-hmac';
assert.equal(process.env.GCLOUD_PROJECT,project);assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18882');assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:18883');
const app=initializeApp({projectId:project},'ctwa-http'),db=getFirestore(app),auth=getAuth(app);
const fn=name=>'http://127.0.0.1:18884/'+project+'/asia-south1/'+name;
async function login(role,profileRole=role,status='active'){
 const uid='fixture-'+randomUUID();await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await auth.setCustomUserClaims(uid,{role});await db.doc('users/'+uid).set({role:profileRole,status});
 const tok=await auth.createCustomToken(uid);
 const r=await fetch('http://127.0.0.1:18883/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:tok,returnSecureToken:true})});
 const {idToken}=await r.json();assert(r.ok&&idToken);return {uid,idToken};
}
async function call(data,token,functionName='manageWhatsAppCtwaOrdering'){const r=await fetch(fn(functionName),{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({data})});return {status:r.status,body:await r.json()};}
const deny=(r,code)=>{assert(r.status>=400,JSON.stringify(r.body));assert.equal(r.body.error?.status,code)};
async function inbound(message,signed=true){
 const body=JSON.stringify({object:'whatsapp_business_account',entry:[{id:WHATSAPP_BUSINESS_ACCOUNT_ID,changes:[{field:'messages',value:{metadata:{phone_number_id:phone,display_phone_number:'synthetic'},messages:[{...message,timestamp:String(Math.floor(Date.now()/1000))}]}}]}]});
 return fetch(fn('whatsappWebhook'),{method:'POST',headers:{'Content-Type':'application/json','x-hub-signature-256':signed?'sha256='+createHmac('sha256',secret).update(body).digest('hex'):'sha256='+'0'.repeat(64)},body});
}
try{
 const owner=await login('owner'),root=await login('super_admin'),cashier=await login('cashier'),stale=await login('owner','manager'),inactive=await login('owner','owner','inactive');
 deny(await call({action:'status'}),'UNAUTHENTICATED');for(const u of [cashier,stale,inactive])deny(await call({action:'status'},u.idToken),'PERMISSION_DENIED');
 const proposal={adId:'12345',productId:'synthetic-product',sku:'pulp'};
 for(const u of [owner,root]){const r=await call({action:'review',...proposal},u.idToken);assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.result.ready,false);assert.equal(r.body.result.blocker,'configuration_disabled');}
 deny(await call({action:'enable',...proposal,expectedVersion:0,requestId:randomUUID(),reviewHash:'a'.repeat(64)},owner.idToken),'FAILED_PRECONDITION');
 assert.equal((await db.doc('whatsappWorkflowRuntime/adInquiryEvidence').get()).exists,false);
 const m={from:'919000000001',id:'wamid.synthetic.ctwa',type:'text',text:{body:PROPOSED_PREFILL},referral:{source_type:'ad',source_id:proposal.adId,ctwa_clid:'synthetic-click'}};
 assert.equal((await inbound(m,false)).status,401);
 assert.equal((await inbound(m)).status,200);assert.equal((await db.doc('whatsappAdInboundEvidence/'+hash(phone+':'+m.id)).get()).exists,false);
 // Even a synthetic server-admin seeded gate cannot override compile-disabled native capability.
 await db.doc('whatsappWorkflowRuntime/adInquiryEvidence').set({paymentMode:'razorpay_link',enabled:true,prepaidEnabled:true,prepaidProviderReady:true,quoteRuntimeReviewed:true,dispatchReviewed:true,copyReviewed:true,productVerified:true,providerBindingHash:'b'.repeat(64),offer:{mrpPaise:84900,prepaidPaise:74900,revision:1},version:1,accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:phone,adIds:[proposal.adId],exactPrefill:PROPOSED_PREFILL,product:{productId:proposal.productId,sku:'pulp',label:'Synthetic Pulp',quantity:1},enabledBy:owner.uid,enabledAt:Timestamp.fromMillis(Date.now()-10000)});
 const pausedWa='919000000009',pausedConversation=hash(phone+':'+pausedWa);
 await db.doc('whatsappConversations/'+pausedConversation).set({waId:pausedWa,phoneNumberId:phone});
 const control=(action,expectedRevision)=>({action,conversationId:pausedConversation,...(action==='status'?{}:{expectedRevision,requestId:randomUUID()})});
 deny(await call(control('status'),cashier.idToken,'manageWhatsAppConversationAutomation'),'PERMISSION_DENIED');
 const paused=await call(control('pause',0),owner.idToken,'manageWhatsAppConversationAutomation');assert.equal(paused.status,200,JSON.stringify(paused.body));assert.equal(paused.body.result.mode,'paused');
 const directUrl='http://127.0.0.1:18882/v1/projects/'+project+'/databases/(default)/documents/whatsappConversationAutomationControls/'+pausedConversation;const headers={Authorization:'Bearer '+owner.idToken,'Content-Type':'application/json'};assert.equal((await fetch(directUrl,{headers})).status,403);assert.equal((await fetch(directUrl,{method:'PATCH',headers,body:JSON.stringify({fields:{mode:{stringValue:'running'}}})})).status,403);
 const pausedInbound={...m,from:pausedWa,id:'wamid.synthetic.paused.inbound'},pausedMessage=hash(phone+':'+pausedInbound.id);
 assert.equal((await inbound(pausedInbound)).status,200);
 const pausedStored=(await db.doc('whatsappConversations/'+pausedConversation+'/messages/'+pausedMessage).get()).data();assert.equal(pausedStored.automationSuppressed,true);
 const stoppedInbound={...pausedInbound,id:'wamid.synthetic.paused.stop',text:{body:'STOP'}};
 assert.equal((await inbound(stoppedInbound)).status,200);assert.equal((await db.doc('whatsappAdStops/'+pausedConversation).get()).exists,true);
 const resumed=await call(control('resume',1),owner.idToken,'manageWhatsAppConversationAutomation');assert.equal(resumed.body.result.mode,'running');
 assert.equal((await inbound(pausedInbound)).status,200);
 assert.equal((await db.collection('whatsappAdOrderOutbox').where('conversationId','==',pausedConversation).get()).size,0);
 const n={...m,from:'919000000002',id:'wamid.synthetic.ctwa.2',text:{body:'I want to know about Sea Buckthorn'}};
 assert.equal((await inbound(n)).status,200);const id=hash(phone+':'+n.id);
 for(let retry=0;retry<60;retry++){if((await db.doc('whatsappAdOrderRuns/'+id).get()).exists)break;await new Promise(r=>setTimeout(r,500));}
 assert.equal((await db.doc('whatsappAdOrderRuns/'+id).get()).get('result'),'business_welcome_queued');
 const evidence=(await db.doc('whatsappAdInboundEvidence/'+id).get()).data();assert.equal(evidence.adReferralMatched,true);assert.equal(evidence.prefillMatched,false);
 for(const [index,patch] of [[4,{referral:undefined}],[5,{referral:{source_type:'ad',source_id:'999',ctwa_clid:'synthetic-click'}}],[8,{referral:{source_type:'ad',source_id:proposal.adId}}]]){const v={...n,...patch,from:'91900000000'+index,id:'wamid.synthetic.ctwa.'+index},eventId=hash(phone+':'+v.id);assert.equal((await inbound(v)).status,200);const ev=(await db.doc('whatsappAdInboundEvidence/'+eventId).get()).data();assert.equal(ev.genericWelcomeSession,true);assert.equal(ev.adReferralMatched,false);assert.equal(ev.adId,'');assert.equal(ev.clickHash,'');for(let retry=0;retry<60;retry++){if((await db.doc('whatsappAdOrderRuns/'+eventId).get()).exists)break;await new Promise(r=>setTimeout(r,500));}assert.equal((await db.doc('whatsappAdOrderRuns/'+eventId).get()).get('result'),'business_welcome_queued');}
 for(const [index,patch,reason] of [[6,{text:{body:'STOP'}},'exact_ad_opt_out'],[7,{context:{id:'wamid.previous'}},'exact_ad_context_held']]){const v={...n,...patch,from:'91900000000'+index,id:'wamid.synthetic.ctwa.'+index},eventId=hash(phone+':'+v.id);assert.equal((await inbound(v)).status,200);assert.equal((await db.doc('whatsappAdInboundEvidence/'+eventId).get()).exists,false);const d=(await db.doc('whatsappAdOrderRuns/'+eventId).get()).data();assert.equal(d.result,reason);assert.deepEqual(Object.keys(d).sort(),['createdAt','result']);if(reason==='exact_ad_opt_out')assert((await db.doc('whatsappAdStops/'+hash(phone+':'+v.from)).get()).exists);}
 const testClick={from:'919000000003',id:'wamid.synthetic.testbutton',type:'interactive',interactive:{type:'button_reply',button_reply:{id:'ww_test_order',title:'Order Now'}}};
 assert.equal((await inbound(testClick)).status,200);assert.equal((await db.doc('whatsappAdInboundEvidence/'+hash(phone+':'+testClick.id)).get()).exists,false);
 for(const collection of ['whatsappAdOrderStates','whatsappPaymentLinkConfirmations','customerReorderOrders','customerStoreOrders','sales','paymentTransactions'])assert.equal((await db.collection(collection).get()).size,0);
 // Actual registered signed transport and mock-only provider acceptance.
 const neutral=db.doc('whatsappGenericWelcomeStates/'+hash(phone+':'+n.from));
 for(let retry=0;retry<60;retry++){if((await neutral.get()).get('lastOutboundWamid'))break;await new Promise(r=>setTimeout(r,500));}
 const greeting=(await neutral.get()).data();assert(greeting.lastOutboundWamid);assert.equal(greeting.stage,'welcome');assert.equal(greeting.pendingReplyHash,null);
 const queue=await db.collection('whatsappAdOrderOutbox').where('messageId','==',id).get();assert.equal(queue.size,1);assert.equal(queue.docs[0].get('state'),'accepted');assert.equal(queue.docs[0].get('mode'),'business_welcome_v1');
 const history=(await db.doc('whatsappConversations/'+hash(phone+':'+n.from)+'/messages/'+hash(phone+':'+greeting.lastOutboundWamid)).get()).data();assert.deepEqual(history.content.interactiveButtons,queue.docs[0].get('payload').interactive.action.buttons.map(x=>x.reply));
 assert.equal((await inbound(n)).status,200);assert.equal((await db.collection('whatsappAdOrderOutbox').where('messageId','==',id).get()).size,1);
 // Actual signed contextual Order Now reaches the registered CRM trigger. No live provider
 // configuration is seeded; fallback must be explicit, mock-sent exactly once and terminal.
 const orderClick={from:n.from,id:'wamid.synthetic.ctwa.order',type:'interactive',interactive:{type:'button_reply',button_reply:{id:'ww_order_now',title:'Order Now'}},context:{id:greeting.lastOutboundWamid}};
 const orderId=hash(phone+':'+orderClick.id),orderRun=db.doc('whatsappAdOrderRuns/'+orderId);
 assert.equal((await inbound(orderClick)).status,200);
 for(let retry=0;retry<60;retry++){if((await orderRun.get()).exists)break;await new Promise(r=>setTimeout(r,500));}
 assert.equal((await orderRun.get()).get('result'),'business_welcome_order_held_provider_not_ready');
 for(let retry=0;retry<60;retry++){const s=(await neutral.get()).data();if(s.stage==='order_team'&&s.lastOutboundWamid&&s.pendingReplyHash===null)break;await new Promise(r=>setTimeout(r,500));}
 const held=(await neutral.get()).data();assert.equal(held.stage,'order_team');assert.equal(held.pendingReplyHash,null);assert.notEqual(held.lastOutboundWamid,greeting.lastOutboundWamid);
 const heldOut=await db.collection('whatsappAdOrderOutbox').where('messageId','==',orderId).get();
 assert.equal(heldOut.size,1);assert.equal(heldOut.docs[0].get('state'),'accepted');assert.match(heldOut.docs[0].get('payload').text.body,/Automatic ordering is temporarily unavailable/);
 const heldHistory=(await db.doc('whatsappConversations/'+hash(phone+':'+n.from)+'/messages/'+hash(phone+':'+held.lastOutboundWamid)).get()).data();assert.equal(heldHistory.content.interactiveButtons,undefined);
 assert.equal((await inbound(orderClick)).status,200);assert.equal((await db.collection('whatsappAdOrderOutbox').where('messageId','==',orderId).get()).size,1);
 const late={...orderClick,id:'wamid.synthetic.ctwa.stale.order'};
 assert.equal((await inbound(late)).status,200);
 assert.equal((await db.collection('whatsappAdOrderOutbox').where('messageId','==',hash(phone+':'+late.id)).get()).size,0);
 assert.equal((await db.doc('whatsappAdOrderStates/'+hash(phone+':'+n.from)).get()).exists,false);
 // Actual registered owner-only greeting editor publishes only a versioned
 // configuration, then a genuine new signed inbound receives the exact mock custom menu.
 const greet=(data,token)=>call(data,token,'manageWhatsAppGreeting');
 deny(await greet({action:'status'}),'UNAUTHENTICATED');for(const u of [cashier,stale,inactive])deny(await greet({action:'status'},u.idToken),'PERMISSION_DENIED');
 const beforeGreeting=(await greet({action:'status'},root.idToken)).body.result;assert.equal(beforeGreeting.publishedVersion,0);
 const draft={body:'Synthetic published greeting',buttons:[{id:'ww_talk_team',title:'Talk here'}]};
 const saveGreeting=await greet({action:'save',requestId:randomUUID(),expectedRevision:0,draft},owner.idToken);assert.equal(saveGreeting.status,200,JSON.stringify(saveGreeting.body));assert.equal(saveGreeting.body.result.publishedVersion,0);
 const countBefore=(await db.collection('whatsappAdOrderOutbox').get()).size;
 const publishGreeting=await greet({action:'publish',requestId:randomUUID(),expectedRevision:1,confirmed:true},owner.idToken);assert.equal(publishGreeting.status,200,JSON.stringify(publishGreeting.body));assert.equal(publishGreeting.body.result.publishedVersion,1);assert.equal((await db.collection('whatsappAdOrderOutbox').get()).size,countBefore);
 await new Promise(r=>setTimeout(r,1200));
 const v={from:'919000000010',id:'wamid.synthetic.custom.greeting',type:'text',text:{body:'New synthetic inbound'}},vId=hash(phone+':'+v.id),vState=db.doc('whatsappGenericWelcomeStates/'+hash(phone+':'+v.from));
 assert.equal((await inbound(v)).status,200);
 for(let retry=0;retry<60;retry++){if((await vState.get()).get('lastOutboundWamid'))break;await new Promise(r=>setTimeout(r,500));}
 assert.equal((await vState.get()).get('genericGreetingPin').version,1);
 const exactWelcome=(await db.collection('whatsappAdOrderOutbox').where('messageId','==',vId).get()).docs;
 assert.equal(exactWelcome.length,1);assert.equal(exactWelcome[0].get('state'),'accepted');assert.equal(exactWelcome[0].get('payload').interactive.body.text,draft.body);assert.deepEqual(exactWelcome[0].get('payload').interactive.action.buttons.map(b=>b.reply),draft.buttons);
 assert.equal((await inbound(v)).status,200);assert.equal((await db.collection('whatsappAdOrderOutbox').where('messageId','==',vId).get()).size,1);
 // Capture-only release: unmatched signed wwl_ event has no enrolled intent,
 // must never invoke provider or generic payment path; invalid signature denied.
 const raw=JSON.stringify({entity:'event',event:'payment_link.paid',account_id:'acc_fixture',created_at:Math.floor(Date.now()/1000),payload:{payment_link:{entity:{reference_id:'wwl_'+'a'.repeat(30)}},payment:{entity:{id:'pay_fixture',order_id:'order_fixture'}}}});
 const post=s=>fetch(fn('razorpayCustomerWebhook'),{method:'POST',headers:{'Content-Type':'application/json','x-razorpay-signature':s,'x-razorpay-event-id':'evt_unmatched_fixture'},body:raw});
 assert.equal((await post('0'.repeat(64))).status,401);assert.equal((await post(createHmac('sha256','synthetic-webhook').update(raw).digest('hex'))).status,200);
 for(const c of ['whatsappPaymentLinkIntents','whatsappPaymentLinkCaptureReceipts','whatsappPaymentLinkCaptureIssues','razorpayWebhookEvents','customerStoreOrders','sales'])assert.equal((await db.collection(c).get()).size,0);
 // Rules must protect private evidence/config/order state even from an authenticated owner.
 const url='http://127.0.0.1:18882/v1/projects/'+project+'/databases/(default)/documents/whatsappAdInboundEvidence/'+id;
 const denied=await fetch(url,{headers:{Authorization:'Bearer '+owner.idToken}});assert.equal(denied.status,403);
 console.log('Registered owner review fail-closed; signed ingress/default-off CRM trigger; ww_test_* excluded; rules denial; mock-only greeting; zero real sends/orders PASS');
}finally{await db.terminate();}
