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
 assert.equal(source.match(/requireStaffFeature\(uid,'sales\.general'\)/g)?.length,4);
 assert.match(source,/access\.features\['sales\.general_totals'\]/);
 assert.match(source,/\.select\(\.\.\.GENERAL_SALES_FIELDS\)/);
 assert.match(source,/\.where\('saleDate','==',input\.date\)/);
 assert.match(source,/\.limit\(GENERAL_SALES_PAGE_SIZE\+1\)/);
 assert.doesNotMatch(source,/\.(set|create|update|delete)\(/);
 assert.doesNotMatch(source,/\.map\(d=>[^\n]*d\.id/);
});

import {parseGeneralRegisterRequest,generalListScope,sanitizeGeneralDetailedSale,matchesGeneralRegisterFilters,summarizeGeneralSales,GENERAL_SALES_LIST_FIELDS,GENERAL_SALES_SUMMARY_FIELDS} from '../functions/src/sales/generalSalesProjection.ts';
import {summarizeSales} from '../src/modules/sales/salesRegisterMetrics.mjs';
test('list query validates exact public filters and bounded date scope',()=>{
 const base={action:'list',from:'',to:'',page:0,channel:'all',payment:'all',status:'all',term:''},today='2027-01-02';
 assert.deepEqual(parseGeneralRegisterRequest(base,today),base);
 assert.deepEqual(generalListScope(base,today),{scopeFrom:'',scopeTo:'',scopeLimited:false});
 assert.deepEqual(generalListScope({...base,from:'2025-01-01'},today),{scopeFrom:'2025-01-01',scopeTo:'2026-01-01',scopeLimited:true});
 assert.deepEqual(generalListScope({...base,to:'2025-01-01'},today),{scopeFrom:'2024-01-02',scopeTo:'2025-01-01',scopeLimited:true});
 for(const bad of [{...base,customer:'secret'},{...base,includeCosts:true},{...base,channel:'secret'},{...base,payment:'secret'},{...base,term:'x'.repeat(81)},{...base,from:'2025-01-01',to:'2027-01-01'},{...base,from:'2027-01-02',to:'2027-01-01'}])assert.equal(parseGeneralRegisterRequest(bad,today),null);
 for(const bad of [{action:'summary',from:'',to:today},{action:'summary',from:'2025-01-01',to:today},{action:'summary',from:today,to:today,channel:'all'}])assert.equal(parseGeneralRegisterRequest(bad,today),null);
 assert.deepEqual(parseGeneralRegisterRequest({action:'summary',from:'2027-01-01',to:today},today),{action:'summary',from:'2027-01-01',to:today});
});
test('same list filter cannot search private data; units from sanitized numeric quantities only',()=>{
 const raw={invoiceNo:'INV-123',saleDate:'2027-01-02',channel:'store',status:'completed',paymentMode:'UPI',total:10,customerMobile:'9876543210',customerName:'Secret Customer',items:[{quantity:2,unitCost:555,sku:'Private SKU'},{quantity:1.5,productName:'private product'}]};
 const row=sanitizeGeneralDetailedSale(raw);
 assert.deepEqual(row,{invoiceNo:'INV-123',date:'2027-01-02',channel:'store',status:'completed',paymentMode:'UPI',totalPaise:1000,units:3.5});
 const base={action:'list',from:'2027-01-02',to:'2027-01-02',page:0,channel:'store',payment:'UPI',status:'completed',term:'inv-123'};
 assert.equal(matchesGeneralRegisterFilters(row,base),true);
 for(const term of ['secret customer','9876543210','private sku','private product'])assert.equal(matchesGeneralRegisterFilters(row,{...base,term}),false);
 assert.equal(matchesGeneralRegisterFilters(row,{...base,payment:'Cash'}),false);
 assert.equal(sanitizeGeneralDetailedSale({...raw,items:[{quantity:-1}]}).units,null);
 assert.ok(!GENERAL_SALES_LIST_FIELDS.includes('customerMobile'));
 assert.ok(!GENERAL_SALES_SUMMARY_FIELDS.includes('paymentTerminal'));
});
test('server gross and payment split aggregate has exact existing register metric parity',()=>{
 const from='2027-01-01',to='2027-01-02';
 const day={status:'completed',saleDate:to,channel:'store',total:100,paidAmount:100,balanceDue:0};
 const rows=[{...day,paymentMode:'Cash'},{...day,paymentMode:'UPI'},{...day,paymentMode:'COD',paidAmount:0,balanceDue:100},{...day,paymentMode:'Credit',paidAmount:20,balanceDue:80},{...day,paymentMode:'Split',paymentBreakdown:[{method:'Cash',amount:20,reference:'SECRET'},{method:'Card',amount:80} ]},{...day,paymentMode:'Split',paymentBreakdown:[{method:'Cash',amount:10}]},{...day,paymentMode:'Card',paidAmount:undefined},{...day,total:'bad'},{...day,status:'cancelled'},{...day,channel:'online',saleDate:from,total:45,paidAmount:45,paymentMode:'UPI'}];
 assert.deepEqual(summarizeGeneralSales(rows,{from,to}),summarizeSales(rows,{today:to,monthStart:from}));
 assert.doesNotMatch(JSON.stringify(summarizeGeneralSales(rows,{from,to})),/SECRET/);
});
