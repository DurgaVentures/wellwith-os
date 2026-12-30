import {deploymentBatches} from '../../scripts/deploy-functions-serial.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import fs from 'node:fs';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8787');
process.env.RAZORPAY_KEY_ID='rzp_test_synthetic';
process.env.RAZORPAY_KEY_SECRET='synthetic-secret';
process.env.RAZORPAY_WEBHOOK_SECRET='synthetic-webhook';
process.env.WHATSAPP_ACCESS_TOKEN='synthetic-meta-token';
process.env.WHATSAPP_PHONE_NUMBER_ID='999000111';
const { checkWhatsAppPaymentConfiguration } = await import('../lib/whatsapp/paymentConfiguration.js');
initializeApp({projectId:'demo-wa-payment-'+randomUUID().slice(0,8)});
const db=getFirestore();
after(()=>db.terminate());
for(const [uid,role,status] of [['owner','owner','active'],['super','super_admin','active'],['staff','marketing','active'],['inactive','owner','inactive']]) await db.doc('users/'+uid).set({role,status});
const run=(uid,data={})=>checkWhatsAppPaymentConfiguration.run({auth:uid?{uid}:undefined,data});
test('deployment includes diagnostic',()=> {
 const workflow=fs.readFileSync(new URL('../../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 const raw=workflow.match(/node scripts\/deploy-functions-serial[.]mjs deploy (functions:[^\n]+)/)?.[1].trim();
 assert.equal(deploymentBatches(raw,'full').flat().filter(target=>target==='functions:checkWhatsAppPaymentConfiguration').length,1);
});
test('unauthorized users never call provider',async t=>{
 const mock=t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected fetch')});
 await assert.rejects(run(),{code:'unauthenticated'});
 for(const uid of ['staff','inactive','missing'])await assert.rejects(run(uid),{code:'permission-denied'});
 assert.equal(mock.mock.callCount(),0);
});
test('read-only authorized connection probe does not expose keys or enable payments',async t=>{
 const mock=t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.equal(new URL(url).origin,'https://api.razorpay.com');assert.equal(new URL(url).pathname,'/v1/payment_links');
  assert.match(new URL(url).searchParams.get('reference_id'),/^ww_probe_/);assert.equal(options.method,'GET');
  return new Response(JSON.stringify({payment_links:[]}),{status:200})
 });
 const result=await run('owner');
 assert.deepEqual(result,{credentialConfigured:true,mode:'test',webhookSecretConfigured:true,webhookDeliveryVerified:false,collectionEnabled:false,apiReachable:true,status:'connected'});
 assert.equal(mock.mock.callCount(),1);
});
test('provider errors are sanitized and never expose response body',async t=>{
 t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({error:{description:'synthetic-secret'}}),{status:401}));
 const result=await run('super');assert.equal(result.apiReachable,false);assert.equal(result.status,'provider_rejected');assert.equal(result.collectionEnabled,false);assert.doesNotMatch(JSON.stringify(result),/synthetic-secret/);
});
test('unexpected customer data response is discarded, not reported as connected',async t=>{
 t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({payment_links:[{customer:'synthetic private record'}]}),{status:200}));
 const result=await run('owner');assert.equal(result.apiReachable,false);assert.equal(result.status,'unexpected_response');assert.doesNotMatch(JSON.stringify(result),/synthetic private record/);
});

const native={action:'nativeReadiness'};
const lineReply=()=>new Response(JSON.stringify({data:[{id:'999000111'}]}));
const configReply=()=>new Response(JSON.stringify({data:[{configuration_name:'wellwith_razorpay',provider_name:'Razorpay',status:'Active',provider_mid:'private-fixture'}]}));
const templateReply=()=>new Response(JSON.stringify({data:[{name:'wellwith_order_payment_v1',status:'APPROVED',category:'UTILITY',sub_category:'ORDER_DETAILS',language:'en',components:[{type:'BODY',text:'private-fixture text'},{type:'BUTTONS',buttons:[{type:'PAYMENT_REQUEST',text:'Review and Pay'}]}]}]}));
test('native readiness is owner-only and explicit: no collection or live webhook proof',async t=>{
 const mock=t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.equal(options.method,'GET');assert.equal(new URL(url).origin,'https://graph.facebook.com');return String(url).includes('/phone_numbers?')?lineReply():String(url).includes('/payment_configuration?')?configReply():templateReply();
 });
 for(const uid of [undefined,'staff','inactive','missing'])await assert.rejects(run(uid,native),{code:uid?'permission-denied':'unauthenticated'});
 await assert.rejects(run('owner',{...native,accountId:'other'}),{code:'invalid-argument'});assert.equal(mock.mock.callCount(),0);
 const result=await run('owner',native);
 assert.deepEqual(result.nativeConfiguration,{configurationName:'wellwith_razorpay',lineVerified:true,state:'active'});
 assert.deepEqual(result.nativeTemplate,{name:'wellwith_order_payment_v1',state:'approved',sendProtocolVerified:false});
 assert.equal(result.collectionEnabled,false);assert.equal(result.webhookDeliveryVerified,false);assert.equal(result.apiReachable,undefined);
 assert.doesNotMatch(JSON.stringify(result),/synthetic-meta-token|private-fixture|999000111/);assert.equal(mock.mock.callCount(),3);
});
test('fresh role loss between reads and before return never leaks readiness',async t=>{
 for(const revokeAt of [1,2,3]){
  await db.doc('users/owner').set({role:'owner',status:'active'});let calls=0;
  const mock=t.mock.method(globalThis,'fetch',async()=>{
   calls++;if(calls===revokeAt)await db.doc('users/owner').update({status:'inactive'});return calls===1?lineReply():calls===2?configReply():templateReply();
  });
  await assert.rejects(run('owner',native),{code:'permission-denied'});assert.equal(calls,revokeAt);mock.mock.restore();
 }
 await db.doc('users/owner').set({role:'owner',status:'active'});
 for(const collection of ['customerStoreOrders','customerReorderOrders','sales','whatsappConversations','razorpayWebhookEvents'])assert.equal((await db.collection(collection).get()).size,0);
});
