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
const { checkWhatsAppPaymentConfiguration } = await import('../lib/whatsapp/paymentConfiguration.js');
initializeApp({projectId:'demo-wa-payment-'+randomUUID().slice(0,8)});
const db=getFirestore();
after(()=>db.terminate());
for(const [uid,role,status] of [['owner','owner','active'],['super','super_admin','active'],['staff','marketing','active'],['inactive','owner','inactive']]) await db.doc('users/'+uid).set({role,status});
const run=(uid)=>checkWhatsAppPaymentConfiguration.run({auth:uid?{uid}:undefined,data:{}});
test('deployment includes diagnostic',()=> {
 const workflow=fs.readFileSync(new URL('../../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 assert.match(workflow,/firebase deploy --only[^\n]*functions:checkWhatsAppPaymentConfiguration(?:,|\s)/);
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
