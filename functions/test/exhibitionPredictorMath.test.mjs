import test from 'node:test';import assert from 'node:assert/strict';
import {isPlan,eventDays,reconcileEvidence,buildForecast,noSources} from '../src/exhibition/exhibitionPredictorMath.ts';
const event={id:'expo',startDate:'2026-12-01',endDate:'2026-12-03'};
const plan={rentTotalPaise:900000,rentPaidPaise:100000,transportPaise:300000,hotelPerNightPaise:100000,hotelNights:3,otherFixedPaise:0,otherDailyPaise:0,desiredProfitTotalPaise:0,marginBasisPoints:4000};
const sale=(id,date,net=10000,patch={})=>({id,data:{exhibitionId:'expo',channel:'exhibition',status:'completed',invoiceNo:'EX-'+id,saleDate:date,total:net*1.05,gstSnapshot:{calculation:'inclusive',taxableValue:net,totalTax:net*.05,cgst:net*.025,sgst:net*.025,igst:0,grossValue:net*1.05},items:[{lineTotal:net*1.05,costSnapshot:{lineCost:net*.6,source:'product_master_at_sale'}}],...patch}});
const run=(sales=[],notes=[],expenses=[],asOf='2026-12-02')=>reconcileEvidence(event,asOf,sales,notes,expenses);
test('example: ₹15000 planned expense, 40% margin, recover ₹2000 loss day 3 with ₹17500 net sales',()=>{const r=buildForecast(event,plan,run([sale('1','2026-12-01'),sale('2','2026-12-02')]));assert.equal(r.totalCost,1500000);assert.equal(r.rentRemaining,800000);assert.equal(r.rows[0].breakEven,1250000);assert.equal(r.estimatedProfit,-200000);assert.equal(r.nextRecoveryTarget,1750000);assert.equal(r.nextDate,'2026-12-03');assert.equal(r.rows[2].actual,null);assert.equal(r.rows[2].savedCostProfit,null);assert.equal(r.rows[0].actual.grossPaise,1050000);assert.equal(r.rows[0].actual.netSalesPaise,1000000);});
test('paid rent does not change expense or profits; goal shortfall independent of loss',()=>{const r=buildForecast(event,{...plan,rentPaidPaise:900000,desiredProfitTotalPaise:300000},run([sale('1','2026-12-01',12500),sale('2','2026-12-02',12500)]));assert.equal(r.totalCost,1500000);assert.equal(r.lossGap,0);assert.equal(r.goalGap,200000);assert.equal(r.nextRecoveryTarget,1250000);assert.equal(r.nextPlannedRecoveryTarget,2000000);});
test('strict exact event and completed status, known elapsed zero and future null',()=>{const e=run([sale('legacy','2026-12-01',10000,{exhibitionId:undefined}),sale('other','2026-12-02',999,{exhibitionId:'overlap'}),sale('void','2026-12-02',999,{status:'cancelled'}),sale('shop','2026-12-02',999,{channel:'store'})]);assert.equal(e.excludedRows,4);assert.equal(e.days[0].netSalesPaise,0);assert.equal(e.days.length,2);assert.equal(buildForecast(event,plan,e).rows[2].actual,null);});
test('source cap or missing/malformed GST suppresses net actual and catch-up',()=>{const capped=buildForecast(event,plan,noSources('2026-12-02','cap'));assert.equal(capped.nextRecoveryTarget,null);assert.equal(capped.rows[0].actual,null);const e=run([sale('bad','2026-12-01',10000,{gstSnapshot:null})]);assert.equal(e.days[0].netSalesPaise,null);assert.equal(e.days[0].grossPaise,1050000);assert.equal(buildForecast(event,plan,e).nextRecoveryTarget,null);});
test('credit linked to original sale day through as-of; later return adjusts later review; saved-cost estimate unknown',()=>{const s=sale('1','2026-12-01',10000,{creditNoteAmount:1050});const note={id:'credit',data:{saleId:'1',invoiceNo:'EX-1',creditNoteNo:'CN-1',returnDate:'2026-12-04',totalAmount:1050,taxableAmount:1000,taxAmount:50}};const early=run([s],[note],[],'2026-12-02');assert.equal(early.days[0].netSalesPaise,1000000);assert.equal(early.days[0].savedCostPaise,null);const later=run([s],[note],[],'2026-12-05');assert.equal(later.days[0].netSalesPaise,900000);assert.equal(later.postEventNotes,1);assert.equal(later.notesThroughAsOf,1);assert.equal(buildForecast(event,plan,later).nextDate,null);const missing=run([s],[]);assert.equal(missing.days[0].netSalesPaise,null);const wrong=run([s],[{...note,data:{...note.data,invoiceNo:'WRONG'}}]);assert.equal(wrong.days[0].netSalesPaise,null);});
test('actual linked expenses separately displayed, never double-count planned rent',()=>{const e=run([sale('1','2026-12-01')],[],[{id:'rent',data:{exhibitionId:'expo',businessUnit:'exhibition',expenseDate:'2026-11-20',totalAmount:1000}},{id:'other',data:{exhibitionId:'other',businessUnit:'exhibition',expenseDate:'2026-12-01',totalAmount:9000}}]);assert.equal(e.linkedExpensesPaise,100000);assert.equal(buildForecast(event,plan,e).totalCost,1500000);});
test('saved costs including freebies only when complete snapshots, not actual batch cost',()=>{const e=run([sale('1','2026-12-01')]);assert.equal(e.days[0].savedCostPaise,600000);assert.equal(buildForecast(event,plan,e).rows[0].savedCostProfit,-100000);const bad=run([sale('2','2026-12-01',10000,{stockFulfilmentStatus:'shortage_pending'})]);assert.equal(bad.days[0].savedCostPaise,null);assert.equal(bad.days[0].netSalesPaise,1000000);});
test('plan validation, date length and exact paise allocation',()=>{assert.equal(isPlan(plan),true);assert.equal(isPlan({...plan,marginBasisPoints:0}),true);for(const patch of [{marginBasisPoints:-1},{marginBasisPoints:10001},{rentPaidPaise:900001},{hotelNights:367},{rentTotalPaise:1.2},{otherFixedPaise:-1},{surprise:1}])assert.equal(isPlan({...plan,...patch}),false);assert.equal(eventDays('2026-02-29','2026-03-01').length,0);assert.equal(eventDays('2026-01-01','2026-12-31').length,0);const r=buildForecast(event,{...plan,rentTotalPaise:900001},run());assert.equal(r.rows.reduce((n,d)=>n+d.cost,0),1500001);});
test('incomplete or duplicate event invoice cannot show known zero',()=>{let r=run([sale('a','invalid')]);assert.equal(r.complete,false);r=run([sale('a','2026-12-01'),sale('b','2026-12-01',10000,{invoiceNo:'EX-a'})]);assert.equal(r.complete,false);});

