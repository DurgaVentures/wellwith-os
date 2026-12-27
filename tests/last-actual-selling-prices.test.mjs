import {test} from 'node:test';import assert from 'node:assert/strict';
import {summarizeLastActualPrices as summarize} from '../functions/src/customers/lastActualSellingPrices.ts';
const row=(id,over={},item={})=>({id,data:{customerId:'c',invoiceNo:id,status:'completed',paymentStatus:'paid',saleDate:'2026-12-26',channel:'store',createdAt:{toMillis:()=>100},items:[{productId:'p',productName:'Bottle',saleUnit:'pack',unit:'bottle',quantity:1,unitPrice:820,lineTotal:820,...item}],...over}});
test('exact customer, corrected business date, separate piece and B2B; quantity promotion actual only',()=>{
 const histories=[row('old',{saleDate:'2026-12-25',createdAt:{toMillis:()=>900}}),row('new',{saleDate:'2026-12-27',createdAt:{toMillis:()=>10}},{unitPrice:700,lineTotal:700,pricingBasis:'quantity_offer',quantityPromotion:{baseUnitPricePaise:90000}}),row('piece',{}, {saleUnit:'piece',unit:'piece',unitPrice:80,lineTotal:80}),row('b2b',{channel:'b2b'}, {unitPrice:600,lineTotal:600}),row('other',{customerId:'other',customerMobile:'9000000003',saleDate:'2026-12-29'},{unitPrice:999,lineTotal:999}),row('mobile',{customerId:'',customerMobile:'9000000003',saleDate:'2026-12-29'})];
 const r=summarize('c',histories,[],new Map());assert.equal(r.rows.length,3);assert.equal(r.rows.find(x=>x.segment==='retail'&&x.unit==='pack').pricePaise,70000);assert.equal(r.rows.find(x=>x.unit==='piece').pricePaise,8000);assert.equal(r.rows.find(x=>x.segment==='b2b').pricePaise,60000);
});
test('free, cancellation, returned invoices, unpaid, duplicate invoice number omitted',()=>{
 const r=summarize('c',[row('good'),row('cancel',{status:'cancelled',saleDate:'2026-12-30'}),row('free',{saleDate:'2026-12-30'},{isFree:true,unitPrice:0,lineTotal:0}),row('ret',{saleDate:'2026-12-30'},{stockQuantity:1}),row('unpaid',{paymentStatus:'unpaid',saleDate:'2026-12-30'}),row('dup1',{invoiceNo:'dup',saleDate:'2026-12-30'}),row('dup2',{invoiceNo:'dup',saleDate:'2026-12-30'})],[],new Map([['ret',{productIds:new Set(['p']),unknown:false,stockQty:new Map([['p',1]]),proven:true}]]));assert.equal(r.rows.length,1);assert.equal(r.rows[0].invoiceNo,'good');
});
test('independent eligible Vyapar raw actual; unpaid, credit note, same-day ambiguous and unit mismatch omitted',()=>{
 const h=(id,over={})=>({id,data:{customerId:'c',source:'vyapar',kind:'purchase',priceEligible:true,fullyPaid:true,productId:'p',productName:'Bottle',paidQuantity:1,unitPricePaise:75000,matchedUnit:'pcs',sourceUnit:'Btl',date:'2026-12-25',segment:'retail',sourceChannel:'store',invoiceNo:id,...over}});
 const r=summarize('c',[],[h('good'),h('unpaid',{fullyPaid:false}),h('credit',{kind:'credit_note'}),h('loose',{priceEligible:false})],new Map());assert.equal(r.rows[0].pricePaise,75000);assert.equal(r.rows[0].source,'vyapar');
 assert.equal(summarize('c',[],[h('good'),h('conflict',{unitPricePaise:76000})],new Map()).ambiguousPrices,1);
 assert.equal(summarize('c',[],[h('good'),h('conflict',{unitPricePaise:76000})],new Map()).rows.length,0);
});

test('unrelated returned product retains price; partial and unverified return visibly labeled',()=>{
 const a=row('mixed',{}, {stockQuantity:2,quantity:2,lineTotal:1640});a.data.items.push({productId:'q',productName:'Other',saleUnit:'pack',quantity:1,unitPrice:100,lineTotal:100});
 const r=summarize('c',[a],[],new Map([['mixed',{productIds:new Set(['p']),unknown:false,stockQty:new Map([['p',1]]),proven:true}]]));
 assert.equal(r.rows.find(p=>p.productId==='p').returnNote,'Partial return recorded');assert.equal(r.rows.find(p=>p.productId==='q').returnNote,'');
 const u=summarize('c',[a],[],new Map([['mixed',{productIds:new Set(),unknown:true,stockQty:new Map(),proven:false}]]));
 assert.ok(u.rows.every(x=>x.returnNote.includes('unverified')));
});
