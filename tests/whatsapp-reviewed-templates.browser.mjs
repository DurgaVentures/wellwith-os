import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
import {EXHIBITION_INSTALL_TEMPLATE} from '../functions/src/whatsapp/exhibitionInstallTemplateDraft.ts';
import {REVIEWED_ORDER_TEMPLATES} from '../functions/src/whatsapp/reviewedOrderTemplates.ts';
const fixture=`const httpsCallable=(_:unknown,name:string)=>async(data:any)=>{
 const w=window as any;w.__calls.push({name,data});if(name!=='manageWhatsAppTemplates')throw Error('Unexpected callable');
 if(data.action==='list')return {data:{templates:w.__templates}};
 if(data.action==='create'){
   w.__templates.push({id:String(w.__templates.length+1),name:data.name,category:data.category,language:data.language,body:data.body,status:'PENDING',rejectedReason:''});
   if(w.__fail){w.__fail=false;throw Error('Synthetic unknown outcome; refresh');}
   return {data:{submitted:true}};}
 throw Error('Unexpected action');};`;
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-wa-reviewed-templates-vite',server:{host:'127.0.0.1',port:5177,strictPort:true},plugins:[
 {name:'reviewed-template-fixture',enforce:'pre',transform(source,id){
   if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Hub from './modules/whatsapp/WhatsAppHub.svelte';import './styles/global.css';import './styles/mobile-foundation.css';mount(Hub,{target:document.getElementById('app')});`;
   if(id.endsWith('/services/firebase/client.ts'))return 'export const db=null,functions={},auth={currentUser:{uid:"fixture-owner"}};';
   if(id.endsWith('/WhatsAppHub.svelte'))return source.replace("import { httpsCallable } from 'firebase/functions';",fixture);
   if(id.endsWith('/WhatsAppWorkflows.svelte')||id.endsWith('/WhatsAppInvoiceDeliveryConfig.svelte'))return '<script>let {call}=$props();</script>';
 }},svelte()]});
await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{for(const width of [320,390,768,1280]){
 const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);
 await p.addInitScript(()=>{window.__calls=[];window.__templates=[];window.__fail=false;});
 await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await p.goto('http://127.0.0.1:5177/',{waitUntil:'domcontentloaded'});
 await p.getByRole('button',{name:/Configuration & templates/}).click();
 await p.getByRole('button',{name:'Templates',exact:true}).click();
 await p.getByText('0 loaded · 0 approved').waitFor();
 await p.getByRole('button',{name:'＋ Create',exact:true}).click();
 const type=p.getByLabel('Template type'),submit=p.getByRole('button',{name:'Submit for Meta approval'});
 const manualName=p.getByLabel('Template name'),manualBody=p.getByLabel('Message body');
 await manualName.fill('manual_fixture');await manualBody.fill('Synthetic custom template');
 for(const spec of REVIEWED_ORDER_TEMPLATES){
   await type.selectOption(spec.name);
   assert.equal(await submit.isDisabled(),true);
   await p.getByText(spec.body,{exact:true}).waitFor();
   for(const ex of spec.examples)await p.getByText(ex,{exact:true}).waitFor();
   assert.equal(await p.locator('option[value="wellwith_order_confirmed_v1"]').count(),0);
   const checkbox=p.getByRole('checkbox',{name:/reviewed this exact template/});
   await checkbox.check();
   await p.waitForFunction(()=>!document.querySelector('button[type=submit]').disabled);
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'overflow '+width);
   if(spec===REVIEWED_ORDER_TEMPLATES[0]){
     await p.evaluate(()=>{window.__fail=true;});
     await submit.click();await p.getByText('Synthetic unknown outcome; refresh',{exact:true}).waitFor();
     await p.getByText('This template name already exists.',{exact:false}).waitFor();assert.equal(await checkbox.isChecked(),false);
   }else{
     await submit.click();await p.getByText('Template submitted to Meta for approval.',{exact:true}).waitFor();
     await p.getByRole('button',{name:'＋ Create',exact:true}).click();
   }
   await type.selectOption(spec.name);
   await p.getByText('This template name already exists.',{exact:false}).waitFor();
   assert.ok(await submit.isDisabled());
 }
 await type.selectOption('');
 assert.equal(await manualName.inputValue(),'manual_fixture');assert.equal(await manualBody.inputValue(),'Synthetic custom template');
 await submit.click();
 await p.getByText('Template submitted to Meta for approval.',{exact:true}).waitFor();
 const creates=await p.evaluate(()=>window.__calls.filter(c=>c.data.action==='create').map(c=>c.data));
 assert.equal(creates.length,6);
 assert.deepEqual(creates.slice(0,-1),REVIEWED_ORDER_TEMPLATES.map(s=>({action:'create',name:s.name,category:'UTILITY',language:'en',body:s.body,reviewedOrderTemplate:true})));
 assert.deepEqual(creates.at(-1),{action:'create',name:'manual_fixture',category:'UTILITY',language:'en',body:'Synthetic custom template'});
 await p.close();console.log(width+'px: all five exact presets, review, duplicate guard, lost response and original custom form');
}}finally{await browser.close();await vite.close();}

// Separate fixture preserves the original minimal db/functions-only client
// above. Opening the lazy Broadcast card is the only time auth is needed.
const broadcastFixture=`const httpsCallable=(_:unknown,name:string,options?:{timeout?:number})=>async(data:any)=>{
 const w=window as any;w.__calls.push({name,data});
 if(name==='manageWhatsAppBroadcastCentre'){
  if(['reviewCampaign','stageCampaign','approveCampaign','sendCampaignBatch','previewPhysicalPaper','physicalRosterPage','commitPhysicalPaper','commitPromisedLink'].includes(data.action)&&options?.timeout!==550000)throw Error('Bounded long callable timeout missing');
  if(!['owner','super_admin'].includes(w.__role))throw Error('Permission denied');
  if(data.action==='list')return {data:{events:[{id:'fixture-event',eventName:'Fixture Jatre',startDate:'2026-12-05',endDate:'2026-12-13',revision:'a'.repeat(64),legacy:false},...(w.__legacy?[{id:'__legacy_pos_exhibition__',eventName:'Fixture Jatre',startDate:'2026-12-05',endDate:'2026-12-14',revision:'c'.repeat(64),legacy:true}]:[])],campaigns:[],runtimeEnabled:w.__enabled===true,previewEnabled:true}};
  if(data.action==='preview'){
   if(data.datedRoster!==true||JSON.stringify(data.events)!==JSON.stringify([{id:'fixture-event',revision:'a'.repeat(64)}]))throw Error('Unexpected dated manifest');
   return {data:{state:'counts_only',crmExhibitionRows:2,uniqueCandidateNumbers:2,duplicateMobileRows:0,missingMobile:0,invalidMobile:0,exactAssignedCustomers:2,derivedDateCandidates:1,eventAssignmentPending:0,perEvent:[{eventId:'fixture-event',eventLabel:'Fixture Jatre',exactAssignedCustomers:2,legacy:false}],marketingEligible:0,sendEnabled:false,phonesExposed:false}};
  }
  if(data.action==='previewPhysicalPaper'){if(data.promisedLink?data.datedRoster!==true:data.datedRoster===true)throw Error('Dated scope must be new promised only');return {data:{state:'review_only',digest:'b'.repeat(64),importEligible:26,uniqueReviewCustomers:26,...(data.promisedLink?{derivedDateCandidates:1}:{}),writeEnabled:true,sendEnabled:false}};}
  if(data.action==='physicalRosterPage')return {data:{digest:'b'.repeat(64),page:data.page,pageSize:25,total:26,rows:Array.from({length:data.page===1?25:1},(_,i)=>({eventId:'fixture-event',eventRevision:'a'.repeat(64),customerId:'fixture-'+data.page+'-'+i,name:'Synthetic '+i,mobile:'9000000001'}))}};
  if(data.action==='commitPhysicalPaper'){if(data.digest!=='b'.repeat(64)||data.count!==26||!data.scopeConfirmed||!data.everyListedRowMatched||!data.allKnownOfflineWithdrawalsReviewed||!data.requestId)throw Error('Invalid attestation');if(!w.__firstRequest){w.__firstRequest=data.requestId;throw Error('Synthetic lost response');}if(w.__firstRequest!==data.requestId)throw Error('Retry changed');return {data:{state:'recorded',imported:26,duplicate:true,sendEnabled:false}};}
  if(data.action==='previewLegacyAlias'){if(!data.review.confirmed||data.review.targetId!=='fixture-event'||data.review.legacyRevision!=='c'.repeat(64)||data.review.targetRevision!=='a'.repeat(64))throw Error('Alias request mismatch');return {data:{state:'alias_counts_only',legacyRows:3,datedMatchingRows:2,activeUniqueLegacyCustomers:1,newActiveCustomers:1,combinedActiveCustomers:3,remainingUnmatched:1,unverifiedMetadata:0,noActualDate:0,outsideCorrectedDates:1,acquisitionOnly:0,nonCompletedSale:0,identityOrSegmentHeldRows:0,inactiveAliasCustomers:0,marketingEligible:0,sendEnabled:false}};}
  if(data.action==='previewCampaignImage'){if(!['fixture-image','fixture-uploaded'].includes(data.imageId))throw Error('Unknown synthetic image');return {data:{id:data.imageId,name:data.imageId==='fixture-uploaded'?'New.png':'Fixture.png',mimeType:'image/png',size:68,digest:'1'.repeat(64),base64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XnYQAAAAASUVORK5CYII='}};}
  if(data.action==='reviewCampaign'){if(!data.requestId||data.templateId!=='fixture-template'||data.mapping[0].source!=='exhibition_name'||!['fixture-image','fixture-uploaded'].includes(data.imageId)||data.imageDigest!=='1'.repeat(64))throw Error('Campaign request mismatch');w.__queueId=data.requestId;return {data:{state:'campaign_review',digest:'d'.repeat(64),id:'e'.repeat(64),count:26,missingEvidenceRows:0,ambiguousRecentCustomers:0,templateName:'wellwith_exhibition_app_install_v1',installationUrl:'https://store.wellwithkarnataka.in/?install=1',templatePresentation:{header:'',headerType:'image',body:'Fixture exact approved body',footer:'Fixture static footer',buttonLabel:'Install Now',installationUrl:'https://store.wellwithkarnataka.in/?install=1',expanded:true},presentationDigest:'f'.repeat(64),imageReview:{id:data.imageId,name:data.imageId==='fixture-uploaded'?'New.png':'Fixture.png',digest:'1'.repeat(64)},...(data.useRecordedEvidence?{recordedEvidenceKey:'3'.repeat(64)}:{}),sendEnabled:false}};}
  if(data.action==='stageCampaign'){if(data.useRecordedEvidence&&data.recordedEvidenceKey!=='3'.repeat(64))throw Error('Stored evidence receipt binding missing');if(data.requestId!==w.__queueId||data.review.digest!=='d'.repeat(64)||data.review.count!==26||!data.review.confirmed||data.review.presentationDigest!=='f'.repeat(64))throw Error('Queue review mismatch');if(!w.__staged){w.__staged=data.requestId;throw Object.assign(Error('Synthetic lost response after saved queue'),{code:'functions/deadline-exceeded'});}if(w.__staged!==data.requestId)throw Error('Queue request changed after lost response');return {data:{state:'review',id:'e'.repeat(64),count:26,duplicate:true,sendEnabled:false}};}
  if(data.action==='approveCampaign'){if(!w.__enabled||data.campaignId!=='e'.repeat(64)||!data.review.confirmed||data.review.count!==26||data.review.digest!=='d'.repeat(64)||data.review.presentationDigest!=='f'.repeat(64))throw Error('Approve mismatch');w.__approved=true;return {data:{state:'approved',id:data.campaignId}};}
  if(data.action==='sendCampaignBatch'){if(!w.__approved||data.campaignId!=='e'.repeat(64))throw Error('Unapproved send');w.__batches=(w.__batches??0)+1;return {data:{state:'processed',attempted:1,remainingQueued:w.__batches<2}};}
  if(data.action==='results')return {data:{state:'approved',id:'e'.repeat(64),counts:{queued:0,delivered:16,read:4,failed:2,undeliverable:1,sent:1,uncertain:1,held:1},failures:[],failureListTruncated:false,ownerCanResume:true}};
  if(data.action==='resultRows'){
   if(w.__role!=='owner'||data.campaignId!=='e'.repeat(64)||data.page!==1)throw Error('Unauthorized or mismatched result detail');
   const make=(i,state,extra={})=>({recipientId:String(i),name:'Synthetic result '+i,mobile:String(9000300000+i),mobileSuffix:String(1000+i),identityMatched:true,eventLabel:'Fixture Jatre',state,providerStatusAt:Date.now(),errorCode:null,failureReason:null,...extra}),all={delivered:Array.from({length:20},(_,i)=>make(i,i<4?'read':'delivered')),failed:[make(20,'failed',{errorCode:131049,failureReason:'Marketing delivery restriction'}),make(21,'undeliverable',{errorCode:131026,failureReason:'Undeliverable · account status unknown'}),make(22,'failed',{errorCode:130472,failureReason:'Marketing delivery experiment'})],pending:[make(23,'sent'),make(24,'uncertain')],held:[make(25,'held',{name:'',mobile:null,identityMatched:false})]};
   const failureReasons=[{key:'marketing_limit',label:'Marketing delivery restriction',count:1},{key:'undeliverable',label:'Undeliverable · account status unknown',count:1},{key:'marketing_experiment',label:'Marketing delivery experiment',count:1}],rows=all[data.group]?.filter(r=>!data.reason||r.failureReason===failureReasons.find(f=>f.key===data.reason)?.label);if(!rows)throw Error('Result group mismatch');
   return {data:{state:'ready',campaignId:data.campaignId,group:data.group,page:1,pageSize:25,total:rows.length,counts:{delivered:20,failed:3,pending:2,held:1},stateCounts:{delivered:16,read:4,failed:2,undeliverable:1,sent:1,uncertain:1,held:1},failureReasons,revision:'9'.repeat(64),rows}};
  }
  if(data.action==='commitPromisedLink'){if(data.datedRoster!==true||data.promisedLink?.version!=='owner-promised-app-link-v1'||data.promisedLink.sourceReferences.length!==3||data.sources.length!==0||data.statementConfirmed!==true||data.everyListedRowMatched!==undefined||data.allKnownOfflineWithdrawalsReviewed!==undefined)throw Error('False inspection or wrong promised link');return {data:{state:'recorded',imported:26,duplicate:false,sendEnabled:false}};}
  throw Error('Unexpected Broadcast action');
 }
 if(name==='manageWhatsAppTemplates'&&data.action==='list')return {data:{templates:w.__templates}};
 if(name==='manageWhatsAppMedia'&&data.action==='list')return {data:{media:[{id:'fixture-image',name:'Fixture.png',mimeType:'image/png',size:68},...(w.__imageSaved?[{id:'fixture-uploaded',name:'New.png',mimeType:'image/png',size:68}]:[])]}};
 if(name==='manageWhatsAppMedia'&&data.action==='uploadImage'){if(data.name!=='New.png'||data.mimeType!=='image/png'||!data.base64||!data.requestId||data.storagePath!==undefined)throw Error('Wrong secure upload');if(w.__rejectUpload){w.__rejectUpload=false;w.__firstImageRequest=data.requestId;throw Object.assign(Error('Synthetic unavailable'),{code:'functions/unavailable'});}if(w.__firstImageRequest&&w.__firstImageRequest!==data.requestId)throw Error('Secure upload replay changed');w.__imageSaved=true;return {data:{id:'fixture-uploaded',saved:true}};}
 throw Error('Unexpected callable');};`;
const listsFixture=`const httpsCallable=(_:unknown,name:string)=>async(data:any)=>{
 const w=window as any;w.__calls.push({name,data});if(name!=='manageCustomerLists'||!['owner','super_admin'].includes(w.__role))throw Error('Denied');
 const sample='e'.repeat(64);w.__savedLists??=[];
 if(data.action==='menu')return {data:{saved:w.__savedLists,campaigns:[{id:sample,name:'Synthetic campaign',createdAt:Date.now(),count:30}],campaignsLimited:false,exhibitions:[{id:'evt',name:'Synthetic exhibition',startDate:'2026-12-05',endDate:'2026-12-13'}]}};
 if(data.action==='save'){w.__savedLists.push({id:'saved-1',name:data.name,filter:data.filter});return {data:{state:'saved',id:'saved-1'}};}
 if(data.action==='rows'){
  const f=data.filter,kind=f.kind,group=f.group,read=f.deliveryState,make=(n:number)=>kind==='broadcast'?{recipientId:String(n),name:'Synthetic '+n,mobile:'9000600000',state:read??(group==='failed'?'undeliverable':'delivered'),failureReason:group==='failed'?'Undeliverable · account status unknown':null,errorCode:group==='failed'?131026:null,eventLabel:'Synthetic exhibition'}:{id:'d-'+n,name:kind==='leads'?'Synthetic lead':'Synthetic customer',mobile:'9000600001',status:kind==='leads'?f.stage:f.status,detail:'Exhibition'};
  if(data.page===2&&data.revision!=='a'.repeat(64))throw Error('Missing stable page revision');
  return {data:{state:'ready',campaignId:kind==='broadcast'?sample:undefined,revision:'a'.repeat(64),page:data.page,pageSize:25,total:kind==='broadcast'&&read==='read'?26:1,rows:kind==='broadcast'&&read==='read'?Array.from({length:data.page===1?25:1},(_,i)=>make((data.page-1)*25+i)):[make(1)],failureReasons:group==='failed'?[{key:'undeliverable',label:'Undeliverable · account status unknown',count:1}]:[]}};
 }throw Error('Unexpected action');
};`;
const broadcastVite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-wa-broadcast-navigation-vite',server:{host:'127.0.0.1',port:5178,strictPort:true},plugins:[
 {name:'broadcast-navigation-fixture',enforce:'pre',transform(source,id){
   if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Hub from './modules/whatsapp/WhatsAppHub.svelte';import Media from './modules/whatsapp/WhatsAppMediaLibrary.svelte';import Lists from './modules/customers/CustomerLists.svelte';import {canAccessModule} from './permissions/rbac';import './styles/global.css';import './styles/mobile-foundation.css';const target=document.getElementById('app');if(location.search.includes('lists=1')){if(canAccessModule((window as any).__role,'lists'))mount(Lists,{target});else target.textContent='Lists unavailable for this role';}else if(location.search.includes('media=1')){target.style.paddingTop='min(70vh,600px)';mount(Media,{target,props:{recipient:'919000000000'}});}else mount(Hub,{target});`;
   if(id.endsWith('/services/firebase/client.ts'))return `export const app={},db=null,functions={},auth={get currentUser(){return {uid:(window as any).__role+'-fixture'};}};`;
   if(id.endsWith('/WhatsAppHub.svelte'))return source.replace("import { httpsCallable } from 'firebase/functions';",broadcastFixture);
   if(id.endsWith('/WhatsAppMediaLibrary.svelte'))return source.replace("import { httpsCallable } from 'firebase/functions';",broadcastFixture);
   if(id.endsWith('/CustomerLists.svelte'))return source.replace("import {httpsCallable} from 'firebase/functions';",listsFixture).replace("import {onAuthStateChanged} from 'firebase/auth';",'const onAuthStateChanged=(auth:any,listener:any)=>{listener(auth.currentUser);return ()=>{}};');
   if(id.endsWith('/WhatsAppBroadcastCentre.svelte'))return source.replace("import {httpsCallable} from 'firebase/functions';",broadcastFixture).replace("import {onAuthStateChanged} from 'firebase/auth';",'const onAuthStateChanged=(auth:any,listener:any)=>{listener(auth.currentUser);return ()=>{}};');
   if(id.endsWith('/WhatsAppWorkflows.svelte')||id.endsWith('/WhatsAppInvoiceDeliveryConfig.svelte'))return '<script>let {call}=$props();</script>';
 }},svelte()]});