test('Day 3 current catch-up target is fixed by Day 1–2 loss and remaining after partial sales',()=>{const evidence=run([sale('1','2026-12-01'),sale('2','2026-12-02'),sale('3','2026-12-03',5000)],[],[],'2026-12-03');const r=buildForecast(event,plan,evidence,true);assert.equal(r.rows[2].priorLossGap,200000);assert.equal(r.rows[2].dayRecoveryTarget,1750000);assert.equal(r.rows[2].remainingRecoverySales,1250000);assert.equal(r.nextDate,null);assert.equal(r.savedCostEstimatedProfit,r.estimatedProfit);});
test('GST components mismatch invalidates net sales and credit components checked if present',()=>{const s=sale('1','2026-12-01');const e=run([{...s,data:{...s.data,gstSnapshot:{...s.data.gstSnapshot,cgst:1}}}]);assert.equal(e.days[0].netSalesPaise,null);const saleWithCredit={...s,data:{...s.data,creditNoteAmount:1050}};const credit={id:'cn',data:{saleId:'1',invoiceNo:'EX-1',creditNoteNo:'CN-1',returnDate:'2026-12-02',totalAmount:1050,taxableAmount:1000,taxAmount:50,cgst:20,sgst:20,igst:0}};assert.equal(run([saleWithCredit],[credit]).days[0].netSalesPaise,null);});

