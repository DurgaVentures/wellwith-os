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

const asModule=s=>'data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(s)).toString('base64');
const pnlModule=code('../src/modules/exhibition/exhibitionPnl.ts').replace("'../../../functions/src/exhibition/exhibitionPredictorMath'","'"+asModule(code('../functions/src/exhibition/exhibitionPredictorMath.ts'))+"'").replace("'../../../functions/src/expenses/counterExpenseDuplicateVoid'","'"+asModule(source)+"'");
const {exhibitionPnl}=await import(asModule(pnlModule));
const event={id:'a',startDate:'2026-12-16',endDate:'2026-12-20'};
const raw=(id,data)=>({id,data});
const inv=raw('1',{exhibitionId:'a',channel:'exhibition',status:'completed',saleDate:'2026-12-16',invoiceNo:'EX-1',total:105,gstSnapshot:{totalTax:5,taxableValue:100,grossValue:105,calculation:'inclusive',cgst:2.5,sgst:2.5,igst:0},items:[{productId:'p',stockQuantity:2,lineTotal:105,costSnapshot:{source:'product_master_at_sale',lineCost:15}}]});
const exp=raw('x',{businessUnit:'exhibition',exhibitionId:'a',expenseDate:'2026-12-13',totalAmount:12,reviewStatus:'approved',expenseNature:'operating'});
const mv=raw('m',{sourceId:'1',sourceType:'pos_sale',type:'sales_out',channel:'exhibition',exhibitionId:'a',referenceNo:'EX-1',movementDate:'2026-12-16',batchId:'lot',batchNo:'1',quantity:2,productId:'p'});
const lot=raw('lot',{productId:'p',warehouseId:'exhibition',exhibitionId:'a',batchNo:'1',unitCost:20});
const fixture=()=>({sales:[inv],credits:[],expenses:[exp],movements:[mv],batches:[lot],rangeSales:[inv],rangeExpenses:[]});
const calc=(s=fixture())=>exhibitionPnl(event,'2027-01-02',s,new Set(['a','b']));
test('full old event: GST excluded, actual lot cost not saved master, pre-event expense included, daily and net',()=>{
 const r=calc();assert.equal(r.bills,1);assert.equal(r.revenue,10000);assert.equal(r.cogs,4000);assert.equal(r.grossProfit,6000);assert.equal(r.expenses,1200);assert.equal(r.netProfit,4800);assert.equal(r.margin,48);assert.equal(r.days[0].outside,true);assert.equal(r.days[0].netProfit,-1200);assert.equal(r.days[1].netProfit,6000);
});
test('missing allocation, exact event mismatch, wrong quantity and price master never extrapolated',()=>{
 for(const patch of [{movements:[]},{batches:[]},{batches:[raw('lot',{...lot.data,exhibitionId:'b'})]},{movements:[raw('m',{...mv.data,quantity:1})]}]){const r=calc({...fixture(),...patch});assert.equal(r.revenue,10000);assert.equal(r.cogs,null);assert.equal(r.netProfit,null);}
});
test('legacy unassigned is not guessed, verified subset withheld for whole-event profit',()=>{
 const legacy=raw('2',{...inv.data,invoiceNo:'EX-2',exhibitionId:''});const r=calc({...fixture(),rangeSales:[inv,legacy]});assert.equal(r.unknownSales,1);assert.equal(r.revenue,10000);assert.equal(r.netProfit,null);
});
test('changed or duplicate evidence withholds summaries; returns reduce revenue but unknown reversal leaves COGS unavailable',()=>{
 const changed=calc({...fixture(),rangeSales:[raw('1',{...inv.data,total:110})]});assert.equal(changed.valid,false);assert.equal(changed.revenue,null);
 const bill=raw('1',{...inv.data,creditNoteAmount:21});const note=raw('n',{saleId:'1',invoiceNo:'EX-1',creditNoteNo:'CN-1',returnDate:'2026-12-28',totalAmount:21,taxAmount:1,taxableAmount:20});
 const r=calc({...fixture(),sales:[bill],rangeSales:[bill],credits:[note]});assert.equal(r.revenue,8000);assert.equal(r.credits,2100);assert.equal(r.netProfit,null);assert.equal(r.postEventCredits,1);
});
test('expenses paid/unpaid and unreviewed count, capital excluded, rejected remains held',()=>{
 const p=raw('y',{...exp.data,expenseDate:'2026-12-17',totalAmount:10,reviewStatus:'pending_review',status:'unpaid',paymentStatus:'unpaid'}),c=raw('c',{...exp.data,expenseDate:'2026-12-19',expenseNature:'capital',totalAmount:100});
 let r=calc({...fixture(),expenses:[exp,p,c],rangeExpenses:[p,c]});assert.equal(r.expenses,2200);assert.equal(r.netProfit,3800);assert.equal(r.pendingExpenses,1);assert.equal(r.capitalExpenses,1);
 const rejected=raw('y',{...p.data,reviewStatus:'rejected'});r=calc({...fixture(),expenses:[exp,rejected,c],rangeExpenses:[rejected,c]});assert.equal(r.rejectedExpenses,1);assert.equal(r.netProfit,null);
});

