import {test,after} from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {initializeApp} from 'firebase-admin/app';import {getFirestore} from 'firebase-admin/firestore';import {lookupInboxCustomer} from '../lib/whatsapp/customerContextIdentity.js';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18511');
const db=getFirestore(initializeApp({projectId:'demo-wa-salesdesk'},'context'));after(()=>db.terminate());
const n='9000088888',waId='91'+n,phoneNumberId='fixture-inbox',conversationId=createHash('sha256').update(phoneNumberId+':'+waId).digest('hex');
const primary=db.doc('customers/context-primary'),alias=db.doc('customers/context-alias');
test('existing normalized primary only, optional signed-webhook conversation binding, no alias-only exposure',async()=>{
 await db.doc('whatsappConversations/'+conversationId).set({waId,phoneNumberId});
 await alias.set({mobile:n,name:'Legacy fixture',status:'active'});
 assert.equal((await lookupInboxCustomer(db,waId)).status,'unmatched');
 await alias.delete();
 await primary.set({mobile:n,mobileNormalized:n,name:'Fixture',status:'active'});
 assert.equal((await lookupInboxCustomer(db,waId)).customer.id,primary.id);
 assert.equal((await lookupInboxCustomer(db,waId,conversationId)).customer.id,primary.id);
 assert.equal((await lookupInboxCustomer(db,'919000888889',conversationId)).status,'review');
 assert.equal((await lookupInboxCustomer(db,waId,'not-valid')).status,'review');
});
test('canonical duplicate, formatted alias, inactive and generic cash identities suppress the ledger match',async()=>{
 await alias.set({mobile:n,mobileNormalized:n,name:'Other fixture',status:'active'});
 assert.equal((await lookupInboxCustomer(db,waId)).status,'review');await alias.delete();
 await alias.set({alternateMobile:'+91 '+n,status:'active'});
 assert.equal((await lookupInboxCustomer(db,waId)).status,'review');await alias.delete();
 await primary.update({status:'inactive'});assert.equal((await lookupInboxCustomer(db,waId)).status,'review');
 await primary.update({status:'active',name:'Cash'});assert.equal((await lookupInboxCustomer(db,waId)).status,'review');
 await primary.update({name:'Fixture',mobile:'9000088889'});assert.equal((await lookupInboxCustomer(db,waId)).status,'review');
});