test('automatic margin weighs matched sales and invoice cost, daily P/L follows its own actual cost',()=>{
 const a=sale('a','2026-12-01',10000,{items:[{lineTotal:10500,costSnapshot:{lineCost:4000,source:'product_master_at_sale'}}]});
 const b=sale('b','2026-12-02',90000,{items:[{lineTotal:94500,costSnapshot:{lineCost:72000,source:'product_master_at_sale'}}]});
 const r=buildForecast(event,{...plan,marginBasisPoints:9000},run([a,b]),true);
 assert.equal(r.margin.source,'observed');assert.equal(r.margin.percent,24);
 assert.equal(r.margin.matchedSalesPaise,10000000);assert.equal(r.margin.matchedCostPaise,7600000);
 assert.equal(r.rows[0].savedCostProfit,100000);assert.equal(r.rows[1].savedCostProfit,1300000);
 assert.equal(r.estimatedProfit,1400000);assert.equal(r.rows[1].breakEven,2083334);
 assert.equal(r.rows[1].remainingRecoverySales,0);assert.equal(r.margin.matchedDays,2);
});
test('missing cost and returns excluded from matched denominator; baseline partial forecast but unknown recovery',()=>{
 const a=sale('a','2026-12-01',10000,{items:[{lineTotal:10500,costSnapshot:{lineCost:4000,source:'product_master_at_sale'}}]});
 const b=sale('b','2026-12-02',90000,{items:[{lineTotal:94500,costSnapshot:null}]});
 const r=buildForecast(event,{...plan,marginBasisPoints:0},run([a,b]),true);
 assert.equal(r.margin.source,'observed-partial');assert.equal(r.margin.percent,60);assert.equal(r.margin.matchedDays,1);assert.equal(r.margin.unmatchedDays,1);assert.equal(r.margin.knownBills,2);assert.equal(r.margin.matchedBills,1);
 assert.equal(r.rows[1].savedCostProfit,null);assert.equal(r.estimatedProfit,null);assert.equal(r.nextRecoveryTarget,null);assert.equal(r.rows[2].breakEven,833334);
 assert.equal(r.rows[1].dayRecoveryTarget,833334);assert.equal(r.rows[1].remainingRecoverySales,null);
});
test('measured zero and negative margin never fall back to positive manual estimate',()=>{
 for(const [cost,expected] of [[10000,0],[11000,-10]]){const e=run([sale('a','2026-12-01',10000,{items:[{lineTotal:10500,costSnapshot:{lineCost:cost,source:'product_master_at_sale'}}]})]);const r=buildForecast(event,{...plan,marginBasisPoints:9000},e,true);assert.equal(r.margin.source,'observed');assert.equal(r.margin.percent,expected);assert.equal(r.rows[0].breakEven,null);assert.equal(r.nextRecoveryTarget,null);assert.equal(r.rows[0].savedCostProfit,(10000-cost-5000)*100);}
});
test('true no-sale days known zero contribution without inflating sold-day coverage',()=>{
 const a=sale('a','2026-12-01',10000);
 const r=buildForecast(event,{...plan,marginBasisPoints:0},run([a]),true);
 assert.equal(r.margin.source,'observed');assert.equal(r.margin.matchedDays,1);assert.equal(r.margin.unmatchedDays,0);assert.equal(r.rows[1].savedCostProfit,-500000);assert.equal(r.estimatedProfit,-600000);
 const free=sale('free','2026-12-02',0,{items:[{lineTotal:0,costSnapshot:{lineCost:1000,source:'product_master_at_sale'}}]});
 const f=buildForecast(event,{...plan,marginBasisPoints:0},run([a,free]),true);assert.equal(f.margin.percent,30);assert.equal(f.margin.matchedDays,2);assert.equal(f.rows[1].savedCostProfit,-600000);
});
test('optional fallback with no sales; 44-day cost plan accepted as zero margin and no invented targets',()=>{
 const long={id:'expo',startDate:'2026-12-01',endDate:'2027-01-13'},p={...plan,rentTotalPaise:6000000,rentPaidPaise:1000000,hotelNights:44,marginBasisPoints:0};
 const e=reconcileEvidence(long,'2026-11-30',[],[],[]),r=buildForecast(long,p,e,true);assert.equal(r.rows.length,44);assert.equal(r.margin.source,'unavailable');assert.equal(r.margin.percent,null);assert.equal(r.rows[0].breakEven,null);assert.equal(r.rentRemaining,5000000);
 const f=buildForecast(long,{...p,marginBasisPoints:4000},e,true);assert.equal(f.margin.source,'manual');assert.equal(f.margin.percent,40);assert.ok(f.rows[0].breakEven>0);assert.equal(f.rows[0].actual,null);
});
test('targets use exact weighted ratio not displayed rounded percent',()=>{
 const tiny={...plan,rentTotalPaise:300,rentPaidPaise:0,transportPaise:0,hotelNights:0,marginBasisPoints:0};
 const e=run([sale('tiny','2026-12-01',3,{total:3,gstSnapshot:{calculation:'inclusive',taxableValue:3,totalTax:0,cgst:0,sgst:0,igst:0,grossValue:3},items:[{lineTotal:3,costSnapshot:{lineCost:2,source:'product_master_at_sale'}}]})]);
 const r=buildForecast(event,tiny,e,true);assert.equal(r.margin.percent,100/3);assert.equal(r.rows[0].breakEven,300);
});

