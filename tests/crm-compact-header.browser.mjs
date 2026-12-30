import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=Number(process.env.CRM_HEADER_BROWSER_PORT||5226);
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
export const getDoc=async(ref)=>{if(ref==='users/fixture')return {exists:()=>true,data:()=>({role:new URLSearchParams(location.search).get('role')||'owner',status:'active',displayName:'Fixture'})};const [name,id]=ref.split('/');const v=(datasets[name]??[]).find(d=>d.id===id);return {id,exists:()=>!!v,data:()=>v??{}};};export const getDocsFromServer=(...args)=>getDocs(...args);
export const getDocFromServer=getDoc;
export const getDocs=async(ref)=>{const key=typeof ref==='string'?ref:ref.ref;let data=[...(datasets[key]??[])];for(const f of ref.filters??[]){if(f.type==='where'&&f.op==='==')data=data.filter(d=>d[f.field]===f.value);if(f.type==='limit')data=data.slice(0,f.n);}return{metadata:{fromCache:false},docs:data.map(x=>({id:x.id,data:()=>x}))};};
export const onAuthStateChanged=(auth,cb)=>{queueMicrotask(()=>cb(auth.currentUser));return ()=>{};};
export const serverTimestamp=()=>({seconds:1730000000});export const setDoc=async()=>{window.__directWrites=(window.__directWrites??0)+1;throw Error('Fixture rejects writes');};export const updateDoc=setDoc;export const runTransaction=setDoc;export const addDoc=setDoc;export const deleteDoc=setDoc;export const writeBatch=setDoc;export const increment=(n)=>n;
const readRoles=()=>new URLSearchParams(location.search).get('role')||'owner';
export const httpsCallable=(_f,name)=>async(payload)=>{
 if(name==='readCrmCallingQueuePage'){(window.__reads??=[]).push({name,payload});if(location.search.includes('queuefallback=1')){const e=Error('Synthetic missing indexed service');e.code='functions/not-found';throw e;}const date=new Date(Date.now()+19800000).toISOString().slice(0,10),visible=leads.filter(l=>readRoles()!=='telecaller'||l.assignedToUid==='fixture'),rows=visible.filter(l=>['new','contacted','follow_up'].includes(l.stage)&&!String(l.leadNo??'').startsWith('PS-')&&(payload.tier==='new'?l.stage==='new'&&!l.followUpDate:payload.tier==='overdue'?l.followUpDate&&l.followUpDate<date:l.followUpDate===date)).map(l=>({...l,createdAtMs:typeof l.createdAt?.seconds==='number'?l.createdAt.seconds*1000:Date.now()}));return{data:{rows,complete:true,nextCursor:null,totalLeadRecords:visible.length,convertedLeadStatusRecords:visible.filter(l=>l.stage==='converted').length}};}
 if(name==='manageMyCrmAlerts'&&payload.action==='list'){(window.__reads??=[]).push({name,payload});return{data:{rows:location.search.includes('stage3test=1')?[{id:'alert',type:'overdue_follow_up',leadId:'lead0',name:'Customer 01',dueAtMs:Date.now()}]:[],more:false}};}
 if(name==='manageCrmReorderFollowUps'&&payload.action==='list'){(window.__reads??=[]).push({name,payload});return{data:{rows:location.search.includes('stage3test=1')?[{id:'reorder',customerName:'Customer 01',mobile:'9000900000',dueAtMs:Date.now(),deliveredAtMs:Date.now()-28*86400000,products:[{productId:'product1',sku:'SKU-01',quantity:2}],conversationId:'synthetic-conversation'}]:[],nextCursor:null,held:0}};}
 if(name==='manageCrmReorderFollowUps'&&payload.action==='open'&&location.search.includes('stage3test=1')){(window.__reads??=[]).push({name,payload});return{data:{conversationId:'synthetic-conversation',products:[{productId:'product1',sku:'SKU-01',quantity:2}]}};}
 if(name==='manageWhatsAppSalesDesk'&&location.search.includes('stage3test=1')){(window.__reads??=[]).push({name,payload});if(payload.action==='profile')return{data:{primaryMobile:'9000900000',leadId:'lead0',version:'fixture',orderReady:true,missingLead:false,details:{name:'Customer 01',address:'Synthetic verified address',pincode:'575002',city:'Mangaluru',state:'Karnataka',alternateMobile:''}}};if(payload.action==='catalogue')return{data:{products:[{id:'product1',name:'Product 01',sku:'SKU-01'}],nextCursor:null}};throw Error('No synthetic order confirmation or outbound message');}
 if(name==='manageCrmAutomation'&&payload.action==='status'){(window.__reads??=[]).push({name,payload});return{data:{version:0,ready:false,roundRobinWorkloadEnabled:false,staleEnabled:false,overdueEnabled:false,reorderEnabled:false,staleSlaMinutes:30,reorderDays:28,eligibleProductIds:[],products:[{id:'product1',name:'Product 01',sku:'SKU-01'}]}};}
 (window.__calls??=[]).push({name,payload});throw Error('Synthetic fixture refuses writes or outbound actions');};`;
const modules=`import CrmLeads from './modules/crm/CrmLeads.svelte';`;
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-crm-header-vite',server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'report-promotion-fixture',enforce:'pre',resolveId(id){if(['firebase/firestore','firebase/functions','firebase/auth'].includes(id))return '\0fixture-data';},load(id){if(id==='\0fixture-data')return fixtures;},transform(source,id){if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';${modules}import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><header class="topbar"><div class="shell-nav-toggle">☰</div><span class="mobile-brand">WELLWITH OS</span><div class="topbar-right"><button class="sign-out-button">Sign out</button><span class="avatar">S</span></div></header><div class="page-content" id="fixture"></div></main><nav class="mobile-bottom-nav" aria-label="Fixture main navigation"><button><span class="bottom-nav-icon">⌂</span>Home</button><button><span class="bottom-nav-icon">▥</span>Dashboard</button><button><span class="bottom-nav-icon">◇</span>Items</button><button><span class="bottom-nav-icon">≡</span>Menu</button></nav></div>';mount(CrmLeads,{target:document.getElementById('fixture')});`;if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture'}},db={},functions={},hasConfig=true;`;if(id.endsWith('/services/firebase/componentAuth.ts'))return `export function observeComponentAuth(auth,cb){queueMicrotask(()=>cb(auth.currentUser));return ()=>{};}`;}},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});const screens=process.env.SCREENSHOT_DIR;
async function pageFor(width,module,suffix=''){const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(45000);await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto(`http://127.0.0.1:${port}/?module=${module}${suffix}`,{waitUntil:"domcontentloaded",timeout:90000});return p;}
async function photo(p,name){if(screens)await p.screenshot({path:`${screens}/${name}.png`,fullPage:false});}
async function overflow(p,label){assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),`${label}: document overflow`);const actions=await p.evaluate(()=>window.__calls??[]);assert.ok(actions.every(c=>['list'].includes(c.payload.action)),`${label}: attempted mutation`);}

