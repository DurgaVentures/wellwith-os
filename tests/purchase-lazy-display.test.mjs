import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
const source=readFileSync('src/modules/purchases/Purchases.svelte','utf8');
test('pure purchase display reads deferred without altering original eight operational collections',()=>{
 const load=source.slice(source.indexOf('async function load(){'),source.indexOf('async function loadInvoiceAudit('));
 const collections=[...load.matchAll(/getDocs\(collection\(db!,'([^']+)'\)\)/g)].map(x=>x[1]);
 assert.deepEqual(collections,['purchaseInvoices','products','suppliers','purchaseReceiptProgress','inventoryBatches','purchaseOrderLineProgress','purchaseOrderGoodsReceiptProgress','exhibitionEvents']);
 const audit=source.slice(source.indexOf('async function loadInvoiceAudit('),source.indexOf('async function loadReceiptDisplay('));
 assert.match(audit,/where\('purchaseInvoiceId','==',invoiceId\)/);
 assert.match(audit,/d\.data\(\)\.purchaseInvoiceId===invoiceId/);
 assert.match(audit,/attempt===auditAttempt.*auth\?\.currentUser\?\.uid===uid.*selectedInvoiceId===invoiceId/);
 const receipt=source.slice(source.indexOf('async function loadReceiptDisplay('),source.indexOf('async function receiveGoods('));
 assert.match(receipt,/collection\(db,'purchaseGoodsReceipts'\)/);
 assert.match(receipt,/sort\(\(a:Receipt,b:Receipt\)=>b\.receivedDate\.localeCompare\(a\.receivedDate\)\)\.slice\(0,100\)/);
 assert.match(receipt,/attempt===receiptDisplayAttempt.*auth\?\.currentUser\?\.uid===uid/);
 assert.match(source,/onDestroy\(\(\)=>\{purchaseLoadEpoch\+\+;clearPurchaseDisplay\(\)/);
});