test('legacy default remains compatible until new hosting UI; zero manual plan saves but old forecast unavailable',()=>{const e=run([sale('a','2026-12-01',10000,{items:[{lineTotal:10500,costSnapshot:{lineCost:4000,source:'product_master_at_sale'}}]})]);const old=buildForecast(event,plan,e);assert.equal(old.margin.source,'manual');assert.equal(old.rows[0].marginProfit,-100000);assert.equal(old.rows[0].savedCostProfit,100000);assert.equal(buildForecast(event,{...plan,marginBasisPoints:0},e),null);const modern=buildForecast(event,{...plan,marginBasisPoints:0},e,true);assert.equal(modern.margin.percent,60);assert.equal(modern.rows[0].savedCostProfit,100000);});

test('Product Master fills missing costs per exact product/stock unit without altering saved evidence',()=>{
 const p=new Map([['p',{purchaseCost:1500,piecesPerPack:10}],['historic',{purchaseCost:9999,piecesPerPack:0}]]);
 const first=sale('old','2026-12-01',10000,{items:[{productId:'p',quantity:3,saleUnit:'pack',stockQuantity:3,lineTotal:7000},{productId:'p',quantity:5,saleUnit:'piece',piecesPerPack:10,stockQuantity:.5,lineTotal:3500}]});
 const second=sale('known','2026-12-02',10000,{items:[{productId:'historic',quantity:1,saleUnit:'pack',lineTotal:10500,costSnapshot:{lineCost:6000,source:'product_master_at_sale'}}]});
 const e=reconcileEvidence(event,'2026-12-02',[first,second],[],[],p);
 assert.equal(e.days[0].savedCostPaise,null);assert.equal(e.days[0].planningCostPaise,525000);assert.equal(e.days[0].masterFallbackBills,1);assert.equal(e.days[0].masterFallbackLines,2);
 assert.equal(e.days[1].savedCostPaise,600000);assert.equal(e.days[1].planningCostPaise,600000);assert.equal(e.days[1].masterFallbackBills,0);
 const r=buildForecast(event,plan,e,true);assert.equal(r.margin.percent,43.75);assert.equal(r.margin.matchedBills,2);assert.equal(r.margin.masterFallbackBills,1);
 assert.equal(r.rows[0].savedCostProfit,null);assert.equal(r.rows[0].planningProfit,-25000);assert.equal(r.savedCostEstimatedProfit,null);assert.equal(r.estimatedProfit,-125000);assert.ok(r.nextRecoveryTarget>0);
});
test('Master estimate rejects missing cost/identity, invalid or ambiguous unit factors, GST, line total, credit and adjusted stock evidence',()=>{
 const p=new Map([['p',{purchaseCost:1500,piecesPerPack:10}],['zero',{purchaseCost:0,piecesPerPack:0}]]);
 const base={productId:'p',quantity:1,saleUnit:'pack',stockQuantity:1,lineTotal:10500};
 for(const item of [{...base,productId:'unknown'},{...base,productId:'zero'},{...base,stockQuantity:.5},{...base,saleUnit:'piece',piecesPerPack:0},{...base,saleUnit:undefined,stockQuantity:undefined},{...base,quantity:-1},{...base,lineTotal:9000}]){
  const e=reconcileEvidence(event,'2026-12-01',[sale('bad','2026-12-01',10000,{items:[item]})],[],[],p);assert.equal(e.days[0].planningCostPaise,null,JSON.stringify(item));assert.equal(e.days[0].savedCostPaise,null);
 }
 for(const patch of [{gstSnapshot:null},{creditNoteAmount:100},{adjustedStock:true}]){
  const e=reconcileEvidence(event,'2026-12-01',[sale('bad','2026-12-01',10000,{items:[base],...patch})],[],[],p);assert.equal(e.days[0].planningCostPaise,null);
 }
});

