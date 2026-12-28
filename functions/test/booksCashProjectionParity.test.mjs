import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {createBooksLedgerProjection} from '../lib/books/operationalCashProjection.js';
import {directPaidParts} from '../lib/pos/closingPayments.js';

// Evaluate the exact existing Books source against the extracted shared projection.
// No final review or UI mutation path is called.
const source=readFileSync(new URL('../../src/modules/books/Books.svelte',import.meta.url),'utf8');
const types=source.slice(source.indexOf('  type AccountType'),source.indexOf('  type DraftLine'));
const shiftTypes=source.slice(source.indexOf('  type CashierShift ='),source.indexOf('  const accounts:'));
const ledger=source.slice(source.indexOf('  const accounts:'),source.indexOf('  function buildReconciliationIssues'));
const calc=source.slice(source.indexOf('  function calculateShiftCash('),source.indexOf('  let pendingManager='));
const code=ts.transpileModule(types+shiftTypes+ledger+calc+'\nreturn {buildOperationalEntries,calculateShiftCash};',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const directProjection=(allEntries)=>new Function('directPaidParts','allEntries',code)(directPaidParts,allEntries);
const date='2026-12-23',at='2026-12-23T10:30:00Z',later='2026-12-23T20:30:00Z';
const row=(id,data)=>({id,data});
const paid=(mode,total,createdAt=at)=>({status:'completed',paymentMode:mode,total,paidAmount:total,createdAt,saleDate:date,items:[]});
const raw={sales:[
 row('cash',paid('Cash',100)),row('upi',paid('UPI',200)),row('card',paid('Card',70)),row('credit',{...paid('Credit',500),paidAmount:0}),
 row('split',{...paid('Split',150),paymentBreakdown:[{method:'Cash',amount:50},{method:'UPI',amount:100}]}),
 row('after',paid('Cash',999,later)),row('old-sale-date',{...paid('Cash',20),saleDate:'2026-12-20',saleDateCorrectionId:'test'})
],receipts:[row('collected',{saleId:'credit',amount:30,paymentMode:'Cash',createdAt:at,receiptDate:date})],
 creditNotes:[row('cn',{saleId:'cash',totalAmount:25,taxableAmount:25,createdAt:at,returnDate:date})],purchases:[row('p',{totalAmount:20,taxableTotal:20,createdAt:at,invoiceDate:date})],supplierPayments:[row('pay',{amount:10,paymentMode:'Cash',createdAt:at,paymentDate:date})],
 debitNotes:[row('dn',{totalAmount:8,taxableAmount:8,createdAt:at,returnDate:date})],expenses:[row('petty',{totalAmount:12,paidAmount:12,paymentMode:'Cash',createdAt:at,expenseDate:date,category:'Food & staff welfare'}),row('card-exp',{totalAmount:7,paymentMode:'Card',createdAt:at,expenseDate:date}),row('partial',{totalAmount:20,paidAmount:5,paymentMode:'Cash',createdAt:at,expenseDate:date})],
 movements:[row('out',{type:'sales_out',quantity:1,unitCost:25,createdAt:at,movementDate:date})],batches:[]};
const shift={openingCash:100,closingCash:250,openedAtClient:date+'T08:00:00Z',closedAtClient:date+'T12:00:00Z'};
const manual={id:'manual',entryNo:'M1',date,createdAt:at,lines:[{accountCode:'1000',debit:0,credit:3},{accountCode:'3000',debit:3,credit:0}]};
const order=(a,b)=>a.date.localeCompare(b.date)||a.entryNo.localeCompare(b.entryNo);
const today=new Date();const fallback=today.getFullYear()+'-'+String(today.getMonth()+1).padStart(2,'0')+'-'+String(today.getDate()).padStart(2,'0');
test('pure extracted projection equals original Books all-source ledger and exact cash window',()=>{
 const original=directProjection([]);
 const old=original.buildOperationalEntries(raw);
 const projection=createBooksLedgerProjection(fallback);
 const made=projection.buildOperationalEntries(raw);
 assert.deepEqual(made,old);
 const all=[...old.entries,manual].sort(order);
 const expected=directProjection(all).calculateShiftCash(shift);
 const restricted=projection.buildOperationalEntries({...raw,creditNotes:[],purchases:[],debitNotes:[],movements:[],batches:[]});
 assert.deepEqual(projection.calculateShiftCash(shift,[...restricted.entries,manual].sort(order)),expected);
 assert.deepEqual(expected,{cashIn:200,cashOut:30,expectedCash:270,variance:-20,unmatched:0,matched:8});
});
test('missing timestamp in business window and zero transactions retain exact original result',()=>{
 const r={...raw,sales:[row('missing',{...paid('Cash',25),createdAt:null})],receipts:[],supplierPayments:[],expenses:[]};
 const projection=createBooksLedgerProjection(fallback);
 const old=directProjection([]).buildOperationalEntries(r);
 const expected=directProjection(old.entries).calculateShiftCash(shift);
 assert.deepEqual(projection.calculateShiftCash(shift,projection.buildOperationalEntries(r).entries),expected);
 assert.equal(expected.unmatched,1);
 assert.deepEqual(projection.calculateShiftCash({...shift,closingCash:100},[]),{cashIn:0,cashOut:0,expectedCash:100,variance:0,unmatched:0,matched:0});
});
