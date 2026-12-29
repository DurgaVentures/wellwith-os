import assert from 'node:assert/strict';
import {randomUUID,createHmac} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-wa-native-payment';
assert.equal(process.env.GCLOUD_PROJECT,projectId);assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'native-readiness-http'),db=getFirestore(app),auth=getAuth(app);
async function login(role,status='active'){
 const uid=role+'-'+randomUUID();await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-pass'});await db.doc('users/'+uid).set({role,status});
 const token=await auth.createCustomToken(uid);
 const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,returnSecureToken:true})});
 const {idToken}=await r.json();assert.ok(r.ok&&idToken);return {uid,idToken};
}
async function call(data,token,fn='checkWhatsAppPaymentConfiguration'){
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+fn,{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};
}
function ok(r){assert.ok(r.ok,JSON.stringify(r.body));return r.body.result;}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code);}
try{
 const owner=await login('owner'),root=await login('super_admin'),manager=await login('manager'),inactive=await login('owner','inactive'),cashier=await login('cashier');
 const payload={action:'nativeReadiness'};
 deny(await call(payload),'UNAUTHENTICATED');for(const u of [manager,inactive,cashier])deny(await call(payload,u.idToken),'PERMISSION_DENIED');
 deny(await call({...payload,configurationName:'other'},owner.idToken),'INVALID_ARGUMENT');
 for(const u of [owner,root]){
  const result=ok(await call(payload,u.idToken));assert.deepEqual(result.nativeConfiguration,{configurationName:'wellwith_razorpay',lineVerified:true,state:'active'});
  assert.deepEqual(result.nativeTemplate,{name:'wellwith_order_payment_v1',state:'approved',sendProtocolVerified:false});
  assert.equal(result.collectionEnabled,false);assert.equal(result.webhookDeliveryVerified,false);assert.equal(result.apiReachable,undefined);assert.doesNotMatch(JSON.stringify(result),/private-fixture|999000111|synthetic-native-meta|synthetic-key/);
 }
 await db.doc('users/'+owner.uid).update({role:'manager'});deny(await call(payload,owner.idToken),'PERMISSION_DENIED');
 const payment={to:'919999999999',name:'wellwith_order_payment_v1',language:'en'};
 const blocked=await call(payment,cashier.idToken,'sendApprovedWhatsAppTemplate');deny(blocked,'FAILED_PRECONDITION');assert.match(blocked.body.error.message,/Payment sending is not enabled/);

 const offerFn='manageWhatsAppPulpCampaignOffer';await db.doc('products/fixture-pulp').set({sku:'pulp',status:'active',name:'Synthetic Juice',mrp:849,onlinePrice:750,minimumOnlinePrice:700});
 deny(await call({action:'review'},undefined,offerFn),'UNAUTHENTICATED');for(const u of [owner,manager,inactive,cashier])deny(await call({action:'review'},u.idToken,offerFn),'PERMISSION_DENIED');
 const offer=ok(await call({action:'review'},root.idToken,offerFn));assert.equal(offer.mrpPaise,84900);assert.equal(offer.prepaidPaise,74900);assert.equal(offer.collectionEnabled,false);
 const save={action:'save',confirmed:true,expectedOfferVersion:offer.offerVersion,expectedProductRevision:offer.productRevision,reviewToken:offer.reviewToken};assert.equal(ok(await call(save,root.idToken,offerFn)).saved,true);assert.equal(ok(await call(save,root.idToken,offerFn)).replayed,true);assert.equal(ok(await call({action:'review'},root.idToken,offerFn)).alreadyReviewed,true);
 const docUrl='http://127.0.0.1:8080/v1/projects/'+projectId+'/databases/(default)/documents/whatsappPaymentLinkRuntime/pulpOffer';assert.equal((await fetch(docUrl,{headers:{Authorization:'Bearer '+root.idToken}})).status,403);
 const webhook='http://127.0.0.1:5001/'+projectId+'/asia-south1/razorpayCustomerWebhook',raw=JSON.stringify({entity:'event',event:'payment_link.paid',payload:{payment_link:{entity:{reference_id:'wwl_'+'a'.repeat(30)}}}}),signed=createHmac('sha256','synthetic-webhook').update(raw).digest('hex');
 const post=sig=>fetch(webhook,{method:'POST',headers:{'Content-Type':'application/json','x-razorpay-signature':sig,'x-razorpay-event-id':'fixture-event'},body:raw});assert.equal((await post('0'.repeat(64))).status,401);assert.equal((await post(signed)).status,200);
 await db.doc('whatsappPaymentLinkConfirmations/'+'a'.repeat(64)).set({fixture:true,paymentMode:'razorpay_link'});await new Promise(r=>setTimeout(r,1000));assert.equal((await db.collection('whatsappPaymentLinkIntents').get()).size,0);assert.equal((await db.collection('whatsappPaymentLinkCaptureReceipts').get()).size,0);
 for(const collection of ['customerStoreOrders','customerReorderOrders','sales','whatsappConversations','razorpayWebhookEvents'])assert.equal((await db.collection(collection).get()).size,0);
 console.log('Registered native readiness exact owner/super_admin, role revocation, reserved payment template denied, zero order/message writes PASS');
}finally{await db.terminate();}
