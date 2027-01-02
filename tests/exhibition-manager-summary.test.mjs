import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
const code=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const source=code('../functions/src/pos/closingPayments.ts')+'\n'+code('../functions/src/expenses/counterExpenseDuplicateVoid.ts').replace(/import.*closingPayments[.]js';/,'')+'\n'+code('../src/modules/exhibition/exhibitionManagerSummary.ts').replace(/import.*counterExpenseDuplicateVoid';/,'');
const {exhibitionManagerSummary,eventPhase,reviewedManagerShift}=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(source)).toString('base64'));
const day='2027-01-02';
const events=[{id:'a',eventName:'Same',status:'active',startDate:day,endDate:day,dailySalesTarget:100,staffUids:['u','u']},{id:'b',eventName:'Same',status:'closed',startDate:day,endDate:day},{id:'old',eventName:'Old config',status:'active',startDate:day,endDate:day,isPosConfig:true}];
const sale=(id,exhibitionId,total,extra={})=>({id,exhibitionId,total,channel:'exhibition',status:'completed',saleDate:day,paidAmount:total,...extra});
const stock=(id,exhibitionId,remainingQty,extra={})=>({id,exhibitionId,remainingQty,warehouseId:'exhibition',warehouseType:'exhibition',status:'active',expiryDate:'2027-02-01',...extra});
test('exact attribution, completed closed today, target, stock, expenses, historical separate',()=>{
 const r=exhibitionManagerSummary(events,[sale('1','a',140),sale('2','b',60),sale('3','',20),sale('4','old',30),sale('5','a',500,{status:'cancelled'}),sale('6','a',500,{channel:'store'})],[{id:'e',exhibitionId:'a',totalAmount:30,expenseDate:day,businessUnit:'exhibition'}],[stock('s','a',10),stock('t','b',30),stock('u','',5),stock('x','a',3,{expiryDate:'2027-01-01'}),stock('closed','a',99,{openingStockClosedId:'closed'})],day,day,day,{sales:true,expenses:true,stocks:true});
 assert.equal(r.rows.length,2);assert.equal(r.combined.todaySales,200);assert.equal(r.rows[0].targetPct,140);assert.equal(r.rows[0].stockUnits,10);assert.equal(r.rows[0].staffCount,1);assert.equal(r.rows[0].recordedExpenses,30);assert.equal(r.historical.periodSales,50);assert.equal(r.historical.stockUnits,5);
 assert.equal(eventPhase(events[1],day),'Completed');
});
test('incomplete results are unavailable and no malformed prices become zero',()=>{
 const r=exhibitionManagerSummary(events,[sale('1','a',undefined)],[],[],day,day,day,{sales:true,expenses:false,stocks:false});assert.equal(r.rows[0].todaySales,null);assert.equal(r.rows[0].recordedExpenses,null);assert.equal(r.rows[0].stockUnits,null);assert.equal(r.combined.periodSales,null);
});
test('drawer reviewed status alone cannot establish completed settlement',()=>{
 const s={id:'s',eventId:'a',status:'reviewed',closingCash:10,reviewedBy:'owner'};
 assert.equal(reviewedManagerShift(s),false);
 const a={version:1,bankSettlementVerified:false,reviewedBy:'owner',reviewedAt:'timestamp',reviewDigest:'a'.repeat(64),summary:{shiftId:'s'},observedCashPaise:1000,observedUpiPaise:100,observedCardPaise:0};
 assert.equal(reviewedManagerShift({...s,exhibitionSettlementReview:a}),true);assert.equal(reviewedManagerShift({...s,exhibitionSettlementReview:{...a,observedCashPaise:999}}),false);
});

test('expense classification and canonical void handling never infer a void from a marker or unknown unit',()=>{
 const common={expenseDate:day,exhibitionId:'a',totalAmount:20};
 const rows=[{...common,id:'1',businessUnit:'exhibition',counterExpenseDuplicateVoid:{version:1}},{...common,id:'2',businessUnit:'unknown'},{...common,id:'3',businessUnit:'store',counterExpenseDuplicateVoid:{version:1}}];
 const r=exhibitionManagerSummary(events,[],rows,[],day,day,day,{sales:true,expenses:true,stocks:true});
 assert.equal(r.rows[0].recordedExpenses,20);assert.equal(r.rows[0].expenseRows.length,1);
});
