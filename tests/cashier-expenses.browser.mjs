import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const home=readFileSync(new URL('../src/modules/dashboard/Dashboard.svelte',import.meta.url),'utf8');assert.ok(home.indexOf('<CashierShiftPanel')<home.indexOf('aria-label="Quick actions"'),'counter entry precedes dashboard metrics/actions');
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
const pw=await import(process.env.PLAYWRIGHT_CORE_PATH||'playwright-core');
const chromium=pw.chromium??pw.default?.chromium;
const port=Number(process.env.CASHIER_BROWSER_PORT||5192);
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port,strictPort:true},plugins:[{
 name:'cashier-expense-fixture',enforce:'pre',transform(source,id){
  if(id.endsWith('/src/main.ts'))return `import{mount}from'svelte';import './styles/global.css';const mode=new URLSearchParams(location.search).get('mode');const target=document.getElementById('app');target.classList.add('page-content');const mod=['expenses','void-expenses','correction-expenses'].includes(mode??'')?await import('./modules/expenses/Expenses.svelte'):mode==='staff'?await import('./modules/expenses/StaffCounterExpenses.svelte'):mode==='books'?await import('./modules/books/Books.svelte'):await import('./modules/pos/CashierShiftPanel.svelte');mount(mod.default,{target,...(mode?.startsWith('exhibition')?{props:{eventId:'expo-fixture',eventName:'January Expo',onShiftAccessChange:(ready,id)=>{sessionStorage.setItem('fixture-event-ready',JSON.stringify({ready,id}));}}}:{})});`;
  if(!['CashierShiftPanel.svelte','Expenses.svelte','StaffCounterExpenses.svelte','Books.svelte','CounterDuplicateCorrection.svelte'].some(f=>id.endsWith('/'+f)))return;
  const auth=`const auth={get currentUser(){return {uid:sessionStorage.getItem('fixture-uid')||'fixture',displayName:'Synthetic staff'}}},db={},functions={};`;
  const firestore=`
   const snap=(data:any)=>({id:data?.id??'fixture',exists:()=>data!==null,data:()=>data});
   const collection=(_d:any,name:string,...args:any[])=>({name,args}),doc=(_d:any,name:string,id:string)=>({name,id});
   const query=(r:any,..._args:any[])=>r,where=(...v:any[])=>v,orderBy=(...v:any[])=>v,limit=(...v:any[])=>v;
   const mode=new URLSearchParams(location.search).get('mode');const role=mode==='leadership'?(new URLSearchParams(location.search).get('role')||'super_admin'):['expenses','void-expenses','correction-expenses','manager','books','owner-balance','exhibition-shared-owner'].includes(mode??'')?'owner':['rotation','auto-rotation','auto-rotation-invalid','noncounter'].includes(mode??'')?'telecaller':'cashier';
   const fixtureShift={id:'shift',...(mode?.startsWith('exhibition')?{eventId:'expo-fixture'}:{}),cashierUid:['manager','books','noncounter','leadership','exhibition-shared-owner','exhibition-shared-staff'].includes(mode??'')?'foreign-cashier':'fixture',cashierName:'Synthetic cashier',status:sessionStorage.getItem('fixture-closed')?'pending_review':'open',openingCash:mode==='leadership'?755:['balance','owner-balance'].includes(mode??'')?1110:100,closedAtClient:'2026-12-26T12:00:00Z',closingCash:Number(sessionStorage.getItem('fixture-manager-count')??115),lastManagerEventId:sessionStorage.getItem('fixture-manager-event')??undefined,closingReconciliation:sessionStorage.getItem('fixture-normal-review')?{date:'2026-12-26',expectedCashPaise:10000,observedCashPaise:10000,shift:{cash:0,upi:3300,card:1500,bank:0},observedUpiPaise:3300,observedCardPaise:1500,pettyCashPaise:0,otherCashMovements:0,unresolvedPayments:0,variances:{cashPaise:0,upiPaise:0,cardPaise:0}}:undefined,openedAtClient:'2026-12-26T08:00:00Z'};
   const getDoc=async(r:any)=>mode==='exhibition-shared-staff'&&r.name==='cashierShifts'&&r.id==='shift'&&!sessionStorage.getItem('fixture-closed')?Promise.reject(Object.assign(Error('Missing or insufficient permissions.'),{code:'permission-denied'})):r.name==='exhibitionCashierControls'&&r.id==='expo-fixture'?snap({eventId:'expo-fixture',...(sessionStorage.getItem('fixture-closed')?{status:'closed',activeShiftId:null,lastClosedShiftId:'shift'}:{status:'open',activeShiftId:'shift'})}):['rotation','auto-rotation','auto-rotation-invalid'].includes(mode??'')&&r.name==='cashierShifts'?(r.id==='active-control'?snap(sessionStorage.getItem('fixture-rotation-open')?{status:'open',activeShiftId:'new-shift',lastClosedShiftId:'shift'}:{status:'closed',activeShiftId:null,lastClosedShiftId:'shift'}):r.id==='shift'?snap({...fixtureShift,status:mode==='rotation'?'pending_review':'auto_closed',cashierUid:'old-cashier',closedBy:'old-cashier',closedAt:{toDate:()=>new Date()},closingCash:115,closingReconciliation:mode==='rotation'?{shiftId:'shift',observedCashPaise:11500,observedUpiPaise:0,observedCardPaise:0}:{version:1,shiftId:'shift',date:'2026-12-26',shiftStartedAt:Date.parse('2026-12-26T04:00:00Z'),asOf:Date.parse('2026-12-26T07:00:00Z'),openingCashPaise:10000,expectedCashPaise:11500,pettyCashPaise:0,shift:{cash:1500,upi:0,card:0,bank:0},observedCashPaise:11500,observedUpiPaise:0,observedCardPaise:0,variances:{cashPaise:0,upiPaise:0,cardPaise:0},businessDayChanged:false,otherCashMovements:0,unresolvedPayments:0,reviewDigest:'a'.repeat(64)},...(mode==='auto-rotation'?{automaticCounterReview:{version:1,scope:'store_drawer_checks',outcome:'balanced',reviewDigest:'a'.repeat(64),reasons:[],unclearSourceCount:0,bankSettlementVerified:false}}:{})}):snap({...fixtureShift,id:'new-shift',cashierUid:'fixture',status:'open',openingCash:115,handoverFromShiftId:'shift',handoverPriorStatus:mode==='rotation'?'pending_review':'auto_closed'})):r.name==='users'?snap({role:r.id==='other-fixture'?'telecaller':sessionStorage.getItem('fixture-role-override')||role,status:'active',displayName:'Synthetic staff'}):r.name==='cashierShifts'&&r.id==='active-control'?snap(sessionStorage.getItem('fixture-closed')?{status:'closed',activeShiftId:null,lastClosedShiftId:'shift'}:{status:'open',activeShiftId:'shift'}):r.name==='cashierShifts'?snap({...fixtureShift,status:sessionStorage.getItem('fixture-closed')?'pending_review':'open',...JSON.parse(sessionStorage.getItem('fixture-auto-record')||'{}')}):snap(null);
   const rows:Record<string,any[]>={
    cashierShifts:[{id:'active-control',...(sessionStorage.getItem('fixture-closed')?{status:'closed',activeShiftId:null,lastClosedShiftId:'shift'}:{status:'open',activeShiftId:'shift'})},fixtureShift],
    expenseCategories:[{id:'cat',businessUnit:'general',category:'Office supplies',subcategories:[]}],
    expenses:[{id:'pc',expenseNo:'PC-FIX',expenseDate:'2026-12-26',createdAt:'2026-12-26T07:00:00Z',businessUnit:'store',category:'Other',description:'Synthetic counter payout',totalAmount:15,paidAmount:15,paymentStatus:'paid',paymentMode:'Cash',cashierShiftId:'shift',recordedFrom:'cashier_shift',reviewStatus:'pending_review',supplierInvoiceNo:'PROOF'},...Array.from({length:63},(_,i)=>({id:'e'+i,expenseNo:'EXP-'+i,expenseDate:'2026-12-26',businessUnit:'general',category:'Office supplies',description:'Synthetic office expense '+i,totalAmount:5,paidAmount:5,paymentMode:'UPI',paymentStatus:'paid',reviewStatus:'approved'}))]};
   if(['void-expenses','correction-expenses'].includes(mode??'')){
    const base={expenseDate:new Date(Date.now()+19800000).toISOString().slice(0,10),businessUnit:'store',exhibitionId:'',exhibitionName:'',allocationType:'direct',recordedFrom:'cashier_shift',paymentSource:'store_counter',cashierShiftId:'shift',category:'Fuel',paymentMode:'Cash',paymentStatus:'paid',status:'paid',totalAmount:100,paidAmount:100,amountEntered:100,taxableAmount:100,outstandingAmount:0,gstRate:0,gstAmount:0,itcAmount:0,itcEligible:false,reviewStatus:'awaiting_document'};
    const retained='PC-20261228-BBBBBBCCCC';
    rows.expenses=[{...base,id:'retained',expenseNo:retained,staffExpenseRequestId:'synthetic-staff-request',description:'Synthetic genuine delivery'},...['PC-20261228-AAAAAA','PC-20261228-CCCCCC'].map((expenseNo,i)=>({...base,id:'void-'+i,expenseNo,description:'Synthetic duplicate delivery',...(mode==='void-expenses'?{counterExpenseDuplicateVoid:{version:1,eventId:'a'.repeat(64),shiftId:'shift',expenseNo,retainedExpenseNo:retained,paidPaise:10000}}:{})}))];
   }
   const getDocs=async(r:any)=>{if(r.name==='expenses'&&mode==='correction-expenses'&&sessionStorage.getItem('fixture-duplicate-void'))rows.expenses=rows.expenses.map(e=>e.id.startsWith('void-')?{...e,counterExpenseDuplicateVoid:{version:1,eventId:'a'.repeat(64),shiftId:'shift',expenseNo:e.expenseNo,retainedExpenseNo:'PC-20261228-BBBBBBCCCC',paidPaise:10000}}:e);return ({docs:(r.name==='cashierShifts'?[{id:'active-control',...(sessionStorage.getItem('fixture-closed')?{status:'closed',activeShiftId:null,lastClosedShiftId:'shift'}:{status:'open',activeShiftId:'shift'})},{...fixtureShift,status:sessionStorage.getItem('fixture-closed')?'pending_review':'open',closingCash:Number(sessionStorage.getItem('fixture-manager-count')??115),lastManagerEventId:sessionStorage.getItem('fixture-manager-event')??undefined}]:(rows[r.name]??[])).map(snap),metadata:{fromCache:false,hasPendingWrites:false}});};
   const unexpected=async()=>{throw Error('unexpected legacy transaction')},deleteDoc=unexpected,updateDoc=unexpected,writeBatch=unexpected,serverTimestamp=()=>null;
   const runTransaction=async(_d:any,fn:any)=>{
     if(mode!=='books'||!sessionStorage.getItem('fixture-enable-review'))throw Error('unexpected legacy transaction');
     const writes:any[]=[];
     await fn({get:async(r:any)=>r.id==='active-control'?getDoc(r):snap({...fixtureShift,status:'pending_review',closingCash:Number(sessionStorage.getItem('fixture-manager-count')??115),lastManagerEventId:sessionStorage.getItem('fixture-manager-event')??undefined}),update:(r:any,data:any)=>writes.push({id:r.id,data})});
     sessionStorage.setItem('fixture-review-writes',JSON.stringify(writes));
   };
  `;
  const calls=`
   const httpsCallable=<Req,Res>(_f:any,name:string)=>async(payload:Req):Promise<{data:Res}>=>{
    const p=payload as any;
    if(name==='getCashierClosingSummary'){
     const mode=new URLSearchParams(location.search).get('mode');
     if(mode?.startsWith('exhibition')){if(p.eventId!=='expo-fixture'||p.shiftId!=='shift')throw Error('Unexpected event summary scope');sessionStorage.setItem('fixture-event-summary',JSON.stringify(p));}
     const leadership=mode==='leadership',live=['balance','owner-balance'].includes(mode??''),rotation=['rotation','auto-rotation','auto-rotation-invalid'].includes(mode??''),opening=leadership?75500:live?111000:rotation?11500:10000,cash=leadership?198000+Number(sessionStorage.getItem('fixture-new-cash')||'0'):live||rotation?0:3000,evidenceMode=sessionStorage.getItem('fixture-evidence-mode'),petty=leadership?5000:evidenceMode==='many'?3200:live||rotation?Number(sessionStorage.getItem('fixture-petty')||'0'):1500;
     sessionStorage.setItem('fixture-summary-reads',String(Number(sessionStorage.getItem('fixture-summary-reads')||'0')+1));
     const rows:any[]=[];
     if(live&&sessionStorage.getItem('fixture-paid'))rows.push({receiptNo:'PC-20261226-ABCDEF1234',category:'Fuel',paidPaise:10000,paidAt:1,source:'staff_request',paymentEvidence:'recorded_paid'});
     if(petty>rows.reduce((n,r)=>n+r.paidPaise,0))rows.push({receiptNo:'PC-20261226-FEDCBA',category:'Food & staff welfare',paidPaise:petty-rows.reduce((n,r)=>n+r.paidPaise,0),paidAt:1,source:'direct',paymentEvidence:'recorded_paid'});
     if(evidenceMode==='many'){rows.length=0;for(let i=0;i<30;i++)rows.push({receiptNo:null,category:'Unclassified',paidPaise:100,paidAt:1,source:'legacy_unknown',paymentEvidence:'status_unclear'});}
     const bySource:any={direct:{count:0,paidPaise:0},staff_request:{count:0,paidPaise:0},legacy_unknown:{count:0,paidPaise:0}};
     for(const row of rows){bySource[row.source].count++;bySource[row.source].paidPaise+=row.paidPaise;}
     const omittedCount=evidenceMode==='many'?2:0,omittedPaidPaise=omittedCount*100;
     if(omittedCount){bySource.legacy_unknown.count+=omittedCount;bySource.legacy_unknown.paidPaise+=omittedPaidPaise;}
     const expenseEvidence={rows,totalCount:rows.length+omittedCount,totalPaidPaise:petty,omittedCount,omittedPaidPaise,bySource,uncertainCount:evidenceMode==='many'?32:0,uncertainPaidPaise:evidenceMode==='many'?3200:0};
     if(evidenceMode==='bad')expenseEvidence.totalCount+=1;
     const result={version:1,shiftId:sessionStorage.getItem('fixture-bad-shift-summary')?'different-shift':p.shiftId,date:'2026-12-26',shiftStartedAt:1,openingCashPaise:opening,shift:{cash,upi:3300,card:1500,bank:0},today:{cash:5000,upi:4000,card:2000,bank:0},pettyCashPaise:petty,pettyCount:rows.length+omittedCount,todayPettyCashPaise:petty,expectedCashPaise:opening+cash-petty,otherCashMovements:sessionStorage.getItem('fixture-uncertain')?1:0,unresolvedPayments:0,businessDayChanged:false,reviewDigest:'a'.repeat(64),asOf:1,...(evidenceMode==='none'?{}:{expenseEvidence,automaticCloseEvidence:{version:1,unclearSourceCount:expenseEvidence.uncertainCount}})};
     if(sessionStorage.getItem('fixture-delay-next')){sessionStorage.removeItem('fixture-delay-next');await new Promise(r=>setTimeout(r,2400));}
     if(sessionStorage.getItem('fixture-summary-error'))throw Error('Synthetic summary unavailable');
     return {data:result as Res};
    }
    if(name==='openCashierShift'&&p.action==='list_current_handover_mismatches')return {data:{previousShiftId:'shift',rows:[],more:false} as Res};
    const recorded=JSON.parse(sessionStorage.getItem('fixture-calls')||'[]');
    if(name==='manageStaffCounterExpenses'&&p.action==='list'){const live=['balance','owner-balance'].includes(new URLSearchParams(location.search).get('mode')??''),pending=live&&!sessionStorage.getItem('fixture-paid')?[{id:'staff-payout',requesterUid:'staff',requesterName:'Synthetic staff',amountPaise:10000,category:'Fuel',description:'Delivery',proofReference:'',status:'pending',expenseNo:'',resolutionNote:'',createdAt:1}]:[];return {data:{own:JSON.parse(sessionStorage.getItem('fixture-requests')||'[]'),pending,canPay:live,activeShiftId:live?(sessionStorage.getItem('fixture-wrong-drawer')?'foreign-shift':'shift'):null,mayReview:live,payoutsEnabled:live,more:false} as Res};}
    recorded.push({name,payload:p});sessionStorage.setItem('fixture-calls',JSON.stringify(recorded));
    if(name==='manageStaffCounterExpenses'&&p.action==='request'){
     sessionStorage.setItem('fixture-requests',JSON.stringify([{id:'syn',requesterUid:'fixture',requesterName:'Synthetic staff',amountPaise:p.amount*100,category:p.category,description:p.description,proofReference:p.proofReference,status:'pending',expenseNo:'',resolutionNote:'',createdAt:1}]));
     return {data:{saved:true,status:'pending',id:'syn'} as Res};
    }
    if(name==='manageStaffCounterExpenses'&&p.action==='pay'){
     if(p.id!=='staff-payout'||p.shiftId!=='shift'||p.amountPaise!==10000)throw Error('Unexpected payout');
     if(!sessionStorage.getItem('fixture-paid')){sessionStorage.setItem('fixture-paid','yes');sessionStorage.setItem('fixture-petty',String(Number(sessionStorage.getItem('fixture-petty')||0)+p.amountPaise));}
     if(sessionStorage.getItem('fixture-lose-payout')){sessionStorage.removeItem('fixture-lose-payout');throw Error('Synthetic payout confirmation lost');}
     return {data:{saved:true,status:'paid',expenseNo:'PC-SYNTHETIC'} as Res};
    }
    if(name==='voidDuplicateCounterExpenses'){
     const result={shiftId:p.shiftId,retainedExpenseNo:p.retainedExpenseNo,duplicateExpenseNos:p.duplicateExpenseNos,paidPaise:10000,correctionPaise:20000,recordedBeforePaise:81000,recordedAfterPaise:101000,pettyBeforePaise:30000,pettyAfterPaise:10000,otherCashMovements:0,unresolvedPayments:0,businessDayChanged:false,reviewDigest:'c'.repeat(64)};
     if(p.shiftId!=='shift'||p.retainedExpenseNo!=='PC-20261228-BBBBBBCCCC'||JSON.stringify(p.duplicateExpenseNos)!==JSON.stringify(['PC-20261228-AAAAAA','PC-20261228-CCCCCC']))throw Error('Wrong receipt selection');
     if(p.action==='preview')return {data:{...result,ready:true,saved:false} as Res};
     if(p.reviewDigest!==result.reviewDigest||p.action!=='commit')throw Error('Wrong saved preview');
     if(!sessionStorage.getItem('fixture-duplicate-void')){sessionStorage.setItem('fixture-duplicate-void','yes');throw Error('Synthetic lost confirmation');}
     return {data:{...result,eventId:'a'.repeat(64),saved:true,replayed:true} as Res};
    }
    if(name==='manageCashierShiftIntervention'){
     if(p.action==='preview')return {data:{ready:true,shiftId:p.shiftId,kind:p.kind,closingCash:p.closingCash,previousClosingCash:sessionStorage.getItem('fixture-manager-count')===null?null:Number(sessionStorage.getItem('fixture-manager-count')),openingCash:100,reviewDigest:'b'.repeat(64),financeReviewOutstanding:true,electronicReviewRequired:true} as Res};
     if(p.action!=='commit'||p.reviewDigest!=='b'.repeat(64))throw Error('Unexpected manager action');
     sessionStorage.setItem('fixture-closed','yes');sessionStorage.setItem('fixture-manager-count',String(p.closingCash));sessionStorage.setItem('fixture-manager-event',p.kind==='emergency_close'?'synthetic-emergency-event':'synthetic-correction-event');
     if(mode==='manager'&&!sessionStorage.getItem('fixture-manager-response-lost')){sessionStorage.setItem('fixture-manager-response-lost','yes');throw Error('Synthetic lost response');}
     return {data:{saved:true,shiftId:p.shiftId,eventId:'synthetic-manager-event',status:'pending_review',financeReviewOutstanding:true,electronicReviewRequired:true} as Res};
    }
    if(name==='openCashierShift'&&['rotation','auto-rotation','auto-rotation-invalid'].includes(mode??'')){if(p.openingCash!==115)return{data:{opened:false,mismatchRecorded:true,mismatchId:'m1',previousShiftId:'shift',expectedCash:115,countedCash:p.openingCash} as Res};sessionStorage.setItem('fixture-rotation-open','yes');return{data:{opened:true,shiftId:'new-shift',handover:true} as Res};}
    if(name==='recordCashierPettyCash'&&['rotation','balance','owner-balance','exhibition'].includes(mode??'')){sessionStorage.setItem('fixture-petty',String(Number(sessionStorage.getItem('fixture-petty')||0)+p.amount*100));return{data:{recorded:true,id:'p1',expenseNo:'PC-1'} as Res};}

    if(name==='closeCashierShift'){
     if(p.autoBalanceVersion!==1)throw Error('New close must use versioned automatic check');
     const saved=sessionStorage.getItem('fixture-close-receipt');
     if(saved){const receipt=JSON.parse(saved);if(JSON.stringify(receipt.payload)!==JSON.stringify(p))throw Error('Changed closure replay');return{data:{closed:true,replayed:true,status:receipt.status} as Res};}
     const balanced=p.closingCash===115&&p.reconciliation.observedUpi===33&&p.reconciliation.observedCard===15;
     const status=balanced?'auto_closed':'pending_review';
     sessionStorage.setItem('fixture-closed','yes');
     sessionStorage.setItem('fixture-close-receipt',JSON.stringify({payload:p,status}));
     if(balanced)sessionStorage.setItem('fixture-auto-record',JSON.stringify({status,closingCash:p.closingCash,closedBy:'fixture',closedAt:{seconds:1,nanoseconds:0},automaticCounterReview:{version:1,scope:'store_drawer_checks',outcome:'balanced',reviewDigest:p.reconciliation.reviewDigest,reasons:[],unclearSourceCount:0,bankSettlementVerified:false},closingReconciliation:{version:1,shiftId:'shift',date:'2026-12-26',shiftStartedAt:Date.parse('2026-12-26T04:00:00Z'),asOf:Date.parse('2026-12-26T07:00:00Z'),openingCashPaise:10000,expectedCashPaise:11500,pettyCashPaise:1500,shift:{cash:3000,upi:3300,card:1500,bank:0},observedCashPaise:11500,observedUpiPaise:3300,observedCardPaise:1500,variances:{cashPaise:0,upiPaise:0,cardPaise:0},businessDayChanged:false,otherCashMovements:0,unresolvedPayments:0,reviewDigest:p.reconciliation.reviewDigest}}));
     if(sessionStorage.getItem('fixture-lose-close')){sessionStorage.removeItem('fixture-lose-close');throw Error('Lost synthetic close response');}
     return {data:{closed:true,status} as Res};
    }
    if(name==='saveExpenseEntry')return {data:{id:'new',expenseNo:'EXP-NEW'} as Res};
    throw Error('Unexpected synthetic call '+name);
   };
  `;
  let result=source.replace(/import\s*\{\s*observeComponentAuth\s*\}\s*from\s*'[^']+';/,`const observeComponentAuth=(_auth:any,cb:(user:any)=>void)=>{cb(_auth.currentUser);window.addEventListener('fixture-account-switch',()=>cb(_auth.currentUser));};`)
   .replace(/import\s*\{\s*auth,[^}]*\}\s*from\s*'[^']+';/,auth)
   .replace(/import\s*\{[^}]*\}\s*from\s*'firebase\/firestore';/,firestore)
   .replace(/import\s*\{\s*httpsCallable\s*\}\s*from\s*'firebase\/functions';/,calls);
  // Staff component imports auth,functions only. Above replacement matches it as well.
  return result;
 }
},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
try{
 const open=async(width,mode='shift')=>{const p=await browser.newPage({viewport:{width,height:850}});p.setDefaultTimeout(45000);await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto('http://127.0.0.1:'+port+'/?mode='+mode,{waitUntil:'commit',timeout:60000});return p;};
 const exhibition=await open(390,'exhibition');
 await exhibition.getByRole('button',{name:/January Expo cash counter.*I am at the counter/}).click();
 await exhibition.locator('.balance-hero strong').filter({hasText:/115[.]00/}).waitFor();
 assert.deepEqual(await exhibition.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-event-ready'))),{ready:true,id:'shift'});
 assert.deepEqual(await exhibition.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-event-summary'))),{shiftId:'shift',eventId:'expo-fixture'});
 await exhibition.getByRole('button',{name:/Add Expense/}).click();
 assert.equal(await exhibition.getByText('Check pending staff expenses first').count(),0);
 await exhibition.getByLabel('Expense category').selectOption('Water');
 await exhibition.getByLabel('Amount (₹)').fill('10');
 await exhibition.getByLabel('Purpose / description').fill('Booth water');
 exhibition.once('dialog',dialog=>dialog.accept());await exhibition.getByRole('button',{name:'Record cash expense'}).click();
 await exhibition.getByText(/Petty cash of.*recorded/).waitFor();
 const expense=await exhibition.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')).find(x=>x.name==='recordCashierPettyCash'));
 assert.equal(expense.payload.eventId,'expo-fixture');assert.equal(expense.payload.shiftId,'shift');
 assert.ok(await exhibition.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
 await exhibition.close();
 console.log('390px exhibition cashier panel exact event summary, drawer readiness and direct expense scope');
 for(const [width,mode] of [[390,'exhibition-shared-staff'],[1280,'exhibition-shared-owner']]){
  const shared=await open(width,mode);
  await shared.getByRole('button',{name:/January Expo cash counter.*Shared counter · bill ready/}).click();
  await shared.waitForFunction(()=>JSON.parse(sessionStorage.getItem('fixture-event-ready')||'{}').ready===true);
  assert.deepEqual(await shared.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-event-ready'))),{ready:true,id:'shift'});
  assert.equal(await shared.getByLabel('Opening cash float').count(),0);
  assert.equal(await shared.getByRole('button',{name:/Add Expense/}).count(),0);
  assert.equal(await shared.getByRole('button',{name:/Leave \/ Close counter/}).count(),mode==='exhibition-shared-owner'?1:0);
  if(mode==='exhibition-shared-staff'){
    await shared.getByText(/Bill from this shared counter without opening another float/).waitFor();
    assert.equal(await shared.evaluate(()=>sessionStorage.getItem('fixture-event-summary')),null);
    assert.equal(await shared.locator('.balance-hero').count(),0);
  }
  assert.equal(await shared.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')||'[]').length),0);
  assert.ok(await shared.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  await shared.close();console.log('PASS '+mode+' '+width+'px: same event drawer readiness, no second float, unchanged close/expense authority and private finance scope');
 }

 for(const width of [320,390,768,1280]){
  const autoRotate=await open(width,'auto-rotation');
  await autoRotate.getByRole('button',{name:/Store cash counter.*Log into cash counter/}).click();
  await autoRotate.locator('.handover-card').getByText('Automatically balanced',{exact:false}).waitFor();
  await autoRotate.getByLabel('Opening cash float').fill('115');
  await autoRotate.getByRole('button',{name:/Count & log into cash counter/}).click();
  await autoRotate.getByText(/Counter accepted. Physical cash matches/).waitFor();
  const autoCalls=await autoRotate.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')));
  assert.equal(autoCalls[0].payload.expectedPreviousShiftId,'shift');assert.equal(autoCalls[0].payload.openingCash,115);assert.ok(await autoRotate.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await autoRotate.close();
  if(width===390){
   const malformed=await open(width,'auto-rotation-invalid');await malformed.getByRole('button',{name:/Store cash counter/}).click();await malformed.locator('.handover-card').getByText(/Auto-close evidence unavailable/).waitFor();await malformed.getByLabel('Opening cash float').fill('115');assert.equal(await malformed.getByRole('button',{name:/Count & log into cash counter/}).isEnabled(),false);assert.equal(await malformed.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')||'[]').length),0);await malformed.close();
  }
  const rotate=await open(width,'rotation');await rotate.getByRole('button',{name:/Store cash counter.*Log into cash counter/}).click();await rotate.getByText('Previous counter closing',{exact:true}).waitFor();const opening=rotate.getByLabel('Opening cash float');await opening.fill('114');assert.equal(await rotate.getByRole('button',{name:/Record count difference/}).isEnabled(),false);await rotate.getByLabel('Reason for cash difference').fill('Physical recount differs by one rupee');await rotate.getByRole('button',{name:/Record count difference/}).click();await rotate.getByText(/Opening count difference recorded/).waitFor();assert.equal(await rotate.evaluate(()=>sessionStorage.getItem('fixture-rotation-open')),null);
  await opening.fill('115');await rotate.getByRole('button',{name:/Count & log into cash counter/}).click();await rotate.getByText(/Counter accepted. Physical cash matches/).waitFor();await rotate.getByRole('button',{name:/Add Expense/}).click();await rotate.getByLabel('Expense category').selectOption('Water');await rotate.getByLabel('Amount (₹)').fill('10');await rotate.getByLabel('Purpose / description').fill('Water can');rotate.once('dialog',dialog=>dialog.accept());await rotate.getByRole('button',{name:'Record cash expense'}).click();await rotate.getByText(/Petty cash of/).waitFor();const rotationCalls=await rotate.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')));assert.equal(rotationCalls[0].payload.expectedPreviousShiftId,'shift');assert.equal(rotationCalls[0].payload.openingCash,114);assert.equal(rotationCalls[1].payload.openingCash,115);assert.equal(rotationCalls[1].payload.mismatchReason,'');assert.equal(rotationCalls[2].payload.category,'Food & staff welfare');assert.equal(rotationCalls[2].payload.description,'Water: Water can');assert.equal(rotationCalls[2].payload.shiftId,'new-shift');assert.ok(await rotate.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await rotate.close();
  const live=await open(width,width===768||width===1280?'owner-balance':'balance');
  await live.getByRole('button',{name:/Store cash counter/}).click();
  await live.locator('.balance-hero strong').filter({hasText:/1,110[.]00/}).waitFor();
  assert.match(await live.locator('.balance-metrics').innerText(),/Opening float\n₹1,110/);
  await live.getByRole('button',{name:/Add Expense/}).click();
  await live.getByText('Check pending staff expenses first').waitFor();
  assert.equal(await live.getByRole('button',{name:/Request cash expense/}).count(),0);
  assert.equal(await live.getByRole('button',{name:/Direct expense/}).count(),0);
  await live.getByText(/If this expense is already requested above/).waitFor();
  assert.equal(await live.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')||'[]').length),0);
  // Keep an older in-flight summary while the actual confirmed payout triggers a newer summary.
  await live.evaluate(()=>sessionStorage.setItem('fixture-delay-next','yes'));
  await live.getByRole('button',{name:'Refresh counter balance'}).click();
  // Refresh loads the exact current drawer and remounts the compact expense panel.
  await live.getByText('Check pending staff expenses first').waitFor();
  live.once('dialog',dialog=>dialog.accept());await live.getByRole('button',{name:'Confirm paid'}).click();
  await live.getByText(/Cash payout recorded/).waitFor();
  await live.locator('.balance-hero strong').filter({hasText:/1,010[.]00/}).waitFor();
  await live.waitForTimeout(2600);assert.match(await live.locator('.balance-hero strong').innerText(),/1,010[.]00/);
  assert.match(await live.locator('.balance-metrics').innerText(),/Opening float\n₹1,110/);
  assert.match(await live.locator('.balance-metrics').innerText(),/Recorded petty\n− ₹100/);
  const paidList=live.getByRole('region',{name:'Recorded counter expenses'});
  await paidList.getByText('PC-20261226-ABCDEF1234',{exact:true}).waitFor();
  assert.equal(await paidList.locator('.paid-rows article').count(),1);
  assert.match(await paidList.innerText(),/Staff payout.*₹100/s);
  await live.evaluate(()=>sessionStorage.setItem('fixture-wrong-drawer','yes'));await live.getByRole('region',{name:'Add counter expense'}).getByRole('button',{name:/Refresh/}).click();await live.getByText(/not confirmed for this drawer/).waitFor();assert.equal(await live.getByRole('button',{name:'Record cash expense'}).isEnabled(),false);
  await live.evaluate(()=>sessionStorage.removeItem('fixture-wrong-drawer'));await live.getByRole('region',{name:'Add counter expense'}).getByRole('button',{name:/Refresh/}).click();
  await live.getByLabel('Expense category').selectOption('Water');await live.getByLabel('Amount (₹)').fill('10');await live.getByLabel('Purpose / description').fill('Water can');live.once('dialog',dialog=>dialog.accept());await live.getByRole('button',{name:'Record cash expense'}).click();
  await live.locator('.balance-hero strong').filter({hasText:/1,000[.]00/}).waitFor();
  assert.equal(await live.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')).filter(x=>x.name==='manageStaffCounterExpenses'&&x.payload.action==='pay').length),1);
  await paidList.getByText('PC-20261226-FEDCBA',{exact:true}).waitFor();assert.equal(await paidList.locator('.paid-rows article').count(),2);
  for(const mode of ['none','bad']){await live.evaluate(v=>sessionStorage.setItem('fixture-evidence-mode',v),mode);await live.getByRole('button',{name:'Refresh counter balance'}).click();await paidList.getByText(/itemized detail unavailable/).waitFor();assert.equal(await paidList.locator('.paid-rows article').count(),0);assert.match(await live.locator('.balance-hero strong').innerText(),/1,000[.]00/);}
  await live.evaluate(()=>sessionStorage.setItem('fixture-evidence-mode','many'));await live.getByRole('button',{name:'Refresh counter balance'}).click();
  await paidList.getByText(/32 expense record.*₹32.*unclear payment status/).waitFor();assert.equal(await paidList.locator('.paid-rows article').count(),3);await paidList.getByText(/2 older entries · ₹2 included/).waitFor();
  await paidList.getByRole('button',{name:'Show 27 more'}).click();assert.equal(await paidList.locator('.paid-rows article').count(),30);await paidList.getByRole('button',{name:'Show fewer'}).click();assert.equal(await paidList.locator('.paid-rows article').count(),3);
  assert.ok(await live.evaluate(()=>[...document.querySelectorAll('.balance-metrics b')].every(e=>e.scrollWidth<=e.clientWidth+1)&&document.documentElement.scrollWidth<=innerWidth+2),'compact amount overflow '+width);
  await live.evaluate(()=>sessionStorage.removeItem('fixture-evidence-mode'));
  await live.evaluate(()=>sessionStorage.setItem('fixture-uncertain','yes'));await live.getByRole('button',{name:'Refresh counter balance'}).click();await live.getByText(/Review needed.*other cash movement/).waitFor();assert.ok(await live.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  await live.evaluate(()=>sessionStorage.setItem('fixture-summary-error','yes'));await live.getByRole('button',{name:'Refresh counter balance'}).click();await live.getByText(/Cash estimate unavailable/).waitFor();assert.equal(await live.locator('.balance-hero strong').innerText(),'—');
  await live.evaluate(()=>{sessionStorage.removeItem('fixture-summary-error');sessionStorage.setItem('fixture-delay-next','yes')});await live.getByRole('button',{name:'Refresh counter balance'}).click();await live.evaluate(()=>{sessionStorage.setItem('fixture-uid','other-fixture');window.dispatchEvent(new Event('fixture-account-switch'))});await live.getByRole('button',{name:/Store cash counter.*Occupied/}).waitFor();await live.waitForTimeout(2600);assert.equal(await live.locator('.balance-hero strong').count(),0);await live.close();
  const recoveryPage=await open(width,'balance');
  await recoveryPage.getByRole('button',{name:/Store cash counter/}).click();
  await recoveryPage.getByRole('button',{name:/Add Expense/}).click();
  await recoveryPage.evaluate(()=>sessionStorage.setItem('fixture-lose-payout','yes'));
  recoveryPage.once('dialog',dialog=>dialog.accept());
  await recoveryPage.getByRole('button',{name:'Confirm paid',exact:true}).click();
  await recoveryPage.getByText(/Outcome not confirmed/).waitFor();
  await recoveryPage.getByRole('button',{name:/Leave \/ Close counter/}).click();
  await recoveryPage.getByText(/Resolve the saved staff expense in Add Expense before closing/).waitFor();
  assert.equal(await recoveryPage.getByText('Close the Store counter',{exact:true}).count(),0);
  assert.equal(await recoveryPage.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')||'[]').filter(x=>x.name==='closeCashierShift').length),0);
  await recoveryPage.reload();
  await recoveryPage.getByRole('region',{name:'Add counter expense'}).getByRole('button',{name:'Retry saved action'}).waitFor();
  await recoveryPage.getByRole('button',{name:'Retry saved action'}).click();
  await recoveryPage.getByText(/Cash payout recorded/).waitFor();
  await recoveryPage.locator('.balance-hero strong').filter({hasText:/1,010[.]00/}).waitFor();
  const recordedRecovery=await recoveryPage.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')||'[]').filter(x=>x.name==='manageStaffCounterExpenses'&&x.payload.action==='pay'));
  assert.equal(recordedRecovery.length,2);assert.deepEqual(recordedRecovery[0].payload,recordedRecovery[1].payload);
  await recoveryPage.getByRole('button',{name:/Leave \/ Close counter/}).click();
  await recoveryPage.getByText('Close the Store counter',{exact:true}).waitFor();
  assert.equal(await recoveryPage.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')||'[]').filter(x=>x.name==='closeCashierShift').length),0);
  await recoveryPage.close();
  if(width===390){
    const blockedStorage=await open(width,'balance');
    await blockedStorage.getByRole('button',{name:/Store cash counter/}).waitFor();
    await blockedStorage.evaluate(()=>{const real=Storage.prototype.getItem;Storage.prototype.getItem=function(k){if(k==='wellwith-staff-counter-expense-v1:fixture')throw Error('synthetic storage blocked');return real.call(this,k);};});
    await blockedStorage.getByRole('button',{name:/Store cash counter/}).click();
    await blockedStorage.getByText(/Resolve the saved staff expense in Add Expense/).waitFor();
    await blockedStorage.getByText(/Recovery storage unavailable. No new action will be sent/).waitFor();
    assert.equal(await blockedStorage.getByRole('button',{name:'Record cash expense'}).isEnabled(),false);
    await blockedStorage.getByRole('button',{name:/Leave \/ Close counter/}).click();
    assert.equal(await blockedStorage.getByText('Close the Store counter',{exact:true}).count(),0);
    assert.equal(await blockedStorage.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')||'[]').length),0);
    await blockedStorage.close();
  }
  const p=await open(width);
  await p.getByRole('button',{name:/Store cash counter/}).click();
  await p.getByRole('button',{name:/Close counter/}).click();
  await p.getByText('Expected counter cash*',{exact:true}).waitFor();assert.match(await p.locator('.closing-metrics').innerText(),/115\.00/);
  assert.equal(await p.getByRole('button',{name:'3 · Submit checks & close counter'}).isEnabled(),false);
  await p.getByLabel('Physical cash counted at close').fill('115');
  await p.getByLabel('Actual UPI collected (₹)').fill('33');
  await p.getByLabel('Actual card collected (₹)').fill('15');
  assert.ok(await p.getByRole('button',{name:'3 · Submit checks & close counter'}).isEnabled());
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'counter overflow '+width);
  p.once('dialog',dialog=>dialog.accept());
  await p.getByRole('button',{name:'3 · Submit checks & close counter'}).click();
  await p.getByText('Counter closed · Automatically balanced. No manager review required for these counter checks.').waitFor();
  await p.getByText(/Closed · Automatically balanced/).waitFor();
  const calls=await p.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')));
  assert.equal(calls.length,1);assert.equal(calls[0].name,'closeCashierShift');assert.deepEqual(calls[0].payload.reconciliation,{reviewDigest:'a'.repeat(64),observedUpi:33,observedCard:15});assert.equal(calls[0].payload.closingCash,115);assert.equal(calls[0].payload.autoBalanceVersion,1);
  await p.close();
  const mismatch=await open(width);
  await mismatch.getByRole('button',{name:/Store cash counter/}).click();await mismatch.getByRole('button',{name:/Close counter/}).click();
  await mismatch.getByLabel('Physical cash counted at close').fill('116');await mismatch.getByLabel('Actual UPI collected (₹)').fill('32');await mismatch.getByLabel('Actual card collected (₹)').fill('15');
  await mismatch.getByText(/Finance review may be required: Cash \/ UPI \/ card difference/).waitFor();
  assert.equal(await mismatch.getByRole('button',{name:'3 · Submit checks & close counter'}).isEnabled(),false);
  await mismatch.getByLabel(/Closing note/).fill('Synthetic offset tender discrepancy');mismatch.once('dialog',dialog=>dialog.accept());
  await mismatch.getByRole('button',{name:'3 · Submit checks & close counter'}).click();await mismatch.getByText(/Counter closed · Finance review required/).waitFor();
  assert.equal(await mismatch.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')).filter(x=>x.name==='closeCashierShift').length),1);await mismatch.close();
  if(width===390){
   const uncertainClose=await open(width);await uncertainClose.getByRole('button',{name:/Store cash counter/}).click();await uncertainClose.getByRole('button',{name:/Close counter/}).click();
   await uncertainClose.getByLabel('Physical cash counted at close').fill('115');await uncertainClose.getByLabel('Actual UPI collected (₹)').fill('33');await uncertainClose.getByLabel('Actual card collected (₹)').fill('15');
   await uncertainClose.evaluate(()=>sessionStorage.setItem('fixture-lose-close','yes'));uncertainClose.once('dialog',dialog=>dialog.accept());
   await uncertainClose.getByRole('button',{name:'3 · Submit checks & close counter'}).click();await uncertainClose.getByText(/Drawer action outcome not confirmed/).waitFor();
   await uncertainClose.reload();await uncertainClose.getByRole('button',{name:'Retry same drawer action'}).click();await uncertainClose.getByText(/Counter closed · Automatically balanced/).waitFor();
   const repeated=await uncertainClose.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')).filter(x=>x.name==='closeCashierShift'));assert.equal(repeated.length,2);assert.deepEqual(repeated[0].payload,repeated[1].payload);await uncertainClose.close();
  }
  const roleForWidth=({320:'super_admin',390:'owner',768:'manager',1280:'accounts'})[width];
   const l=await open(width,'leadership&role='+roleForWidth);await l.getByRole('button',{name:/Store cash counter.*Occupied/}).click();
   await l.locator('.balance-hero strong').filter({hasText:/^₹2,685\.00$/}).waitFor();
   assert.match(await l.locator('.balance-metrics').innerText(),/Opening float\n₹755/);assert.match(await l.locator('.balance-metrics').innerText(),/Cash received\n\+ ₹1,980/);assert.match(await l.locator('.balance-metrics').innerText(),/Recorded petty\n− ₹50/);
   assert.match(await l.locator('.balance-hero').innerText(),/Not a physical cash count/);
   assert.equal(await l.getByRole('region',{name:'Recorded counter expenses'}).count(),0);
   assert.equal(await l.getByRole('button',{name:/Add Expense/}).count(),0);
   await l.evaluate(()=>sessionStorage.setItem('fixture-new-cash','50000'));await l.getByRole('button',{name:'Refresh counter balance'}).click();await l.locator('.balance-hero strong').filter({hasText:/^₹3,185\.00$/}).waitFor();
   await l.evaluate(()=>sessionStorage.setItem('fixture-bad-shift-summary','yes'));await l.getByRole('button',{name:'Refresh counter balance'}).click();await l.getByText(/Cash estimate unavailable/).waitFor();assert.equal(await l.locator('.balance-hero strong').innerText(),'—');
   await l.evaluate(()=>{sessionStorage.removeItem('fixture-bad-shift-summary');sessionStorage.setItem('fixture-delay-next','yes')});const reads=await l.evaluate(()=>Number(sessionStorage.getItem('fixture-summary-reads')));
   await l.getByRole('button',{name:'Refresh counter balance'}).click();await l.waitForFunction(count=>Number(sessionStorage.getItem('fixture-summary-reads'))===count+1,reads);
   await l.evaluate(()=>{sessionStorage.setItem('fixture-role-override','telecaller');window.dispatchEvent(new Event('fixture-account-switch'))});
   await l.getByText(/This counter belongs to another cashier/).waitFor();await l.waitForTimeout(2600);
   assert.equal(await l.locator('.balance-hero strong').count(),0);assert.equal(await l.evaluate(()=>Number(sessionStorage.getItem('fixture-summary-reads'))),reads+1);
   assert.equal(await l.getByRole('button',{name:/Leave \/ Close counter/}).count(),0);assert.equal(await l.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')||'[]').length),0);
   assert.ok(await l.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await l.close();
   console.log('PASS '+roleForWidth+' foreign counter aggregates and refresh, private rows hidden, wrong shift and revoked role fail closed at '+width);
   const m=await open(width,'manager');await m.evaluate(()=>sessionStorage.setItem('wellwith-staff-counter-expense-v1:fixture',JSON.stringify({uid:'fixture',action:{action:'pay',id:'unrelated-saved-payment',shiftId:'historical-other-shift',amountPaise:100}})));await m.getByRole('button',{name:/Store cash counter/}).click();await m.getByRole('button',{name:/Close counter/}).click();await m.getByLabel('Physical cash counted at close').fill('0');await m.getByLabel(/Closing note/).fill('Synthetic detailed emergency count reason');assert.equal(await m.getByLabel('Actual UPI collected (₹)').count(),0);await m.getByText(/Electronic checks outstanding/i).waitFor();assert.ok(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  m.once('dialog',dialog=>dialog.accept());await m.getByRole('button',{name:'Emergency close counter',exact:true}).click();await m.getByText(/Manager action not confirmed/).waitFor();await m.reload();await m.getByRole('button',{name:'Retry same manager action'}).click();await m.getByText(/Emergency physical cash count recorded/).waitFor();const callsM=await m.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')));assert.equal(callsM.length,3);assert.deepEqual(callsM[1].payload,callsM[2].payload);assert.equal(callsM[1].payload.closingCash,0);assert.equal(Object.hasOwn(callsM[1].payload,'observedUpi'),false);await m.close();
  const b=await open(width,'books');await b.getByRole('button',{name:'Cash Control',exact:true}).click();await b.getByRole('button',{name:'Manager action',exact:true}).click();await b.getByLabel('Physical cash count (₹)').fill('0');await b.getByLabel('Mandatory reason').fill('Synthetic manager emergency closure');b.once('dialog',dialog=>dialog.accept());await b.getByRole('button',{name:'Emergency close & submit for review'}).click();await b.getByText(/Emergency physical cash count recorded/).waitFor();await b.getByRole('button',{name:'Manager action',exact:true}).click();await b.getByLabel('Physical cash count (₹)').fill('5');await b.getByLabel('Mandatory reason').fill('Synthetic pending cash count correction');b.once('dialog',dialog=>dialog.accept());await b.getByRole('button',{name:'Save audited cash-count correction'}).click();await b.getByText(/Audited physical count correction saved/).waitFor();const callsB=await b.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')));assert.deepEqual(callsB.map(x=>x.payload.action),['preview','commit','preview','commit']);assert.equal(callsB[3].payload.kind,'cash_count_correction');assert.equal(callsB[3].payload.closingCash,5);assert.ok(await b.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Books overflow '+width);
  await b.getByText(/No cashier-submitted UPI\/card evidence/).waitFor();
  await b.evaluate(()=>sessionStorage.setItem('fixture-enable-review','yes'));
  b.once('dialog',async dialog=>{assert.match(dialog.message(),/manually verifying.*UPI and card/);await dialog.dismiss();});
  await b.getByRole('button',{name:'Review & save',exact:true}).click();assert.equal(await b.evaluate(()=>sessionStorage.getItem('fixture-review-writes')),null);
  await b.evaluate(()=>sessionStorage.setItem('fixture-manager-count','6'));
  b.once('dialog',dialog=>dialog.accept());await b.getByRole('button',{name:'Review & save',exact:true}).click();await b.getByText(/Physical closing count or manager event changed/).waitFor();assert.equal(await b.evaluate(()=>sessionStorage.getItem('fixture-review-writes')),null);
  await b.evaluate(()=>{sessionStorage.setItem('fixture-manager-count','5');sessionStorage.setItem('fixture-manager-event','synthetic-concurrent-event');});
  b.once('dialog',dialog=>dialog.accept());await b.getByRole('button',{name:'Review & save',exact:true}).click();await b.getByText(/Physical closing count or manager event changed/).waitFor();assert.equal(await b.evaluate(()=>sessionStorage.getItem('fixture-review-writes')),null);
  await b.evaluate(()=>sessionStorage.setItem('fixture-manager-event','synthetic-correction-event'));
  b.once('dialog',dialog=>dialog.accept());await b.getByRole('button',{name:'Review & save',exact:true}).click();await b.getByText(/reconciled. Variance/).waitFor();
  const reviewWrites=await b.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-review-writes')));assert.equal(reviewWrites[0].data.status,'reviewed');assert.equal(reviewWrites[0].data.reviewedBy,'fixture');assert.equal(Object.hasOwn(reviewWrites[0].data,'closingCash'),false);assert.equal(Object.hasOwn(reviewWrites[0].data,'closingReconciliation'),false);
  await b.evaluate(()=>{sessionStorage.setItem('fixture-normal-review','yes');sessionStorage.setItem('fixture-manager-count','100');sessionStorage.removeItem('fixture-manager-event');sessionStorage.removeItem('fixture-review-writes');});await b.reload();await b.getByRole('button',{name:'Cash Control',exact:true}).click();await b.getByText(/Cashier-submitted Store counter check/).waitFor();assert.equal(await b.getByText(/No cashier-submitted UPI\/card evidence/).count(),0);
  b.once('dialog',async dialog=>{await dialog.dismiss();throw Error('Clean normal review unexpectedly prompted');});await b.getByRole('button',{name:'Review & save',exact:true}).click();await b.getByText(/reconciled. Variance/).waitFor();assert.equal(await b.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-review-writes'))[0].data.status),'reviewed');await b.close();
  const e=await open(width,'expenses');
  await e.getByRole('button',{name:'＋ Expense'}).click();
  const form=e.getByRole('region',{name:'Record expense'});
  await form.getByLabel(/Category/).selectOption('cat');await form.getByLabel(/Description/).fill('Synthetic finance expense');await form.getByLabel(/Amount/).fill('10');await form.getByLabel(/Payment method/).selectOption('Card');
  assert.ok(await e.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'expense overflow '+width);
  await form.getByRole('button',{name:'Save expense'}).click();await e.getByText('Expense EXP-NEW recorded.').waitFor();
  const creation=await e.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')));assert.equal(creation[0].payload.form.paymentMode,'Card');
  assert.match(await e.locator('.register-bottom').innerText(),/50 displayed/);
  await e.getByRole('button',{name:'Show 50 more'}).click();assert.match(await e.locator('.register-bottom').innerText(),/64 displayed/);
  await e.getByRole('button',{name:'Counter cash',exact:true}).click();
  assert.match(await e.locator('.register-bottom').innerText(),/1 displayed/);
  if(width<=650){await e.locator('.expense-mobile-list .expense-card-main').click();}else{await e.getByRole('button',{name:'View',exact:true}).click();}
  await e.getByText('Recorded counter cash cannot be edited or deleted.',{exact:false}).waitFor();
  assert.equal(await e.getByRole('button',{name:'Edit expense',exact:true}).count(),0);
  assert.equal(await e.getByRole('button',{name:/Delete legacy expense/}).count(),0);
  await e.close();
  const v=await open(width,'void-expenses');await v.getByRole('button',{name:'Counter cash',exact:true}).click();
  assert.match(await v.locator('.register-bottom').innerText(),/3 displayed.*₹100[.]00 effective total/);
  assert.match(await v.locator('.stats').innerText(),/Today · recorded.*₹100[.]00/is);
  if(width<=650){await v.locator('.expense-mobile-list .expense-card-main').filter({hasText:'PC-20261228-AAAAAA'}).click();}
  else{await v.locator('tbody tr').filter({hasText:'PC-20261228-AAAAAA'}).getByRole('button',{name:'View',exact:true}).click();}
  await v.getByText('Voided duplicate · effective ₹0').waitFor();await v.getByText(/Retained receipt PC-20261228-BBBBBBCCCC/).waitFor();
  assert.equal(await v.getByRole('button',{name:'Approve expense'}).count(),0);assert.equal(await v.getByRole('button',{name:'Edit expense'}).count(),0);assert.equal(await v.getByRole('button',{name:'Delete legacy expense'}).count(),0);
  assert.ok(await v.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'void receipt overflow '+width);
  await v.getByRole('button',{name:'Close expense details'}).click();
  if(width<=650)assert.equal(await v.locator('.expense-mobile-list').getByText('Voided duplicate',{exact:true}).count(),2);
  else assert.equal(await v.locator('tbody').getByText('Voided duplicate',{exact:true}).count(),2);
  await v.close();
  const fix=await open(width,'correction-expenses');await fix.getByRole('button',{name:'Counter cash',exact:true}).click();
  if(width<=650){await fix.locator('.expense-mobile-list .expense-card-main').filter({hasText:'PC-20261228-AAAAAA'}).click();}
  else{await fix.locator('tbody tr').filter({hasText:'PC-20261228-AAAAAA'}).getByRole('button',{name:'View',exact:true}).click();}
  await fix.getByRole('button',{name:'Correct duplicate receipt',exact:true}).click();
  const correction=fix.getByRole('region',{name:'Correct duplicate counter expense'});
  await correction.getByLabel('Duplicate receipt 2 (optional)').fill('PC-20261228-CCCCCC');
  await correction.getByLabel('Retain actual paid staff receipt').fill('PC-20261228-BBBBBBCCCC');await correction.getByLabel('Correction reason').fill('Synthetic owner confirmed only one actual delivery payment');
  await correction.getByRole('button',{name:'Review exact receipts'}).click();await correction.getByText('After correction',{exact:true}).waitFor();assert.match(await correction.locator('.amounts').innerText(),/810[.]00.*1,010[.]00/s);
  fix.once('dialog',dialog=>dialog.dismiss());await correction.getByRole('button',{name:'Confirm duplicate record correction'}).click();assert.equal(await fix.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')).filter(v=>v.name==='voidDuplicateCounterExpenses'&&v.payload.action==='commit').length),0);
  fix.once('dialog',dialog=>dialog.accept());await correction.getByRole('button',{name:'Confirm duplicate record correction'}).click();await correction.getByText(/Correction outcome not confirmed/).waitFor();
  await fix.reload();await correction.getByRole('button',{name:'Retry same correction'}).click();await correction.getByText(/Correction confirmed/).waitFor();
  const commits=await fix.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')).filter(v=>v.name==='voidDuplicateCounterExpenses'&&v.payload.action==='commit'));assert.equal(commits.length,2);assert.deepEqual(commits[0].payload,commits[1].payload);
  await correction.getByRole('button',{name:'Close',exact:true}).click();await fix.getByRole('button',{name:'Counter cash',exact:true}).click();assert.match(await fix.locator('.register-bottom').innerText(),/3 displayed.*₹100[.]00 effective total/);
  assert.ok(await fix.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'correction confirmation overflow '+width);await fix.close();
  const f=await open(width,'noncounter');await f.getByRole('button',{name:/Store cash counter.*Occupied/}).click();assert.equal(await f.getByRole('button',{name:/Add Expense/}).count(),0);assert.equal(await f.getByRole('button',{name:/Record cash expense/}).count(),0);
  await f.getByRole('button',{name:/Small expenses \/ counter cash/}).click();
  await f.getByRole('button',{name:/Request cash expense/}).click();
  await f.getByLabel('Amount (₹)').fill('12.50');await f.getByLabel('Purpose',{exact:true}).fill('Synthetic courier');
  await f.getByRole('button',{name:'Submit request'}).click();await f.getByText('Request submitted. No cash has been deducted yet.').waitFor();
  assert.ok(await f.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'staff expense overflow '+width);
  assert.equal(await f.getByRole('button',{name:'Confirm paid',exact:true}).count(),0);
  await f.close();console.log(width+'px: reconciled counter payload, explicit expense method, bounded/mobile register, immutable paid detail, staff request only; no overflow.');
 }
}finally{await browser.close();await vite.close();}
