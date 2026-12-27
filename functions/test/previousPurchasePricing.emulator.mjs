import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {priceCustomerCart}=await import('../lib/customerStore/checkoutPricing.js');
const {getPreviousPurchasePrices}=await import('../lib/customers/getPreviousPurchasePrices.js');
initializeApp({projectId:'demo-previous-price-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
const customer={name:'Synthetic customer',mobile:'9000000003',mobileNormalized:'9000000003',status:'active'};
await db.doc('customers/c').set(customer);
await db.doc('users/cashier').set({role:'cashier',status:'active'});
await db.doc('products/p').set({sku:'SYN',name:'Synthetic bottle',status:'active',unit:'pcs',onlinePrice:900,minimumOnlinePrice:700,b2bPrice:550});
const row={source:'vyapar',customerId:'c',productId:'p',kind:'purchase',fullyPaid:true,priceEligible:true,segment:'retail',sourceChannel:'store',sourceUnit:'Btl',matchedUnit:'pcs',unitPricePaise:75000,date:'2026-12-01'};
await db.doc('previousPurchases/eligible').set(row);
await db.doc('previousPurchases/unpaid').set({...row,fullyPaid:false,unitPricePaise:80000,date:'2026-12-20'});
await db.doc('previousPurchases/free').set({...row,kind:'free',unitPricePaise:1,date:'2026-12-21'});
await db.doc('previousPurchases/b2b').set({...row,segment:'b2b',sourceChannel:'b2b',unitPricePaise:60000,date:'2026-12-22'});
await db.doc('previousPurchases/other').set({...row,customerId:'other',unitPricePaise:99900,date:'2026-12-24'});
const price=async()=>{const snap=await db.doc('products/p').get();const r=await priceCustomerCart(db,'c',customer,[snap],new Map([['p',1]]),null);return r[0].unitPrice;};
const pos=async channel=>(await getPreviousPurchasePrices.run({auth:{uid:'cashier'},data:{customerId:'c',channel}})).prices.p;
test('same checkout and POS fallback, fully-paid and segment isolation, actual eligible price wins',async()=>{
 assert.equal(await price(),750);assert.equal((await pos('store')).price,750);assert.equal((await pos('b2b')).price,600);
 await db.doc('previousPurchases/ambiguous').set({...row,unitPricePaise:76000});
 assert.equal(await price(),900);assert.equal(await pos('store'),undefined);
 await db.doc('previousPurchases/ambiguous').delete();
 await db.doc('products/p').update({minimumOnlinePrice:800});assert.equal(await price(),800);assert.equal((await pos('store')).price,800);
 await db.doc('products/p').update({minimumOnlinePrice:700});
 await db.doc('sales/actual').set({customerId:'c',customerMobile:customer.mobile,channel:'store',status:'completed',paymentStatus:'paid',total:820,invoiceNo:'SYN-ACTUAL',saleDate:'2026-12-26',items:[{productId:'p',quantity:1,unitPrice:820,lineTotal:820,saleUnit:'pack'}]});
 assert.equal(await price(),820);assert.equal((await pos('store')).price,820);assert.equal((await pos('store')).source,'wellwith');
 await db.doc('sales/actual').delete();
 await db.doc('products/p').update({unit:'box'});assert.equal(await price(),900);assert.equal(await pos('store'),undefined);
 await db.doc('products/p').update({unit:'pcs',piecesPerPack:10});assert.equal(await price(),900);assert.equal(await pos('store'),undefined);
});

test('POS pages complete exact-ID history; piece, corrected date, promotion and segment are distinct',async()=>{
 await db.doc('products/p').update({piecesPerPack:10,unit:'pack',piecePrice:90,minimumOnlinePrice:700});
 await db.doc('customers/c2').set({...customer,mobile:'9000000004',mobileNormalized:'9000000004'});
 await db.doc('users/inactive').set({role:'cashier',status:'inactive'});
 const line=(unitPrice,unit='pack',extra={})=>({productId:'p',saleUnit:unit,unit,quantity:1,stockQuantity:unit==='piece'?0.1:1,unitPrice,lineTotal:unitPrice,...extra});
 const sale=(invoiceNo,day,items,extra={})=>({customerId:'c2',customerMobile:'9000000004',invoiceNo,saleDate:day,status:'completed',paymentStatus:'paid',channel:'store',total:items.reduce((s,l)=>s+l.lineTotal,0),items,...extra});
 const batch=db.batch();
 for(let i=0;i<106;i++)batch.set(db.doc('sales/a'+String(i).padStart(3,'0')),sale('SYN-'+i,'2026-12-26',[line(730)],{createdAt:new Date('2026-12-26T07:00:00Z')}));
 batch.set(db.doc('sales/z-newest'),sale('SYN-LAST','2026-12-27',[line(640)],{createdAt:new Date('2026-12-27T07:00:00Z')}));
 batch.set(db.doc('sales/zz-backdated'),sale('SYN-BACKDATE','2026-12-25',[line(900)],{createdAt:new Date('2026-12-28T07:00:00Z')}));
 batch.set(db.doc('sales/piece'),sale('SYN-PIECE','2026-12-27',[line(55,'piece')],{createdAt:new Date('2026-12-27T08:00:00Z')}));
 batch.set(db.doc('sales/foreign'),sale('SYN-FOREIGN','2026-12-28',[line(999)],{customerId:'other'}));
 batch.set(db.doc('sales/free'),sale('SYN-FREE','2026-12-29',[line(0,'pack',{isFree:true,lineType:'free_item'})]));
 batch.set(db.doc('sales/unpaid'),sale('SYN-UNPAID','2026-12-29',[line(999)],{paymentStatus:'unpaid',paidAmount:0}));
 batch.set(db.doc('sales/b2b'),sale('SYN-B2B','2026-12-28',[line(560)],{channel:'b2b'}));
 await batch.commit();
 const run=(channel='store',uid='cashier',customerId='c2')=>getPreviousPurchasePrices.run({auth:uid?{uid}:undefined,data:{customerId,channel}});
 await assert.rejects(run('store',''),{code:'unauthenticated'});await assert.rejects(run('store','inactive'),{code:'permission-denied'});
 const r=await run();assert.equal(r.lookupStatus,'complete');assert.equal(r.prices.p.price,700);assert.equal(r.prices.p.originalPrice,640);
 assert.equal(r.actualPrices.find(p=>p.unit==='pack').pricePaise,64000);assert.deepEqual(Object.keys(r.actualPrices[0]).sort(),['pricePaise','productId','reviewRequired','source','unit','unitLabel']);assert.deepEqual(Object.keys(r.prices.p).sort(),['basis','originalPrice','price','source']);
 assert.equal(r.actualPrices.find(p=>p.unit==='piece').pricePaise,5500);
 assert.equal((await run('b2b')).prices.p.price,560);
 await db.doc('sales/b2b-ambiguous').set(sale('SYN-B2B-ALT','2026-12-28',[line(590)],{channel:'b2b'}));
 assert.equal((await run()).lookupStatus,'complete');assert.equal((await run('b2b')).lookupStatus,'review');
 await db.doc('sales/b2b-ambiguous').delete();
 // Quantity promo invoice retains actual charged price, suggests immutable base + existing floor.
 const promo=line(680,'pack',{quantity:2,stockQuantity:2,lineTotal:1360,pricingBasis:'quantity_offer',quantityPromotion:{baseUnitPricePaise:82000,unitPricePaise:68000,minQuantity:2,version:1}});
 await db.doc('sales/promo').set(sale('SYN-PROMO','2026-12-28',[promo],{channel:'online',source:'customer_store_order',sourceOrderId:'order1',createdAt:new Date('2026-12-28T07:00:00Z')}));
 await db.doc('customerStoreOrders/order1').set({customerId:'c2',saleId:'promo',status:'delivered',payment:{status:'captured'},createdAt:new Date('2026-12-29T07:00:00Z'),items:[line(999)]});
 let changed=await run();assert.equal(changed.actualPrices.find(p=>p.unit==='pack').pricePaise,68000);
 assert.equal(changed.prices.p.price,820);assert.equal(changed.prices.p.basis,'invoice');
 // Unlinked old mobile-only record is explicitly flagged; never used as an exact customer.
 await db.doc('sales/mobile-only').set(sale('SYN-LEGACY','2026-12-29',[line(999)],{customerId:''}));
 changed=await run();assert.equal(changed.lookupStatus,'review');assert.match(changed.message,/Unlinked/);assert.equal(changed.prices.p,undefined);assert.equal(changed.actualPrices.find(p=>p.unit==='pack').pricePaise,68000);
 await db.doc('sales/mobile-only').delete();
 await db.doc('sales/malformed-paid').set(sale('SYN-MALFORMED','2026-12-29',[line(999,'pack',{lineTotal:1})]));
 changed=await run();assert.equal(changed.lookupStatus,'review');assert.match(changed.message,/could not be verified/);assert.equal(changed.prices.p,undefined);
 assert.equal(changed.actualPrices.find(p=>p.unit==='pack').pricePaise,68000);assert.equal(changed.actualPrices.find(p=>p.unit==='pack').reviewRequired,true);
 await db.doc('sales/malformed-paid').delete();
 // Unknown/partial credit evidence is billed history only, no automatic price suggestion.
 await db.doc('sales/promo').update({creditNoteAmount:340,lastCreditNoteId:'missing-proof'});
 changed=await run();assert.equal(changed.prices.p,undefined);assert.equal(changed.actualPrices.find(p=>p.unit==='pack').reviewRequired,true);
 const snapshot=await db.doc('sales/promo').get();assert.equal(snapshot.get('items')[0].unitPrice,680);
});
test('bounded complete scan refuses over-limit history instead of a misleading empty success',async()=>{
 await db.doc('customers/big').set({...customer,mobile:'9000000005',mobileNormalized:'9000000005'});
 // Historical bound has 1000 rows; deliberately synthetic, no production data.
 for(let start=0;start<1001;start+=450){const b=db.batch();for(let i=start;i<Math.min(1001,start+450);i++)b.set(db.doc('previousPurchases/big'+i),{customerId:'big'});await b.commit();}
 const result=await getPreviousPurchasePrices.run({auth:{uid:'cashier'},data:{customerId:'big',channel:'store'}});
 assert.equal(result.lookupStatus,'unavailable');assert.deepEqual(result.prices,{});assert.match(result.message,/limit/);
});
