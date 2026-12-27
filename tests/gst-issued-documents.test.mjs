import test from 'node:test';import assert from 'node:assert/strict';
import {gstIssuedDocuments,documentCsvCell} from '../src/modules/reports/gstIssuedDocuments.ts';
test('issued-document history retains cancelled INV and linked EX without any money field; date missing flagged, duplicates explicit',()=>{
const rows=gstIssuedDocuments([
 {id:'old',data:{invoiceNo:'INV-526',status:'cancelled',channel:'store',invoiceIssueDate:'2026-12-27',saleDate:'2026-12-26',cancelledAt:new Date('2026-12-27T15:00:00Z'),cancellationId:'old',replacementSaleId:'replacement',replacementInvoiceNo:'EX-513',replacementReceiptId:'a'.repeat(64),total:900}},
 {id:'replacement',data:{invoiceNo:'EX-513',channel:'exhibition',status:'completed',invoiceIssueDate:'2026-12-27',invoiceReplacement:{originalSaleId:'old',originalInvoiceNo:'INV-526',receiptId:'a'.repeat(64)},total:900}},
 {id:'unknown',data:{invoiceNo:'INV-527',status:'completed',saleDate:'2026-12-27'}},
 {id:'repeat',data:{invoiceNo:'INV-527',status:'completed',invoiceIssueDate:'2026-12-27'}}
]);
const old=rows.find(x=>x.id==='old'),replacement=rows.find(x=>x.id==='replacement');assert.equal(old.replacementInvoiceNo,'EX-513');assert.equal(old.linkStatus,'Reciprocal links match');assert.equal(old.issueDate,'2026-12-27');assert.equal(old.status,'cancelled');assert.equal(replacement.originalInvoiceNo,'INV-526');assert.equal(old.cancelledAt,'2026-12-27');assert.equal(rows.find(x=>x.id==='unknown').issueDate,'');assert.equal(rows.filter(x=>x.duplicate).length,2);assert.ok(rows.every(x=>!Object.hasOwn(x,'total')));
});
test('unverified links never displayed and CSV formula guard',()=>{const [r]=gstIssuedDocuments([{id:'fake',data:{invoiceNo:'X',status:'completed',invoiceReplacement:{originalSaleId:'unknown',originalInvoiceNo:'INV-fake'}}}]);assert.equal(r.originalInvoiceNo,'');assert.equal(r.linkStatus,'Link requires review');assert.equal(documentCsvCell(' \t=SUM(A1)'),"' \t=SUM(A1)");});
