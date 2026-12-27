import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {readWhatsAppCrmLeadContext,readSalesDeskIdentity} from '../lib/whatsapp/salesDeskIdentity.js';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18511');
const db=getFirestore(initializeApp({projectId:'demo-wa-salesdesk'},'wa-crm-context'));
after(()=>db.terminate());
const hash=s=>createHash('sha256').update(s).digest('hex');
const n='9000012390',waId='91'+n,phone='context-demo-phone',id=hash(phone+':'+waId),leadId='context-fixture';
const lead=db.doc('leads/'+leadId),conv=db.doc('whatsappConversations/'+id),link=db.doc('whatsappWorkflowLeadLinks/'+hash(n)),customer=db.doc('customers/context-fixture');
const roles=['owner','super_admin','manager','marketing','cashier','telecaller','accounts','hr','dispatch','inventory_manager'];
const actor=r=>'context-'+r;
const call=(role='owner',conversationId=id,expectedPhone=phone)=>readWhatsAppCrmLeadContext(db,actor(role),conversationId,expectedPhone);
const good={leadId,stage:'follow_up',lastCallOutcome:'no_answer'};
test('exact existing CRM + inbox role intersection, assigned-only telecaller, canonical link and no new writes/fields',async()=>{
 await Promise.all([
  ...roles.map(role=>db.doc('users/'+actor(role)).set({role,status:'active'})),
  db.doc('users/context-other').set({role:'telecaller',status:'active'}),
  db.doc('users/context-inactive').set({role:'owner',status:'inactive'}),
  conv.set({waId,phoneNumberId:phone,status:'resolved'}),
  lead.set({name:'Synthetic',mobile:n,stage:'follow_up',lastCallOutcome:'no_answer',assignedToUid:actor('telecaller'),customerId:'',whatsappConversationId:id,notes:'DO NOT RETURN'}),
  link.set({leadId})
 ]);
 const before=(await lead.get()).data(), beforeLink=(await link.get()).data();
 for(const role of roles.slice(0,6))assert.deepEqual(await call(role),good);
 for(const role of [...roles.slice(6),'other','inactive','missing'])assert.equal(await call(role),null);
 for(const role of ['marketing','cashier'])await assert.rejects(readSalesDeskIdentity(db,actor(role),id),/denied/);
 assert.deepEqual((await lead.get()).data(),before);assert.deepEqual((await link.get()).data(),beforeLink);
 await lead.update({stage:'converted',lastCallOutcome:'busy',assignedToUid:''});
 assert.equal(await call('telecaller'),null);
 assert.deepEqual(await call(),{leadId,stage:'converted',lastCallOutcome:'busy'});
 await lead.update({stage:'lost',lastCallOutcome:'',callCount:1});
 assert.deepEqual(await call(),{leadId,stage:'lost',lastCallOutcome:null});
 await lead.update({lastCallOutcome:'unrecognized'});assert.deepEqual(await call(),{leadId,stage:'lost',lastCallOutcome:null});
 await lead.update({stage:'wrong'});assert.equal(await call(),null);
 await lead.update({stage:'follow_up',lastCallOutcome:'no_answer',assignedToUid:actor('telecaller')});
});
test('fail closed wrong provider phone, fake/missing conversation, no trusted link, conflicting lead and link',async()=>{
 assert.equal(await call('owner',id,'other-phone'),null);
 assert.equal(await call('owner',hash('missing')),null);
 assert.equal(await call('owner','../invalid'),null);
 await conv.update({waId:'919000012391'});assert.equal(await call(),null);
 await conv.update({waId});
 await lead.update({whatsappConversationId:''});await link.delete();assert.equal(await call(),null);
 await link.set({leadId:'different'});assert.equal(await call(),null);
 await link.set({leadId});assert.deepEqual(await call(),good);
 await lead.update({whatsappConversationId:hash('different')});assert.equal(await call(),null);
 await lead.update({whatsappConversationId:id});await link.delete();assert.deepEqual(await call(),good);
 const dupe=db.doc('leads/context-dupe');await dupe.set({mobile:'9000012391',whatsappConversationId:id});
 assert.equal(await call(),null);await dupe.delete();
});
test('fail closed primary/alternate mobile ambiguity and inconsistent customer linkage',async()=>{
 const dupe=db.doc('leads/context-dupe');await dupe.set({alternateMobile:'+91'+n});
 assert.equal(await call(),null);await dupe.delete();
 await lead.update({mobile:'9000012392',alternateMobile:n});assert.equal(await call(),null);
 await lead.update({mobile:n,alternateMobile:'',mobileNormalized:'9000012392'});assert.equal(await call(),null);
 await lead.update({mobileNormalized:n});
 await customer.set({mobile:n,mobileNormalized:n,name:'Synthetic',status:'active'});
 await lead.update({customerId:customer.id});assert.deepEqual(await call(),good);
 const custDupe=db.doc('customers/context-dupe');await custDupe.set({alternateMobile:n});assert.equal(await call(),null);await custDupe.delete();
 await customer.update({status:'inactive'});assert.equal(await call(),null);await customer.update({status:'active'});
 await lead.update({customerId:'wrong-customer'});assert.equal(await call(),null);await lead.update({customerId:customer.id});
 await dupe.set({mobile:'9000012393',customerId:customer.id});assert.equal(await call(),null);await dupe.delete();
 await lead.delete();assert.equal(await call(),null);
 assert.equal((await db.collection('whatsappWorkflowLeadLinks').doc(hash(n)).get()).exists,false);
});