test('known historical date cohort preserves in-date evidence and independent pending expenses when exact linked historical invoice is outside event dates',()=>{
 const late=raw('historical-source',{...inv.data,invoiceNo:'EX-FIXTURE-OUTSIDE',saleDate:'2026-12-13',total:60});
 const pending=raw('proof-pending',{...exp.data,totalAmount:25,reviewStatus:'pending_review'});
 const r=calc({...fixture(),sales:[inv,late],expenses:[pending]});
 assert.equal(r.valid,true);assert.equal(r.bills,1);assert.equal(r.gross,10500);assert.equal(r.revenue,10000);assert.equal(r.cogs,4000);
 assert.equal(r.expenseComplete,true);assert.equal(r.expenses,2500);assert.equal(r.pendingExpenseTotal,2500);assert.equal(r.pendingExpenses,1);assert.equal(r.netProfit,null);
 assert.deepEqual(r.exceptionRows,[{id:'historical-source',invoiceNo:'EX-FIXTURE-OUTSIDE',date:'2026-12-13',gross:6000,reason:'Sale date is outside the exhibition dates'}]);
 assert.equal(r.exceptionGross,6000);assert.equal(r.days[1].netProfit,null);
});
test('invoice snapshot disagreement does not erase verified expense subtotal and expense errors do not erase invoice totals',()=>{
 let r=calc({...fixture(),rangeSales:[raw('1',{...inv.data,total:110})]});assert.equal(r.gross,null);assert.equal(r.expenses,1200);assert.equal(r.expenseComplete,true);
 const bad=raw('bad',{...exp.data,totalAmount:'unknown'});r=calc({...fixture(),expenses:[bad]});assert.equal(r.gross,10500);assert.equal(r.expenses,null);assert.equal(r.expenseComplete,false);assert.equal(r.netProfit,null);
});
test('selected event date cohort excludes same-event out-of-date invoice; expenses keep original pre-event date',()=>{
 const e={id:'a',eventName:'Old event',status:'closed',startDate:'2026-12-16',endDate:'2026-12-20'};
 const closed='2027-01-02',sales=[{id:'ok',channel:'exhibition',status:'completed',saleDate:'2026-12-16',exhibitionId:'a',total:300},{id:'outside',channel:'exhibition',status:'completed',saleDate:'2026-12-13',exhibitionId:'a',total:60}];
 const expenses=[{id:'old',businessUnit:'exhibition',exhibitionId:'a',expenseDate:'2026-12-12',totalAmount:25}];
 const r=exhibitionManagerSummary([e],sales,expenses,[],closed,e.startDate,e.endDate,{sales:true,expenses:true,stocks:true},'a').rows[0];
 assert.equal(r.periodBills,1);assert.equal(r.periodSales,300);assert.equal(r.recordedExpenses,25);assert.equal(r.todayBills,0);
});

