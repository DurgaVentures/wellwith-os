import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
// Synthetic only. Every callable is replaced and all non-local requests blocked.
const port=Number(process.env.CRM_WA_HANDOFF_PORT||5234);
const phone='919000000001',leadId='synthetic-lead',actor='synthetic',chatId='a'.repeat(64),recentId='b'.repeat(64);
const now=new Date().toISOString(),old=new Date(Date.now()-30*3600000).toISOString();
const recent={id:recentId,waId:phone,customerName:'Unrelated recent chat',lastMessageAt:now,lastInboundAt:now,lastMessagePreview:'Recent',lastMessageDirection:'inbound',unreadCount:0,assignedToName:'',assignedToUid:'',archived:false,status:'open',tags:[]};
const target={id:chatId,waId:phone,customerName:'Verified CRM fixture',lastMessageAt:old,lastInboundAt:old,lastMessagePreview:'Historical fixture',lastMessageDirection:'inbound',unreadCount:1,assignedToName:'Fixture staff',assignedToUid:actor,archived:true,status:'open',tags:[]};
const templates=[
 {id:'approved',name:'fixture_approved_offer',status:'APPROVED',category:'MARKETING',language:'en',body:'A verified static offer preview.',crmHandoffEligible:true,crmHandoffDigest:'c'.repeat(64),rejectedReason:'',bodyVariableCount:0},
 {id:'media',name:'fixture_media_offer',status:'APPROVED',category:'MARKETING',language:'en',body:'Image offer',headerFormat:'IMAGE',crmHandoffEligible:false,rejectedReason:'',bodyVariableCount:0},
 {id:'missing',name:'fixture_malformed_offer',status:'APPROVED',category:'MARKETING',language:'en',body:'Unverified capability',rejectedReason:'',bodyVariableCount:0},
 {id:'missing-digest',name:'fixture_no_digest',status:'APPROVED',category:'MARKETING',language:'en',body:'No exact capability digest',crmHandoffEligible:true,crmHandoffDigest:null,rejectedReason:'',bodyVariableCount:0},
 {id:'pending',name:'fixture_pending',status:'PENDING',category:'MARKETING',language:'en',body:'Pending',crmHandoffEligible:false,rejectedReason:'',bodyVariableCount:0}
];
const mock=`const httpsCallable=(_:unknown,name:string)=>async(data:any)=>{
 const w=window as any;w.__calls.push({name,data});const mode=w.__mode;
 if(name==='resolveCrmWhatsAppHandoff'){
   if(JSON.stringify(data)!==JSON.stringify({leadId:'synthetic-lead',expectedPrimaryMobile:'9000000001',expectedAssignedToUid:'synthetic'}))throw Error('Invalid exact lead request');
   if(mode==='identity')return {data:{state:'identity_review',templateAllowed:false,chatAllowed:false}};
   if(mode==='held')return {data:{state:'no_chat',templateAllowed:false,chatAllowed:false}};
   if(mode==='prior')return {data:{state:'no_chat',templateAllowed:false,chatAllowed:false,reason:'provider_hold'}};
   if(mode==='new'&&!w.__sent)return {data:{state:'no_chat',templateAllowed:true,chatAllowed:false}};
   const c=w.__target;
   if(mode==='wrong')return {data:{state:'existing',conversation:{...c,waId:'919000000099'},templateAllowed:true,chatAllowed:false}};
   return {data:{state:'existing',conversation:{...c,lastInboundAt:['open','serverhold'].includes(mode)?w.__now:c.lastInboundAt,lastMessageAt:['open','serverhold'].includes(mode)?w.__now:c.lastMessageAt},templateAllowed:!['optout','serverhold'].includes(mode),chatAllowed:mode==='open',...(mode==='optout'?{reason:'opted_out'}:mode==='serverhold'?{reason:'provider_hold'}:{})}};
 }
 if(name==='manageWhatsAppInbox'){
   if(data.action==='list')return {data:{conversations:[w.__recent]}};
   if(data.action==='messages'){if(data.conversationId!==w.__target.id)throw Error('Wrong thread');return {data:{messages:[]}};}
   if(data.action==='listStaff')return {data:{staff:[]}};
   if(data.action==='getCustomerContext')return {data:{identityStatus:'unmatched',customer:null,orders:[],ledger:{outstanding:0,customerCredit:0}}};
   if(data.action==='markRead')return {data:{marked:true}};
   if(data.action==='resolveCustomerNames')return {data:{names:[]}};
   return {data:{notes:[]}};
 }
 if(name==='manageWhatsAppTemplates')return {data:{templates:w.__templates}};
 if(name==='sendApprovedWhatsAppTemplate'){
   if(JSON.stringify(Object.keys(data).sort())!==JSON.stringify(['action','expectedAssignedToUid','expectedPrimaryMobile','expectedTemplateDigest','language','leadId','name','requestId','templateId'])||data.action!=='crmHandoff'||data.leadId!=='synthetic-lead'||data.expectedPrimaryMobile!=='9000000001'||data.expectedAssignedToUid!=='synthetic'||data.templateId!=='approved'||data.name!=='fixture_approved_offer'||data.language!=='en'||data.expectedTemplateDigest!=='c'.repeat(64)||!data.requestId)throw Error('Unsafe sender payload');
   if(w.__sent)throw Error('Duplicate synthetic send');
   w.__sent=true;
   if(mode==='uncertain'){const e:any=Error('Provider result unknown');e.code='functions/unavailable';throw e;}
   return {data:{sent:true,wamid:'wamid.synthetic',logged:true,conversationId:w.__target.id}};
 }
 if(name==='sendWhatsAppMessage'){if(mode!=='open'||JSON.stringify(data)!==JSON.stringify({to:'919000000001',text:'Verified customer service reply',crmHandoff:{leadId:'synthetic-lead',expectedPrimaryMobile:'9000000001',expectedAssignedToUid:'synthetic'}}))throw Error('Unexpected normal CRM sender payload');return {data:{sent:true}};}
 return {data:{}};
};`;
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-crm-wa-handoff-vite',server:{host:'127.0.0.1',port,strictPort:true},plugins:[
 {name:'crm-wa-handoff-fixture',enforce:'pre',transform(source,id){
   if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Inbox from './modules/whatsapp/WhatsAppInbox.svelte';import {findWhatsAppLeadChat} from './modules/whatsapp/callingDesk';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';document.getElementById('app').innerHTML='<div class="app-frame whatsapp-focus"><main class="main-area"><section class="page-content" id="fixture"></section></main></div>';findWhatsAppLeadChat('synthetic','synthetic-lead','9000000001','synthetic');mount(Inbox,{target:document.getElementById('fixture')});`;
   if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'synthetic',getIdTokenResult:async()=>({claims:{role:'telecaller'}})}},functions={},app=null,db=null,hasConfig=true;`;
   if(id.endsWith('/WhatsAppCrmContext.svelte'))return source.replace("import {onIdTokenChanged} from 'firebase/auth';","const onIdTokenChanged=(auth:any,cb:any)=>{queueMicrotask(()=>cb(auth.currentUser));return ()=>{};};").replace("import {httpsCallable} from 'firebase/functions';",mock);
   if(id.endsWith('/WhatsAppInbox.svelte')||id.endsWith('/WhatsAppConversationAutomation.svelte'))return source.replace("import { httpsCallable } from 'firebase/functions';",mock).replace("import {httpsCallable} from 'firebase/functions';",mock);
 }},svelte()]});
await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 async function pageFor(width,mode){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);
  await p.addInitScript(({mode,recent,target,templates,now})=>{window.__mode=mode;window.__recent=recent;window.__target=target;window.__templates=templates;window.__now=now;window.__calls=[];window.__sent=false;},{mode,recent,target,templates,now});
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:'+port+'/',{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.__calls.some(c=>c.name==='resolveCrmWhatsAppHandoff'));
  return p;
 }
 async function preview(p){
  const picker=p.getByRole('region',{name:'CRM approved template'});
  const select=picker.getByRole('combobox',{name:'Approved CRM template'});await select.waitFor();
  assert.deepEqual(await select.locator('option').allTextContents(),['Choose template','fixture_approved_offer · en']);
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='sendApprovedWhatsAppTemplate').length),0,'No auto-send after resolving');
  await select.selectOption('approved');
  await picker.getByRole('article',{name:'Selected template preview'}).getByText('A verified static offer preview.',{exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='sendApprovedWhatsAppTemplate').length),0,'Preview must not send.');
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Horizontal overflow');
  return picker;
 }
 for(const width of [320,375,390,430,768,1280]){
  // The exact older archived chat is not present in the recent 75 fixture.
  const p=await pageFor(width,'expired');
  await p.locator('.thread-contact strong').getByText('Verified CRM fixture',{exact:true}).waitFor();
  assert.equal(await p.locator('.conversation').filter({hasText:'Unrelated recent chat'}).count(),0,'Do not expose a same-number conversation from another line');
  assert.equal(await p.getByRole('textbox',{name:'Message; type slash for quick replies'}).count(),0);
  const picker=await preview(p),send=picker.getByRole('button',{name:'Send template',exact:true});
  await send.click();await picker.getByText('Template submitted to WhatsApp. No automatic resend.',{exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='sendApprovedWhatsAppTemplate').length),1);
  assert.equal(await p.getByRole('button',{name:'Send approved template'}).count(),0);
  assert.equal(await picker.getByRole('button',{name:'Send template',exact:true}).count(),0);
  await p.close();
  const fresh=await pageFor(width,'new');
  const freshPicker=await preview(fresh);assert.equal(await fresh.locator('.thread-contact').count(),0,'No fake conversation before confirmation');
  await freshPicker.getByRole('button',{name:'Send template',exact:true}).click();
  await fresh.locator('.thread-contact strong').getByText('Verified CRM fixture',{exact:true}).waitFor();
  assert.equal(await fresh.evaluate(()=>window.__calls.filter(c=>c.name==='sendApprovedWhatsAppTemplate').length),1);
  await fresh.close();
  console.log(width+'px: old archived exact lookup, no-chat eligible, explicit preview/send, no ordinary sender');
 }
 const open=await pageFor(390,'open');const normal=open.getByRole('textbox',{name:'Message; type slash for quick replies'});await normal.waitFor();assert.equal(await open.getByRole('region',{name:'CRM approved template'}).count(),0);assert.equal(await open.getByRole('button',{name:'Send approved template'}).count(),0);assert.equal(await open.getByRole('button',{name:/Media library/}).count(),0);await normal.fill('Verified customer service reply');await open.getByRole('button',{name:'Send message',exact:true}).click();await open.waitForFunction(()=>window.__calls.filter(c=>c.name==='sendWhatsAppMessage').length===1);assert.ok(await open.evaluate(()=>window.__calls.filter(c=>c.name==='resolveCrmWhatsAppHandoff').length>=2),'Fresh exact check precedes normal CRM send');await open.close();
 const serverhold=await pageFor(390,'serverhold');await serverhold.getByRole('region',{name:'CRM approved template'}).locator('.crm-wa-error').getByText(/do not resend/).waitFor();assert.equal(await serverhold.getByRole('textbox',{name:'Message; type slash for quick replies'}).count(),0,'Recent-looking thread without server chat capability must not fall back to ordinary sender');await serverhold.close();
 for(const mode of ['held','identity','wrong']){
  const p=await pageFor(390,mode);await p.getByRole('region',{name:'CRM WhatsApp lookup'}).getByText(/No message was sent|No message can be sent/).waitFor();assert.equal(await p.getByRole('combobox',{name:'Approved CRM template'}).count(),0);assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='sendApprovedWhatsAppTemplate').length),0);await p.close();
 }
 const optout=await pageFor(390,'optout');await optout.getByRole('region',{name:'CRM approved template'}).locator('.crm-wa-error').getByText(/opted out/).waitFor();assert.equal(await optout.getByRole('button',{name:'Send template',exact:true}).count(),0);await optout.close();
 const prior=await pageFor(390,'prior');await prior.getByRole('region',{name:'CRM WhatsApp lookup'}).getByText(/earlier submission may be unconfirmed/i).waitFor();assert.equal(await prior.getByRole('combobox',{name:'Approved CRM template'}).count(),0);await prior.close();
 const uncertain=await pageFor(390,'uncertain');const picker=await preview(uncertain);await picker.getByRole('button',{name:'Send template',exact:true}).click();await picker.getByText(/Sending outcome not confirmed/).waitFor();assert.equal(await picker.getByRole('button',{name:'Send template',exact:true}).count(),0);assert.equal(await uncertain.evaluate(()=>window.__calls.filter(c=>c.name==='sendApprovedWhatsAppTemplate').length),1);await uncertain.close();
 console.log('Verified open window, held no-chat, identity mismatch, STOP, and uncertain send all preserve safe behavior.');
}finally{await browser.close();await vite.close();}
