import {test} from 'node:test';
import assert from 'node:assert/strict';
import {indiaDate,validSummary,savedSummary,currentDrawer,closedRows,paiseLabel,rupeePaise,expenseFlags} from '../src/modules/books/dailyClosingView.ts';
const asOf=Date.parse('2026-12-26T19:00:00Z'),shiftStartedAt=Date.parse('2026-12-26T15:00:00Z');
const summary={version:1,shiftId:'x',date:'2026-12-27',shiftStartedAt,asOf,openingCashPaise:10000,expectedCashPaise:10500,shift:{cash:1500,upi:500,card:0,bank:0},today:{cash:100,upi:0,card:0,bank:0},pettyCashPaise:1000,pettyCount:1,todayPettyCashPaise:0,otherCashMovements:1,unresolvedPayments:1,businessDayChanged:true,reviewDigest:'a'.repeat(64)};
const open={id:'x',status:'open',openingCash:100};
const closed={...open,status:'pending_review',closedAtClient:new Date(asOf).toISOString(),closingCash:105};
const data={viewerUid:'owner',control:{status:'open',activeShiftId:'x'},shifts:[open],expenses:[],loadedAt:1};
test('actual India date differs from UTC business record timestamp and is validated',()=>{
 assert.equal(indiaDate(asOf),'2026-12-27');assert.ok(validSummary(summary,'x'));assert.equal(validSummary({...summary,date:'2026-12-26'},'x'),false);assert.equal(validSummary(summary,'other'),false);assert.equal(validSummary({...summary,shiftStartedAt:asOf+1},'x'),false);
});
test('missing/malformed amounts do not display zero; recorded zero is valid',()=>{
 assert.equal(paiseLabel(undefined),'Unavailable');assert.equal(paiseLabel('0'),'Unavailable');assert.equal(paiseLabel(0),'₹0.00');assert.equal(rupeePaise(0),0);assert.equal(rupeePaise(undefined),null);assert.equal(rupeePaise(0.001),null);
 assert.equal(validSummary({...summary,expectedCashPaise:undefined},'x'),false);assert.equal(validSummary({...summary,expectedCashPaise:-100},'x'),true);assert.equal(validSummary({...summary,shift:{...summary.shift,upi:-1}},'x'),false);
});
test('saved original snapshot requires electronic checks and original variances; zero observed is valid',()=>{
 const original={...summary,observedCashPaise:10500,observedUpiPaise:500,observedCardPaise:0,variances:{cashPaise:0,upiPaise:0,cardPaise:0}};
 assert.equal(savedSummary({...closed,closingReconciliation:summary}),null);assert.deepEqual(savedSummary({...closed,closingReconciliation:original,closingCash:100}),original);
 assert.equal(savedSummary({...closed,closingReconciliation:{...original,observedCardPaise:undefined}}),null);
});
test('current drawer must have one matching open active-control; no guessed session',()=>{
 assert.equal(currentDrawer(data).state,'open');assert.equal(currentDrawer({...data,control:null}).state,'unknown');assert.equal(currentDrawer({...data,control:{status:'open',activeShiftId:'other'}}).state,'unknown');assert.equal(currentDrawer({...data,shifts:[open,{...open,id:'duplicate'}]}).state,'unknown');
 assert.equal(currentDrawer({...data,control:{status:'closed',activeShiftId:null},shifts:[closed]}).state,'closed');assert.equal(currentDrawer({...data,control:{status:'closed',activeShiftId:null}}).state,'unknown');
});
test('closed date is actual close IST, not original snapshot date or guessed legacy date; no session sums',()=>{
 const rows=closedRows({...data,shifts:[open,closed,{...closed,id:'y',closingCash:50},{...closed,id:'invalid',closedAtClient:'invalid'}]},'2026-12-27');
 assert.deepEqual(rows.map(r=>r.id),['x','y']);assert.equal(closedRows({...data,shifts:[closed]},'2026-12-26').length,0);
});
test('expense review markers only for linked rows; not counted as paid amount or deducted again',()=>{
 const expenses=[{data:{cashierShiftId:'x',reviewStatus:'awaiting_document'}},{data:{cashierShiftId:'x',reviewStatus:'pending_review'}},{data:{cashierShiftId:'x',reviewStatus:'rejected'}},{data:{cashierShiftId:'other',reviewStatus:'rejected'}},{data:{cashierShiftId:'x'}}];
 assert.deepEqual(expenseFlags({...data,expenses},'x'),{missing:2,pending:1,rejected:1});
});
