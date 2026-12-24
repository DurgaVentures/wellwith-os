import {test,after} from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {initializeApp} from 'firebase-admin/app';import {getFirestore} from 'firebase-admin/firestore';import {manageWhatsAppInbox} from '../lib/whatsapp/inbox.js';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18511');
const db=getFirestore(initializeApp({projectId:'demo-wa-salesdesk'}));after(()=>db.terminate());
const n='9000087777',waId='91'+n,phoneNumberId='callable-fixture',conversationId=createHash('sha256').update(phoneNumberId+':'+waId).digest('hex');
const primary=db.doc('customers/callable-context'),duplicate=db.doc('customers/callable-duplicate');
const run=(uid,data={action:'getCustomerContext',waId,conversationId})=>manageWhatsAppInbox.run({auth:uid?{uid,token:{}}:undefined,data});
test('registered callable preserves existing role scope and exact ledger on a unique customer; suppresses all ledger on ambiguity',async()=>{
 await Promise.all([
  db.doc('users/context-owner').set({status:'active',role:'owner'}),
  db.doc('users/context-telecaller').set({status:'active',role:'telecaller'}),
  db.doc('users/context-inactive').set({status:'inactive',role:'owner'}),
  db.doc('users/context-cashier').set({status:'active',role:'cashier'}),
  db.doc('whatsappConversations/'+conversationId).set({waId,phoneNumberId}),
  primary.set({mobile:n,mobileNormalized:n,status:'active',name:'Fixture customer'}),
  db.doc('sales/internal-context-fixture').set({customerId:primary.id,status:'completed',balanceDue:33,customerCreditBalance:12}),
  db.doc('customerStoreOrders/internal-context-fixture').set({customerId:primary.id,total:250,invoiceNo:'DEMO',status:'accepted',payment:{status:'captured'}})
 ]);
 for(const uid of [undefined,'context-inactive','context-cashier'])await assert.rejects(run(uid),/Sign in|role cannot/);
 for(const uid of ['context-owner','context-telecaller']) {
  const r=await run(uid);assert.equal(r.identityStatus,'verified');assert.equal(r.customer.id,primary.id);assert.equal(r.orders.length,1);assert.deepEqual(r.ledger,{outstanding:33,customerCredit:12});
 }
 const legacy=await run('context-owner',{action:'getCustomerContext',waId});assert.equal(legacy.customer.id,primary.id);
 await duplicate.set({mobile:'+91 '+n,status:'active',name:'Another customer'});
 const r=await run('context-owner');assert.equal(r.identityStatus,'review');assert.equal(r.customer,null);assert.deepEqual(r.orders,[]);assert.deepEqual(r.ledger,{outstanding:0,customerCredit:0});
 await duplicate.delete();
 const bad=await run('context-owner',{action:'getCustomerContext',waId,conversationId:'f'.repeat(64)});assert.equal(bad.identityStatus,'review');assert.equal(bad.customer,null);
});
