import test from 'node:test';import assert from 'node:assert/strict';import{buildSalesIntelligence}from'../src/modules/inventory/salesIntelligence.mjs';
const today='2026-12-08',sales=[
{invoiceNo:'INV-001',saleDate:today,status:'completed',items:[{productId:'p1',quantity:2,stockQuantity:2},{productId:'p1',quantity:1,stockQuantity:1,isFree:true,lineType:'free_item'},{productId:'p2',quantity:6,saleUnit:'piece',piecesPerPack:6}]},
{invoiceNo:'INV-002',saleDate:'2026-12-02',status:'completed',items:[{productId:'p1',quantity:4,stockQuantity:4}]},
{invoiceNo:'INV-003',saleDate:'2026-11-09',status:'completed',items:[{productId:'p1',quantity:5,stockQuantity:5}]},
{invoiceNo:'INV-VOID',saleDate:today,status:'void',items:[{productId:'p1',quantity:100,stockQuantity:100}]},
{invoiceNo:'INV-OLD',saleDate:'2026-09-01',status:'completed',items:[{productId:'p1',quantity:50,stockQuantity:50}]}],
movements=[
{type:'customer_return_in',sourceType:'sales_return',originalInvoiceNo:'INV-002',productId:'p1',quantity:2},
{type:'customer_return_quarantine',sourceType:'sales_return',originalInvoiceNo:'INV-003',productId:'p1',quantity:1},
{type:'customer_return_in',sourceType:'rto_stock_receipt',originalInvoiceNo:'INV-001',productId:'p1',quantity:1},
{type:'customer_return_in',sourceType:'sales_return',originalInvoiceNo:'INV-OLD',productId:'p1',quantity:1}];
test('exact inclusive 7/30/90-day totals and invoice-date return allocation',()=>{const p=buildSalesIntelligence(sales,movements,'2026-09-10',today).byProduct.get('p1');assert.equal(p.gross7,7);assert.equal(p.returned7,2);assert.equal(p.net7,5);assert.equal(p.gross30,12);assert.equal(p.returned30,3);assert.equal(p.net30,9);assert.equal(p.gross90,12);assert.equal(p.returned90,3);assert.equal(p.net90,9);assert.equal(p.freeGross90,1);assert.equal(p.lastSaleDate,today);});
test('normalizes loose pieces and excludes void invoices',()=>{const r=buildSalesIntelligence(sales,movements,'2026-09-10',today);assert.equal(r.byProduct.get('p2').net90,1);assert.equal(r.byProduct.get('p1').gross90,12);});
test('creates 14 daily rows including zero days',()=>{const r=buildSalesIntelligence(sales,movements,'2026-09-10',today);assert.equal(r.dailyRows.length,14);assert.equal(r.dailyRows[0].date,'2026-11-25');assert.equal(r.dailyRows[13].date,today);assert.equal(r.dailyRows.find(x=>x.date===today).net,4);});
test('caps returns at the quantity invoiced for the SKU',()=>{const r=buildSalesIntelligence([{invoiceNo:'I1',saleDate:today,status:'completed',items:[{productId:'p',quantity:2}]}],[{type:'customer_return_in',sourceType:'sales_return',originalInvoiceNo:'I1',productId:'p',quantity:5}],'2026-09-10',today);assert.equal(r.byProduct.get('p').returned90,2);assert.equal(r.byProduct.get('p').net90,0);});
