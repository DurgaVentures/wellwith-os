import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
const pw=await import(process.env.PLAYWRIGHT_CORE_PATH||'playwright-core');
const chromium=pw.chromium??pw.default?.chromium;
const port=Number(process.env.CASHIER_BROWSER_PORT||5192);
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port,strictPort:true},plugins:[{
 name:'cashier-expense-fixture',enforce:'pre',transform(source,id){
  if(id.endsWith('/src/main.ts'))return `import{mount}from'svelte';import Shift from './modules/pos/CashierShiftPanel.svelte';import Expenses from './modules/expenses/Expenses.svelte';import Staff from './modules/expenses/StaffCounterExpenses.svelte';import './styles/global.css';const mode=new URLSearchParams(location.search).get('mode');const target=document.getElementById('app');target.classList.add('page-content');mount(mode==='expenses'?Expenses:mode==='staff'?Staff:Shift,{target});`;
  if(!['CashierShiftPanel.svelte','Expenses.svelte','StaffCounterExpenses.svelte'].some(f=>id.endsWith('/'+f)))return;
  const auth=`const auth={currentUser:{uid:'fixture',displayName:'Synthetic staff'}},db={},functions={};`;
  const firestore=`
   const snap=(data:any)=>({id:data?.id??'fixture',exists:()=>data!==null,data:()=>data});
   const collection=(_d:any,name:string,...args:any[])=>({name,args}),doc=(_d:any,name:string,id:string)=>({name,id});
   const query=(r:any,..._args:any[])=>r,where=(...v:any[])=>v,orderBy=(...v:any[])=>v,limit=(...v:any[])=>v;
   const role=new URLSearchParams(location.search).get('mode')==='expenses'?'owner':'cashier';
   const fixtureShift={id:'shift',cashierUid:'fixture',cashierName:'Synthetic cashier',status:sessionStorage.getItem('fixture-closed')?'pending_review':'open',openingCash:100,closedAtClient:'2026-12-26T12:00:00Z',closingCash:115,openedAtClient:'2026-12-26T08:00:00Z'};
   const getDoc=async(r:any)=>r.name==='users'?snap({role,status:'active',displayName:'Synthetic staff'}):r.name==='cashierShifts'&&r.id==='active-control'?snap(sessionStorage.getItem('fixture-closed')?{status:'closed',activeShiftId:null,lastClosedShiftId:'shift'}:{status:'open',activeShiftId:'shift'}):r.name==='cashierShifts'?snap({...fixtureShift,status:sessionStorage.getItem('fixture-closed')?'pending_review':'open'}):snap(null);
   const rows:Record<string,any[]>={
    expenseCategories:[{id:'cat',businessUnit:'general',category:'Office supplies',subcategories:[]}],
    expenses:[{id:'pc',expenseNo:'PC-FIX',expenseDate:'2026-12-26',businessUnit:'store',category:'Other',description:'Synthetic counter payout',totalAmount:15,paidAmount:15,paymentStatus:'paid',paymentMode:'Cash',cashierShiftId:'shift',recordedFrom:'cashier_shift',reviewStatus:'pending_review',supplierInvoiceNo:'PROOF'},...Array.from({length:63},(_,i)=>({id:'e'+i,expenseNo:'EXP-'+i,expenseDate:'2026-12-26',businessUnit:'general',category:'Office supplies',description:'Synthetic office expense '+i,totalAmount:5,paidAmount:5,paymentMode:'UPI',paymentStatus:'paid',reviewStatus:'approved'}))]};
   const getDocs=async(r:any)=>({docs:(rows[r.name]??[]).map(snap)});
   const runTransaction=async()=>{throw Error('unexpected legacy transaction')},deleteDoc=runTransaction,updateDoc=runTransaction,writeBatch=runTransaction,serverTimestamp=()=>null;
  `;
  const calls=`
   const httpsCallable=<Req,Res>(_f:any,name:string)=>async(payload:Req):Promise<{data:Res}>=>{
    const p=payload as any;
    if(name==='getCashierClosingSummary')return {data:{version:1,shiftId:'shift',date:'2026-12-26',shiftStartedAt:1,openingCashPaise:10000,shift:{cash:3000,upi:3300,card:1500,bank:0},today:{cash:5000,upi:4000,card:2000,bank:0},pettyCashPaise:1500,pettyCount:1,todayPettyCashPaise:1500,expectedCashPaise:11500,otherCashMovements:0,unresolvedPayments:0,businessDayChanged:false,reviewDigest:'a'.repeat(64),asOf:1} as Res};
    const recorded=JSON.parse(sessionStorage.getItem('fixture-calls')||'[]');
    if(name==='manageStaffCounterExpenses'&&p.action==='list')return {data:{own:JSON.parse(sessionStorage.getItem('fixture-requests')||'[]'),pending:[],canPay:false,activeShiftId:null,mayReview:false,payoutsEnabled:false,more:false} as Res};
    recorded.push({name,payload:p});sessionStorage.setItem('fixture-calls',JSON.stringify(recorded));
    if(name==='manageStaffCounterExpenses'&&p.action==='request'){
     sessionStorage.setItem('fixture-requests',JSON.stringify([{id:'syn',requesterUid:'fixture',requesterName:'Synthetic staff',amountPaise:p.amount*100,category:p.category,description:p.description,proofReference:p.proofReference,status:'pending',expenseNo:'',resolutionNote:'',createdAt:1}]));
     return {data:{saved:true,status:'pending',id:'syn'} as Res};
    }
    if(name==='closeCashierShift'){sessionStorage.setItem('fixture-closed','yes');return {data:{closed:true,status:'pending_review'} as Res};}
    if(name==='saveExpenseEntry')return {data:{id:'new',expenseNo:'EXP-NEW'} as Res};
    throw Error('Unexpected synthetic call '+name);
   };
  `;
  let result=source.replace(/import\s*\{\s*observeComponentAuth\s*\}\s*from\s*'[^']+';/,`const observeComponentAuth=(_auth:any,cb:(user:any)=>void)=>cb({uid:'fixture'});`)
   .replace(/import\s*\{\s*auth,[^}]*\}\s*from\s*'[^']+';/,auth)
   .replace(/import\s*\{[^}]*\}\s*from\s*'firebase\/firestore';/,firestore)
   .replace(/import\s*\{\s*httpsCallable\s*\}\s*from\s*'firebase\/functions';/,calls);
  // Staff component imports auth,functions only. Above replacement matches it as well.
  return result;
 }
},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
try{
 const open=async(width,mode='shift')=>{const p=await browser.newPage({viewport:{width,height:850}});p.setDefaultTimeout(18000);await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto('http://127.0.0.1:'+port+'/?mode='+mode);return p;};
 for(const width of [320,390,768,1280]){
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
  await p.getByText('Counter closed. Cash and payment checks are saved for Accounts / Manager review.').waitFor();
  const calls=await p.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')));
  assert.equal(calls.length,1);assert.equal(calls[0].name,'closeCashierShift');assert.deepEqual(calls[0].payload.reconciliation,{reviewDigest:'a'.repeat(64),observedUpi:33,observedCard:15});assert.equal(calls[0].payload.closingCash,115);
  await p.close();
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
  const f=await open(width,'staff');
  await f.getByRole('button',{name:/Small expenses \/ counter cash/}).click();
  await f.getByRole('button',{name:/Request cash expense/}).click();
  await f.getByLabel('Amount (₹)').fill('12.50');await f.getByLabel('Purpose',{exact:true}).fill('Synthetic courier');
  await f.getByRole('button',{name:'Submit request'}).click();await f.getByText('Request submitted. No cash has been deducted yet.').waitFor();
  assert.ok(await f.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'staff expense overflow '+width);
  assert.equal(await f.getByRole('button',{name:'Confirm paid',exact:true}).count(),0);
  await f.close();console.log(width+'px: reconciled counter payload, explicit expense method, bounded/mobile register, immutable paid detail, staff request only; no overflow.');
 }
}finally{await browser.close();await vite.close();}
