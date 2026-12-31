import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=Number(process.env.WA_CRM_CONTEXT_BROWSER_PORT||5197);
const fixtures=`
const seq=(n)=>String(n).padStart(2,'0');const today=new Date().toISOString().slice(0,10);
const customers=Array.from({length:41},(_,i)=>({id:'c'+(i+1),name:'Customer '+seq(i+1),mobile:'987650'+String(i+1).padStart(4,'0'),mobileNormalized:'987650'+String(i+1).padStart(4,'0'),type:i===39?'online':i===40?'b2b':'retail',crmSegmentChannel:i===39?'online':i===40?'b2b':i===38?'exhibition':'store',acquisitionChannel:'store',gstin:'',status:'active',city:'Mangaluru',state:'Karnataka',stateCode:'29',billingAddress:'Fixture address'}));
const products=Array.from({length:38},(_,i)=>({id:'p'+(i+1),name:'Product '+seq(i+1),sku:'SKU-'+seq(i+1),gstRate:5,purchaseCost:125,unit:'pcs',status:'active',category:'Fixture Category',subcategory:'Bottle',hsnCode:'12345678',onlinePrice:220,minimumOnlinePrice:180}));
const sales=Array.from({length:38},(_,i)=>({id:'sale'+(i+1),invoiceNo:'INV-'+seq(i+1),customerId:'c'+(i+1),customerName:'Customer '+seq(i+1),customerMobile:customers[i].mobile,customerStateCode:'29',customerState:'Karnataka',channel:'store',status:'completed',paymentMode:'UPI',paymentStatus:'paid',paidAmount:210,balanceDue:0,total:210,saleDate:today,items:[{productId:'p'+(i+1),productName:'Product '+seq(i+1),sku:'SKU-'+seq(i+1),category:'Fixture Category',subcategory:'Bottle',quantity:1,unit:'pcs',unitPrice:210,masterUnitPrice:210,lineTotal:210,gstRate:5,hsn:'12345678',saleUnit:'pack',costSnapshot:{unitCost:125,lineCost:125},gstSnapshot:{taxableValue:200,cgst:5,sgst:5,igst:0,totalTax:10,grossValue:210}}]}));
const marketingCampaigns=Array.from({length:38},(_,i)=>({id:'campaign'+(i+1),campaignCode:'MKT-'+seq(i+1),name:'Campaign '+seq(i+1),platform:i%2===0?'Meta Ads':'Google Ads',objective:'WhatsApp conversations',resultMetric:'conversations',geography:'Mangaluru',status:i%2===0?'active':'paused',startDate:today,dailyBudget:100,spend:120,totalBudget:500,impressions:1000,reach:900,clicks:20,conversations:10,leads:4,orders:2,revenue:300,updatedAt:{seconds:1730000000,nanoseconds:0}}));
const recommendationCampaigns=Array.from({length:38},(_,i)=>({id:'rec'+(i+1),name:'Recommendation '+seq(i+1),type:'cross_sell',rules:[{triggerProductId:'p1',recommendedProductId:'p2'}],headline:'Fixture headline',message:'Fixture description',ctaLabel:'Add product',active:true,startsAt:'',endsAt:'',priority:10,impressions:10,accepted:2,dismissed:8}));
const purchaseInvoices=Array.from({length:13},(_,i)=>({id:'purchase'+i,purchaseNo:'PUR-'+seq(i+1),supplierInvoiceNo:'SI-'+seq(i+1),supplierId:'s1',supplierName:'Supplier 01',supplierGstin:'29ABCDE1234F1Z5',invoiceDate:today,status:'active',taxType:'same',totalAmount:131.25,items:[{productId:'p1',productName:'Product 01',sku:'SKU-01',quantity:1,unitCost:125,gstRate:5,hsn:'12345678'}]}));
const supplierDebitNotes=Array.from({length:6},(_,i)=>({id:'return'+i,debitNoteNo:'DN-'+seq(i+1),purchaseNo:'PUR-'+seq(i+1),supplierName:'Supplier 01',supplierGstin:'29ABCDE1234F1Z5',purchaseInvoiceId:'purchase'+i,productName:'Product 01',sku:'SKU-01',quantity:1,unitCost:125,gstRate:5,taxableAmount:125,taxAmount:6.25,totalAmount:131.25,returnDate:today,taxType:'same'}));
const expenses=Array.from({length:13},(_,i)=>({id:'expense'+i,expenseNo:'EXP-'+seq(i+1),expenseDate:today,date:today,category:'Fixture',description:'Fixture expense',status:'paid',paymentStatus:'paid',taxableAmount:100,gstAmount:5,totalAmount:105,gstRate:5,itcEligible:false,paymentMode:'Cash'}));
const leads=customers.slice(0,38).map((c,i)=>({id:'lead'+i,customerId:c.id,leadNo:'LEAD-'+seq(i+1),name:c.name,mobile:c.mobile,source:'Store',stage:'new',assignedTo:'Fixture User',createdAt:{toDate:()=>new Date()}}));
const users=[{id:'fixture',uid:'fixture',displayName:'Root Fixture',role:'super_admin',status:'active',email:'root@example.invalid'},...Array.from({length:38},(_,i)=>({id:'u'+(i+1),uid:'u'+(i+1),displayName:'Staff '+seq(i+1),email:'staff'+(i+1)+'@example.invalid',role:'telecaller',status:'active'}))];
const auditLogs=Array.from({length:38},(_,i)=>({id:'audit'+i,action:'User update '+seq(i+1),actorName:'Root Fixture',targetUid:'u'+(i+1),targetName:'Staff '+seq(i+1),createdAt:{seconds:1730000000+i}}));
const expenseCategories=Array.from({length:40},(_,i)=>({id:'expensecat'+i,businessUnit:i<38?'general':'store',category:'Category '+seq(i+1),subcategories:['Fixture expense '+seq(i+1)]}));
const salesReturns=Array.from({length:38},(_,i)=>({id:'r'+i,returnNo:'RET-'+seq(i+1),creditNoteNo:'CN-'+seq(i+1),saleId:'sale'+(i+1),invoiceNo:'INV-'+seq(i+1),customerName:'Customer '+seq(i+1),productName:'Product '+seq(i+1),sku:'SKU-'+seq(i+1),batchNo:'B'+seq(i+1),quantity:1,totalAmount:210,returnDate:today,restockStatus:'restocked'}));
sales[0].invoiceIssueDate='2026-12-27';sales[0].saleDate='2026-12-26';for(const l of leads){l.createdAt={seconds:1730000000};l.assignedToUid=l.id==='lead37'?'other':'fixture';l.source='Walk-in';l.priority='normal';l.followUpDate=today;l.lastCallOutcome=l.id==='lead0'?'no_answer':l.id==='lead1'?'busy':l.id==='lead2'?'':l.id==='lead37'?'interested':'answered';l.callCount=1;}
const datasets={customers,products,sales,leads,marketingCampaigns,purchaseInvoices,supplierDebitNotes,expenses,users,auditLogs,expenseCategories,salesReturns};
export const collection=(_db,...parts)=>parts.join('/');export const doc=(_db,...parts)=>parts.join('/');
export const where=(field,op,value)=>({type:'where',field,op,value});export const limit=(n)=>({type:'limit',n});export const orderBy=(...v)=>({type:'sort',v});export const query=(ref,...filters)=>({ref,filters});export const startAfter=()=>({type:'cursor'});
export const getDoc=async(ref)=>{if(ref==='users/fixture')return {exists:()=>true,data:()=>({role:new URLSearchParams(location.search).get('role')||'owner',status:'active',displayName:'Fixture'})};const [name,id]=ref.split('/');const v=(datasets[name]??[]).find(d=>d.id===id);return {id,exists:()=>!!v,data:()=>v??{}};};export const getDocFromServer=async(ref)=>{if(ref.startsWith('leads/')&&window.__reassignDuringRoute)throw Error('Denied reassigned lead');const result=await getDoc(ref);return {...result,metadata:{fromCache:false}};};
export const getDocsFromServer=(...args)=>getDocs(...args);
export const getDocs=async(ref)=>{const key=typeof ref==='string'?ref:ref.ref;let data=[...(datasets[key]??[])];for(const f of ref.filters??[]){if(f.type==='where'&&f.op==='==')data=data.filter(d=>d[f.field]===f.value);if(f.type==='limit')data=data.slice(0,f.n);}return{metadata:{fromCache:false},docs:data.map(x=>({id:x.id,data:()=>x}))};};
export const getAuth=()=>({currentUser:{uid:'fixture'}});export const onAuthStateChanged=(auth,cb)=>{queueMicrotask(()=>cb(auth.currentUser));return ()=>{};};export const onIdTokenChanged=(auth,cb)=>{const event=()=>cb(auth.currentUser);window.addEventListener('fixture-auth',event);queueMicrotask(event);return ()=>window.removeEventListener('fixture-auth',event);};export const onSnapshot=()=>()=>{};
export const serverTimestamp=()=>({seconds:1730000000});export const setDoc=async()=>{window.__directWrites=(window.__directWrites??0)+1;throw Error('Fixture rejects writes');};export const updateDoc=setDoc;export const runTransaction=setDoc;export const addDoc=setDoc;export const deleteDoc=setDoc;export const writeBatch=setDoc;export const increment=(n)=>n;
export const httpsCallable=(_f,name)=>async(payload)=>{
 (window.__calls??=[]).push({name,payload});
 if(name==='readCrmCallingQueuePage'&&['overdue','today','new'].includes(payload.tier)){
   const role=new URLSearchParams(location.search).get('role'),date=new Date(Date.now()+19800000).toISOString().slice(0,10),visible=leads.filter(l=>role!=='telecaller'||l.assignedToUid==='fixture');
   const rows=visible.filter(l=>['new','contacted','follow_up'].includes(l.stage)&&(payload.tier==='new'?l.stage==='new'&&!l.followUpDate:payload.tier==='overdue'?l.followUpDate&&l.followUpDate<date:l.followUpDate===date)).map(l=>({...l,createdAtMs:l.createdAt.seconds*1000}));
   return {data:{rows,complete:true,nextCursor:null,totalLeadRecords:visible.length,convertedLeadStatusRecords:0}};
 }
 if(name==='manageMyCrmAlerts'&&payload.action==='list')return {data:{rows:[],more:false}};
 if(name==='readCrmReporting'&&payload.action==='leadStatuses')return {data:{rows:payload.leadIds.map(id=>({id,status:'unknown'}))}};
 if(name==='getWhatsAppCrmLeadContext'){
   const mode=window.__crmMode;
   if(mode==='slow') await new Promise(r=>{window.__releaseSlow=r;});
   if(mode==='error')throw Error('Synthetic network error');
   if(mode==='null'||window.__role==='denied'||payload.conversationId!==window.__conversations[0].id)return {data:{lead:null}};
   return {data:{lead:{leadId:'lead0',stage:'follow_up',lastCallOutcome:'busy',...(window.__role==='cashier'?{}:{verifiedStatus:'won'})}}};
 }
 if(name==='manageWhatsAppSalesDesk'&&payload.action==='profile')throw Error('Synthetic profile identity unavailable');
 if(name==='manageWhatsAppInbox'){
  if(payload.action==='list')return {data:{conversations:window.__conversations}};
  if(payload.action==='messages')return {data:{messages:[]}};
  if(payload.action==='listStaff')return {data:{staff:[]}};
  if(payload.action==='getCustomerContext')return {data:{identityStatus:'unmatched',customer:null,orders:[],history:[],ledger:{outstanding:0,customerCredit:0}}};
  if(payload.action==='pushStatus')return {data:{enabled:false}};
  if(['markRead','listInternalNotes'].includes(payload.action))return {data:{notes:[]}};
 }
 if(name==='manageWhatsAppTemplates')return {data:{templates:[]}};
 throw Error('Synthetic fixture refuses writes or outbound actions');
};`;

