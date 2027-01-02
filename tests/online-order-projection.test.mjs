import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeOnlineOrderRows} from '../src/modules/customerStore/onlineOrderProjection.ts';
const a={id:'a',saleId:'s',invoiceNo:'ONL-1',status:'accepted',createdAt:'2027-01-02'};
const s={id:'s',channel:'online',status:'completed',invoiceNo:'ONL-1',sourceOrderId:'a',total:100,paidAmount:100,balanceDue:0,paymentMode:'UPI',paymentStatus:'paid'};
const d={id:'s',saleId:'s',invoiceNo:'ONL-1',sourceType:'customer_store_order',sourceOrderId:'a',status:'packed',trackingNumber:'T'};
test('accepted exact app sale deduplicates, historical explicit forward pair works',()=>{
 let r=mergeOnlineOrderRows([a],[s],[d]);assert.equal(r.rows.length,1);assert.equal(r.rows[0].source,'app');assert.equal(r.rows[0].status,'accepted');assert.equal(r.rows[0].dispatch.trackingNumber,'T');
 r=mergeOnlineOrderRows([a],[{...s,sourceOrderId:undefined}],[]);assert.equal(r.rows.length,1);assert.equal(r.rows[0].linkReviewRequired,false);
});
test('conflicts and reverse-only missing acceptance are held, no POS reclassification',()=>{
 let r=mergeOnlineOrderRows([{...a,invoiceNo:'ONL-2'}],[s],[d]);assert.equal(r.rows.length,2);assert.ok(r.rows.every(x=>x.linkReviewRequired));assert.equal(r.rows.find(x=>x.source!=='app').source,'link_review');
 r=mergeOnlineOrderRows([{...a,saleId:'',invoiceNo:''}],[s],[d]);assert.equal(r.rows.length,1);assert.equal(r.rows[0].linkReviewRequired,true);
});
test('POS COD outstanding is canonical, unrelated invoice and App-only stay distinct',()=>{
 const p={...s,id:'p',sourceOrderId:undefined,invoiceNo:'ONL-3',paidAmount:0,balanceDue:100,paymentMode:'COD',paymentStatus:'unpaid',items:[{productId:'p',productName:'Bottle',quantity:2,unitPrice:50,lineTotal:100}]};
 const q={id:'p',saleId:'p',invoiceNo:'ONL-3',status:'pending',codAmount:100};
 let r=mergeOnlineOrderRows([a],[s,p],[d,q]);assert.equal(r.rows.length,2);const pos=r.rows.find(x=>x.source==='pos');assert.equal(pos.codCollectible,100);assert.equal(pos.paymentStatus,'unpaid');assert.equal(pos.items[0].name,'Bottle');assert.equal(pos.labelSaleId,'p');
 r=mergeOnlineOrderRows([], [s,p], [d,q]);assert.ok(r.rows.some(x=>x.source==='unmatched_app_sale'));assert.equal(r.rows.find(x=>x.source==='unmatched_app_sale').orderType,'app_invoice_only');
});
test('missing money is unavailable; mismatched dispatch cannot assert tracking or COD',()=>{
 const p={...s,id:'p',invoiceNo:'ONL-3',sourceOrderId:undefined,paymentMode:'COD',paidAmount:undefined,balanceDue:100};
 const r=mergeOnlineOrderRows([], [p],[{id:'p',saleId:'foreign',invoiceNo:'ONL-3',trackingNumber:'wrong'}]);assert.equal(r.rows[0].codCollectible,null);assert.equal(r.rows[0].trackingNumber,'');assert.ok(r.warnings.some(x=>x.code==='invalid_dispatch'));
});

test('incomplete dispatch is unavailable, not pending, and COD mismatch holds collection amount',()=>{
 const p={...s,id:'p',invoiceNo:'ONL-3',sourceOrderId:undefined,paymentMode:'COD',paymentStatus:'unpaid',paidAmount:0,balanceDue:100};
 let r=mergeOnlineOrderRows([], [p], [], {dispatchComplete:false});assert.equal(r.rows[0].dispatchState,'dispatch_unavailable');
 r=mergeOnlineOrderRows([], [p],[{id:'p',saleId:'p',invoiceNo:'ONL-3',status:'pending',codAmount:120}]);assert.equal(r.rows[0].codCollectible,null);assert.equal(r.rows[0].recordedBalance,100);
});

test('partial sales read preserves app controls and historical canonical dispatch id',()=>{
 let r=mergeOnlineOrderRows([a],[],[],{salesComplete:false});assert.equal(r.rows[0].linkReviewRequired,false);assert.equal(r.rows[0].labelSaleId,'s');
 r=mergeOnlineOrderRows([a],[s],[{...d,saleId:undefined}]);assert.equal(r.rows[0].dispatch.trackingNumber,'T');assert.equal(r.rows[0].linkReviewRequired,false);
 r=mergeOnlineOrderRows([a],[s],[{...d,saleId:'wrong'}]);assert.equal(r.rows[0].linkReviewRequired,true);assert.equal(r.rows[0].labelSaleId,undefined);
});
