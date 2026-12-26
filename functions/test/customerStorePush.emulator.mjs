import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {managePushCampaign} from '../lib/customerStore/pushCampaign.js';
import {manageCustomerStorePush,orderNotice,supportNotice,dispatchCustomerNotice,sendCustomerDeviceTest} from '../lib/customerStore/customerPush.js';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18592');
assert.equal(process.env.GCLOUD_PROJECT,'demo-store-push');
const db=getFirestore(initializeApp({projectId:'demo-store-push'}));after(()=>db.terminate());
const device='11111111-1111-4111-8111-111111111111',otherDevice='22222222-2222-4222-8222-222222222222';
const token='synthetic_Token_for_device_1_with_more_than_40_chars',token2='synthetic_Token_for_device_2_with_more_than_40_chars';
const auth=id=>({uid:'uid-'+id,token:{wellwithCustomer:true,customerId:id}});
const call=(id,data)=>manageCustomerStorePush.run({auth:id?auth(id):undefined,data});
test('customer push consent, current device binding, cross-account switch and no unauthenticated access',async()=>{
 for(const id of ['alice','bob'])await Promise.all([db.doc('customers/'+id).set({status:'active',name:'Synthetic'}),db.doc('customerStoreCredentials/'+id).set({enabled:true,mustChangePin:false})]);
 await assert.rejects(call(null,{action:'register',deviceId:device,token,marketing:false}),/Sign in/);
 assert.deepEqual(await call('alice',{action:'status',deviceId:device}),{enabled:false,marketing:false,bindingId:''});
 const a=await call('alice',{action:'register',deviceId:device,token,marketing:false});
 assert.equal(a.enabled,true);assert.equal(a.marketing,false);assert.ok(a.bindingId);
 const b=await call('alice',{action:'register',deviceId:otherDevice,token:token2,marketing:true});assert.ok(b.bindingId);assert.notEqual(a.bindingId,b.bindingId);
 assert.deepEqual(await call('bob',{action:'status',deviceId:device}),{enabled:false,marketing:false,bindingId:''});
 const switched=await call('bob',{action:'register',deviceId:device,token,marketing:false});assert.notEqual(switched.bindingId,a.bindingId);
 assert.deepEqual(await call('alice',{action:'status',deviceId:device}),{enabled:false,marketing:false,bindingId:''});
 assert.equal((await call('bob',{action:'status',deviceId:device})).enabled,true);
 await call('alice',{action:'unregister',deviceId:device});assert.equal((await call('bob',{action:'status',deviceId:device})).enabled,true);
});
test('real status selection, exactly one reservation, generic payload, opt-out and support reply',async()=>{
 const before={customerId:'alice',status:'accepted',payment:{status:'captured'}},after={...before,status:'packed'};
 const ref=db.doc('customerStoreOrders/order1');await ref.set(after);
 assert.equal(orderNotice('order1',before,before),null);
 assert.equal(orderNotice('order1',before,{...after,customerId:'bob'}),null);
 assert.equal(orderNotice('order1',before,{...after,payment:{status:'created'}}),null);
 const notice=orderNotice('order1',before,after);
 const messages=[];const send=async input=>{messages.push(...input);return {successCount:input.length,failureCount:0,responses:input.map(()=>({success:true}))};};
 assert.deepEqual(await dispatchCustomerNotice(db,notice,send),{sent:1});
 assert.equal(messages[0].token,token2);assert.equal(messages[0].data.type,'store_order_update');assert.equal(messages[0].data.recordId,'order1');assert.ok(messages[0].data.bindingId);
 assert.doesNotMatch(JSON.stringify(messages[0].data),/alice|bob|paymentId|customerName|amount/);
 assert.deepEqual(await dispatchCustomerNotice(db,notice,send),{sent:0});assert.equal(messages.length,1);
 const supportBefore={customerId:'alice',lastMessageBy:'customer',messageCount:1},supportAfter={customerId:'alice',lastMessageBy:'staff',messageCount:2};
 const ticket=db.doc('customerSupportTickets/ticket1');await ticket.set(supportAfter);
 const sn=supportNotice('ticket1',supportBefore,supportAfter);
 assert.equal((await dispatchCustomerNotice(db,sn,send)).sent,1);assert.equal(messages[1].data.type,'store_support_reply');
 await call('alice',{action:'unregister',deviceId:otherDevice});
 await ref.update({status:'dispatched'});assert.equal((await dispatchCustomerNotice(db,orderNotice('order1',after,{...after,status:'dispatched'}),send)).sent,0);
 assert.equal(messages.length,2);
 await db.doc('customerStoreCredentials/bob').update({enabled:false});
 await assert.rejects(call('bob',{action:'register',deviceId:device,token,marketing:false}),/disabled/);
 const bBefore={...before,customerId:'bob'},bAfter={...after,customerId:'bob'};await db.doc('customerStoreOrders/orderBob').set(bAfter);
 assert.equal((await dispatchCustomerNotice(db,orderNotice('orderBob',bBefore,bAfter),send)).sent,0);
});

