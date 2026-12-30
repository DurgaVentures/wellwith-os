import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {request as httpRequest} from 'node:http';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const express=createRequire(require.resolve('firebase-functions/v2/https'))('express');
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {manageOnlineOrders} from '../lib/customerStore/onlineOrders.js';
import {verifyCustomerCheckoutPayment,recordVerifiedRazorpayWebhookEvent,razorpayCustomerWebhook} from '../lib/customerStore/razorpay.js';
import {syncCustomerOrderDispatchStatus} from '../lib/customerStore/syncDispatchStatus.js';
assert.equal(process.env.GCLOUD_PROJECT,'demo-order-status-guard');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
process.env.RAZORPAY_KEY_ID='synthetic_key';process.env.RAZORPAY_KEY_SECRET='synthetic_secret';process.env.RAZORPAY_WEBHOOK_SECRET='synthetic_webhook_secret';
initializeApp({projectId:'demo-order-status-guard'});
const db=getFirestore(),id='fixture-order',customerId='fixture-customer',gateway='order_fixture',payment='pay_fixture';
const ref=db.doc('customerStoreOrders/'+id),customer=db.doc('customers/'+customerId),credential=db.doc('customerStoreCredentials/'+customerId);
const row={customerId,status:'payment_pending',currency:'INR',total:750,deliveryAddressLine:'Fixture address',payment:{provider:'razorpay',status:'created',orderId:gateway}};
await ref.set(row);await customer.set({name:'Fixture',shippingAddress:'Old fixture'});await credential.set({enabled:true,mustChangePin:false});
const provider={order_id:gateway,id:payment,status:'captured',currency:'INR',amount:75000,method:'upi'};
const originalFetch=globalThis.fetch;let networkCalls=0;
globalThis.fetch=async (url,opts)=>{assert.equal(url,'https://api.razorpay.com/v1/payments/'+payment);assert.equal(opts.method,'GET');networkCalls++;return {ok:true,json:async()=>provider};};
const request={auth:{uid:'fixture-auth',token:{wellwithCustomer:true,customerId}},data:{internalOrderId:id,razorpayPaymentId:payment,razorpaySignature:createHmac('sha256','synthetic_secret').update(gateway+'|'+payment).digest('hex')}};
const app=express();
app.post('/synthetic-webhook',express.raw({type:'application/json'}),(req,res)=>{req.rawBody=req.body;return razorpayCustomerWebhook(req,res);});
const server=app.listen(0,'127.0.0.1');await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
const sendSigned=(eventId,name,data,wrongKey=false)=>new Promise((resolve,reject)=>{
 const raw=JSON.stringify({event:name,payload:{payment:{entity:data}}});
 const signature=createHmac('sha256',wrongKey?'wrong_fixture_key':'synthetic_webhook_secret').update(raw).digest('hex');
 const req=httpRequest({host:'127.0.0.1',port:server.address().port,path:'/synthetic-webhook',method:'POST',headers:{'content-type':'application/json','content-length':Buffer.byteLength(raw),'x-razorpay-event-id':eventId,'x-razorpay-signature':signature}},res=>{res.resume();res.once('end',()=>resolve(res.statusCode));});
 req.on('error',reject);req.end(raw);
});
try{
 assert.equal(await sendSigned('evt_invalid_signature','payment.captured',provider,true),401);
 assert.equal((await db.doc('razorpayWebhookEvents/evt_invalid_signature').get()).exists,false);
 assert.equal((await ref.get()).data().status,'payment_pending');
 assert.equal(await sendSigned('evt_first','payment.captured',provider),200);
 const first=(await ref.get()).data();assert.equal(first.status,'paid_pending_stock_check');assert.equal(first.payment.paymentId,payment);
 const firstReceipt=(await db.doc('razorpayWebhookEvents/evt_first').get()).data();assert.equal(firstReceipt.outcome,'capture_applied');
 await ref.update({status:'packed',invoiceNo:'ONL-001',saleId:'online_'+id});
 const before=(await ref.get()).data(),customerBefore=(await customer.get()).data();
 for(const [eventId,name,data] of [['evt_first','payment.captured',provider],['evt_distinct','payment.captured',provider],['evt_other_payment','payment.captured',{...provider,id:'pay_other'}],['evt_fail','payment.failed',{...provider,status:'failed'}]])assert.equal(await sendSigned(eventId,name,data),200);
 assert.deepEqual((await ref.get()).data(),before);
 await recordVerifiedRazorpayWebhookEvent('evt_refund','refund.processed',provider);
 assert.deepEqual((await ref.get()).data(),before);
 assert.deepEqual((await db.doc('razorpayWebhookEvents/evt_first').get()).data(),firstReceipt);
 for(const [eventId,outcome] of [['evt_distinct','capture_already_recorded'],['evt_other_payment','capture_review_required'],['evt_fail','failed_payment_not_pending'],['evt_refund','event_ignored']]){
  const receipt=(await db.doc('razorpayWebhookEvents/'+eventId).get()).data();assert.equal(receipt.outcome,outcome);assert.deepEqual(Object.keys(receipt).sort(),['event','outcome','receivedAt']);
 }
 const retry=await verifyCustomerCheckoutPayment.run(request);assert.equal(retry.verified,true);assert.equal(retry.status,'packed');
 assert.deepEqual((await ref.get()).data(),before);assert.deepEqual((await customer.get()).data(),customerBefore);
 // Test direct verified callable initial capture separately, then webhook cannot alter later state.
 await ref.set(row);
 await db.doc('razorpayWebhookEvents/evt_legacy').set({event:'payment.captured',receivedAt:new Date(1700000000000)});
 const legacy=(await db.doc('razorpayWebhookEvents/evt_legacy').get()).data();
 await recordVerifiedRazorpayWebhookEvent('evt_legacy','payment.captured',provider);
 assert.deepEqual((await db.doc('razorpayWebhookEvents/evt_legacy').get()).data(),legacy);assert.equal((await ref.get()).data().status,'payment_pending');
 await recordVerifiedRazorpayWebhookEvent('evt_first_failed','payment.failed',{...provider,status:'failed',id:'pay_initial_failed'});
 assert.equal((await ref.get()).data().payment.status,'failed');assert.equal((await db.doc('razorpayWebhookEvents/evt_first_failed').get()).data().outcome,'failed_payment_recorded');
 const initial=await verifyCustomerCheckoutPayment.run(request);assert.equal(initial.status,'paid_pending_stock_check');
 assert.equal((await customer.get()).data().shippingAddress,'Fixture address');
 await ref.update({status:'delivered',invoiceNo:'ONL-001',saleId:'online_'+id});
 const delivered=(await ref.get()).data();
 await recordVerifiedRazorpayWebhookEvent('evt_after_delivery','payment.captured',provider);
 assert.deepEqual((await ref.get()).data(),delivered);
 assert.equal(networkCalls,2);
 // Actual existing dispatch trigger callback uses latest stored dispatch snapshot, not fabricated incoming status.
 const saleId='online_'+id,dispatch=db.doc('dispatchOrders/'+saleId);
 await db.doc('sales/'+saleId).set({source:'customer_store_order',sourceOrderId:id});
 await dispatch.set({saleId,status:'pending',courier:'',trackingNumber:''});
 for(const status of ['ready_to_pack','packed','delivered']){
  await ref.update({status,fulfilmentStatus:status});
  await syncCustomerOrderDispatchStatus.run({params:{saleId},data:{after:await dispatch.get()}});
  const actual=(await ref.get()).data();assert.equal(actual.status,status);assert.equal(actual.fulfilmentStatus,status);
 }
 for(const status of ['returned','cancelled']){
  await dispatch.update({status});await syncCustomerOrderDispatchStatus.run({params:{saleId},data:{after:await dispatch.get()}});
  assert.equal((await ref.get()).data().status,status);
 }
 // Both canonical writers set the immutable delivery revision only on the real transition.
 await db.doc('users/fixture-dispatch').set({status:'active',role:'dispatch'});
 await ref.update({status:'dispatched',crmDeliveryRevisionAt:null});await dispatch.update({status:'dispatched'});
 await manageOnlineOrders.run({auth:{uid:'fixture-dispatch'},data:{action:'updateStatus',orderId:id,status:'delivered'}});
 const appRevision=(await ref.get()).get('crmDeliveryRevisionAt');assert.ok(appRevision instanceof Timestamp);
 await syncCustomerOrderDispatchStatus.run({params:{saleId},data:{after:await dispatch.get()}});assert.ok((await ref.get()).get('crmDeliveryRevisionAt').isEqual(appRevision));
 await dispatch.update({status:'returned'});await syncCustomerOrderDispatchStatus.run({params:{saleId},data:{after:await dispatch.get()}});assert.equal((await ref.get()).get('crmDeliveryRevisionAt'),null);
 await ref.update({status:'dispatched',crmDeliveryRevisionAt:null});await dispatch.update({status:'delivered'});
 await syncCustomerOrderDispatchStatus.run({params:{saleId},data:{after:await dispatch.get()}});const mirrorRevision=(await ref.get()).get('crmDeliveryRevisionAt');assert.ok(mirrorRevision instanceof Timestamp);
 await dispatch.update({trackingNumber:'SYNTHETIC'});await syncCustomerOrderDispatchStatus.run({params:{saleId},data:{after:await dispatch.get()}});assert.ok((await ref.get()).get('crmDeliveryRevisionAt').isEqual(mirrorRevision));
 await dispatch.update({status:'cancelled'});await syncCustomerOrderDispatchStatus.run({params:{saleId},data:{after:await dispatch.get()}});assert.equal((await ref.get()).get('crmDeliveryRevisionAt'),null);
 console.log('Actual synthetic payment transactions and dispatch mirror regression fixtures passed.');
}finally{globalThis.fetch=originalFetch;await new Promise(resolve=>server.close(resolve));}