const masterModule=code('../src/modules/exhibition/historicalMasterEstimate.ts').replace("'../../../functions/src/exhibition/exhibitionPredictorMath'","'"+asModule(code('../functions/src/exhibition/exhibitionPredictorMath.ts'))+"'");
const {historicalMasterEligible,estimateHistoricalMaster,masterRequests}=await import(asModule(masterModule));
const masterProduct=raw('p',{sku:'SKU-P',unit:'pcs',retailPrice:100,purchaseCost:40,piecesPerPack:0});
const masterSale=raw('1',{...inv.data,items:[{productId:'p',sku:'SKU-P',quantity:2,stockQuantity:2,saleUnit:'pack',unit:'pcs',lineTotal:105}]});
const masterActual=(s=masterSale,overrides={})=>calc({...fixture(),sales:[s],rangeSales:[s],movements:[],batches:[],...overrides});
test('historical master estimate uses explicit current retail minus cost, not historical invoice price, and subtracts recorded expenses',()=>{
 const a=masterActual(),m=estimateHistoricalMaster(event,'2027-01-02',[masterSale],a,[masterProduct],[],[],[]);
 assert.equal(a.cogs,null);assert.equal(m.coveredBills,1);assert.equal(m.coveredMasterSellingPaise,20000);assert.equal(m.coveredMasterCostPaise,8000);assert.equal(m.coveredSpreadPaise,12000);assert.equal(m.recordedExpensesPaise,1200);assert.equal(m.inDateEstimatePaise,10800);assert.equal(m.complete,true);assert.equal(m.productRows.length,1);assert.equal(m.productRows[0].packs,2);assert.equal(m.productRows[0].spreadPaise,12000);
 assert.equal(historicalMasterEligible({id:'karavali',startDate:'2026-12-19',endDate:'2027-01-01'},'2027-01-02'),false);
 assert.equal(historicalMasterEligible({id:'live',startDate:'2026-12-01',endDate:'2027-01-03'},'2027-01-02'),false);
});
test('explicit loose piece conversion and free product cost; never infer changed packs or selling value for freebies',()=>{
 const p=raw('loose',{sku:'LOOSE',unit:'pack',retailPrice:120,purchaseCost:60,piecesPerPack:30,piecePrice:5});
 const sale=raw('1',{...inv.data,items:[{productId:'loose',sku:'LOOSE',quantity:3,stockQuantity:.1,saleUnit:'piece',piecesPerPack:30,unit:'piece',lineTotal:105},{productId:'p',sku:'SKU-P',quantity:1,stockQuantity:1,saleUnit:'pack',unit:'pcs',lineTotal:0,isFree:true,lineType:'free_item'}]});
 const a=masterActual(sale);let m=estimateHistoricalMaster(event,'2027-01-02',[sale],a,[p,masterProduct],[],[],[]);
 assert.equal(m.coveredMasterSellingPaise,1500);assert.equal(m.coveredMasterCostPaise,4600);assert.equal(m.coveredSpreadPaise,-3100);assert.equal(m.freeLines,1);assert.equal(m.inDateEstimatePaise,-4300);assert.equal(m.productRows.find(r=>r.id==='loose').pieces,3);assert.equal(m.productRows.find(r=>r.id==='p').freeLines,1);
 m=estimateHistoricalMaster(event,'2027-01-02',[sale],a,[raw('loose',{...p.data,piecesPerPack:60}),masterProduct],[],[],[]);assert.equal(m.inDateEstimatePaise,null);assert.equal(m.heldBills,1);
});
test('unique exact SKU fallback only; missing, reused, or conflicting master identity never yields a full estimate',()=>{
 const sale=raw('1',{...masterSale.data,items:[{...masterSale.data.items[0],productId:undefined,sku:'SKU-P'}]});
 const a=masterActual(sale);assert.deepEqual(masterRequests([sale]),{ids:[],skus:['SKU-P']});
 let m=estimateHistoricalMaster(event,'2027-01-02',[sale],a,[masterProduct],[],[],[]);assert.equal(m.inDateEstimatePaise,10800);
 for(const products of [[],[masterProduct,raw('duplicate',{...masterProduct.data})],[raw('p',{...masterProduct.data,purchaseCost:0})]]){m=estimateHistoricalMaster(event,'2027-01-02',[sale],a,products,[],[],[]);assert.equal(m.inDateEstimatePaise,null);assert.equal(m.heldBills,1);}
});
test('returns, refunded amounts, incomplete quantity held; known out-of-date invoice does not contaminate in-date illustrative estimate',()=>{
 const late=raw('outside',{...masterSale.data,invoiceNo:'EX-FIXTURE-OUTSIDE',saleDate:'2026-12-13'});
 const a=masterActual(masterSale,{sales:[masterSale,late]});assert.equal(a.netProfit,null);assert.equal(a.exceptionRows.length,1);
 let m=estimateHistoricalMaster(event,'2027-01-02',[masterSale,late],a,[masterProduct],[],[],[]);assert.equal(m.inDateEstimatePaise,10800);assert.equal(m.eligibleBills,1);
 for(const [credits,returns,progress] of [[[raw('credit',{saleId:'1'})],[],[]],[[],[raw('return',{saleId:'1'})],[]],[[],[],[raw('progress',{saleId:'1'})]]]){m=estimateHistoricalMaster(event,'2027-01-02',[masterSale],masterActual(),[masterProduct],credits,returns,progress);assert.equal(m.inDateEstimatePaise,null);assert.equal(m.heldBills,1);}
 const incomplete=raw('1',{...masterSale.data,items:[{...masterSale.data.items[0],stockQuantity:1}]});
 m=estimateHistoricalMaster(event,'2027-01-02',[incomplete],masterActual(incomplete),[masterProduct],[],[],[]);assert.equal(m.inDateEstimatePaise,null);
});

