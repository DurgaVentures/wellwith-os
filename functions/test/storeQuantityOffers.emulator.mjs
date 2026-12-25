import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {activeOffer,indiaOfferDate,quantityPrice,repeatPurchaseUnitPrice,validTiers,validPromotion} from '../lib/customerStore/quantityPricing.js';
import {manageSalesRecommendations,getCustomerStoreData} from '../lib/customerStore/access.js';
import {priceCustomerCart} from '../lib/customerStore/checkoutPricing.js';
import {createCustomerCheckoutOrder} from '../lib/customerStore/razorpay.js';
import {acceptPaidOnlineOrder} from '../lib/customerStore/acceptOnlineOrder.js';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18591');
assert.equal(process.env.GCLOUD_PROJECT,'demo-store-quantity');
process.env.RAZORPAY_KEY_ID='fixture_key';process.env.RAZORPAY_KEY_SECRET='fixture_secret';
const db=getFirestore(initializeApp({projectId:'demo-store-quantity'}));after(()=>db.terminate());
const fixture={productId:'juice',active:true,version:1,startsAt:'',endsAt:'',tiers:[{minQuantity:2,unitPricePaise:15000},{minQuantity:4,unitPricePaise:13000}]};
const admin=(uid,data)=>manageSalesRecommendations.run({auth:uid?{uid,token:{}}:undefined,data});
const customer={uid:'synthetic-customer',token:{wellwithCustomer:true,customerId:'customer'}};
test('pure tier thresholds, personal/floor protection, expiry, malformed and repeat history',()=>{
 const offer=activeOffer(fixture,'2026-12-26',12500);
 assert.ok(offer);
 assert.equal(quantityPrice(17500,12500,1,offer).unitPricePaise,17500);
 assert.equal(quantityPrice(17500,12500,2,offer).unitPricePaise,15000);
 assert.equal(quantityPrice(17500,12500,4,offer).unitPricePaise,13000);
 assert.equal(quantityPrice(14000,12500,2,offer).unitPricePaise,14000);
 assert.equal(quantityPrice(17500,12500,3,null).unitPricePaise,17500);
 assert.equal(activeOffer({...fixture,endsAt:'2026-12-25'},'2026-12-26',12500),null);
 assert.equal(activeOffer(fixture,'2026-12-26',14000),null);
 assert.equal(activeOffer(fixture,'2026-12-26',0),null);
 assert.equal(validTiers([{minQuantity:2,unitPricePaise:15000},{minQuantity:3,unitPricePaise:17500}]),null);
 const promotion=quantityPrice(17500,12500,2,offer).promotion;const line={unitPrice:150,quantity:2,pricingBasis:'quantity_offer',quantityPromotion:promotion};
 assert.ok(validPromotion(line));assert.equal(repeatPurchaseUnitPrice(line,true),175);
 assert.equal(repeatPurchaseUnitPrice({...line,quantityPromotion:null},true),0);
 assert.equal(repeatPurchaseUnitPrice(line,false),150);
 assert.equal(indiaOfferDate(new Date('2026-12-25T18:31:00Z')),'2026-12-26');
});
test('owner-only configuration and captured order preserves tier price without lowering future single-item base',async()=>{
 await Promise.all([
  db.doc('users/owner').set({status:'active',role:'owner'}),
  db.doc('users/cashier').set({status:'active',role:'cashier'}),
  db.doc('customers/customer').set({status:'active',name:'Synthetic customer',mobile:'9000000001',mobileNormalized:'9000000001'}),
  db.doc('customerStoreCredentials/customer').set({enabled:true,mobile:'9000000001'}),
  db.doc('products/juice').set({status:'active',name:'Synthetic juice',sku:'JUICE',onlinePrice:175,minimumOnlinePrice:125,gstRate:5})
 ]);
 for(const uid of [null,'cashier'])await assert.rejects(admin(uid,{action:'quantityList'}),/Sign in|Only Super Admin/);
 assert.deepEqual(await admin('owner',{action:'quantityList'}),{offers:[]});
 const base={action:'quantitySave',productId:'juice',expectedVersion:0,active:true,startsAt:'',endsAt:'',tiers:fixture.tiers};
 await assert.rejects(admin('owner',{...base,tiers:[{minQuantity:2,unitPricePaise:10000}]}),/minimum price/);
 const result=await admin('owner',base);assert.equal(result.offer.version,1);
 await assert.rejects(admin('owner',base),/Offer changed/);
 const catalog=await getCustomerStoreData.run({auth:customer,data:{}});
 const product=catalog.products.find(p=>p.id==='juice');
 assert.equal(product.price,175);assert.equal(product.quantityOffer.version,1);
 const productSnap=await db.doc('products/juice').get(),cust=(await db.doc('customers/customer').get()).data();
 const [one]=await priceCustomerCart(db,'customer',cust,[productSnap],new Map([['juice',1]]),null,undefined,true);
 const [bulk]=await priceCustomerCart(db,'customer',cust,[productSnap],new Map([['juice',2]]),null,undefined,true);
 const [staff]=await priceCustomerCart(db,'customer',cust,[productSnap],new Map([['juice',2]]),null);
 assert.equal(one.unitPrice,175);assert.equal(bulk.unitPrice,150);assert.equal(staff.unitPrice,175);
 assert.equal(quantityPrice(17500,12500,2,product.quantityOffer).unitPricePaise,bulk.unitPrice*100);
 const req={items:[{productId:'juice',quantity:2}],deliveryName:'Synthetic customer',addressLine:'Synthetic road 123456',city:'Mangaluru',state:'Karnataka',pincode:'575002'};
 let calls=0;const savedFetch=globalThis.fetch;globalThis.fetch=async(url,options)=>{if(String(url)!=='https://api.razorpay.com/v1/orders')throw new Error('Unexpected external request');calls++;const data=JSON.parse(options.body);assert.equal(data.amount,30000);return Response.json({id:'order_fixture'});};
 let checkout;
 try{
  await assert.rejects(createCustomerCheckoutOrder.run({auth:customer,data:{...req,expectedAmountPaise:35000}}),/Cart pricing changed/);
  await assert.rejects(createCustomerCheckoutOrder.run({auth:customer,data:req}),/Cart pricing changed/);
  assert.equal(calls,0);
  checkout=await createCustomerCheckoutOrder.run({auth:customer,data:{...req,expectedAmountPaise:30000}});
  assert.equal(checkout.amount,30000);assert.equal(calls,1);
 }finally{globalThis.fetch=savedFetch;}
 const ref=db.doc('customerStoreOrders/'+checkout.internalOrderId);let order=(await ref.get()).data();
 assert.equal(order.items[0].quantityPromotion.baseUnitPricePaise,17500);assert.equal(order.total,300);
 // Isolated synthetic capture only. No gateway event or production order.
 await ref.update({status:'paid_pending_stock_check',payment:{...order.payment,status:'captured',paymentId:'pay_fixture',method:'upi'}});
 const accepted=await acceptPaidOnlineOrder.run({auth:{uid:'owner',token:{}},data:{orderId:ref.id,staffNote:'Synthetic no-stock fixture'}});
 const sale=(await db.doc('sales/online_'+ref.id).get()).data();assert.equal(sale.total,300);assert.equal(sale.items[0].pricingBasis,'quantity_offer');assert.deepEqual(sale.items[0].quantityPromotion,order.items[0].quantityPromotion);
 const again=await getCustomerStoreData.run({auth:customer,data:{}});assert.equal(again.products.find(p=>p.id==='juice').price,175);
 const [after]=await priceCustomerCart(db,'customer',cust,[productSnap],new Map([['juice',1]]),null,undefined,true);assert.equal(after.unitPrice,175);
 assert.equal((await db.collection('sales').get()).size,1);
});
