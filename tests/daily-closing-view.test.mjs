import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {indiaDate,validSummary,savedSummary,currentDrawer,closedRows,paiseLabel,rupeePaise,expenseFlags,drawerScopeRows,storeDrawerProjection,isStoreDrawerRecord} from '../src/modules/books/dailyClosingView.ts';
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

const karavali='karavali-event',chik='chik-event';
const exOpen={...open,id:'ex-open',eventId:karavali,cashierName:'Karavali cashier'};
const exClosed={...closed,id:'ex-closed',eventId:karavali,cashierName:'Karavali cashier'};
const otherClosed={...closed,id:'other-closed',eventId:chik};
const bad={...open,id:'bad',eventId:null};
test('Store drawer remains independently closed while Karavali is open; saved Store history excludes every exact event',()=>{
 const mixed={...data,control:{status:'closed',activeShiftId:null,lastClosedShiftId:closed.id},shifts:[closed,exOpen,exClosed,otherClosed,bad]};
 assert.equal(currentDrawer(mixed).state,'closed');assert.deepEqual(closedRows(mixed,'2026-12-27').map(s=>s.id),[closed.id]);
 assert.deepEqual(drawerScopeRows(mixed.shifts,karavali).map(s=>s.id),[exOpen.id,exClosed.id]);assert.deepEqual(drawerScopeRows(mixed.shifts,chik).map(s=>s.id),[otherClosed.id]);
 assert.equal(mixed.shifts.length,5);
});
test('Store and other drawer can both be open; wrong active or prior pointer, malformed control, and duplicate Store open fail closed',()=>{
 const mixed={...data,shifts:[open,exOpen,exClosed]};
 assert.equal(currentDrawer(mixed).state,'open');assert.equal(currentDrawer(mixed).shift.id,open.id);
 assert.equal(currentDrawer({...mixed,control:{status:'open',activeShiftId:exOpen.id}}).state,'unknown');
 assert.equal(currentDrawer({...mixed,control:{status:'open',activeShiftId:open.id,lastClosedShiftId:exClosed.id}}).state,'unknown');
 assert.equal(currentDrawer({...mixed,control:{status:'closed',activeShiftId:null,lastClosedShiftId:exClosed.id},shifts:[closed,exClosed]}).state,'unknown');
 assert.equal(currentDrawer({...mixed,control:{status:'open',activeShiftId:open.id,eventId:null}}).state,'unknown');
 assert.equal(currentDrawer({...mixed,shifts:[...mixed.shifts,{...open,id:'second-store-open'}]}).state,'unknown');
});
test('legacy no own eventId remains Store, malformed explicit event IDs and contradictory expense evidence are flagged rather than classified',()=>{
 const malformed=[bad,{...open,id:'blank',eventId:''},{...open,id:'bad-path',eventId:'x/y'}];
 const rows=[closed,exClosed,otherClosed,...malformed];
 const linked={data:{cashierShiftId:closed.id,businessUnit:'store',exhibitionId:'',paymentSource:'store_counter',reviewStatus:'awaiting_document'}};
 const exExpense={data:{cashierShiftId:exClosed.id,businessUnit:'exhibition',exhibitionId:karavali,paymentSource:'exhibition_counter',reviewStatus:'pending_review'}};
 const conflict={data:{cashierShiftId:closed.id,businessUnit:'exhibition',exhibitionId:karavali,paymentSource:'exhibition_counter',reviewStatus:'rejected'}};
 const unlinkedStore={data:{businessUnit:'store',paymentSource:'store_counter',recordedFrom:'cashier_shift'}};
 const unknown={data:{recordedFrom:'cashier_shift'}};
 const explicitEventExpense={data:{...linked.data,eventId:karavali}};
 const result=storeDrawerProjection(rows,[linked,exExpense,conflict,unlinkedStore,unknown,explicitEventExpense]);
 assert.deepEqual(result.storeShifts,[closed]);assert.deepEqual(result.storeExpenses,[linked,unlinkedStore]);assert.deepEqual(result.scopeDiagnostics,{unknownShifts:3,unknownExpenses:3});
 assert.equal(isStoreDrawerRecord(closed),true);assert.ok(malformed.every(row=>!isStoreDrawerRecord(row)));assert.deepEqual(expenseFlags({...data,shifts:rows,expenses:[linked,conflict]},closed.id),{missing:1,pending:0,rejected:0});
 assert.deepEqual(expenseFlags({...data,shifts:rows,expenses:[exExpense]},exClosed.id),{missing:0,pending:0,rejected:0});
});

test('original company cash-ledger calculation byte-identical; scope/presentation changes do not alter accounting arithmetic',()=>{const s=readFileSync(new URL('../src/modules/books/Books.svelte',import.meta.url),'utf8');const body=s.slice(s.indexOf('  function calculateShiftCash'),s.indexOf('  let pendingManager'));assert.equal(createHash('sha256').update(body).digest('hex'),'84326b769888a2b4b7b8b20a2425ca2bbc2aac6364455fbefbf91ee4506fd5ab');});