await broadcastVite.listen();const broadcastBrowser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{for(const width of [320,390,768,1280])for(const role of ['owner','cashier']){
 const p=await broadcastBrowser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);
 const approved={id:'fixture-template',name:EXHIBITION_INSTALL_TEMPLATE.name,body:EXHIBITION_INSTALL_TEMPLATE.body,category:'MARKETING',language:'en',status:'APPROVED'};
 await p.addInitScript(({role,approved})=>{window.__calls=[];window.__role=role;window.__templates=[approved,{...approved,id:'pending',name:'pending_fixture',status:'PENDING'}];},{role,approved});
 await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await p.goto('http://127.0.0.1:5178/',{waitUntil:'domcontentloaded'});
 await p.getByRole('button',{name:/Configuration & templates/}).waitFor();
 assert.deepEqual(await p.evaluate(()=>window.__calls),[],'No Broadcast or template reads before deliberate navigation');
 await p.getByRole('button',{name:/Broadcast Centre/}).click();
 const centre=p.getByRole('region',{name:'WhatsApp Broadcast Centre'});await centre.waitFor();
 const template=centre.getByLabel('Marketing template');
 if(role==='owner'){
  await centre.getByRole('button',{name:'Advanced permission & audience review'}).click();
  await template.locator('option[value="fixture-template"]').waitFor({state:'attached'});
  assert.equal(await template.locator('option[value="pending"]').count(),0);
  await template.selectOption('fixture-template');
  await centre.getByLabel('Variable 1 · source').selectOption('exhibition_name');
  await centre.getByText(EXHIBITION_INSTALL_TEMPLATE.body.replace('{{1}}','Fixture Jatre'),{exact:true}).waitFor();
  await centre.getByRole('button',{name:'Count CRM exhibition customers'}).click();
  await centre.getByText('Unique valid-format numbers',{exact:true}).waitFor();await centre.getByText('1 additional verified sale/date + acquisition event name matches; no CRM assignment or consent changed.',{exact:true}).waitFor();
  assert.equal(await centre.getByRole('button',{name:/Approve and queue/}).isDisabled(),true);
  assert.deepEqual(await p.evaluate(()=>window.__calls.map(c=>[c.name,c.data.action])),[['manageWhatsAppBroadcastCentre','list'],['manageWhatsAppTemplates','list'],['manageWhatsAppBroadcastCentre','preview']]);
  await centre.getByText('Fixture Jatre · source details',{exact:true}).click();
  await centre.getByLabel('Physical file / binder location').fill('Synthetic binder');await centre.getByLabel('Batch reference').fill('fixture batch');
  await centre.getByLabel('Actual capture start date').fill('2026-12-05');await centre.getByLabel('Actual capture end date').fill('2026-12-13');await centre.getByLabel('Exact signed WhatsApp marketing permission wording').fill('I agree to receive WELLWITH reorder offers and app-install marketing on WhatsApp');
  await centre.getByRole('button',{name:'Prepare exact physical roster'}).click();
  const record=centre.getByRole('button',{name:'Record reviewed physical roster',exact:true}),confirm=centre.getByLabel(/I personally checked every exact listed/);
  await record.waitFor();assert.equal(await record.isDisabled(),true);assert.equal(await confirm.isDisabled(),true);
  await centre.getByRole('button',{name:'Open exact owner-only roster'}).click();await centre.getByText('Page 1 / 2',{exact:true}).waitFor();assert.equal(await confirm.isDisabled(),true);
  await centre.getByRole('button',{name:'Next',exact:true}).click();await centre.getByText('Page 2 / 2',{exact:true}).waitFor();await confirm.check();assert.equal(await record.isEnabled(),true);await record.click();
  await centre.getByRole('alert').filter({hasText:'Evidence recording was not confirmed'}).waitFor();await centre.getByRole('button',{name:'Retry exact evidence recording'}).click();await centre.getByText('Recorded 26 new owner-attested evidence rows. Sending remains off.').waitFor();
  assert.equal(await centre.getByRole('button',{name:/Approve and queue/}).isDisabled(),true);
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.data.action==='send'||c.data.action==='approve').length),0);
  await centre.getByRole('button',{name:'Choose saved image or upload'}).click();await centre.getByLabel('Saved image').selectOption('fixture-image');await centre.getByAltText('Selected campaign image: Fixture.png').waitFor();await centre.getByLabel('Upload JPG or PNG').setInputFiles({name:'Phone.heic',mimeType:'image/heic',buffer:Buffer.from('not a jpeg or png')});await centre.getByRole('alert').filter({hasText:'This file is not a supported JPG or PNG.'}).waitFor();await centre.getByText('Selected file: Phone.heic',{exact:true}).waitFor();await p.evaluate(()=>{window.__rejectUpload=true;});const pngFile={name:'New.png',mimeType:'application/octet-stream',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XnYQAAAAASUVORK5CYII=','base64')};await centre.getByLabel('Upload JPG or PNG').setInputFiles(pngFile);await centre.getByRole('alert').filter({hasText:'Image register timed out or the connection was interrupted.'}).waitFor();assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppMedia'&&c.data.action==='register').length),0);await centre.getByLabel('Upload JPG or PNG').setInputFiles(pngFile);await centre.getByAltText('Selected campaign image: New.png').waitFor();await centre.getByText('Image ready for campaign review.',{exact:true}).waitFor();await centre.getByRole('button',{name:'Prepare verified campaign'}).click();await centre.getByText('Verified unique recipients',{exact:true}).waitFor();const presented=centre.getByLabel('Exact approved message presentation');await presented.getByAltText('Reviewed campaign image: New.png').waitFor();await presented.getByText('Fixture exact approved body',{exact:true}).waitFor();await presented.getByText('Fixture static footer',{exact:true}).waitFor();await presented.getByText('Install Now',{exact:true}).waitFor();
  const queue=centre.getByRole('button',{name:'Save reviewed campaign queue'});assert.equal(await queue.isDisabled(),true);await centre.getByLabel(/I confirm this exact approved template/).check();await queue.click();await centre.getByRole('alert').filter({hasText:'Queue saving was interrupted or timed out.'}).waitFor();assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.data.action==='approveCampaign'||c.data.action==='sendCampaignBatch').length),0);await centre.getByRole('button',{name:'Retry same reviewed campaign queue'}).click();await centre.getByText('Saved reviewed queue for 26 verified recipients. Sending remains off.').waitFor();await centre.getByText('Recovered the existing saved queue. No message was sent.',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>new Set(window.__calls.filter(c=>c.data.action==='stageCampaign').map(c=>c.data.requestId)).size),1);
  assert.equal(await centre.getByRole('button',{name:/Approve and queue/}).isDisabled(),true);
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.data.action==='approveCampaign'||c.data.action==='sendCampaignBatch').length),0);
  await p.evaluate(()=>window.__enabled=true);await centre.getByRole('button',{name:'Refresh',exact:true}).click();
  const send=centre.getByRole('button',{name:'Approve and send verified campaign'});await send.waitFor();assert.equal(await send.isDisabled(),true);
  await centre.getByLabel(/Send this exact approved install message once/).check();await send.click();await centre.getByText('Queue processed. Check delivery results; acceptance is not delivery.').waitFor();
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.data.action==='approveCampaign').length),1);assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.data.action==='sendCampaignBatch').length),2);
  await centre.getByLabel(/Use the owner's existing promise/).check();
  await centre.getByLabel('Private owner evidence references').fill('Fixture paper permission\nFixture promised app link\nFixture all exhibitions');
  await centre.getByRole('button',{name:'Review exact promised-link roster'}).click();await centre.getByText('Exact matched evidence rows',{exact:true}).waitFor();
  const promised=centre.getByRole('button',{name:'Record one-time owner statement'});assert.equal(await promised.isDisabled(),true);await centre.getByLabel(/I obtained paper permission from the customers/).check();await promised.click();await centre.getByText('Recorded 26 one-time promised-link evidence rows. No message sent.').waitFor();
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.data.action==='commitPromisedLink').length),1);
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.data.action==='approveCampaign').length),1);
  await p.evaluate(()=>window.__legacy=true);await centre.getByRole('button',{name:'Refresh',exact:true}).click();await centre.getByRole('heading',{name:'Legacy exhibition · dated membership review'}).waitFor();
  const alias=centre.getByRole('button',{name:'Review exact legacy dates and customers'});assert.equal(await alias.isDisabled(),true);
  await centre.getByLabel('Correct canonical exhibition').selectOption('fixture-event');assert.equal(await alias.isDisabled(),true);
  await centre.getByLabel(/I confirm these are the same physical exhibition/).check();await alias.click();await centre.getByText('Additional active customers',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.data.action==='approveCampaign').length),1);
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.data.action==='previewLegacyAlias').length),1);
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.data.action==='commitPhysicalPaper').length),2);

 }else{
  await centre.getByRole('alert').filter({hasText:'authorized Owner or Super Admin'}).waitFor();
  assert.equal(await template.locator('option[value="fixture-template"]').count(),0);
  assert.equal(await centre.getByRole('button',{name:'Count CRM exhibition customers'}).count(),0,'Advanced count control is hidden in initial compact view');
  assert.equal(await centre.getByRole('button',{name:'Preview verified message'}).isDisabled(),true);
  assert.equal(await centre.getByRole('button',{name:/Send to .* verified customers/}).count(),0);
  await centre.getByRole('button',{name:'Advanced permission & audience review'}).click();
  assert.equal(await centre.getByRole('button',{name:'Count CRM exhibition customers'}).isDisabled(),true);
  assert.equal(await centre.getByRole('button',{name:'Prepare verified campaign'}).isDisabled(),true);
  assert.deepEqual(await p.evaluate(()=>window.__calls.map(c=>[c.name,c.data.action])),[['manageWhatsAppBroadcastCentre','list']]);
 }
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Broadcast overflow '+width+' '+role);
 await p.getByRole('button',{name:'Back to WhatsApp Hub'}).click();
 await p.getByRole('button',{name:/Configuration & templates/}).waitFor();
 await p.close();console.log(width+'px: Broadcast lazy navigation '+role+' role, read-only counts/no send');
}for(const width of [320,390,768,1280]){
 const p=await broadcastBrowser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);const approved={id:'fixture-template',name:EXHIBITION_INSTALL_TEMPLATE.name,body:EXHIBITION_INSTALL_TEMPLATE.body,category:'MARKETING',language:'en',status:'APPROVED'};
 await p.addInitScript(approved=>{window.__calls=[];window.__role='owner';window.__templates=[approved];window.__enabled=true;},approved);
 await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto('http://127.0.0.1:5178/',{waitUntil:'domcontentloaded'});await p.getByRole('button',{name:/Broadcast Centre/}).click();const centre=p.getByRole('region',{name:'WhatsApp Broadcast Centre'});await centre.getByLabel('Marketing template').selectOption('fixture-template');assert.equal(await centre.getByLabel('Private owner evidence references').count(),0);await centre.getByLabel('Variable 1 · source').selectOption('exhibition_name');await centre.getByRole('button',{name:'Choose saved image or upload'}).click();await centre.getByLabel('Saved image').selectOption('fixture-image');await centre.getByAltText('Selected campaign image: Fixture.png').waitFor();await centre.getByRole('button',{name:'Preview verified message'}).click();await centre.getByText('Verified unique recipients',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>window.__calls.filter(c=>['stageCampaign','approveCampaign','sendCampaignBatch','commitPromisedLink'].includes(c.data.action)).length),0);await centre.getByRole('button',{name:'Send to 26 verified customers'}).click();await centre.getByRole('alert').filter({hasText:'Queue saving was interrupted or timed out.'}).waitFor();assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.data.action==='sendCampaignBatch').length),0);await centre.getByRole('button',{name:'Retry preparation and send to 26'}).click();await centre.getByText('Queue processed. Check delivery results; acceptance is not delivery.').waitFor();
 const results=centre.getByRole('region',{name:'Campaign customer results'});await results.waitFor();assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.data.action==='resultRows').length),0,'No customer identity reads before explicit group selection');
 await results.getByRole('button',{name:/Failed/}).click();await results.getByText('Synthetic result 21',{exact:true}).waitFor();await results.getByText('Undeliverable · account status unknown · code 131026',{exact:true}).waitFor();await results.getByLabel('Failure category').selectOption('undeliverable');await results.getByText('Synthetic result 21',{exact:true}).waitFor();assert.equal(await results.getByText('Synthetic result 20',{exact:true}).count(),0);
 await results.getByRole('button',{name:/Delivered/}).click();await results.getByText('Synthetic result 0',{exact:true}).waitFor();await results.getByText('4 read',{exact:true}).waitFor();await results.getByRole('button',{name:/Pending/}).click();await results.getByText('Outcome uncertain',{exact:true}).waitFor();await results.getByRole('button',{name:/Held/}).click();await results.getByText('CRM identity not matched',{exact:true}).waitFor();assert.equal(await results.getByText('9000300025',{exact:true}).count(),0);
 await results.getByRole('button',{name:'Refresh results'}).click();await results.getByText('CRM identity not matched',{exact:true}).waitFor();
 assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.data.action==='approveCampaign').length),1);assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.data.action==='sendCampaignBatch').length),2);assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.data.action==='commitPromisedLink').length),0);assert.equal(await p.evaluate(()=>new Set(window.__calls.filter(c=>c.data.action==='stageCampaign').map(c=>c.data.requestId)).size),1);assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await p.close();console.log(width+'px simple owner preview+explicit send, existing server evidence, same stage retry');
}for(const width of [320,390,768,1280]){const p=await broadcastBrowser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);await p.addInitScript(()=>{window.__calls=[];window.__role='owner';});await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto('http://127.0.0.1:5178/?media=1',{waitUntil:'domcontentloaded'});await p.getByRole('button',{name:'＋ Media library'}).click();await p.getByText('Fixture.png',{exact:true}).waitFor();await p.locator('input[type=file]').setInputFiles({name:'New.png',mimeType:'application/octet-stream',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XnYQAAAAASUVORK5CYII=','base64')});await p.getByText('Saved to the shared WhatsApp media library.',{exact:true}).waitFor();await p.getByText('New.png',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppMedia'&&c.data.action==='uploadImage').length),1);assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.data.action==='send'||c.data.action==='register').length),0);await p.close();console.log(width+'px shared chat image upload through protected callable');}for(const width of [320,390,768,1280])for(const role of ['owner','cashier']){
 const p=await broadcastBrowser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);await p.addInitScript(role=>{window.__calls=[];window.__role=role;},role);await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto('http://127.0.0.1:5178/?lists=1',{waitUntil:'domcontentloaded'});
 if(role==='cashier'){await p.getByText('Lists unavailable for this role',{exact:true}).waitFor();assert.deepEqual(await p.evaluate(()=>window.__calls),[]);}
 else{
  const list=p.getByRole('region',{name:'Customer Lists'});await list.getByRole('button',{name:'Read',exact:true}).click();await list.getByText('Synthetic 0',{exact:true}).waitFor();await list.getByRole('button',{name:'Next'}).click();await list.getByText('Synthetic 25',{exact:true}).waitFor();await list.getByLabel('Save this list').fill('Read customers');await list.getByRole('button',{name:'Save list'}).click();await list.getByRole('button',{name:/Read customers WhatsApp/}).waitFor();await list.getByRole('button',{name:/Read customers WhatsApp/}).click();await list.getByText('Synthetic 0',{exact:true}).waitFor();await list.getByRole('button',{name:'Failed',exact:true}).click();await list.getByText('Undeliverable · account status unknown · code 131026',{exact:true}).waitFor();await list.getByLabel('Failure category').selectOption('undeliverable');await list.getByText('Undeliverable · account status unknown · code 131026',{exact:true}).waitFor();await list.getByRole('button',{name:'Customers',exact:true}).click();await list.getByLabel('Recorded CRM segment').selectOption('exhibition');await list.getByLabel('Recorded acquisition exhibition').selectOption('evt');await list.getByRole('button',{name:'View customers'}).click();await list.getByText('Synthetic customer',{exact:true}).waitFor();await list.getByRole('button',{name:'CRM leads',exact:true}).click();await list.getByRole('button',{name:'Follow-up',exact:true}).click();await list.getByText('Synthetic lead',{exact:true}).waitFor();assert.ok(await p.evaluate(()=>window.__calls.every(c=>c.name==='manageCustomerLists'&&['menu','rows','save'].includes(c.data.action))));
 }
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Lists overflow '+width+' '+role);await p.close();
} }finally{await broadcastBrowser.close();await broadcastVite.close();}
