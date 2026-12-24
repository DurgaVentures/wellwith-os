import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
initializeApp({projectId:'demo-wa-flow-'+randomUUID().slice(0,8)});
const {manageWhatsAppWorkflowDrafts}=await import('../lib/whatsapp/workflowDrafts.js');
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['owner','owner','active'],['admin','super_admin','active'],['staff','marketing','active'],['inactive','owner','inactive']]) await db.doc('users/'+uid).set({role,status});
const run=(uid,data)=>manageWhatsAppWorkflowDrafts.run({auth:uid?{uid}:undefined,data});
const draft={name:'Synthetic welcome',trigger:{kind:'keyword',match:'hello',template:''},requireConsent:false,steps:[{kind:'reply_text',value:'Welcome',language:''},{kind:'add_tag',value:'New inquiry',language:''}]};
const event={kind:'keyword',value:'HELLO',template:'',windowOpen:true,consent:false};
test('restrict every operation to active leadership and reject activation',async()=>{
 for(const action of ['list','save','simulate','activate']) {
  await assert.rejects(run(null,{action}),{code:'unauthenticated'});
  for(const uid of ['staff','inactive','missing'])await assert.rejects(run(uid,{action}),{code:'permission-denied'});
 }
 await assert.rejects(run('owner',{action:'activate'}),{code:'invalid-argument'});
 await assert.rejects(run('owner',{action:'save',id:randomUUID(),revision:0,definition:{...draft,status:'active'}}),{code:'invalid-argument'});
});
test('save, exact concurrent retry, revision compare, immutable draft state',async()=>{
 const id=randomUUID(), data={action:'save',id,revision:0,definition:draft};
 const results=await Promise.all([run('owner',data),run('owner',data)]);
 assert.deepEqual(results[0],results[1]);assert.equal(results[0].revision,1);
 const before=(await db.doc('whatsappWorkflowDrafts/'+id).get()).data();
 assert.equal(before.status,'draft'); assert.equal(before.executionEnabled,false);
 await assert.rejects(run('owner',{...data,definition:{...draft,name:'Other'}}),{code:'aborted'});
 const edit={...data,revision:1,definition:{...draft,name:'Updated'}};
 assert.equal((await run('admin',edit)).revision,2);
 assert.equal((await run('admin',edit)).revision,2);
 await assert.rejects(run('owner',data),{code:'aborted'});
 assert.equal((await run('owner',{action:'list'})).drafts.find(x=>x.id===id).definition.name,'Updated');
 assert.equal((await db.doc('whatsappWorkflowDrafts/'+id).get()).data().createdBy,'owner');
});
test('simulation only: exact keyword match, no free-form outside service window, no side effects',async t=>{
 const mock=t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected send')});
 const simulation=await run('owner',{action:'simulate',definition:draft,event});
 assert.equal(simulation.matched,true);assert.equal(simulation.executed,false);
 assert.equal(simulation.actions[0].result,'preview');
 const outside=await run('owner',{action:'simulate',definition:draft,event:{...event,windowOpen:false}});
 assert.equal(outside.actions[0].result,'skipped');assert.equal(outside.actions[1].result,'preview');
 const unrelated=await run('owner',{action:'simulate',definition:draft,event:{...event,value:'hello there'}});
 assert.equal(unrelated.matched,false);assert.ok(unrelated.actions.every(a=>a.result==='skipped'));
 assert.equal(mock.mock.callCount(),0);
 assert.equal((await db.collection('whatsappConversations').get()).size,0);
 assert.equal((await db.collection('whatsappWorkflowDrafts').get()).size,1);
});
test('button requires exact source template and consent; preview cannot send a template',async()=>{
 const definition={name:'Synthetic button',trigger:{kind:'button_reply',match:'reorder',template:'order_menu'},requireConsent:true,steps:[{kind:'send_template',value:'reorder_info',language:'en'}]};
 const sample={kind:'button_reply',value:'reorder',template:'order_menu',windowOpen:false,consent:true};
 assert.equal((await run('owner',{action:'simulate',definition,event:sample})).actions[0].result,'preview');
 assert.equal((await run('owner',{action:'simulate',definition,event:{...sample,template:'wrong'}})).matched,false);
 assert.equal((await run('owner',{action:'simulate',definition,event:{...sample,consent:false}})).actions[0].result,'skipped');
 await assert.rejects(run('owner',{action:'simulate',definition:{...definition,requireConsent:false},event:sample}),{code:'invalid-argument'});
 await assert.rejects(run('owner',{action:'simulate',definition:{...definition,steps:[...definition.steps,...definition.steps]},event:sample}),{code:'invalid-argument'});
});