try {
 const widths=(process.env.CRM_HEADER_WIDTHS||'320,390,768,1280').split(',').map(Number);
 const roles=(process.env.CRM_HEADER_ROLES||'owner,manager,super_admin,cashier,telecaller').split(',');
 for(const width of widths)for(const role of roles){
  const p=await pageFor(width,'crm','&role='+role);
  try{
   const nav=p.getByRole('navigation',{name:'CRM workspace'});await nav.waitFor();
   const header=p.locator('.crm-page-heading');await header.getByRole('heading',{name:'Call Now',exact:true}).waitFor();await nav.getByRole('button',{name:/^All Leads/}).click();await header.getByRole('heading',{name:'All Leads',exact:true}).waitFor();
   const controls=p.locator('.crm-queue-controls:visible').first();await controls.waitFor();
   const first=p.locator('.mobile-manager-card:visible, .telecaller-lead-card:visible, .table-panel:visible tbody tr').first();await first.waitFor();
   const geometry=await p.evaluate(()=>{
    const rc=(el)=>{const r=el.getBoundingClientRect();return {top:Math.round(r.top),bottom:Math.round(r.bottom),height:Math.round(r.height),width:Math.round(r.width)};};
    const vis=(q)=>[...document.querySelectorAll(q)].find(e=>e.getClientRects().length&&e.getBoundingClientRect().height);
    const h=vis('.crm-page-heading'),n=vis('nav[aria-label="CRM workspace"]'),q=vis('.crm-queue-controls'),l=vis('.mobile-manager-card,.telecaller-lead-card,.table-panel tbody tr'),bottom=vis('.mobile-bottom-nav'),topbar=vis('.topbar'),metrics=vis('.crm-leads-overview,.telecaller-kpis');
    return {header:rc(h),title:rc(h.firstElementChild),titleFlex:getComputedStyle(h.firstElementChild).flex,headingDisplay:getComputedStyle(h).display,nav:rc(n),queue:rc(q),lead:rc(l),metrics:rc(metrics),topbar:rc(topbar),fold:bottom?rc(bottom).top:innerHeight};
   });
   console.log('LAYOUT',width,role,JSON.stringify(geometry));
   if(process.env.CRM_HEADER_BASELINE==='1'){await photo(p,`crm-header-before-${width}-${role}`);continue;}
   // No fake scroll-to or layout measurement after clicking: initial fold.
   assert.ok(geometry.header.height<=(width<=650?94:120), 'compact heading '+JSON.stringify(geometry));
   assert.ok(geometry.header.top<=geometry.topbar.bottom+35,'page starts near shell');
   assert.ok(geometry.nav.top<geometry.fold,'Work Queue starts above fold');
   assert.ok(geometry.queue.bottom<geometry.fold,'search and filters visible without scrolling');
   assert.ok(geometry.lead.top<geometry.fold,'first real lead starts above fold');
   assert.ok(geometry.metrics.height<=(width<=650?125:100),'compact daily metrics');
   const add=header.getByRole('button',{name:/Add lead/});assert.ok(await add.isVisible());assert.ok(await add.isEnabled());
   const tools=header.locator('details.crm-heading-tools'),expected=role==='super_admin'?3:['owner','manager'].includes(role)?2:role==='telecaller'?1:0;
   if(expected){
    assert.equal(await tools.count(),1);assert.equal(await tools.getAttribute('open'),null);assert.equal(await tools.locator('button:visible').count(),0);
    const summary=tools.locator('summary');await summary.focus();await summary.press('Enter');assert.ok(await tools.evaluate(el=>el.open));assert.equal(await tools.locator('button:visible').count(),expected);
    assert.equal(await tools.getByRole('button',{name:'Sync past POS customers',exact:true}).count(),['super_admin','owner','manager'].includes(role)?1:0);
    assert.equal(await tools.getByRole('button',{name:'Sync exhibition conversions',exact:true}).count(),role==='super_admin'?1:0);
    const menu=tools.locator('.crm-heading-tool-list');assert.ok(await menu.evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1;}),'Tools must remain within viewport');
    const csv=tools.getByRole('button',{name:'Export CSV',exact:true});assert.ok(await csv.isEnabled());
    for(const [name,pattern] of [['Sync past POS customers',/Create one CRM follow-up lead/],['Sync exhibition conversions',/Reconcile existing Exhibition CRM leads/]]){
     const button=tools.getByRole('button',{name,exact:true});if(await button.count()){let seen='';p.once('dialog',async d=>{seen=d.message();await d.dismiss();});await button.click();assert.match(seen,pattern);}
    }
    const download=p.waitForEvent('download');await csv.click();const file=await download;assert.match(file.suggestedFilename(),/^wellwith-crm-leads-/);
    assert.equal(await p.getByRole('button',{name:'Export CSV',exact:true}).filter({visible:true}).count(),1);
    const search=controls.getByRole('textbox').first();await search.fill('No such synthetic lead');assert.ok(await csv.isDisabled());await search.fill('');assert.ok(await csv.isEnabled());
    await summary.focus();await summary.press('Enter');assert.equal(await tools.getAttribute('open'),null);
   }else{assert.equal(await tools.count(),0);assert.equal(await p.getByRole('button',{name:'Export CSV',exact:true}).filter({visible:true}).count(),0);}
   await add.click();const form=p.getByRole('dialog',{name:'Add new lead'});await form.waitFor();await form.getByRole('button',{name:'Cancel',exact:true}).click();
   assert.equal(await p.evaluate(()=>window.__directWrites??0),0);assert.equal(await p.evaluate(()=>window.__calls?.length??0),0);
   await overflow(p,role+' '+width);await photo(p,`crm-header-after-${width}-${role}`);console.log('PASS compact CRM header',width,role);
  }finally{await p.close();}
 }
}finally{await browser.close();await vite.close();}