const vite=await createServer({configFile:false,cacheDir:'/tmp/wa-crm-context-vite',server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'wa-crm-fixture',enforce:'pre',resolveId(id){if(['firebase/firestore','firebase/functions','firebase/auth'].includes(id))return '\0fixture-data';},load(id){if(id==='\0fixture-data')return fixtures;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount,unmount} from 'svelte';import Inbox from './modules/whatsapp/WhatsAppInbox.svelte';import CrmLeads from './modules/crm/CrmLeads.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';import {auth} from './services/firebase/client';document.getElementById('app').innerHTML='<div class="app-frame whatsapp-focus"><main class="main-area"><section class="page-content" id="fixture"></section></main></div>';const target=document.getElementById('fixture');let component=mount(Inbox,{target});window.addEventListener('wellwith:navigate-module',async e=>{if(e.detail.key==='crm'){await unmount(component);document.querySelector('.app-frame').classList.remove('whatsapp-focus');component=mount(CrmLeads,{target});}});window.__switchAccount=()=>{auth.currentUser={uid:'other',getIdTokenResult:async()=>({claims:{role:'telecaller'}})};window.dispatchEvent(new Event('fixture-auth'));};`;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture',getIdTokenResult:async()=>({claims:{role:window.__role==='denied'?'telecaller':window.__role}})}},db={},functions={},app=null,hasConfig=true;`;
 if(id.endsWith('/services/firebase/componentAuth.ts'))return `export function observeComponentAuth(auth,cb){queueMicrotask(()=>cb(auth.currentUser));return ()=>{};}`;
}},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
const now=new Date().toISOString(),conv=(id,name,num)=>({id:id.repeat(64),waId:num,customerName:name,lastMessageAt:now,lastInboundAt:now,lastMessagePreview:'Fixture',unreadCount:0,assignedToName:'',assignedToUid:'',status:'resolved'});
const conversations=[conv('a','First fixture','919000012400'),conv('b','Second fixture','919000012401')];
async function page(width,role){
 const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(90000);p.on("pageerror",e=>console.error("PAGE ERROR",e.message));p.on("console",m=>{if(m.type()==="error")console.error("BROWSER",m.text());});
 await p.addInitScript(({conversations,role})=>{window.__conversations=conversations;window.__role=role;window.__calls=[];window.__crmMode='good';},{conversations,role});
 await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await p.goto('http://127.0.0.1:'+port+'/?role='+(role==='denied'?'telecaller':role),{waitUntil:'domcontentloaded',timeout:180000});return p;
}
async function choose(p,name,width){await p.locator('.conversation').filter({hasText:name}).click();if(width<=1050)await p.getByRole('button',{name:'Customer details',exact:true}).click();}
async function back(p,width){if(width<=1050)await p.getByRole('button',{name:'Back to chat',exact:true}).click();if(width<=760)await p.getByRole('button',{name:'Back to conversations',exact:true}).click();}
function card(p){return p.getByRole('region',{name:'CRM lead status'});}
async function check(p){assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));assert.equal(await p.evaluate(()=>window.__directWrites||0),0);assert.ok(await p.evaluate(()=>window.__calls.every(c=>['getWhatsAppCrmLeadContext','manageWhatsAppInbox','manageWhatsAppTemplates'].includes(c.name)||c.name==='manageWhatsAppSalesDesk'&&c.payload.action==='profile'||c.name==='readCrmCallingQueuePage'&&['overdue','today','new'].includes(c.payload.tier)||c.name==='manageMyCrmAlerts'&&c.payload.action==='list'||c.name==='readCrmReporting'&&c.payload.action==='leadStatuses'&&c.payload.leadIds.length<=25)));}
try{
 for(const width of (process.env.WA_CRM_CONTEXT_RACE_ONLY?[]:[320,390,768,1280])){
  const p=await page(width,'cashier');await choose(p,'First fixture',width);
  await card(p).getByText('Follow-up',{exact:true}).waitFor();await card(p).getByText('Busy',{exact:true}).waitFor();
  assert.equal(await card(p).getByText('Resolved',{exact:true}).count(),0);
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='getWhatsAppCrmLeadContext').length),1);
  await check(p);await card(p).getByRole('button',{name:'Open CRM lead'}).click();
  await p.getByRole('region',{name:'Lead details'}).waitFor();assert.ok(await p.getByRole('region',{name:'Lead details'}).getByRole('heading',{name:'Customer 01',exact:true}).isVisible());
  await check(p);await p.close();
  const o=await page(width,'owner');await choose(o,'First fixture',width);await card(o).getByLabel('Lead status: Won',{exact:true}).waitFor();await check(o);await o.close();
  const d=await page(width,'denied');await choose(d,'First fixture',width);await card(d).getByText('CRM link unavailable',{exact:true}).waitFor();assert.equal(await card(d).getByRole('button',{name:'Open CRM lead'}).count(),0);
  await d.evaluate(()=>window.__crmMode='error');await card(d).getByRole('button',{name:'Refresh CRM lead'}).click();await card(d).getByText('CRM link could not be checked. Retry.').waitFor();
  await check(d);await d.close();console.log(width+'px allowed CRM navigation and denied/error no leak PASS');
 }
 const p=await page(1280,'telecaller');await p.evaluate(()=>window.__crmMode='slow');await choose(p,'First fixture',1280);await p.waitForFunction(()=>typeof window.__releaseSlow==='function');
 await p.evaluate(()=>window.__crmMode='good');await choose(p,'Second fixture',1280);await card(p).getByText('CRM link unavailable',{exact:true}).waitFor();await p.evaluate(()=>window.__releaseSlow());await p.waitForTimeout(100);assert.equal(await card(p).getByText('Busy',{exact:true}).count(),0);assert.equal(await card(p).getByLabel('Lead status: Won',{exact:true}).count(),0);
 await p.evaluate(()=>window.__crmMode='good');await choose(p,'First fixture',1280);await card(p).getByText('Busy',{exact:true}).waitFor();
 await p.evaluate(()=>window.__switchAccount());await card(p).getByText('CRM link unavailable',{exact:true}).waitFor();assert.equal(await card(p).getByRole('button',{name:'Open CRM lead'}).count(),0);await check(p);await p.close();
 const r=await page(390,'telecaller');await choose(r,'First fixture',390);await card(r).getByText('Busy',{exact:true}).waitFor();await r.evaluate(()=>window.__reassignDuringRoute=true);await card(r).getByRole('button',{name:'Open CRM lead'}).click();await r.getByText('Linked CRM lead is no longer available.').waitFor();assert.equal(await r.getByRole('region',{name:'Lead details'}).count(),0);await check(r);await r.close();console.log('Rapid switch, account switch and reassignment during CRM fresh read PASS');
}finally{await browser.close();await vite.close();}
