import {test,after} from 'node:test';import assert from 'node:assert/strict';import {initializeApp} from 'firebase-admin/app';import {getFirestore,Timestamp} from 'firebase-admin/firestore';import {priceCustomerCart} from '../lib/customerStore/checkoutPricing.js';import {assistedOrderQuote} from '../lib/whatsapp/assistedOrderQuote.js';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18511');
const db=getFirestore(initializeApp({projectId:'demo-wa-salesdesk'},'quote'));after(()=>db.terminate());
const customerId='quote-fixture',n='9000090001',c=db.doc('customers/'+customerId);
const docs=['quote-a','quote-b','quote-c'].map(id=>db.doc('products/'+id));
const product=(name,onlinePrice,min)=>({status:'active',name,sku:name,onlinePrice,minimumOnlinePrice:min,gstRate:5,hsnCode:'1234'});
const item=(id,unitPrice,extra={})=>({productId:id,unitPrice,...extra});
const writeSale=(id,when,entries,extra={})=>db.doc('sales/quote-'+id).set({customerId,customerMobile:n,status:'completed',channel:'store',paymentStatus:'paid',total:999,paidAmount:999,createdAt:Timestamp.fromMillis(when),items:entries,...extra});
test('extracted checkout pricing preserves latest paid non-B2B, pack conversion, min-price, combo and captured order price; server quote refuses uncertain delivery/COD',async()=>{
 await Promise.all([
  c.set({status:'active',name:'Quote Fixture',mobile:n,mobileNormalized:n}),
  docs[0].set(product('A',600,550)),docs[1].set(product('B',400,350)),docs[2].set(product('C',299,250)),
  writeSale('old',1000,[item('quote-a',580)]),
  writeSale('piece',2000,[item('quote-a',50,{saleUnit:'piece',piecesPerPack:10})]),
  writeSale('unpaid',3000,[item('quote-a',999)],{paymentStatus:'unpaid',paidAmount:0}),
  writeSale('b2b',4000,[item('quote-a',999)],{channel:'b2b'}),
  writeSale('free',5000,[item('quote-a',999,{isFree:true})]),
  db.doc('customerStoreOrders/quote-paid').set({customerId,status:'delivered',payment:{status:'captured'},createdAt:Timestamp.fromMillis(6000),items:[item('quote-b',375)]})
 ]);
 const customer=(await c.get()).data(),snaps=await Promise.all(docs.map(d=>d.get()));
 const q=new Map(docs.map(d=>[d.id,1]));
 const old=await priceCustomerCart(db,customerId,customer,snaps,q,null);
 assert.deepEqual(old.map(x=>x.unitPrice),[550,375,299]);assert.deepEqual(old.map(x=>x.pricingBasis),['latest_customer_purchase_price','latest_customer_purchase_price','product_master_online_price']);
 const inTransaction=await db.runTransaction(tx=>priceCustomerCart(db,customerId,customer,snaps,q,null,tx));assert.deepEqual(inTransaction,old);
 const combo=await priceCustomerCart(db,customerId,customer,snaps,q,{campaignId:'demo',triggerProductId:'quote-a',recommendedProductId:'quote-b'});assert.deepEqual(combo.map(x=>x.unitPrice),[550,350,299]);
 const quote=assistedOrderQuote(db),details={};
 const valid=await db.runTransaction(tx=>quote(tx,customerId,[{productId:'quote-a',quantity:1}],'prepaid',details));
 assert.equal(valid.lines[0].unitPricePaise,55000);assert.equal(valid.shippingPaise,0);assert.equal(valid.lines[0].hsn,'1234');
 await assert.rejects(db.runTransaction(tx=>quote(tx,customerId,[{productId:'quote-c',quantity:1}],'prepaid',details)),/Delivery charge/);
 await assert.rejects(db.runTransaction(tx=>quote(tx,customerId,[{productId:'quote-a',quantity:1}],'cod',details)),/COD requires/);
 await docs[0].update({status:'inactive'});await assert.rejects(db.runTransaction(tx=>quote(tx,customerId,[{productId:'quote-a',quantity:1}],'prepaid',details)),/unavailable/);
 assert.equal((await db.collection('customerReorderOrders').where('customerId','==',customerId).get()).size,0);
});
