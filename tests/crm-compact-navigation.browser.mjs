import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=Number(process.env.CRM_NAV_BROWSER_PORT||5196);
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
sales[0].invoiceIssueDate='2026-12-27';sales[0].saleDate='2026-12-26';for(const l of leads){l.createdAt={seconds:1730000000};l.assignedToUid=l.id==='lead37'?'other':'fixture';l.source='Walk-in';l.priority='normal';l.followUpDate=today;}
const datasets={customers,products,sales,leads,marketingCampaigns,purchaseInvoices,supplierDebitNotes,expenses,users,auditLogs,expenseCategories,salesReturns};
export const collection=(_db,...parts)=>parts.join('/');export const doc=(_db,...parts)=>parts.join('/');
export const where=(field,op,value)=>({type:'where',field,op,value});export const limit=(n)=>({type:'limit',n});export const orderBy=(...v)=>({type:'sort',v});export const query=(ref,...filters)=>({ref,filters});export const startAfter=()=>({type:'cursor'});
export const getDoc=async(ref)=>{if(ref==='users/fixture')return {exists:()=>true,data:()=>({role:window.__fixtureRoleOverride||new URLSearchParams(location.search).get('role')||'owner',status:'active',displayName:'Fixture'})};const [name,id]=ref.split('/');const original=(datasets[name]??[]).find(d=>d.id===id);const v=original&&name==='leads'&&window.__changeLeadNumber?{...original,mobile:'9999000001'}:original;return {id,exists:()=>!!v,metadata:{fromCache:false,hasPendingWrites:false},data:()=>v??{}};};export const getDocsFromServer=(...args)=>getDocs(...args);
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
 if(name==='manageCrmAutomation'&&payload.action==='callerRosterStatus'){(window.__reads??=[]).push({name,payload});return{data:{version:0,featureReady:false,roster:{kind:'legacy'},candidates:[{uid:'fixture',name:'Fixture Owner',role:'owner'}]}};}
 if(name==='manageCrmAutomation'&&payload.action==='status'){(window.__reads??=[]).push({name,payload});return{data:{version:0,ready:false,roundRobinWorkloadEnabled:false,staleEnabled:false,overdueEnabled:false,reorderEnabled:false,staleSlaMinutes:30,reorderDays:28,eligibleProductIds:[],products:[{id:'product1',name:'Product 01',sku:'SKU-01'}]}};}
 (window.__calls??=[]).push({name,payload});throw Error('Synthetic fixture refuses writes or outbound actions');};`;
const modules=`import CrmLeads from './modules/crm/CrmLeads.svelte';`;
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-crm-nav-vite',server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'report-promotion-fixture',enforce:'pre',resolveId(id){if(['firebase/firestore','firebase/functions','firebase/auth'].includes(id))return '\0fixture-data';},load(id){if(id==='\0fixture-data')return fixtures;},transform(source,id){if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';${modules}import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><div class="page-content" id="fixture"></div></main></div>';mount(CrmLeads,{target:document.getElementById('fixture')});`;if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture'}},db={},functions={},hasConfig=true;`;if(id.endsWith('/services/firebase/componentAuth.ts'))return `export function observeComponentAuth(auth,cb){queueMicrotask(()=>cb(auth.currentUser));return ()=>{};}`;}},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});const screens=process.env.SCREENSHOT_DIR;
async function pageFor(width,module,suffix=''){const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(45000);await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto(`http://127.0.0.1:${port}/?module=${module}${suffix}`,{waitUntil:"domcontentloaded",timeout:90000});return p;}
async function photo(p,name){if(screens)await p.screenshot({path:`${screens}/${name}.png`,fullPage:false});}
async function overflow(p,label){assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),`${label}: document overflow`);const actions=await p.evaluate(()=>window.__calls??[]);assert.ok(actions.every(c=>['list'].includes(c.payload.action)),`${label}: attempted mutation`);}
try{
 const cached=await pageFor(390,'crm','&role=owner');
 const cachedNav=cached.getByRole('navigation',{name:'CRM workspace'}),cachedQueue=cached.getByRole('region',{name:'Call Now queue'});
 await cachedQueue.locator('article.smart-call-row').first().waitFor();
 const reads=()=>cached.evaluate(()=>(window.__reads??[]).filter(x=>x.name==='readCrmCallingQueuePage').length);
 assert.equal(await reads(),3);
 await cachedNav.getByRole('button',{name:/^All Leads/}).click();
 await cached.getByRole('heading',{name:'All Leads',exact:true}).waitFor();
 await cached.locator('button:visible').filter({hasText:'Open lead'}).first().waitFor();
 await cachedNav.getByRole('button',{name:/^Call Now/}).click();
 await cachedQueue.getByText(/verify to call/).waitFor();
 assert.equal(await reads(),3,'Passive Call Now reopen must reuse display-only cache');
 await cached.evaluate(()=>window.__changeLeadNumber=true);
 await cachedQueue.locator('article.smart-call-row').first().getByRole('button',{name:'Call Now',exact:true}).click();
 await cached.getByText(/Lead assignment or primary number changed/).first().waitFor();
 assert.equal(await reads(),6,'Cached action must obtain three fresh tier pages before exact lead verification');
 assert.equal(await cached.getByRole('dialog').count(),0,'Changed contact must never open dial panel');
 assert.equal(await cached.evaluate(()=>window.__directWrites??0),0);
 await cached.evaluate(()=>window.dispatchEvent(new Event('offline')));
 await cachedQueue.getByText(/Queue not verified/).waitFor();assert.equal(await cachedQueue.locator('article.smart-call-row').count(),0);
 assert.equal(await reads(),6,'Offline invalidation must never poll');
 await cachedNav.getByRole('button',{name:/^All Leads/}).click();await cached.getByRole('heading',{name:'All Leads',exact:true}).waitFor();
 await cached.evaluate(()=>window.__fixtureRoleOverride='hr');await cachedNav.getByRole('button',{name:/^Call Now/}).click();
 await cached.getByText(/CRM access is unavailable/).waitFor();assert.equal(await cachedQueue.locator('article.smart-call-row').count(),0);
 assert.equal(await reads(),6,'Role denial cannot expose cached queue or fetch tiers');
 console.log('PASS actual browser passive reopen: 3 instead of 6 tier requests, fresh action +3, changed contact no dial, offline/role denial clear rows');
 await cached.close();
 const widths=(process.env.CRM_NAV_WIDTHS||'320,375,390,430,768,1280').split(',').map(Number);
 for(const width of widths){
  for(const role of ['super_admin','owner','manager','marketing','telecaller','cashier']){
   const p=await pageFor(width,'crm','&role='+role);const nav=p.getByRole('navigation',{name:'CRM workspace'});
   await nav.waitFor();const find=(n)=>nav.getByRole('button',{name:n,exact:true});const group=(name)=>nav.getByRole('group',{name});
   const management=['super_admin','owner','manager','marketing'].includes(role),personal=role==='telecaller';
   const work=group('Workspace views'), tools=find('Tools');
   await p.getByRole('heading',{name:'Call Now',exact:true}).first().waitFor();assert.equal(await work.getByRole('button',{name:/^Call Now/}).getAttribute('aria-pressed'),'true');
   // New Call Now is a compact single-row tab strip, with real accessible controls.
   const primary=work.getByRole('button');assert.equal(await primary.count(),4);
   assert.deepEqual(await work.locator('.tab-label').allTextContents(),['Call Now','All Leads','Converted','Tools']);
   const geometry=await work.evaluate(el=>{const b=[...el.querySelectorAll('button')].map(x=>x.getBoundingClientRect());const labels=[...el.querySelectorAll('.tab-label')];return {sizes:b.map(r=>[r.width,r.height]),allOneRow:b.every(r=>Math.abs(r.top-b[0].top)<1),tap:b.every(r=>r.height>=44&&r.width>=44),labelsFit:labels.every(l=>l.scrollWidth<=l.clientWidth+1)};});
   assert.ok(geometry.allOneRow&&geometry.tap&&geometry.labelsFit,role+' compact tabs must fit at '+width+': '+JSON.stringify(geometry));
   const calling=p.getByRole('region',{name:'Call Now queue'});const first=calling.locator('article.smart-call-row').first();await first.waitFor();
   assert.ok(await calling.getByRole('textbox',{name:'Search calling queue'}).isVisible());assert.ok(await calling.getByRole('button',{name:'Start calling session'}).isVisible());assert.ok(await calling.getByRole('checkbox',{name:/Auto-dial/}).isVisible());
   const rowBox=await first.boundingBox();assert.ok(rowBox&&rowBox.y<=430&&rowBox.height<=120,role+' '+width+' first lead too far down/oversized: '+JSON.stringify(rowBox));
   const call=first.getByRole('button',{name:'Call Now',exact:true});const wa=first.getByRole('button',{name:/Find WhatsApp chat/});for(const action of [call,wa]){const size=await action.boundingBox();assert.ok(size&&size.width>=44&&size.height>=44,'Lead controls must retain 44px targets');}
   assert.ok(await first.locator('.smart-lead-link small').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Mobile number must not break/clamp');
   assert.ok(await first.locator('.smart-row-context').isVisible()&&await first.locator('.smart-row-priority').isVisible(),'Outcome and priority visible');
   await overflow(p,role+' compact calling '+width);console.log('CALL NOW DENSITY',role,width,Math.round(rowBox.y),Math.round(rowBox.height));

   await tools.click();const menu=group('CRM tools');assert.equal(await menu.getByRole('button',{name:/^Team & Assignment/}).count(),management?1:0);assert.equal(await menu.getByRole('button',{name:'Reports & Quality',exact:true}).count(),management?1:0);assert.equal(await menu.getByRole('button',{name:'My Workbench',exact:true}).count(),personal?1:0);await tools.click();
   for(const [name,heading,tool] of [[/^All Leads/,'All Leads',false],[/^Follow-ups/,'Follow-ups',true],[/^Converted \/ Post-sale/,'Post-Sale Follow-ups',false],...(personal?[[/^My Workbench$/,'My Workbench',true]]:[])]){
     if(tool){await tools.click();await menu.getByRole('button',{name}).click();assert.equal(await tools.getAttribute('aria-expanded'),'false');}else{await work.getByRole('button',{name}).click();assert.equal(await work.getByRole('button',{name}).getAttribute('aria-pressed'),'true');}
     await p.getByRole('heading',{name:heading,exact:true}).first().waitFor();
     assert.ok(await nav.evaluate(n=>n.scrollWidth<=n.clientWidth+1),role+' nav overflow '+width);await overflow(p,role+' '+heading+' '+width);
   }
   if(management){await tools.click();await menu.getByRole('button',{name:/^Team & Assignment/}).click();await p.getByRole('heading',{name:'Team & Assignment',exact:true}).waitFor();await tools.click();await menu.getByRole('button',{name:'Manager Centre'}).click();await p.getByRole('heading',{name:'Manager Control Centre',exact:true,level:1}).waitFor();await tools.click();await menu.getByRole('button',{name:'Reports & Quality',exact:true}).click();await p.getByRole('heading',{name:'Reports & Data Quality',exact:true}).first().waitFor();assert.equal(await menu.count(),0);await work.getByRole('button',{name:/^All Leads/}).click();await p.getByRole('heading',{name:'All Leads',exact:true}).waitFor();}
   else {assert.equal(await menu.count(),0);}
   assert.equal(await p.evaluate(()=>window.__directWrites??0),0);assert.equal(await p.evaluate(()=>window.__calls?.length??0),0);await overflow(p,role+' '+width);console.log('PASS',width,role,'original CRM views and role-aware navigation, no writes');await p.close();
  }
 }
}finally{await browser.close();await vite.close();}