test('identity diagnostics group every unmatched historical product and never use candidate suggestions in estimate',()=>{
 const p=raw('p',{...masterProduct.data,name:'Current variant',sku:'NEW-SKU'});
 const s=raw('1',{...masterSale.data,items:[{...masterSale.data.items[0],sku:'OLD-SKU',productName:'Historical variant',quantity:1,lineTotal:50},{...masterSale.data.items[0],sku:'OLD-SKU',productName:'Historical variant',quantity:2,lineTotal:30},{...masterSale.data.items[0],productId:'missing',sku:'NEW-SKU',productName:'Current variant',quantity:3,lineTotal:25}]});
 const a=masterActual(s),m=estimateHistoricalMaster(event,'2027-01-02',[s],a,[p],[],[],[]);
 assert.equal(m.inDateEstimatePaise,null);assert.equal(m.heldBills,1);assert.equal(m.coveredBills,0);assert.equal(m.identityReviews.length,2);
 const old=m.identityReviews.find(r=>r.sku==='OLD-SKU');assert.equal(old.bills,1);assert.equal(old.quantity,3);assert.equal(old.candidate.id,'p');assert.match(old.candidate.kind,/Same saved product ID/);assert.equal(old.name,'Historical variant');
 const missing=m.identityReviews.find(r=>r.productId==='missing');assert.equal(missing.quantity,3);assert.match(missing.candidate.kind,/Normalized SKU/);
 const duplicate=estimateHistoricalMaster(event,'2027-01-02',[s],a,[p,raw('q',{...p.data})],[],[],[]);
 assert.equal(duplicate.identityReviews.find(r=>r.productId==='missing').candidate,null);assert.equal(duplicate.identityReviews.find(r=>r.productId==='missing').candidateAmbiguous,true);
});

test('verified old aliases match same exact product ID and unit/pack evidence only, immutable and older-only',()=>{
 const gummyId='YazyWiFCli382aU073YG',powderId='GuaXILDu4T1NOFgwLQE9';
 const gummy=raw(gummyId,{sku:'Gummies 60',name:'SEA BUCKTHORN GUMMIES WITH NATURAL SUGAR (FOS) 60 GUMMIES',unit:'pcs',piecesPerPack:60,retailPrice:1199,purchaseCost:634,piecePrice:25});
 const powder=raw(powderId,{sku:'powder',name:'Sea Buckthorn Dry Berry Powder 100gm',unit:'pcs',retailPrice:399,purchaseCost:221});
 const items=[{productId:gummyId,sku:'Gummies',productName:'Gummies 60',quantity:3,stockQuantity:.05,saleUnit:'piece',piecesPerPack:60,unit:'piece',lineTotal:30},
 {productId:gummyId,sku:'Gummies',productName:'SEA BUCKTHORN GUMMIES WITH NATURAL SUGAR (FOS)',quantity:1,stockQuantity:1,saleUnit:'pack',unit:'pcs',lineTotal:50},
 {productId:powderId,sku:'Dry BerrY Powder',productName:'Dry Berry Powder 100gms',quantity:1,stockQuantity:1,saleUnit:'pack',unit:'pcs',lineTotal:25}];
 const s=raw('1',{...masterSale.data,items}),a=masterActual(s);
 let m=estimateHistoricalMaster(event,'2027-01-02',[s],a,[gummy,powder],[],[],[]);
 assert.equal(m.coveredBills,1);assert.equal(m.verifiedAliasLines,3);assert.equal(m.identityReviews.length,0);assert.equal(m.inDateEstimatePaise,77430);
 for(const bad of [{piecesPerPack:30},{unit:'pcs'},{sku:'gummies'},{productName:'Other gummies'},{productId:'new-id'},{stockQuantity:.1}]){
  const s2=raw('1',{...s.data,items:[{...items[0],...bad},...items.slice(1)]});m=estimateHistoricalMaster(event,'2027-01-02',[s2],masterActual(s2),[gummy,powder],[],[],[]);assert.equal(m.inDateEstimatePaise,null,JSON.stringify(bad));
 }
 for(const products of [[raw(gummyId,{...gummy.data,piecesPerPack:30}),powder],[gummy,powder,raw('other',{...gummy.data,sku:'Gummies'})],[gummy,powder,raw('other',{...gummy.data})]]){
  m=estimateHistoricalMaster(event,'2027-01-02',[s],a,products,[],[],[]);assert.equal(m.inDateEstimatePaise,null);
 }
 const later={...event,startDate:'2026-12-19',endDate:'2026-12-20'};
 m=estimateHistoricalMaster(later,'2027-01-02',[s],a,[gummy,powder],[],[],[]);assert.equal(m.inDateEstimatePaise,null);assert.equal(m.verifiedAliasLines,0);assert.equal(m.coveredBills,0);
});
