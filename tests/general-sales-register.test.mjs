import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {GENERAL_SALES_FIELDS,GENERAL_SALES_PAGE_SIZE,GENERAL_SALES_MAX_PAGES,parseGeneralSalesInput,sanitizeGeneralSale,generalSalesCompletedTotals,indiaBusinessDate} from '../functions/src/sales/generalSalesProjection.ts';

test('only known sales fields and sanitized enum/monetary values cross the callable boundary',()=>{
 const d={invoiceNo:'ONL-2026-27/000009',saleDate:'2027-01-02',channel:'online',status:'completed',paymentMode:'COD',total:1400,customerName:'PRIVATE',customerMobile:'9876543210',customerAddress:'PRIVATE',customerGstin:'PRIVATE',paidAmount:0,items:[{unitCost:350,productName:'Pulp'}],paymentTerminal:{rrn:'PRIVATE'},createdBy:'PRIVATE'};
 assert.deepEqual(sanitizeGeneralSale(d,d.saleDate),{invoiceNo:d.invoiceNo,date:d.saleDate,channel:'online',status:'completed',paymentMode:'COD',totalPaise:140000});
 assert.deepEqual(GENERAL_SALES_FIELDS,['invoiceNo','saleDate','channel','status','paymentMode','total','subtotal']);
 assert.deepEqual(sanitizeGeneralSale({...d,invoiceNo:'9876543210',channel:'Private name',paymentMode:'9876543210',status:'PRIVATE',total:NaN,subtotal:-5},d.saleDate),{invoiceNo:null,date:d.saleDate,channel:'other',status:'other',paymentMode:'Other / unclassified',totalPaise:null});
 assert.equal(sanitizeGeneralSale({...d,invoiceNo:'INV-521'},d.saleDate).invoiceNo,'INV-521');
 assert.equal(sanitizeGeneralSale({...d,paymentMode:'constructor'},d.saleDate).paymentMode,'Other / unclassified');
});
test('query input accepts only valid business date and bounded integer page',()=>{
 const today='2027-01-02';
 for(const bad of [null,{},[],{date:'2027-02-31',page:0},{date:'2027-01-03',page:0},{date:'2027-01-02',page:10},{date:'2027-01-02',page:-1},{date:'2027-01-02',page:1.5},{date:'2027-01-02',page:'0'},{date:'2027-01-02',page:0,userId:'victim'},{date:'2027-01-02',page:0,includeCosts:true}])assert.equal(parseGeneralSalesInput(bad,today),null);
 assert.deepEqual(parseGeneralSalesInput({date:today,page:9},today),{date:today,page:9});
 assert.equal(indiaBusinessDate(new Date('2027-01-01T19:00:00Z')),today);
 assert.equal(GENERAL_SALES_PAGE_SIZE*GENERAL_SALES_MAX_PAGES,500);
});
test('only completed gross billed values; unknown amounts explicit and cancelled bills excluded',()=>{
 const date='2027-01-02';
 const rows=[{status:'completed',total:1.25},{status:'completed',total:20.12},{status:'completed',total:'bad'},{status:'cancelled',total:100},{status:'refunded',total:5},{status:'pending',total:10}].map(d=>sanitizeGeneralSale(d,date));
 assert.deepEqual(generalSalesCompletedTotals(rows),{grossPaise:2137,count:3,unknown:1});
});
test('callable uses authoritative feature before and after bounded read and never writes or returns IDs',()=>{
 const source=readFileSync(new URL('../functions/src/sales/readGeneralSalesRegister.ts',import.meta.url),'utf8');
 assert.equal(source.match(/requireStaffFeature\(uid,'sales\.general'\)/g)?.length,2);
 assert.match(source,/access\.features\['sales\.general_totals'\]/);
 assert.match(source,/\.select\(\.\.\.GENERAL_SALES_FIELDS\)/);
 assert.match(source,/\.where\('saleDate','==',input\.date\)/);
 assert.match(source,/\.limit\(GENERAL_SALES_PAGE_SIZE\+1\)/);
 assert.doesNotMatch(source,/\.(set|create|update|delete)\(/);
 assert.doesNotMatch(source,/\.map\(d=>[^\n]*d\.id/);
});
