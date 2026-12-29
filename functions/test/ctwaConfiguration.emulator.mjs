import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {randomUUID,createHash} from 'node:crypto';
import {paymentLinkCtwaReadiness} from '../lib/whatsapp/ctwaPaymentLinkBridge.js';
import {manageCtwaConfig} from '../lib/whatsapp/ctwaConfiguration.js';
if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Emulator required');
const app=initializeApp({projectId:'demo-ctwa-config'}),db=getFirestore(app);after(async()=>{await db.terminate();await deleteApp(app)});
const actor={uid:'owner-demo',role:'owner'},phone='1234',proposal={adId:'12345',productId:'synthetic-product',sku:'demo'},ref=db.doc('whatsappWorkflowRuntime/adInquiryEvidence');
const offer={mrpPaise:84900,prepaidPaise:74900,revision:1},native=async(_tx,input)=>({ready:true,offer,product:{productId:input.productId,sku:input.sku,label:'Synthetic Product',quantity:1},versionHash:createHash('sha256').update('synthetic only').digest('hex')});
test('active owner role and claim agree; no readiness means read-only review and no enable',async()=>{
 await db.doc('users/owner-demo').set({role:'owner',status:'active'});
 await assert.rejects(manageCtwaConfig(db,{uid:'owner-demo',role:'cashier'},{action:'status'},phone),e=>e.code==='permission-denied');
 const r=await manageCtwaConfig(db,actor,{action:'review',...proposal},phone);assert.equal(r.ready,false);assert.equal(r.blocker,'payment_link_not_ready');assert.equal((await ref.get()).exists,false);
 await assert.rejects(manageCtwaConfig(db,actor,{action:'enable',...proposal,expectedVersion:0,requestId:randomUUID(),reviewHash:'a'.repeat(64)},phone),e=>e.code==='failed-precondition');assert.equal((await ref.get()).exists,false);
});
test('synthetic native proof binds exact ad/product/version; retry once, changed choice stale; disable explicit',async()=>{
 const draftId=randomUUID();await db.doc('whatsappWorkflowRuntime/crmLead').set({enabled:true,enabledBy:actor.uid,draftId,draftRevision:1});await db.doc('whatsappWorkflowDrafts/'+draftId).set({status:'draft',revision:1});
 const r=await manageCtwaConfig(db,actor,{action:'review',...proposal},phone,native);assert.equal(r.ready,true);
 const request={action:'enable',...proposal,expectedVersion:r.expectedVersion,requestId:randomUUID(),reviewHash:r.reviewHash};
 await assert.rejects(manageCtwaConfig(db,actor,{...request,adId:'99999'},phone,native),e=>e.code==='aborted');
 assert.equal((await ref.get()).exists,false);
 const [a,b]=await Promise.all([manageCtwaConfig(db,actor,request,phone,native),manageCtwaConfig(db,actor,request,phone,native)]);assert.equal([a,b].filter(x=>x.replayed).length,1);
 const g=(await ref.get()).data();assert.equal(g.enabled,true);assert.equal(g.paymentMode,'razorpay_link');assert.deepEqual(g.offer,offer);assert.deepEqual(g.adIds,[proposal.adId]);assert.equal(g.product.productId,proposal.productId);
 await assert.rejects(manageCtwaConfig(db,actor,{...request,requestId:randomUUID()},phone,native),e=>e.code==='aborted');
 await manageCtwaConfig(db,actor,{action:'disable',expectedVersion:1,requestId:randomUUID()},phone);
 assert.equal((await ref.get()).get('enabled'),false);
 const replay=await manageCtwaConfig(db,actor,request,phone,native);assert.equal(replay.replayed,true);assert.deepEqual(replay.applied,{enabled:true,version:1});assert.equal(replay.enabled,false);assert.equal(replay.version,2);
 assert.equal((await db.collection('whatsappAdConfigAudit').get()).size,2);
 for(const c of ['whatsappAdOrderOutbox','customerReorderOrders','sales','payments'])assert.equal((await db.collection(c).get()).size,0);
});

test('actual server payment-link readiness adapter cannot be enabled even with synthetic reviewed product',async()=>{
 const actual=(tx,input)=>paymentLinkCtwaReadiness(db,tx,input);
 const p=await manageCtwaConfig(db,actor,{action:'review',...proposal},phone,actual);
 assert.equal(p.ready,false);assert.equal(p.blocker,'configuration_disabled');
 await assert.rejects(manageCtwaConfig(db,actor,{action:'enable',...proposal,expectedVersion:p.expectedVersion,requestId:randomUUID(),reviewHash:'a'.repeat(64)},phone,actual),e=>e.code==='failed-precondition');
 assert.equal((await ref.get()).get('enabled'),false);
});
test('link mode refuses to replace a different active payment mode',async()=>{
 await ref.set({paymentMode:'native',enabled:true,version:5});
 const p=await manageCtwaConfig(db,actor,{action:'review',...proposal},phone,native);assert.equal(p.ready,false);assert.equal(p.blocker,'other_payment_mode_active');
 await assert.rejects(manageCtwaConfig(db,actor,{action:'enable',...proposal,expectedVersion:5,requestId:randomUUID(),reviewHash:'a'.repeat(64)},phone,native),e=>e.code==='failed-precondition');
 await assert.rejects(manageCtwaConfig(db,actor,{action:'disable',expectedVersion:5,requestId:randomUUID()},phone,native),e=>e.code==='failed-precondition');assert.equal((await ref.get()).get('paymentMode'),'native');
});