test('self-test requires explicit opt-in, canonical account and device ownership; rate limit and fixed payload',async()=>{
 const id='pushself',uid='customer_'+id,dev='33333333-3333-4333-8333-333333333333',tok='synthetic_self_test_token_longer_than_forty_characters';
 await Promise.all([db.doc('customers/'+id).set({status:'active'}),db.doc('customerStoreCredentials/'+id).set({enabled:true,mustChangePin:false})]);
 await manageCustomerStorePush.run({auth:{uid,token:{wellwithCustomer:true,customerId:id}},data:{action:'register',deviceId:dev,token:tok,marketing:false}});
 const msgs=[],send=async m=>{msgs.push(m);return 'fixture-message-id';};
 await assert.rejects(sendCustomerDeviceTest(db,uid,id,dev,send),/Enable notifications/);
 const pref=db.doc('customerStoreCommunicationPreferences/'+id);
 await pref.set({customerId:id,actorUid:uid,source:'customer-store-in-app',version:1,revision:1,mobileHash:'a'.repeat(64),choices:{appOrder:true,appOffers:false,whatsappService:false,whatsappOffers:false}});
 await assert.rejects(sendCustomerDeviceTest(db,'customer_other',id,dev,send),/own store account/);
 await assert.rejects(sendCustomerDeviceTest(db,uid,id,device,send),/registered to your account/);
 const attempts=await Promise.allSettled([sendCustomerDeviceTest(db,uid,id,dev,send),sendCustomerDeviceTest(db,uid,id,dev,send)]);
 assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);assert.equal(msgs.length,1);assert.equal(msgs[0].token,tok);assert.equal(msgs[0].data.type,'store_push_test');assert.doesNotMatch(JSON.stringify(msgs[0].data),/pushself|orderId|customerName/);
 await pref.update({'choices.appOrder':false});await assert.rejects(sendCustomerDeviceTest(db,uid,id,dev,send),/Enable notifications/);assert.equal(msgs.length,1);
});

test('owner campaign preview, explicit confirmation, consent recheck, no token exposure, replay and rate limit',async()=>{
 const owner='campaignowner';await db.doc('users/'+owner).set({role:'owner',status:'active'});
 for(const [id,dev,offers] of [['campaigna','44444444-4444-4444-8444-444444444444',true],['campaignb','55555555-5555-4555-8555-555555555555',true],['campaignc','66666666-6666-4666-8666-666666666666',false]]){
  const uid='customer_'+id;await Promise.all([db.doc('customers/'+id).set({status:'active'}),db.doc('customerStoreCredentials/'+id).set({enabled:true,mustChangePin:false}),db.doc('customerStoreCommunicationPreferences/'+id).set({customerId:id,actorUid:uid,source:'customer-store-in-app',version:1,revision:1,mobileHash:'a'.repeat(64),choices:{appOrder:true,appOffers:offers,whatsappService:false,whatsappOffers:false}})]);
  await manageCustomerStorePush.run({auth:{uid,token:{wellwithCustomer:true,customerId:id}},data:{action:'register',deviceId:dev,token:'synthetic_tok_'+id+'_longer_than_forty_characters',marketing:offers}});
 }
 const msgs=[],send=async m=>{msgs.push(...m);return {successCount:m.length,failureCount:0,responses:m.map(()=>({success:true}))};};
 const req={action:'preview',title:'Fixture offer',body:'Fixture message'};
 await assert.rejects(managePushCampaign(db,owner,'cashier',req,send),/Owner/);
 const preview=await managePushCampaign(db,owner,'owner',req,send);assert.equal(preview.devices,2);assert.equal(preview.customers,2);assert.equal(msgs.length,0);assert.doesNotMatch(JSON.stringify(preview),/campaigna|synthetic_tok|bindingId|targets/);
 await assert.rejects(managePushCampaign(db,owner,'owner',{action:'send',id:preview.id},send),/confirm/);
 await db.doc('customerStoreCommunicationPreferences/campaignb').update({'choices.appOffers':false});
 const out=await managePushCampaign(db,owner,'owner',{action:'send',id:preview.id,confirm:true},send);assert.equal(out.accepted,1);assert.equal(out.skipped,1);assert.equal(msgs.length,1);assert.match(msgs[0].token,/campaigna/);assert.equal(msgs[0].data.type,'store_push_campaign');
 assert.equal((await managePushCampaign(db,owner,'owner',{action:'send',id:preview.id,confirm:true},send)).accepted,1);assert.equal(msgs.length,1);
 const next=await managePushCampaign(db,owner,'owner',req,send);await assert.rejects(managePushCampaign(db,owner,'owner',{action:'send',id:next.id,confirm:true},send),/rate limit/);assert.equal(msgs.length,1);
 const history=await managePushCampaign(db,owner,'owner',{action:'history'},send);assert.equal(history.campaigns[0].id,preview.id);assert.equal(history.campaigns[0].accepted,1);
});
