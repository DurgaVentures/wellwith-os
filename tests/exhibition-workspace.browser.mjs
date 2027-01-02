import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const mock=`
const role=()=>new URLSearchParams(location.search).get('role')||'owner';
const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const date=(offset)=>new Date(Date.now()+offset*86400000).toISOString().slice(0,10);
const row=(id,v)=>({id,data:()=>v,exists:()=>true});
const event={eventName:'Synthetic Exhibition',venue:'Fixture venue',city:'Fixture city',state:'Karnataka',pincode:'575001',startDate:date(new URLSearchParams(location.search).has('longPredictor')?-8:-1),endDate:date(new URLSearchParams(location.search).has('longPredictor')?35:1),status:'active',updatedAt:{seconds:1,nanoseconds:0}};
const upcoming={...event,eventName:'Future exhibition',startDate:date(5),endDate:date(7),status:'planned'};
const config={legalName:'Synthetic entity',registrationType:'regular',gstin:'29ABCDE1234F1Z5',address:'Fixture',stateCode:'29',stateName:'Karnataka',storeInvoicePrefix:'INV-',b2bInvoicePrefix:'B2B-',onlineInvoicePrefix:'ONL-',exhibitionInvoicePrefix:'EX-',activeExhibition:{enabled:true,name:'Legacy fixture',venue:'Legacy venue',city:'Fixture city',state:'Karnataka',pincode:new URLSearchParams(location.search).has('invalidLegacy')?'':'575001',startDate:date(-2),endDate:date(1)},invoiceFooter:'Thanks',printerBaudRate:9600,printerPaperWidthMm:58,printerPortLabel:'COM4',paymentMethods:['Cash','UPI'],defaultPaymentMode:'Cash',timeZone:'Asia/Kolkata',financialYearStart:'04-01'};
export const doc=(...a)=>({kind:a[1],id:a[2],doc:true});
export const collection=(db,kind)=>({kind});
export const query=(ref,...clauses)=>({...ref,clauses});
export const where=(...a)=>a,orderBy=(...a)=>a,limit=(...a)=>a;
export const getDoc=async ref=>row(ref.id,ref.kind==='users'?{status:'active',role:role()}:ref.kind==='businessSettings'?config:ref.kind==='products'?new URLSearchParams(location.search).has('aliasHistory')&&ref.id==='GuaXILDu4T1NOFgwLQE9'?{sku:'powder',name:'Sea Buckthorn Dry Berry Powder 100gm',unit:'pcs',retailPrice:399,purchaseCost:221,piecesPerPack:0}:{sku:'SKU-01',name:'Synthetic bottle',unit:'pcs',retailPrice:150,purchaseCost:80,piecesPerPack:0}:ref.kind==='inventoryBatches'?{productId:'p',warehouseId:'exhibition',exhibitionId:ref.id==='lot-a'?'e':'closed',batchNo:ref.id,unitCost:100}:{});
export const getDocFromServer=getDoc;
const scenario=()=>new URLSearchParams(location.search).get('pos');
const activation=()=>new URLSearchParams(location.search).has('activation');
const activationEvents=()=>[row('canonical',{...event,...(new URLSearchParams(location.search).has('indiaBoundary')?{startDate:today,endDate:today}:{}),eventName:'Current planned',status:window.__activated?'active':'planned'}),row('unversioned',{...event,eventName:'Current unversioned',status:'planned',updatedAt:undefined}),row('completed',{...event,eventName:'Current completed',status:'closed',stockReconciliation:{status:'completed'}}),row('malformed',{...event,eventName:'Current malformed',venue:'',status:'planned'}),row('future',upcoming)];
const managedLegacy={...event,eventName:'  LEGACY FIXTURE  ',startDate:date(-2),endDate:date(1),status:'closed'};
export const getDocs=async ref=>({docs:ref.kind==='expenseCategories'?[row('cat',{businessUnit:'exhibition',category:'Travel',subcategories:[]})]:ref.kind==='products'?[row('p',{name:'Synthetic bottle',sku:'SKU-01',category:'Fixture',unit:'pcs',mrp:199.95,retailPrice:150,purchaseCost:80,status:'active'})]:ref.kind==='exhibitionEvents'?(activation()?activationEvents():scenario()==='closed'?[row('imported',managedLegacy),row('future',upcoming)]:scenario()==='unmatched'?[row('unrelated',{...managedLegacy,endDate:date(2)})]:[row('e',{...event,...(window.__assignedStaff?{staffUids:window.__assignedStaff,stockScopeVersion:1}: {})}),row('future',upcoming),...(new URLSearchParams(location.search).has('managerOverview')?[row('closed',{...event,eventName:new URLSearchParams(location.search).has('masterHistory')?'Older historical event':new URLSearchParams(location.search).has('pnlException')?'Closed historical':'Closed today',status:'closed',stockScopeVersion:1,startDate:new URLSearchParams(location.search).has('masterHistory')?'2026-12-16':new URLSearchParams(location.search).has('pnlException')?date(-5):today,endDate:new URLSearchParams(location.search).has('masterHistory')?'2026-12-20':new URLSearchParams(location.search).has('pnlException')?date(-2):today,staffUids:[]})]:[]),...(new URLSearchParams(location.search).has('longPredictor')?[row('duplicate',{...event,startDate:date(-60),endDate:date(-55),status:'closed'})]:[])]):[]});
export const onSnapshot=(ref,cb)=>{Promise.resolve(ref.doc?getDoc(ref):getDocs(ref)).then(cb);return ()=>{};};
const managerOverview=()=>new URLSearchParams(location.search).has('managerOverview');
export const getDocsFromServer=async ref=>{
 const live=(await getDocs(ref)).docs;
 const oldMaster=new URLSearchParams(location.search).has('masterHistory'),historical=oldMaster||new URLSearchParams(location.search).has('pnlException');
 const sale=(id,exhibitionId,total,invoiceNo,channel='exhibition',when=today)=>row(id,{exhibitionId,total,invoiceNo,channel,status:'completed',saleDate:when,paidAmount:total,paymentStatus:'paid',gstSnapshot:{totalTax:0,taxableValue:total,grossValue:total,calculation:'inclusive',cgst:0,sgst:0,igst:0},items:[{productId:new URLSearchParams(location.search).has('aliasHistory')&&id==='b'?'GuaXILDu4T1NOFgwLQE9':'p',sku:new URLSearchParams(location.search).has('aliasHistory')&&id==='b'?'Dry BerrY Powder':new URLSearchParams(location.search).has('identityReview')&&id==='b'?'OLD-SKU':'SKU-01',productName:new URLSearchParams(location.search).has('aliasHistory')&&id==='b'?'Dry Berry Powder 100gms':'Synthetic historical bottle',quantity:1,stockQuantity:1,saleUnit:'pack',unit:'pcs',lineTotal:total,costSnapshot:{source:'product_master_at_sale',lineCost:5}}]});
 const stock=(id,exhibitionId,remainingQty)=>row(id,{exhibitionId,remainingQty,warehouseId:'exhibition',warehouseType:'exhibition',status:'active',productName:'Synthetic bottle',batchNo:id});
 let docs=managerOverview()?ref.kind==='sales'?[sale('a','e',700,'EX-1'),sale('b','closed',300,'EX-2','exhibition',oldMaster?'2026-12-16':historical?date(-4):today),...(historical?[sale('b-exception','closed',60,'EX-FIXTURE-OUTSIDE','exhibition',oldMaster?'2026-12-13':date(-7))]:[]),...(new URLSearchParams(location.search).has('pnlExact')?[]:[sale('unlinked','',90,'EX-3')]),sale('store','e',999,'INV-1','store')]:ref.kind==='expenses'?[row('expense',{businessUnit:'exhibition',exhibitionId:'e',expenseDate:today,totalAmount:50,description:'Synthetic expense',reviewStatus:'approved'}),...(historical?[row('old-expense',{businessUnit:'exhibition',exhibitionId:'closed',expenseDate:oldMaster?'2026-12-15':date(-6),totalAmount:25,description:'Historic fuel',reviewStatus:'pending_review'})]:[]),...(window.__newExpense?[row('new-expense',window.__newExpense)]:[])]:ref.kind==='inventoryMovements'?(oldMaster?[]:[row('ma',{sourceId:'a',sourceType:'pos_sale',type:'sales_out',channel:'exhibition',exhibitionId:'e',productId:'p',batchId:'lot-a',batchNo:'lot-a',referenceNo:'EX-1',movementDate:today,quantity:1}),row('mb',{sourceId:'b',sourceType:'pos_sale',type:'sales_out',channel:'exhibition',exhibitionId:'closed',productId:'p',batchId:'lot-b',batchNo:'lot-b',referenceNo:'EX-2',movementDate:historical?date(-4):today,quantity:1})]):ref.kind==='inventoryBatches'?[stock('lot-a','e',8),stock('lot-b','closed',2)]:live:live;
 for(const clause of ref.clauses||[]){if(!Array.isArray(clause)||clause.length!==3)continue;const [key,op,val]=clause;docs=docs.filter(d=>{const x=d.data()[key];return op==='=='?x===val:op==='in'?val.includes(x):op==='>='?x>=val:op==='<='?x<=val:true;});}
 return {docs,size:docs.length};
};
export const getCountFromServer=async()=>({data:()=>({count:0})});
const denied=()=>{throw Error('Unexpected mutation in exhibition fixture');};
export const addDoc=denied,runTransaction=denied,serverTimestamp=()=>{if(!activation())return denied();return 'synthetic-server-stamp';},writeBatch=denied,updateDoc=async(ref,patch)=>{if(!activation()||!['unversioned','completed','malformed'].includes(ref.id)||ref.kind!=='exhibitionEvents')return denied();window.__legacyActivation=[...(window.__legacyActivation||[]),{id:ref.id,patch}];},setDoc=denied,deleteDoc=denied;export const Timestamp={now:denied,fromDate:denied};
`;
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5183,strictPort:true},plugins:[{name:'exhibition-workspace-fixture',enforce:'pre',resolveId(id){if(id==='virtual:expo-firestore')return '\0expo-firestore';if(id==='virtual:expo-functions')return '\0expo-functions';},load(id){if(id==='\0expo-firestore')return mock;if(id==='\0expo-functions')return `export const connectFunctionsEmulator=()=>{};
export const httpsCallable=(_f,name)=>async data=>{
 if(name==='manageExhibitionStaff'&&new URLSearchParams(location.search).has('scopedGate')){
  if(data.action==='executionStatus')return{data:{executionVersion:1,state:window.__executionActivated?'ready':'off',version:window.__executionActivated?'2:0':null,canActivate:!window.__executionActivated}};
  if(data.action==='activateExecution'){window.__executionActivation=data;window.__executionActivated=true;return{data:{executionVersion:1,state:'ready',version:'2:0',canActivate:false}};}
  window.__assignmentRequest=data;window.__assignedStaff=data.staffUids;return{data:{id:data.eventId,staffUids:data.staffUids,replayed:false}};
 }
 if(name==='createExhibitionEvent'&&new URLSearchParams(location.search).has('scopedGate')){window.__scopedCreate=data;return{data:{id:'new-scoped-event',created:true,replayed:false}};}
 if(name==='activateCurrentExhibition'){
  window.__currentActivation=[...(window.__currentActivation||[]),data];
  if(window.__currentActivation.length===1)throw Object.assign(Error('Lost response'),{code:'functions/unavailable'});
  window.__activated=true;return {data:{id:data.eventId,replayed:true}};
 }
 if(name==='enableUpcomingExhibition'){window.__futureActivation=data;return {data:{id:data.eventId,replayed:false}};}
 if(name==='saveBusinessInvoiceSettings'){window.__settingsSave=data;return {data:{saved:true}};}
 if(name==='saveExpenseEntry'&&new URLSearchParams(location.search).has('pnlExact')){
  window.__pnlExpenseRequests=[...(window.__pnlExpenseRequests||[]),data];
  if(window.__pnlExpenseRequests.length===1)throw Object.assign(Error('Lost response'),{code:'functions/unavailable'});
  const f=data.form;window.__newExpense={businessUnit:f.unit,exhibitionId:f.exhibitionId,expenseDate:f.date,totalAmount:f.amount,description:f.description,category:'Travel',reviewStatus:'pending_review'};
  return {data:{id:'new-expense',expenseNo:'EXP-FIXTURE',replayed:true}};
 }
 if(name!=='manageExhibitionPredictor')throw Error('Unexpected callable in fixture');
 const key='fixture-expo-plan-'+data.eventId,date=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10),event={id:data.eventId,eventName:data.eventId==='e'?'Synthetic Exhibition':'Future exhibition',startDate:date(data.eventId==='e'?(new URLSearchParams(location.search).has('longPredictor')?-8:-1):5),endDate:date(data.eventId==='e'?(new URLSearchParams(location.search).has('longPredictor')?35:1):7),status:data.eventId==='e'?'active':'planned'};
 const record=JSON.parse(localStorage.getItem(key)||'null');
 if(data.action==='load'){
  window.__predictorLoads=(window.__predictorLoads||0)+1;
  const days=[];for(let ms=Date.parse(event.startDate);ms<=Date.parse(event.endDate)&&ms<=Date.parse(data.asOf);ms+=86400000){days.push({date:new Date(ms).toISOString().slice(0,10),billCount:1,grossPaise:1050000,gstPaise:50000,creditGrossPaise:0,creditTaxPaise:0,netSalesPaise:1000000,savedCostPaise:(window.__predictorPartial&&days.length===1||window.__predictorPartialFirst&&days.length===0||window.__predictorMasterFallback&&days.length===1)?null:window.__predictorCostOverride??600000,...(window.__predictorMasterFallback&&days.length===1?{planningCostPaise:500000,masterFallbackBills:1,masterFallbackLines:1}:{}),issues:(window.__predictorPartial&&days.length===1||window.__predictorPartialFirst&&days.length===0)?['Missing cost']:[]});}
  return {data:{event,saved:record?.saved??null,evidence:{complete:true,reason:'',asOf:data.asOf,days,linkedExpensesPaise:100000,excludedRows:0,notesThroughAsOf:0,postEventNotes:0},planPeriodMatches:true}};
 }
 window.__predictorRequests=[...(window.__predictorRequests||[]),data];
 if(record?.requestId===data.requestId)return {data:{saved:true,...record.saved}};
 if((record?.saved.version??0)!==data.expectedVersion)throw Object.assign(Error('Conflict'),{code:'functions/aborted'});
 const saved={version:data.expectedVersion+1,plan:data.plan,eventStartDate:data.eventStartDate,eventEndDate:data.eventEndDate};
 localStorage.setItem(key,JSON.stringify({requestId:data.requestId,saved}));
 if(!record)throw Object.assign(Error('Lost response'),{code:'functions/unavailable'});
 if(window.__predictorTamper){sessionStorage.setItem('wellwith.exhibition.predictor.pending.v1.fixture.'+data.eventId,'changed marker');window.__predictorTamper=false;}
 return {data:{saved:true,...saved}};
};`;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Workspace from './modules/exhibition/ExhibitionWorkspace.svelte';import LegacyDesk from './modules/customers/ExhibitionDesk.svelte';import Settings from './modules/administration/Settings.svelte';import PosHome from './modules/pos/PosHome.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './modules/administration/Settings.css';const q=new URLSearchParams(location.search),role=q.get('role')||'owner';const target=document.createElement('main');target.className='page-content';document.getElementById('app').append(target);window.addEventListener('wellwith:navigate-module',e=>window.__nav=e.detail.key);mount(q.has('pos')?PosHome:q.has('settings')?Settings:q.has('legacyVisitors')?LegacyDesk:Workspace,{target,props:q.has('settings')||q.has('pos')?{}:q.has('legacyVisitors')?{embedded:true,view:'visitors'}:{role,initialModule:q.get('route')||'exhibition'}});`;
 if(id.endsWith('/services/firebase/client.ts'))return "export const auth={currentUser:{uid:'fixture'}},app={},db={},functions={};";
 if(id.endsWith('/services/firebase/componentAuth.ts'))return "export function observeComponentAuth(auth,callback){callback(auth.currentUser);return ()=>{};}";
 if(id.includes('/src/modules/'))return source.replaceAll("'firebase/firestore'","'virtual:expo-firestore'").replaceAll("'firebase/functions'","'virtual:expo-functions'");
}},svelte()]});
const app=readFileSync(new URL('../src/app/AppShell.svelte',import.meta.url),'utf8');
for(const route of ['exhibition','exhibitionAnalytics','exhibitionPriceGuide'])assert.ok(app.includes(route+": () => import('../modules/exhibition/ExhibitionWorkspace.svelte')"),route);
assert.ok(readFileSync(new URL('../src/app/workspaceNavigation.ts',import.meta.url),'utf8').includes('item.key===preferredExhibitionModule(role)'));
assert.ok(app.includes('role={currentRole} initialModule={active}'));
await vite.listen();
const {summarizeEventToDate,rentThrough,remainingSalesForDay}=await vite.ssrLoadModule('/src/modules/exhibition/predictorEventToDate.ts');
const {buildForecast,eventDays}=await vite.ssrLoadModule('/functions/src/exhibition/exhibitionPredictorMath.ts');
const fullEvent={id:'44-day',startDate:'2026-12-19',endDate:'2027-01-31'};
const planning={rentTotalPaise:13200000,rentPaidPaise:1000000,transportPaise:0,hotelPerNightPaise:0,hotelNights:44,otherFixedPaise:0,otherDailyPaise:0,desiredProfitTotalPaise:0,marginBasisPoints:0};
const multiEvidence={complete:true,reason:'',asOf:'2026-12-27',days:eventDays(fullEvent.startDate,fullEvent.endDate).slice(0,9).map((date,i)=>({date,billCount:i<6?1:0,grossPaise:i<4?1050000:i<6?525000:0,gstPaise:i<4?50000:i<6?25000:0,creditGrossPaise:0,creditTaxPaise:0,netSalesPaise:i<4?1000000:i<6?500000:0,savedCostPaise:i<4?600000:i<6?null:0,issues:[]})),linkedExpensesPaise:100000,excludedRows:0,notesThroughAsOf:0,postEventNotes:0};
const project=(ev=multiEvidence,plan=planning)=>summarizeEventToDate(fullEvent,ev,buildForecast(fullEvent,plan,ev,true),'2026-12-27');
const cum=project();
assert.equal(cum.elapsed,9);assert.equal(cum.totalDays,44);assert.equal(cum.remaining,35);assert.equal(cum.net,5000000);assert.equal(cum.gross,5250000);assert.equal(cum.allocated,2700000);assert.equal(cum.recordedProfit,null);assert.equal(cum.matchedCost,2400000);assert.equal(cum.missingDays,2);assert.equal(cum.estimatedCost,3000000);assert.equal(cum.estimatedProfit,-700000);assert.equal(cum.nextRecovery,2500000);assert.equal(cum.averageRecovery,800000);assert.equal(cum.totalRemainingRecovery,28000000);assert.equal(rentThrough(13200000,44,9),2700000);assert.equal(rentThrough(100,3,1),34);assert.equal(rentThrough(100,3,3),100);assert.equal(remainingSalesForDay(-400,buildForecast(fullEvent,planning,multiEvidence,true)),1000);assert.equal(remainingSalesForDay(200,null),0);assert.equal(cum.dailyPace,625000);assert.equal(cum.completedDays,8);assert.equal(cum.atCurrentPace,-2450000);
const netMissing=structuredClone(multiEvidence);netMissing.days[4].netSalesPaise=null;assert.equal(project(netMissing).estimatedProfit,null);assert.equal(project(netMissing).nextRecovery,null);
assert.equal(project({...multiEvidence,complete:false}).estimatedProfit,null);
const zeroMissing=structuredClone(multiEvidence);zeroMissing.days[4].netSalesPaise=0;assert.equal(project(zeroMissing).estimatedProfit,null);
const noCost=structuredClone(multiEvidence);for(const d of noCost.days)if(d.billCount)d.savedCostPaise=null;
assert.equal(project(noCost).estimatedProfit,null);assert.equal(project(noCost).matchedCost,null);assert.equal(project(noCost,{...planning,marginBasisPoints:4000}).estimatedProfit,-700000);
const zeroMargin=structuredClone(multiEvidence);for(const d of zeroMargin.days)if(d.savedCostPaise>0)d.savedCostPaise=d.netSalesPaise;assert.equal(project(zeroMargin).estimatedProfit,-2700000);assert.equal(project(zeroMargin).nextRecovery,null);
const duplicate=structuredClone(multiEvidence);duplicate.days[1]=duplicate.days[0];assert.equal(project(duplicate).net,null);
const known=structuredClone(multiEvidence);for(const d of known.days)if(d.savedCostPaise===null)d.savedCostPaise=300000;assert.equal(project(known).recordedProfit,-700000);assert.equal(project(known).estimatedProfit,null);
const masterFallback=structuredClone(multiEvidence);
for(const d of masterFallback.days)if(d.savedCostPaise===null){d.planningCostPaise=250000;d.masterFallbackBills=1;d.masterFallbackLines=1;}
const masterProjection=project(masterFallback);assert.equal(masterProjection.recordedProfit,null);assert.equal(masterProjection.estimatedCost,2900000);assert.equal(masterProjection.estimatedProfit,-600000);assert.equal(masterProjection.masterFallbackBills,2);assert.equal(masterProjection.missingDays,0);assert.equal(masterProjection.estimated,true);
const partialPairs=structuredClone(multiEvidence);partialPairs.days[4].billCount=2;partialPairs.days[4].pairedPlanning={netPaise:200000,costPaise:100000,bills:1,masterBills:1,masterLines:1};const partialProjection=project(partialPairs);assert.equal(partialProjection.matchedCost,2500000);assert.equal(partialProjection.masterFallbackBills,1);assert.equal(partialProjection.estimatedCost,2976190);assert.equal(partialProjection.estimatedProfit,-676190);const unknownPartial=structuredClone(partialPairs);unknownPartial.days[4].netSalesPaise=null;assert.equal(project(unknownPartial).estimatedProfit,null);
const surplus=project(known,{...planning,rentTotalPaise:4400000,desiredProfitTotalPaise:440000});assert.equal(surplus.recordedProfit,1100000);assert.equal(surplus.averageRecovery,Math.ceil((3500000-1100000)/0.4/35));assert.equal(surplus.averageGoal,Math.ceil((3500000+440000-1100000)/0.4/35));
const achieved=project(known,{...planning,rentTotalPaise:0,rentPaidPaise:0,desiredProfitTotalPaise:1000000});assert.equal(achieved.averageRecovery,0);assert.equal(achieved.averageGoal,0);assert.equal(achieved.atCurrentPace,10750000);
console.log('44-day cumulative model: elapsed/zero days, mixed actual cost, unknown source/GST, zero net/free, optional fallback, zero margin, current pace and exact recovery passed');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 for(const width of [320,375,390,430,768,1280]){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(60000);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5183/?managerOverview',{waitUntil:'domcontentloaded'});
  const manager=p.getByRole('region',{name:'Exhibition manager overview'});
  await manager.getByText('₹1,000.00',{exact:true}).first().waitFor();
  assert.equal(await manager.getByText('₹1,000.00',{exact:true}).count(),1,'closed today contributes to exactly one Today summary');
  assert.equal(await manager.locator('.sales-summary article').count(),1);
  assert.equal(await manager.getByText('Period billed',{exact:true}).count(),0);
  await manager.getByRole('combobox',{name:'Sales period'}).selectOption('7');
  await manager.getByText('Period billed',{exact:true}).waitFor();
  assert.equal(await manager.locator('.sales-summary article').count(),2,'different selected date scope retains distinct period and daily cards');
  await manager.getByRole('combobox',{name:'Sales period'}).selectOption('1');
  await manager.getByText('₹1,000.00',{exact:true}).first().waitFor();
  assert.equal(await manager.locator('.sales-summary article').count(),1);
  assert.equal(await manager.locator('.event .mini span').filter({hasText:/^Period/}).count(),0);
  assert.ok(await manager.getByText(/Unassigned.*₹90/).isVisible());
  assert.ok(await manager.getByRole('button',{name:/Synthetic Exhibition/}).isVisible());
  await manager.getByRole('button',{name:'Completed',exact:true}).click();
  assert.equal(await manager.getByRole('button',{name:/Synthetic Exhibition/}).count(),0);
  await manager.getByRole('button',{name:/Closed today/}).click();
  await manager.getByRole('button',{name:'Billing History',exact:true}).click();
  await manager.getByRole('listitem').filter({hasText:/\bEX-2\b/}).waitFor();
  assert.equal(await manager.getByRole('listitem').filter({hasText:/\bEX-1\b/}).count(),0);
  await manager.getByRole('button',{name:'Stock',exact:true}).click();
  await manager.getByRole('listitem').filter({hasText:'Batch lot-b'}).waitFor();
  assert.equal(await manager.getByRole('button',{name:'Transfer stock',exact:true}).count(),0);
  await manager.getByRole('button',{name:'Back to all exhibitions',exact:false}).click();
  await manager.getByRole('button',{name:'All',exact:true}).click();
  await manager.getByRole('button',{name:/Synthetic Exhibition/}).click();
  await manager.getByRole('button',{name:'Billing History',exact:true}).click();
  await manager.getByRole('listitem').filter({hasText:/\bEX-1\b/}).waitFor();
  assert.equal(await manager.getByRole('listitem').filter({hasText:/\bEX-2\b/}).count(),0);
  await manager.getByRole('button',{name:'Finance & Profit',exact:true}).click();
  await manager.getByRole('listitem').filter({hasText:'Synthetic expense'}).waitFor();
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'manager overflow '+width);
  if(process.env.EXHIBITION_SCREENSHOT_DIR)await p.screenshot({path:process.env.EXHIBITION_SCREENSHOT_DIR+'/manager-'+width+'.png',fullPage:true});
  await p.close();console.log(width+'px manager: exact two events, completed daily combined, historical excluded, section switching, no overflow');
 }
 for(const width of [320,390,1280]){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(60000);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5183/?managerOverview&pnlExact',{waitUntil:'domcontentloaded'});
  const manager=p.getByRole('region',{name:'Exhibition manager overview'});
  await manager.getByRole('button',{name:'Compare exhibition P&L'}).click();
  await manager.getByRole('button',{name:'Load all completed / live events'}).click();
  await manager.getByText('₹550.00',{exact:true}).waitFor();
  const comparison=manager.getByRole('region',{name:'Exhibition profit and loss'});assert.equal(await comparison.getByText('₹200.00',{exact:true}).count(),1);
  await manager.getByRole('button',{name:'Hide profit comparison'}).click();
  await manager.getByRole('button',{name:'Completed',exact:true}).click();
  await manager.getByRole('button',{name:/Closed today/}).click();
  await manager.getByRole('button',{name:'Finance & Profit',exact:true}).click();
  const pnl=manager.getByRole('region',{name:'Exhibition profit and loss'});
  await pnl.getByText('₹200.00',{exact:true}).last().waitFor();
  await pnl.getByRole('button',{name:'Show daily breakdown'}).click();
  assert.ok(await pnl.getByText('Recorded net profit',{exact:true}).isVisible());
  await pnl.getByRole('button',{name:'＋ Add expense'}).click();
  const form=pnl.getByRole('region',{name:'Record expense'});await form.waitFor();
  assert.equal(await form.getByLabel('Exhibition',{exact:true}).inputValue(),'Closed today');
  const past=new Date(Date.now()-86400000).toISOString().slice(0,10);
  await form.getByLabel('Date',{exact:false}).fill(past);
  await form.locator('label').filter({hasText:/^Category\s*\*/}).locator('select').selectOption('cat');
  await form.getByLabel('Description',{exact:false}).fill('Historical travel');
  await form.getByLabel('Amount (₹)',{exact:false}).fill('25');
  await form.getByLabel('Payment method',{exact:false}).selectOption('UPI');
  await form.getByRole('button',{name:'Save expense',exact:true}).click();
  await pnl.getByRole('button',{name:'Retry same expense action'}).waitFor();
  await pnl.getByRole('button',{name:'Retry same expense action'}).click();
  await pnl.getByText('₹175.00',{exact:true}).first().waitFor();
  const attempts=await p.evaluate(()=>window.__pnlExpenseRequests);assert.equal(attempts.length,2);assert.deepEqual(attempts[0],attempts[1]);assert.equal(attempts[0].form.exhibitionId,'closed');assert.equal(attempts[0].form.date,past);assert.equal(attempts[0].form.unit,'exhibition');assert.equal(attempts[0].form.amount,25);
  assert.ok(await pnl.getByText('Historical travel',{exact:false}).isVisible());assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'P&L overflow '+width);
  await p.close();console.log(width+'px exact P&L comparison, recorded batch cost, closed original-date expense + exact same-request retry, daily breakdown, no overflow');
 }
 for(const width of [320,1280]){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(60000);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5183/?managerOverview&pnlExact&pnlException',{waitUntil:'domcontentloaded'});
  const manager=p.getByRole('region',{name:'Exhibition manager overview'});
  await manager.getByRole('button',{name:'Completed',exact:true}).click();
  await manager.getByRole('button',{name:/Closed historical/}).click();
  await manager.getByText('Exhibition dates',{exact:true}).waitFor();
  assert.equal(await manager.getByLabel('Sales period',{exact:true}).count(),0);
  await manager.locator('.metrics article').filter({hasText:'Period billed'}).getByText('₹300.00',{exact:true}).waitFor();
  await manager.locator('.metrics article').filter({hasText:'Recorded expenses'}).getByText('₹25.00',{exact:true}).waitFor();
  await manager.getByText(/1 linked invoice date exception.*₹60.00/).click();
  await manager.locator('.date-exceptions li').filter({hasText:'EX-FIXTURE-OUTSIDE'}).waitFor({state:'visible'});
  await manager.getByRole('button',{name:'Billing History',exact:true}).click();
  await manager.getByRole('heading',{name:'Completed bills · 1',exact:true}).waitFor();
  await manager.getByRole('button',{name:'Finance & Profit',exact:true}).click();
  const pnl=manager.getByRole('region',{name:'Exhibition profit and loss'});
  await pnl.getByText(/1 exact linked invoice exception.*₹60.00 billed/).waitFor();
  await pnl.getByText('Review invoice exceptions',{exact:true}).click();
  await pnl.locator('details li').filter({hasText:'EX-FIXTURE-OUTSIDE'}).waitFor({state:'visible'});
  assert.ok(await pnl.getByText(/Record ID: b-exception/).isVisible());
  await pnl.getByText(/1 recorded expense.*₹25.00 operating amount/).waitFor();
  await pnl.getByText(/In-date gross invoices ₹300.00/).waitFor();
  assert.ok(await pnl.locator('.metrics article.net').getByText('Unavailable',{exact:true}).isVisible());
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Historical P&L overflow '+width);
  await p.close();console.log(width+'px historic event dates, exact in-date billing, separate ₹60 test invoice, independent pending expense, full net held');
 }
 for(const width of [320,1280]){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(60000);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5183/?managerOverview&pnlExact&masterHistory&identityReview',{waitUntil:'domcontentloaded'});
  const manager=p.getByRole('region',{name:'Exhibition manager overview'});
  await manager.getByRole('button',{name:'Completed',exact:true}).click();await manager.getByRole('button',{name:/Older historical event/}).click();
  await manager.getByRole('button',{name:'Finance & Profit',exact:true}).click();
  const estimate=manager.getByRole('region',{name:'Historical Product Master profit estimate'});
  await estimate.getByText('Review unmatched historical products · 1',{exact:true}).click();
  assert.ok(await estimate.getByText(/Saved SKU: OLD-SKU/).isVisible());assert.ok(await estimate.getByText(/Same saved product ID/).isVisible());
  assert.ok(await estimate.getByText(/1 bills · qty 1/).isVisible());assert.ok(await estimate.getByText(/Full in-date estimate withheld/).isVisible());
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Identity review overflow '+width);
  await p.close();console.log(width+'px historical identity diagnostics, candidate only and estimate held');
 }
 for(const width of [320,1280]){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(60000);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5183/?managerOverview&pnlExact&masterHistory&aliasHistory',{waitUntil:'domcontentloaded'});
  const manager=p.getByRole('region',{name:'Exhibition manager overview'});
  await manager.getByRole('button',{name:'Completed',exact:true}).click();await manager.getByRole('button',{name:/Older historical event/}).click();
  await manager.getByRole('button',{name:'Finance & Profit',exact:true}).click();
  const estimate=manager.getByRole('region',{name:'Historical Product Master profit estimate'});
  await estimate.getByText('₹153.00',{exact:true}).waitFor();
  assert.ok(await estimate.getByText(/1 historical product line\(s\) matched by verified unchanged Product Master IDs/).isVisible());
  assert.equal(await estimate.getByText(/Review unmatched historical products/).count(),0);
  assert.ok(await manager.locator('.pnl > .metrics article.net').getByText('Unavailable',{exact:true}).isVisible());
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Historical alias overflow '+width);
  await p.close();console.log(width+'px verified historical aliases and separate actual proof');
 }
 for(const width of [320,1280]){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(60000);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5183/?managerOverview&pnlExact&masterHistory',{waitUntil:'domcontentloaded'});
  const manager=p.getByRole('region',{name:'Exhibition manager overview'});
  await manager.getByRole('button',{name:'Completed',exact:true}).click();await manager.getByRole('button',{name:/Older historical event/}).click();
  await manager.getByRole('button',{name:'Finance & Profit',exact:true}).click();
  const pnl=manager.getByRole('region',{name:'Exhibition profit and loss'}),estimate=pnl.getByRole('region',{name:'Historical Product Master profit estimate'});
  await estimate.getByText('₹45.00',{exact:true}).waitFor();
  assert.ok(await estimate.getByText('₹150.00',{exact:true}).isVisible());assert.ok(await estimate.getByText('₹80.00',{exact:true}).isVisible());
  assert.ok(await estimate.getByText(/Not GST-reconciled or actual batch profit/).isVisible());
  assert.ok(await pnl.locator(':scope > .metrics article.net').getByText('Unavailable',{exact:true}).isVisible());
  await manager.getByRole('button',{name:/Back to all exhibitions/}).click();await manager.getByRole('button',{name:'All',exact:true}).click();await manager.getByRole('button',{name:/Synthetic Exhibition/}).click();await manager.getByRole('button',{name:'Finance & Profit',exact:true}).click();
  await pnl.getByText('In-date net sales (excl GST, after credits)',{exact:true}).waitFor();
  assert.equal(await estimate.count(),0,'Karavali-and-later policy: no master fallback on newer events');
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Master estimate overflow '+width);
  await p.close();console.log(width+'px older-only Product Master estimate, actual result held, no later-event fallback');
 }
 for(const width of [320,390,768,1280]){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(60000);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5183/',{waitUntil:'domcontentloaded',timeout:60000});
  await p.getByRole('button',{name:'+ Add exhibition',exact:true}).waitFor();
  await p.getByRole('button',{name:'All event settings',exact:true}).click();
  assert.equal(await p.getByRole('button',{name:'+ Add exhibition',exact:true}).count(),1);
  assert.ok(await p.getByText('Synthetic Exhibition',{exact:true}).first().isVisible());
  assert.ok(await p.getByRole('button',{name:'Import legacy event'}).isVisible());
  assert.equal(await p.getByLabel('Exhibition name *').count(),0);
  await p.getByRole('button',{name:'+ Add exhibition',exact:true}).click();
  await p.getByLabel('Exhibition name *').fill('Draft event');
  assert.equal(await p.getByRole('button',{name:'Create & activate exhibition',exact:true}).count(),1);
  const nav=p.getByRole('navigation',{name:'Exhibition views'});
  assert.deepEqual(await nav.getByRole('button').allTextContents(),['Events','Performance','Predictor','Price guide']);
  assert.equal(await p.getByRole('heading',{level:1}).count(),1);
  assert.equal(await p.getByRole('button',{name:'Visitors',exact:true}).count(),0);
  await p.getByRole('button',{name:'Hide form',exact:true}).click();
  await p.getByRole('button',{name:'+ Add exhibition',exact:true}).click();
  assert.equal(await p.getByLabel('Exhibition name *').inputValue(),'Draft event');
  await p.getByRole('button',{name:'Close exhibition',exact:true}).click();
  await p.getByRole('dialog').waitFor();assert.ok(await p.getByLabel('Opening stock sent for Synthetic bottle').isVisible());
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'close overflow '+width);
  await p.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).first().click();
  await p.getByRole('button',{name:'Performance',exact:true}).click();
  await p.getByRole('combobox',{name:'Exhibition',exact:true}).waitFor();
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'performance overflow '+width);
  await p.getByText('Gross billed less linked expenses (not net profit)',{exact:true}).waitFor();
  assert.equal(await p.getByRole('heading',{level:1}).count(),1);
  const filters=p.getByRole('region',{name:'Exhibition report filters'});
  assert.ok(await filters.getByRole('combobox',{name:'Exhibition',exact:true}).isVisible());
  assert.ok(await filters.getByRole('combobox',{name:'Period',exact:true}).isVisible());
  await filters.getByRole('combobox',{name:'Period',exact:true}).selectOption('today');
  assert.equal(await p.getByText("Today's revenue",{exact:true}).count(),1);
  await filters.getByRole('combobox',{name:'Period',exact:true}).selectOption('custom');
  assert.ok(await filters.getByLabel('From',{exact:true}).isVisible());assert.ok(await filters.getByLabel('To',{exact:true}).isVisible());
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'custom performance overflow '+width);
  await filters.getByRole('combobox',{name:'Period',exact:true}).selectOption('event');
  await p.getByRole('button',{name:'Predictor',exact:true}).click();
  const predictor=p.locator('.predictor'), cumulative=predictor.locator('[aria-label="Event-to-date results"]');
  const tab=name=>predictor.getByRole('group',{name:'Predictor section'}).getByRole('button',{name:new RegExp('^'+name+'(?: Unsaved changes)?$')});
  await cumulative.waitFor();assert.equal(await tab('Overview').getAttribute('aria-pressed'),'true');
  assert.equal(await p.getByRole('heading',{level:1}).count(),1);assert.ok(await predictor.getByText('Forecast · not accounting',{exact:true}).isVisible());
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'compact predictor overflow '+width);
  assert.equal(await predictor.getByLabel('Hotel nights',{exact:true}).count(),0);
  assert.equal(await predictor.locator('.day-row').count(),0);
  const date=new Date().toISOString().slice(0,10);
  await predictor.getByLabel('Review through (India date)').fill(date);await cumulative.waitFor();
  await tab('Plan').click();await predictor.getByRole('heading',{name:'Event plan'}).waitFor();
  assert.equal(await predictor.getByLabel('Hotel nights',{exact:true}).inputValue(),'3');
  for(const [label,value] of [['Agreed stall rent (₹)','9000'],['Rent already paid (₹)','1000'],['Total transport (₹)','3000'],['Hotel per night (₹)','1000'],['Hotel nights','3']])await predictor.getByLabel(label,{exact:true}).fill(value);
  assert.equal(await predictor.getByLabel('Optional margin estimate (%)',{exact:true}).count(),0);
  assert.ok(await predictor.getByText('₹15,000.00',{exact:true}).first().isVisible());
  await tab('Daily').click();
  assert.ok(await predictor.locator('[aria-label="Selected day results"]').getByText('₹10,000.00',{exact:true}).isVisible());
  assert.ok(await predictor.locator('[aria-label="Selected day results"]').getByText('-₹1,000.00',{exact:true}).isVisible());
  assert.ok(await predictor.locator('[aria-label="Selected day results"]').getByText('₹3,000.00',{exact:true}).isVisible());
  assert.ok(await predictor.locator('[aria-label="Selected day sales target"]').getByText('₹2,500.00',{exact:true}).isVisible());
  const current=predictor.locator('.recovery-grid').filter({hasText:'Remaining sales on selected day'});
  assert.ok(await current.getByText('₹15,000.00',{exact:true}).first().isVisible());
  assert.ok(await current.getByText('₹5,000.00',{exact:true}).first().isVisible());
  assert.equal(await predictor.locator('.day-row').count(),2);
  await predictor.locator('.day-row').first().click();assert.equal(await predictor.locator('.row-details').count(),1);
  await predictor.locator('.day-row').last().click();assert.equal(await predictor.locator('.row-details').count(),1);
  await predictor.getByRole('button',{name:'Future (1)',exact:true}).click();assert.equal(await predictor.locator('.day-row').count(),1);
  await tab('Overview').click();
  assert.ok(await predictor.locator('[aria-label="Calculated product margin"]').getByText('40%',{exact:true}).isVisible());
  assert.ok(await cumulative.getByText('2 of 3 days',{exact:false}).isVisible());
  assert.ok(await cumulative.getByText('₹20,000.00',{exact:true}).isVisible());
  assert.ok(await cumulative.locator('.event-profit').getByText('-₹2,000.00',{exact:true}).isVisible());
  assert.ok(await cumulative.locator('[aria-label="Exhibition sales targets"]').isVisible());
  const equation=cumulative.locator('[aria-label="Exhibition profit calculation"]');
  assert.ok(await equation.getByText('₹6,000.00',{exact:true}).isVisible());
  assert.ok(await equation.getByText('₹12,000.00',{exact:true}).isVisible());
  assert.ok(await equation.getByText('₹8,000.00',{exact:true}).isVisible());
  assert.ok(await cumulative.locator('[aria-label="Exhibition sales targets"]').getByText('More sales to break even overall',{exact:true}).isVisible());
  assert.ok(await cumulative.locator('.event-recovery').getByText('₹17,500.00',{exact:true}).first().isVisible());
  assert.equal(await cumulative.locator('details').getAttribute('open'),null);
  const overviewHeight=await predictor.evaluate(e=>Math.round(e.getBoundingClientRect().height));assert.ok(overviewHeight<950,'overview compact height '+width+': '+overviewHeight);
  await cumulative.locator('summary').click();assert.ok(await cumulative.getByText(/Matched 2 of 2 known bills/).isVisible());await cumulative.locator('summary').click();
  await p.evaluate(()=>window.__predictorPartial=true);await predictor.getByRole('button',{name:'↻ Refresh',exact:true}).click();
  await cumulative.getByText('Estimated cumulative profit / loss',{exact:true}).waitFor();
  assert.ok(await cumulative.locator('.event-profit').getByText('-₹2,000.00',{exact:true}).isVisible());
  assert.ok(await cumulative.getByText(/Recorded-cost P\/L: Unknown/).isVisible());
  assert.ok(await cumulative.getByText('₹17,500.00',{exact:true}).first().isVisible());
  await tab('Daily').click();assert.equal(await predictor.locator('.recovery-grid').count(),1); // prior day known; today's own cost unavailable
  await p.evaluate(()=>{window.__predictorPartial=false;window.__predictorPartialFirst=true;});await predictor.getByRole('button',{name:'↻ Refresh',exact:true}).click();await predictor.getByText(/Recovery unavailable: earlier GST or product cost evidence/).waitFor();assert.equal(await predictor.locator('.recovery-grid').count(),0);assert.ok(await predictor.locator('[aria-label="Selected day results"]').getByText('-₹1,000.00',{exact:true}).isVisible());
  await p.evaluate(()=>{window.__predictorPartialFirst=false;window.__predictorMasterFallback=true;});
  await tab('Overview').click();await predictor.getByRole('button',{name:'↻ Refresh',exact:true}).click();
  await cumulative.getByText(/Current Product Master cost estimated for 1 bill/).waitFor();
  assert.ok(await cumulative.getByText('Estimated cumulative profit / loss',{exact:true}).isVisible());
  assert.ok(await cumulative.locator('.event-profit').getByText('-₹1,000.00',{exact:true}).isVisible());
  await tab('Daily').click();assert.ok(await predictor.locator('[aria-label="Selected day results"]').getByText('Estimated profit / loss',{exact:true}).isVisible());
  await p.evaluate(()=>window.__predictorMasterFallback=false);
  await tab('Plan').click();
  assert.equal(await predictor.getByLabel('Agreed stall rent (₹)',{exact:true}).inputValue(),'9000');
  assert.equal(await predictor.getByLabel('Rent already paid (₹)',{exact:true}).inputValue(),'1000');
  await p.evaluate(()=>window.__predictorPartial=false);await predictor.getByRole('button',{name:'↻ Refresh',exact:true}).click();
  await predictor.getByRole('heading',{name:'Event plan'}).waitFor();
  await predictor.getByRole('button',{name:'Save plan',exact:true}).click();
  await predictor.getByRole('button',{name:'Retry same plan',exact:true}).waitFor();
  await predictor.getByRole('button',{name:'Retry same plan',exact:true}).click();
  await predictor.getByText('Saved plan v1',{exact:true}).waitFor();
  const requests=await p.evaluate(()=>window.__predictorRequests);
  assert.equal(requests.length,2);assert.deepEqual(requests[0],requests[1]);assert.equal(requests[0].plan.marginBasisPoints,0);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  const counts=await p.evaluate(()=>window.__predictorLoads);
  await predictor.getByRole('button',{name:'↻ Refresh',exact:true}).click();
  await predictor.getByText('Saved plan v1',{exact:true}).waitFor();
  assert.ok((await p.evaluate(()=>window.__predictorLoads))>counts);
  assert.equal(await predictor.getByLabel('Agreed stall rent (₹)',{exact:true}).inputValue(),'9000');
  await p.reload();
  await p.getByRole('button',{name:'Predictor',exact:true}).click();await predictor.getByText('Saved plan v1',{exact:true}).waitFor();
  assert.ok(await predictor.locator('[aria-label="Calculated product margin"]').getByText('40%',{exact:true}).isVisible());
  await tab('Plan').click();assert.equal(await predictor.getByLabel('Optional margin estimate (%)',{exact:true}).count(),0);
  await predictor.getByLabel('Exhibition',{exact:true}).selectOption('future');await cumulative.waitFor();await tab('Plan').click();
  await predictor.getByRole('heading',{name:'Event plan'}).waitFor();
  assert.equal(await predictor.getByLabel('Optional margin estimate (%)',{exact:true}).inputValue(),'');assert.ok(await predictor.getByRole('button',{name:'Save plan',exact:true}).isEnabled());assert.equal(await predictor.getByLabel('Hotel nights',{exact:true}).inputValue(),'3');
  if(width===320){await predictor.getByLabel('Agreed stall rent (₹)',{exact:true}).fill('60000');await predictor.getByRole('button',{name:'Save plan',exact:true}).click();await predictor.getByRole('button',{name:'Retry same plan',exact:true}).waitFor();await predictor.getByRole('button',{name:'Retry same plan',exact:true}).click();await predictor.getByText('Saved plan v1',{exact:true}).waitFor();const futureRequests=await p.evaluate(()=>window.__predictorRequests.filter(r=>r.eventId==='future'));assert.equal(futureRequests[0].plan.marginBasisPoints,0);}
  await predictor.getByLabel('Exhibition',{exact:true}).selectOption('e');await predictor.getByText('Saved plan v1',{exact:true}).waitFor();
  if(width===320){
   await tab('Plan').click();
   await predictor.getByLabel('Agreed stall rent (₹)',{exact:true}).fill('60000');await predictor.getByLabel('Rent already paid (₹)',{exact:true}).fill('10000');await predictor.getByLabel('Hotel nights',{exact:true}).fill('44');
   await p.evaluate(()=>window.__predictorCostOverride=750000);await predictor.getByRole('button',{name:'↻ Refresh',exact:true}).click();await predictor.getByRole('heading',{name:'Event plan'}).waitFor();await tab('Overview').click();
   await predictor.locator('[aria-label="Calculated product margin"]').getByText('25%',{exact:true}).waitFor();await tab('Plan').click();
   assert.equal(await predictor.getByLabel('Agreed stall rent (₹)',{exact:true}).inputValue(),'60000');assert.equal(await predictor.getByLabel('Rent already paid (₹)',{exact:true}).inputValue(),'10000');assert.equal(await predictor.getByLabel('Hotel nights',{exact:true}).inputValue(),'44');
   await predictor.getByLabel('Agreed stall rent (₹)',{exact:true}).fill('9000');await predictor.getByLabel('Rent already paid (₹)',{exact:true}).fill('1000');await predictor.getByLabel('Hotel nights',{exact:true}).fill('3');
   await p.evaluate(()=>window.__predictorCostOverride=1000000);await predictor.getByRole('button',{name:'↻ Refresh',exact:true}).click();await predictor.getByRole('heading',{name:'Event plan'}).waitFor();await tab('Overview').click();await predictor.getByText(/Measured margin is zero or negative/).waitFor();await tab('Plan').click();assert.equal(await predictor.getByLabel('Optional margin estimate (%)',{exact:true}).count(),0);
   await p.evaluate(()=>window.__predictorCostOverride=600000);await predictor.getByRole('button',{name:'↻ Refresh',exact:true}).click();await predictor.getByRole('heading',{name:'Event plan'}).waitFor();await tab('Overview').click();await predictor.locator('[aria-label="Calculated product margin"]').getByText('40%',{exact:true}).waitFor();
  }
  if(width===320){await tab('Plan').click();await predictor.getByLabel('Rent already paid (₹)',{exact:true}).fill('2000');await p.evaluate(()=>window.__predictorTamper=true);await predictor.getByRole('button',{name:'Save plan',exact:true}).click();await predictor.getByText('Plan save confirmed · version 2.',{exact:true}).waitFor();assert.ok(await predictor.getByText(/Server save is confirmed but local recovery marker differs/).isVisible());assert.ok(await predictor.getByRole('button',{name:'Retry same plan'}).isDisabled());assert.equal(await p.evaluate(()=>sessionStorage.getItem('wellwith.exhibition.predictor.pending.v1.fixture.e')),'changed marker');}
  console.log(width+'px Predictor: compact Overview '+overviewHeight+'px, tabs preserve plan, automatic margin, exact retry, no overflow');
  await p.getByRole('button',{name:'Price guide',exact:true}).click();
  await p.getByRole('textbox',{name:'Search products'}).waitFor();assert.equal(await p.getByRole('heading',{level:1}).count(),1);
  assert.ok(await p.getByRole('region',{name:'Product filters'}).getByRole('combobox',{name:'Filter by category'}).isVisible());
  assert.ok(await p.getByRole('checkbox',{name:'Include inactive'}).isVisible());
  assert.ok(await p.getByText(/do not share purchase costs with customers/i).isVisible());
  const refresh=p.locator('.price-guide .refresh');assert.ok((await refresh.boundingBox()).width<150,'refresh is compact '+width);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'price guide overflow '+width);
  await p.getByText('Synthetic bottle',{exact:true}).first().waitFor({state:'attached'});
  assert.ok(await p.getByText('₹199.95',{exact:true}).filter({visible:true}).count(),'configured actual MRP displayed');assert.ok(await p.getByText('₹150.00',{exact:true}).filter({visible:true}).count(),'retail remains separate');
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'price guide overflow '+width);
  console.log(width+'px: role-aware workspace, single add path, event draft and direct legacy visitor compatibility, closing stock modal and performance/price guide');
  await p.close();
  const long=await browser.newPage({viewport:{width,height:844}});long.setDefaultTimeout(60000);await long.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await long.goto('http://127.0.0.1:5183/?longPredictor');await long.getByRole('button',{name:'Predictor',exact:true}).click();
  const lp=long.locator('.predictor'),lc=lp.locator('[aria-label="Event-to-date results"]');await lc.waitFor();await lp.getByLabel('Review through (India date)').fill(date);await lc.getByText('9 of 44 days',{exact:true}).waitFor();
  const choices=await lp.getByLabel('Exhibition',{exact:true}).locator('option').allTextContents();const duplicateLabels=choices.filter(x=>x.startsWith('Synthetic Exhibition · '));assert.equal(duplicateLabels.length,2);assert.equal(new Set(duplicateLabels).size,2);assert.equal(await lp.getByLabel('Exhibition',{exact:true}).inputValue(),'e');
  const longHeight=await lp.evaluate(e=>Math.round(e.getBoundingClientRect().height));assert.ok(longHeight<950,'44-day compact Overview '+width+': '+longHeight);assert.equal(await lp.locator('.day-row').count(),0);
  await lp.getByRole('group',{name:'Predictor section'}).getByRole('button',{name:'Daily',exact:true}).click();assert.equal(await lp.locator('.day-row').count(),7);
  await lp.getByRole('button',{name:'Next ›',exact:true}).click();assert.equal(await lp.locator('.day-row').count(),2);
  await lp.getByRole('button',{name:'Future (35)',exact:true}).click();assert.equal(await lp.locator('.day-row').count(),7);assert.ok(await lp.getByText('1–7 of 35',{exact:true}).isVisible());
  assert.ok(await long.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'44-day overflow '+width);
  const dailyHeight=await lp.evaluate(e=>Math.round(e.getBoundingClientRect().height));console.log(width+'px 44-day Overview '+longHeight+'px, 7-row bounded daily '+dailyHeight+'px; futures hidden/default and paginated');
  await long.close();
 }
 for(const width of [320,390,768,1280]){
  for(const role of ['owner','manager','super_admin']){
   const q=await browser.newPage({viewport:{width,height:844}});q.setDefaultTimeout(60000);
   await q.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
   await q.goto('http://127.0.0.1:5183/?activation&role='+role);
   await q.getByRole('button',{name:'All event settings',exact:true}).click();
   const current=q.locator('.event-row').filter({hasText:'Current planned'});
   await current.getByRole('button',{name:'Activate',exact:true}).click();
   const retry=q.getByRole('button',{name:'Retry saved exhibition enable',exact:true});await retry.waitFor();
   assert.equal(await q.evaluate(()=>window.__legacyActivation?.length??0),0);
   await retry.click();await current.getByText('Active',{exact:true}).waitFor();
   const requests=await q.evaluate(()=>window.__currentActivation);assert.equal(requests.length,2);assert.deepEqual(requests[0],requests[1]);assert.equal(requests[0].eventId,'canonical');assert.equal(requests[0].expectedStatus,'planned');assert.equal(requests[0].expectedVersion,'1:0');assert.match(requests[0].requestId,/^[a-f0-9-]{36}$/);
   for(const [index,name] of ['Current unversioned','Current completed','Current malformed'].entries()){await q.locator('.event-row').filter({hasText:name}).getByRole('button',{name:'Activate',exact:true}).click();await q.waitForFunction(n=>window.__legacyActivation?.length===n,index+1);}
   assert.deepEqual((await q.evaluate(()=>window.__legacyActivation)).map(x=>x.id),['unversioned','completed','malformed']);
   assert.equal((await q.evaluate(()=>window.__currentActivation)).length,2);
   await q.locator('.event-row').filter({hasText:'Future exhibition'}).getByRole('button',{name:'Enable for start date',exact:true}).click();await q.waitForFunction(()=>!!window.__futureActivation);
   assert.equal(await q.evaluate(()=>window.__futureActivation.eventId),'future');assert.ok(await q.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
   await q.close();
  }
  console.log(width+'px: 3 management roles, exact current activation retry, unchanged legacy and future paths, no overflow');
 }
 for(const timezoneId of ['UTC','America/Los_Angeles']){
  const q=await browser.newPage({viewport:{width:390,height:844},timezoneId});q.setDefaultTimeout(60000);
  await q.clock.install({time:new Date('2026-12-27T19:00:00Z')});
  await q.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await q.goto('http://127.0.0.1:5183/?activation&indiaBoundary&role=owner');
  await q.getByRole('button',{name:'All event settings',exact:true}).click();
  const current=q.locator('.event-row').filter({hasText:'Current planned'});
  await current.getByRole('button',{name:'Enable for start date',exact:true}).click();
  const retry=q.getByRole('button',{name:'Retry saved exhibition enable',exact:true});await retry.waitFor();
  await retry.click();await q.waitForFunction(()=>window.__currentActivation?.length===2);
  const states=await q.evaluate(()=>({requests:window.__currentActivation,future:window.__futureActivation,legacy:window.__legacyActivation}));
  assert.deepEqual(states.requests[0],states.requests[1]);assert.equal(states.requests[0].eventId,'canonical');assert.equal(states.future,undefined);assert.equal(states.legacy,undefined);
  console.log(timezoneId+' browser prior day: current IST activation wins over legacy future interface; exact retry, no fallback');await q.close();
 }
 const p=await browser.newPage({viewport:{width:390,height:844}});
 await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await p.goto('http://127.0.0.1:5183/?legacyVisitors');
 await p.getByLabel('Customer name *').waitFor();await p.getByLabel('Customer name *').fill('Synthetic visitor');
 assert.ok(await p.getByRole('button',{name:'Save & create bill'}).isVisible());
 assert.equal(await p.getByRole('button',{name:'Visitors',exact:true}).count(),0);
 await p.goto('http://127.0.0.1:5183/?role=cashier&route=exhibitionPriceGuide');
 await p.getByRole('button',{name:'Price guide',exact:true}).waitFor();
 assert.equal(await p.getByRole('button',{name:'Events',exact:true}).count(),0);
 assert.equal(await p.getByRole('button',{name:'Predictor',exact:true}).count(),0);
 assert.equal(await p.getByRole('button',{name:'Visitors',exact:true}).count(),0);
 assert.equal(await p.getByRole('button',{name:'Price guide',exact:true}).getAttribute('aria-pressed'),'true');
 await p.goto('http://127.0.0.1:5183/?role=inventory_manager&route=exhibitionAnalytics');
 assert.equal(await p.getByRole('button',{name:'Price guide',exact:true}).count(),0);
 await p.getByRole('button',{name:'Performance',exact:true}).waitFor();
 await p.goto('http://127.0.0.1:5183/?role=telecaller');
 await p.getByRole('alert').waitFor();
 assert.equal(await p.getByRole('button',{name:'Events',exact:true}).count(),0);
 assert.equal(await p.getByRole('button',{name:'Predictor',exact:true}).count(),0);
 await p.goto('http://127.0.0.1:5183/?settings');
 await p.getByLabel('Settings section',{exact:true}).selectOption('exhibition');
 assert.equal(await p.getByLabel('Exhibition name *').count(),0);
 assert.equal(await p.getByText('Enable this exhibition for POS billing',{exact:true}).count(),0);
 await p.getByRole('button',{name:'Open Exhibition workspace'}).click();
 assert.equal(await p.evaluate(()=>window.__nav),'exhibition');
 await p.goto('http://127.0.0.1:5183/?settings&invalidLegacy');
 await p.getByLabel('Settings section',{exact:true}).selectOption('billing');
 await p.getByLabel('Invoice footer / thank-you message').fill('Synthetic independent settings save');
 await p.locator('.head-actions').getByRole('button',{name:'Save changes',exact:true}).click();
 await p.waitForFunction(()=>!!window.__settingsSave);
 assert.ok(!Object.hasOwn(await p.evaluate(()=>window.__settingsSave.config),'activeExhibition'));
 console.log('390px: cashier price/performance permissions, inventory manager performance only, telecaller denied, Settings handoff and unrelated save omits invalid legacy event');
 for(const mode of ['closed','unmatched','current']){
  await p.goto('http://127.0.0.1:5183/?pos='+mode);
  await p.locator('.catalogue-status').filter({hasText:'1 product'}).waitFor();
  const button=p.locator('.channel-switch button').filter({hasText:'Exhibition'});
  await button.waitFor();
  if(mode==='closed')assert.ok(await button.isDisabled(),'imported closed event must disable exhibition billing');
  else{
    assert.ok(await button.isEnabled(),'genuine legacy or canonical active event must remain billable');
    await button.click();
    await p.getByText(mode==='unmatched'?'Legacy fixture':'Synthetic Exhibition',{exact:true}).first().waitFor();
  }
 }
 console.log('Actual POS: closed canonical legacy alias disabled; unrelated legacy and current canonical active remain selectable');
 await p.close();
}finally{await browser.close();await vite.close();}
