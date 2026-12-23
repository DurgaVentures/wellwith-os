import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
process.env.WHATSAPP_ACCESS_TOKEN='synthetic-not-real';
process.env.WHATSAPP_PHONE_NUMBER_ID='999000111';
const {sendApprovedWhatsAppTemplate}=await import('../lib/whatsapp/inbox.js');
initializeApp({projectId:'demo-template-send-'+randomUUID().slice(0,8)});
const db=getFirestore();
after(()=>db.terminate());
const role='sender', data={to:'919999999999',name:'synthetic_test',language:'en'};
await db.doc('users/'+role).set({role:'marketing',status:'active'});
await db.doc('users/inactive').set({role:'marketing',status:'inactive'});
await db.doc('users/cashier').set({role:'cashier',status:'active'});
const run=(payload=data,uid=role)=>sendApprovedWhatsAppTemplate.run({data:payload,auth:uid?{uid}:undefined});
const catalog=(overrides={})=>new Response(JSON.stringify({data:[{id:'synthetic-template-id',name:'synthetic_test',language:'en',status:'APPROVED',components:[{type:'HEADER',format:'TEXT',text:'Hello'},{type:'BODY',text:'Your order is ready'},{type:'FOOTER',text:'Wellwith'},{type:'BUTTONS',buttons:[{type:'QUICK_REPLY',text:'OK'}]}],...overrides}]}),{status:200});
const count=async()=> (await db.collectionGroup('messages').get()).size;

test('approved template callable is included in the production function target list',()=>{
 const workflow=fs.readFileSync(new URL('../../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 assert.match(workflow,/firebase deploy --only[^\n]*functions:sendApprovedWhatsAppTemplate(?:,|\s)/);
});
test('rejects unauthorized or invalid template sends without contacting Meta',async t=>{
 const mock=t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected request');});
 await assert.rejects(run(data,''),{code:'unauthenticated'});
 for(const uid of ['missing','inactive','cashier']) await assert.rejects(run(data,uid),{code:'permission-denied'});
 await assert.rejects(run({...data,name:'not a template'}),{code:'invalid-argument'});
 assert.equal(mock.mock.callCount(),0);
 assert.equal(await count(),0);
});
test('mock Meta acceptance records one sent template and returns acceptance receipt',async t=>{
 const fetchMock=t.mock.method(globalThis,'fetch',async(url,init)=>{
   if(init?.method!=='POST'){assert.match(String(url),/message_templates\?/);assert.equal(new URL(url).searchParams.get('name'),'synthetic_test');return catalog();}
   assert.match(String(url),/^https:\/\/graph\.facebook\.com\/v27\.0\/999000111\/messages$/);
   assert.equal(init.method,'POST');assert.deepEqual(JSON.parse(init.body).template,{name:'synthetic_test',language:{code:'en'}});
   return new Response(JSON.stringify({messages:[{id:'synthetic-wamid-1'}]}),{status:200});
 });
 const result=await run();assert.deepEqual(result,{sent:true,wamid:'synthetic-wamid-1',logged:true});
 assert.equal(fetchMock.mock.callCount(),2);assert.equal(await count(),1);
 const snap=await db.collectionGroup('messages').get();const message=snap.docs[0].data();
 assert.equal(message.type,'template');assert.equal(message.status,'sent');assert.equal(message.content.name,'synthetic_test');
 assert.equal(message.content.text,'Hello\nYour order is ready\nWellwith');
 assert.deepEqual(message.content.templateSnapshot,{templateId:'synthetic-template-id',header:'Hello',body:'Your order is ready',footer:'Wellwith',buttonLabels:['OK']});
});
test('mock Meta rejection is definitive and network failure is uncertain, with no retry',async t=>{
 const mock=t.mock.method(globalThis,'fetch',async(url,init)=>init?.method!=='POST'?catalog():new Response(JSON.stringify({error:{message:'Template is not approved'}}),{status:400}));
 await assert.rejects(run(),{code:'failed-precondition',message:'Template is not approved'});
 assert.equal(mock.mock.callCount(),2);mock.mock.restore();
 const network=t.mock.method(globalThis,'fetch',async(url,init)=>{if(init?.method!=='POST')return catalog();throw new Error('synthetic network interruption')});
 await assert.rejects(run(),{code:'unavailable'});assert.equal(network.mock.callCount(),2);
 assert.equal(await count(),1);
});
test('mock Meta accepted but inbox logging failed: report acceptance, never resend',async t=>{
 const mock=t.mock.method(globalThis,'fetch',async(url,init)=>init?.method!=='POST'?catalog():new Response(JSON.stringify({messages:[{id:'synthetic-wamid-2'}]}),{status:200}));
 t.mock.method(db,'runTransaction',async()=>{throw Error('synthetic ledger failure')});
 const result=await run();
 assert.deepEqual([result.sent,result.logged,result.wamid],[true,false,'synthetic-wamid-2']);
 assert.match(result.warning,/Do not resend/);assert.equal(mock.mock.callCount(),2);
});

test('unapproved, dynamic or media templates are rejected before external submission',async t=>{
 for(const overrides of [{status:'PENDING'},{components:[{type:'BODY',text:'Hi {{1}}'}]},{components:[{type:'HEADER',format:'IMAGE'},{type:'BODY',text:'Photo'}]}]){
  const mock=t.mock.method(globalThis,'fetch',async(url,init)=>{assert.notEqual(init?.method,'POST');return catalog(overrides)});
  await assert.rejects(run(),{code:'failed-precondition'});assert.equal(mock.mock.callCount(),1);mock.mock.restore();
 }
 assert.equal(await count(),1);
});
