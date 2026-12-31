import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initializeApp,deleteApp} from 'firebase-admin/app';import {getFirestore} from 'firebase-admin/firestore';
import {NEW_YEAR_START,NEW_YEAR_END,newYearWindow,manageNewYearOffer,newYearOfferSummary,reserveNewYearOrder,settleNewYearGateway,verifyNewYearCapture,captureNewYearLocks} from '../lib/customerStore/newYearStoreOffer.js';
const app=initializeApp({projectId:'demo-new-year-store-offer'},'new-year-store-test'),db=getFirestore(app);
const now=NEW_YEAR_START+60000,customerId='customerA',phone='9876543210';
test('window exact IST, all authenticated customers, one order, free gift and immutable capture',async()=>{try{
assert.equal(newYearWindow(NEW_YEAR_START-1),false);assert.equal(newYearWindow(NEW_YEAR_START),true);assert.equal(newYearWindow(NEW_YEAR_END-1),true);assert.equal(newYearWindow(NEW_YEAR_END),false);
await Promise.all([db.doc('users/owner').set({status:'active',role:'owner'}),db.doc('products/pulp').set({status:'active',sku:'pulp',name:'Pulp',mrp:849,minimumOnlinePrice:700,gstRate:5}),db.doc('products/gift').set({status:'active',sku:'gift',name:'Gift',mrp:150,minimumOnlinePrice:100,gstRate:5}),db.doc('customers/'+customerId).set({name:'Synthetic',mobile:phone,mobileNormalized:phone,status:'active'}),db.doc('customerStoreCredentials/'+customerId).set({enabled:true,mustChangePin:false,mobile:phone})]);
const r=await manageNewYearOffer(db,'owner',{action:'newYearReview',giftId:'gift'},now);assert.equal(r.ready,true);await manageNewYearOffer(db,'owner',{action:'newYearSave',giftId:'gift',expectedProductRevision:r.productRevision,expectedGiftRevision:r.giftRevision,confirmed:true},now);
assert.equal((await newYearOfferSummary(db,customerId,now)).available,true);assert.equal(await newYearOfferSummary(db,customerId,NEW_YEAR_END),null);
const req={items:[{productId:'pulp',quantity:1}],expectedAmountPaise:70000,addressLine:'Synthetic House 100',city:'Test',state:'Karnataka',pincode:'575001',deliveryName:'Synthetic'};
const bad=await Promise.allSettled([reserveNewYearOrder(db,customerId,{...req,items:[{productId:'pulp',quantity:2}]},now),reserveNewYearOrder(db,customerId,req,NEW_YEAR_END)]);assert.ok(bad.every(x=>x.status==='rejected'));
const pair=await Promise.allSettled([reserveNewYearOrder(db,customerId,req,now),reserveNewYearOrder(db,customerId,req,now)]);assert.equal(pair.filter(x=>x.status==='fulfilled').length,1);const result=pair.find(x=>x.status==='fulfilled').value;
const ref=db.doc('customerStoreOrders/'+result.orderId);const order=(await ref.get()).data();assert.equal(order.total,700);assert.deepEqual(order.items.map(i=>[i.productId,i.quantity,i.unitPrice]),[['pulp',1,700],['gift',1,0]]);assert.equal(order.items[1].isFree,true);
await settleNewYearGateway(db,result.orderId,result.proof.digest,{id:'order_synthetic',amount:70000,currency:'INR',receipt:result.orderId});const same=await reserveNewYearOrder(db,customerId,req,now);assert.equal(same.existingGatewayOrderId,'order_synthetic');
await assert.rejects(db.runTransaction(async tx=>verifyNewYearCapture(db,tx,result.orderId,(await tx.get(ref)).data(),{created_at:NEW_YEAR_END/1000})));
await db.runTransaction(async tx=>{const locks=await verifyNewYearCapture(db,tx,result.orderId,(await tx.get(ref)).data(),{created_at:now/1000});captureNewYearLocks(tx,locks,'pay_synthetic');tx.update(ref,{status:'paid_pending_stock_check','payment.status':'captured','payment.paymentId':'pay_synthetic',newYearCaptureAtMs:now});});await assert.rejects(reserveNewYearOrder(db,customerId,req,now));assert.equal((await newYearOfferSummary(db,customerId,now)).available,false);
}finally{await deleteApp(app);}});