test('pending stock uses precise Product Master estimate even when saved cost existed; never marks recorded cost known',()=>{
 const p=new Map([['p',{purchaseCost:240,piecesPerPack:1}]]);
 const line={productId:'p',quantity:1,saleUnit:'pack',stockQuantity:1,lineTotal:300,costSnapshot:{lineCost:200,source:'product_master_at_sale'}};
 const invoice=sale('pain','2026-12-01',0,{total:300,gstSnapshot:{calculation:'inclusive',grossValue:300,taxableValue:285.71,totalTax:14.29,cgst:7.14,sgst:7.15,igst:0},items:[line],stockFulfilmentStatus:'shortage_pending'});
 for(const s of [invoice,{...invoice,data:{...invoice.data,stockFulfilmentStatus:undefined,items:[{...line,stockFulfilment:{status:'shortage_pending'}}]}}]){
  const e=reconcileEvidence(event,'2026-12-01',[s],[],[],p),d=e.days[0];
  assert.equal(d.savedCostPaise,null);assert.equal(d.planningCostPaise,24000);assert.equal(d.masterFallbackBills,1);assert.equal(d.pairedPlanning.bills,1);assert.equal(d.pairedPlanning.netPaise,28571);assert.equal(d.pairedPlanning.costPaise,24000);
  assert.equal(buildForecast(event,plan,e,true).rows[0].planningProfit,28571-24000-500000);
 }
 const bad=reconcileEvidence(event,'2026-12-01',[invoice],[],[],new Map());assert.equal(bad.days[0].planningCostPaise,null);assert.equal(bad.days[0].pairedPlanning.bills,0);
});
test('one malformed invoice no longer discards valid pairs for the entire day; day and recovery remain unknown',()=>{
 const good=sale('good','2026-12-01',10000),bad=sale('bad','2026-12-01',10000,{gstSnapshot:null});
 for(const invoices of [[good,bad],[bad,good]]){
  const e=run(invoices),r=buildForecast(event,plan,e,true);
  assert.equal(e.days[0].netSalesPaise,null);assert.equal(e.days[0].planningCostPaise,null);
  assert.equal(r.margin.source,'observed-partial');assert.equal(r.margin.matchedBills,1);assert.equal(r.margin.knownBills,2);assert.equal(r.margin.percent,40);assert.equal(r.margin.unmatchedDays,1);assert.equal(r.margin.matchedDays,1);
  assert.equal(r.estimatedProfit,null);assert.equal(r.nextRecoveryTarget,null);
 }
});
test('duplicate billed line total, adjusted stock or credit cannot enter partial pair',()=>{
 const line={lineTotal:10500,costSnapshot:{lineCost:6000,source:'product_master_at_sale'}};
 const bad=[sale('duplicate','2026-12-01',10000,{items:[line,line]}),sale('adjusted','2026-12-01',10000,{adjustedStock:true,items:[line]}),sale('credit','2026-12-01',10000,{creditNoteAmount:100,items:[line]})];
 for(const b of bad){const e=run([b]);assert.equal(e.days[0].pairedPlanning.bills,0);assert.equal(e.days[0].planningCostPaise,null);}
});
