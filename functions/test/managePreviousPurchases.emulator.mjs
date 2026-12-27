import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {managePreviousPurchases}=await import('../lib/customers/managePreviousPurchases.js');
initializeApp({projectId:'demo-history-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
const run=(data,uid='owner')=>managePreviousPurchases.run({data,auth:uid?{uid}:undefined});
for(const [uid,role,status] of [['owner','owner','active'],['manager','manager','active'],['cashier','cashier','active'],['inactive','owner','inactive']])await db.doc('users/'+uid).set({role,status});
await db.doc('products/p').set({name:'Synthetic bottle',sku:'SYN-001',barcode:'999999',status:'active',unit:'pcs',piecesPerPack:1});
await db.doc('customers/legacy').set({name:'Existing synthetic name',mobile:'+91 90000 00001',mobileNormalized:'9000000001',status:'active',type:'retail',totalOrders:2,lastPurchaseChannel:'store'});
await db.doc('sales/new').set({customerId:'legacy',total:10,status:'completed',saleDate:'2026-12-26'});
const row=(extra={})=>({sourceId:'fixture-1',invoiceNo:'SYN-OLD-1',date:'2026-12-01',mobile:'9000000001',name:'Different historical name',productCode:'SYN-001',productName:'Synthetic bottle',quantity:2,paidQuantity:1,paidAmountPaise:75000,segment:'retail',sourceChannel:'store',sourceUnit:'Btl',matchedSku:'SYN-001',matchedUnit:'pcs',fullyPaid:true,kind:'purchase',...extra});
const preview=rows=>run({action:'preview',rows});
test('owner only, valid cutoff, no mutations during preview',async()=>{
 const rows=[row(),row({sourceId:'fixture-2',kind:'free',paidQuantity:0,paidAmountPaise:0}),row({sourceId:'fixture-3',kind:'credit_note',paidQuantity:0,paidAmountPaise:-10000}),row({sourceId:'fixture-4',fullyPaid:false,sourceChannel:'online'})];
 await assert.rejects(run({action:'preview',rows},'manager'),{code:'permission-denied'});
 await assert.rejects(run({action:'preview',rows},'inactive'),{code:'permission-denied'});
 await assert.rejects(run({action:'preview',rows},''),{code:'unauthenticated'});
 await assert.rejects(preview([row({date:'2026-12-26'})]),{code:'invalid-argument'});
 const p=await preview(rows);assert.equal(p.ready,true);assert.equal(p.matches[0].unitPricePaise,75000);assert.equal(p.matches[0].priceEligible,true);assert.equal(p.matches[1].unitPricePaise,null);assert.equal(p.matches[2].unitPricePaise,null);
 assert.equal((await db.collection('previousPurchases').get()).size,0);
 await assert.rejects(run({action:'commit',rows,digest:'a'.repeat(64)}),{code:'failed-precondition'});
 const committed=await run({action:'commit',rows,digest:p.digest});assert.equal(committed.imported,4);
 const replay=await run({action:'commit',rows,digest:p.digest});assert.equal(replay.replayed,4);
 assert.equal((await db.collection('previousPurchases').get()).size,4);
 assert.equal((await db.doc('customers/legacy').get()).get('name'),'Existing synthetic name');
 assert.equal((await db.doc('customers/legacy').get()).get('totalOrders'),2);
 assert.equal((await db.collection('sales').get()).size,1);
 for(const c of ['inventoryBatches','inventoryMovements','invoiceSequences','customerReceipts','journalEntries'])assert.equal((await db.collection(c).get()).size,0);
 const h=await run({action:'history',customerId:'legacy'},'manager');assert.equal(h.rows.length,4);assert.ok(h.rows.some(r=>r.priceEligible===true&&r.matchedUnit==='pcs'));assert.ok(h.rows.some(r=>r.fullyPaid===false&&r.sourceChannel==='online'&&r.sourceUnit==='Btl'));
 await assert.rejects(run({action:'history',customerId:'legacy'},'cashier'),{code:'permission-denied'});
});
test('unique new canonical customer, ambiguity and source conflict',async()=>{
 const rows=[row({sourceId:'new-1',mobile:'9000000002',name:'New synthetic',segment:'b2b',sourceChannel:'b2b'})];
 const p=await preview(rows);assert.equal(p.ready,true);assert.equal(p.newCustomers,1);
 await run({action:'commit',rows,digest:p.digest});
 const c=await db.doc('customers/mobile_9000000002').get();assert.equal(c.get('totalOrders'),0);assert.equal(c.get('type'),'b2b');
 const conflict=await preview([row({sourceId:'new-1',mobile:'9000000002',name:'New synthetic',segment:'b2b',sourceChannel:'b2b',paidAmountPaise:100})]);assert.equal(conflict.ready,false);
 await db.doc('customers/duplicate').set({mobile:'9000000002',status:'active'});
 assert.equal((await preview([row({sourceId:'new-2',mobile:'9000000002'})])).ready,false);
 await db.doc('products/duplicate').set({sku:'SYN-001',name:'Different',status:'active'});
 assert.equal((await preview([row({sourceId:'ambiguous-product'})])).ready,false);
});

test('reviewed mapping keeps raw code/unit; retired history only cannot suggest a product',async()=>{
 const rows=[row({sourceId:'mapped-1',productCode:'OLD-CODE',productName:'Old bottle name',matchedSku:'SYN-001',matchedUnit:'pcs'}),row({sourceId:'retired-1',productCode:'RETIRED',productName:'Retired sample',historyOnly:true,matchedSku:'',matchedUnit:''})];
 // Earlier test created duplicate master SKU; use distinct exact mapping.
 await db.doc('products/duplicate').delete();
 const p=await preview(rows);assert.equal(p.ready,true);assert.equal(p.historyOnly,1);assert.equal(p.priceEligible,1);
 await run({action:'commit',rows,digest:p.digest});
 const h=await run({action:'history',customerId:'legacy'});assert.ok(h.rows.some(r=>r.productId===''&&r.historyOnly===true&&r.priceEligible===false));
 const saved=await db.collection('previousPurchases').where('sourceId','==','mapped-1').get();assert.equal(saved.docs[0].get('sourceProductCode'),'OLD-CODE');assert.equal(saved.docs[0].get('sourceUnit'),'Btl');assert.equal(saved.docs[0].get('matchedUnit'),'pcs');
 await db.doc('products/contradiction').set({sku:'OTHER',barcode:'OLD-CODE',name:'Other product',status:'active',unit:'pcs'});
 assert.equal((await preview([row({sourceId:'contradict',productCode:'OLD-CODE',matchedSku:'SYN-001'})])).ready,false);
});

test('new online acquisition preserves earliest reviewed channel and source alias',async()=>{
 const rows=[row({sourceId:'online-later',mobile:'9000000004',name:'Synthetic online',sourceChannel:'store',date:'2026-12-02'}),row({sourceId:'online-earlier',mobile:'9000000004',name:'Synthetic online',sourceChannel:'online',date:'2026-12-01'})];
 const p=await preview(rows);assert.equal(p.ready,true);
 await run({action:'commit',rows,digest:p.digest});const c=await db.doc('customers/mobile_9000000004').get();
 assert.equal(c.get('type'),'online');assert.equal(c.get('acquisitionChannel'),'online');
 const h=await db.collection('previousPurchases').where('sourceId','==','online-earlier').get();assert.equal(h.docs[0].get('sourceCustomerName'),'Synthetic online');
});

test('last actual prices read-only exact customer owner/manager access and linked returns',async()=>{
 await db.doc('customers/actual-price').set({name:'Synthetic price',mobile:'9000000099',status:'active'});
 const invoice=(id,extra={},line={})=>db.doc('sales/'+id).set({customerId:'actual-price',invoiceNo:id,saleDate:'2026-12-26',status:'completed',paymentStatus:'paid',channel:'store',items:[{productId:'p',productName:'Synthetic',saleUnit:'pack',unit:'bottle',quantity:1,unitPrice:150,lineTotal:150,...line}],...extra});
 await invoice('actual-price-good');
 await invoice('actual-price-other',{customerId:'other',customerMobile:'9000000099',saleDate:'2026-12-28'},{unitPrice:200,lineTotal:200});
 await invoice('actual-price-return',{saleDate:'2026-12-28'},{unitPrice:190,lineTotal:190});
 await db.doc('salesReturns/actual-price-return').set({saleId:'actual-price-return'});
 const request={action:'last_prices',customerId:'actual-price'};
 await db.doc('users/marketing').set({role:'marketing',status:'active'});
 await assert.rejects(run(request,'marketing'),{code:'permission-denied'});
 assert.ok((await run({action:'history',customerId:'actual-price'},'marketing')).rows);
 await assert.rejects(run(request,'cashier'),{code:'permission-denied'});
 await assert.rejects(run(request,'inactive'),{code:'permission-denied'});
 await assert.rejects(run(request,''),{code:'unauthenticated'});
 const r=await run(request,'manager');assert.deepEqual(r.rows.map(x=>[x.invoiceNo,x.pricePaise]),[['actual-price-return',19000]]);assert.match(r.rows[0].returnNote,/unverified/);
 assert.equal((await db.doc('sales/actual-price-good').get()).get('items')[0].unitPrice,150);
});
