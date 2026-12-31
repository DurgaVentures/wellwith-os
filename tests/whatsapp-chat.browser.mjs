import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const now=new Date().toISOString(), yesterday=new Date(Date.now()-30*3600000).toISOString(), id='a'.repeat(64),other='b'.repeat(64);
const conversations=[{id,waId:'919000000001',customerName:'919000000001',lastMessageAt:now,lastInboundAt:now,lastMessagePreview:'Photo',lastMessageDirection:'inbound',unreadCount:1,assignedToName:'',assignedToUid:'',status:'open'},{id:other,waId:'919000000002',customerName:'Other fixture',lastMessageAt:yesterday,lastInboundAt:yesterday,lastMessagePreview:'Old',unreadCount:0,assignedToName:'',status:'open'}];
const messages=[
 {id:'c'.repeat(64),direction:'inbound',type:'image',content:{type:'image',mediaId:'100',mimeType:'image/png',caption:''},status:'received',messageAt:now,senderName:''},
 {id:'d'.repeat(64),direction:'inbound',type:'document',content:{type:'document',mediaId:'101',mimeType:'application/pdf',fileName:'Fixture.pdf',caption:'Caption: https://example.com/caption.'},status:'received',messageAt:now,senderName:''},
 {id:'e'.repeat(64),direction:'inbound',type:'audio',content:{type:'audio',mediaId:'',caption:''},status:'received',messageAt:now,senderName:''},
 {id:'f'.repeat(64),direction:'inbound',type:'text',content:{text:'Please visit (https://example.com/order?q=1&x=2).\nAlso www.example.org/path! javascript:alert(1) <img src=x onerror=alert(1)> https://user:pass@example.org/'},status:'received',messageAt:now,senderName:''},
 {id:'1'.repeat(64),direction:'outbound',type:'template',content:{type:'template',name:'wellwith_invoice_document',text:'Your invoice is attached.\n[Invoice PDF attached]',documentName:'WELLWITH-Test.pdf'},status:'sent',messageAt:now,senderName:''},
 {id:'2'.repeat(64),direction:'outbound',type:'interactive',content:{text:'Welcome fixture',interactiveButtons:[{id:'ww_order_now',title:'Order Now'},{id:'ww_product_info',title:'Product Info'},{id:'ww_talk_team',title:'Talk to Us'}]},status:'sent',messageAt:now,senderName:''},
 {id:'3'.repeat(64),direction:'outbound',type:'interactive',content:{text:'Old fixture welcome'},status:'sent',messageAt:now,senderName:''}
];
const mock=`const httpsCallable=(_:unknown,name:string)=>async (data:any)=>{const w=window as any;w.__calls.push({name,data});if(name==='manageWhatsAppConversationAutomation'){w.__automation??={mode:'running',revision:0,flow:{kind:'welcome',stage:'welcome',pending:false,status:'observed'}};if(data.action==='status')return {data:w.__automation};if(!['pause','resume','stop'].includes(data.action)||data.expectedRevision!==w.__automation.revision||!data.requestId)throw Error('Invalid control request');w.__automation={...w.__automation,mode:data.action==='resume'?'running':data.action==='pause'?'paused':'stopped',revision:w.__automation.revision+1};return {data:w.__automation};}if(name==='getWhatsAppCrmLeadContext'&&data.action==='leadFieldsReadOnly')return {data:{profile: w.__orderIdentityHeld&&data.conversationId===w.__conversations[0].id?{leadId:'lead-fixture',primaryMobile:'9000000001',version:'v1',details:w.__profile,orderReady:false,readOnly:true}:null}};if(name==='getWhatsAppCrmLeadContext')return {data:{lead:(data.conversationId===w.__conversations[0].id?w.__savedProfile:w.__createdOther)?{leadId:data.conversationId===w.__conversations[0].id?'lead-fixture':'lead-other',stage:'new',lastCallOutcome:null}:null}};if(name==='manageWhatsAppSalesDesk'){if(data.action==='profile'){if(w.__orderIdentityHeld&&data.input.conversationId===w.__conversations[0].id){const e:any=Error('Customer identity needs review.');e.code='functions/failed-precondition';throw e;}if(data.input.conversationId!==w.__conversations[0].id)return {data:w.__createdOther?{leadId:'lead-other',primaryMobile:'9000000002',version:'v1',details:w.__otherProfile,orderReady:false}:{leadId:'',primaryMobile:'9000000002',version:'',details:{name:'',alternateMobile:'',address:'',pincode:'',city:'',state:''},orderReady:false,missingLead:true}};return {data:{leadId:'lead-fixture',primaryMobile:'9000000001',version:'v1',details:w.__profile,orderReady:true}};}if(data.action==='createProfile'){if(w.__createdOther||data.input.conversationId!==w.__conversations[1].id)throw Error('Duplicate or foreign lead');w.__createdOther=true;w.__otherProfile=data.input.details;return {data:{saved:true}};}if(data.action==='saveProfile'){w.__profile=data.input.details;w.__savedProfile=true;return {data:{saved:true}};}throw Error('Unexpected Sales Desk action');}if(name==='manageWhatsAppInbox'){switch(data.action){case 'list':return {data:{conversations:w.__conversations}};case 'resolveCustomerNames':return {data:{names:data.conversations.map((c:any)=>({...c,identityStatus:'verified',name:'Registered fixture'}))}};case 'getCustomerContext':return {data:{identityStatus:data.conversationId===w.__conversations[0].id?'verified':'unmatched',customer:data.conversationId===w.__conversations[0].id?{id:'fixture',name:'Registered fixture',mobile:'9000000001'}:null,orders:[],history:data.conversationId===w.__conversations[0].id?[{id:'order-fixture',invoiceNo:'ONL-FIXTURE',total:749,status:'packed',paymentStatus:'paid',createdAt:w.__conversations[0].lastMessageAt,kind:'app_order',channel:'online'}]:[],ledger:{outstanding:0,customerCredit:0}}};case 'messages':return {data:{messages:data.conversationId===w.__conversations[0].id?w.__messages:[]}};case 'listStaff':return {data:{staff:[]}};default:return {data:{notes:[]}}}}if(name==='getWhatsAppInboundMedia'){if(data.direction==='outbound')return {data:{base64:'JVBERi1zeW50aGV0aWM=',mimeType:'application/pdf',fileName:'WELLWITH-Test.pdf',source:'verified-copy'}};if(data.messageId===w.__messages[0].id)return {data:{base64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2sAAAAASUVORK5CYII=',mimeType:'image/png',fileName:'photo.png'}};return {data:{base64:'JVBERi1zeW50aGV0aWM=',mimeType:'application/pdf',fileName:'Fixture.pdf'}}}if(name==='manageWhatsAppTemplates')return {data:{templates:[{id:'1001',name:'fixture_photo',status:'APPROVED',category:'UTILITY',language:'en',body:'Fixture photo',headerFormat:'IMAGE',bodyVariableCount:0,rejectedReason:''}]}};if(name==='manageWhatsAppMedia'){if(data.action==='list')return {data:{media:[{id:'photo-a',name:'First.png',mimeType:'image/png',size:70,category:'Offers'},{id:'photo-b',name:'Second.png',mimeType:'image/png',size:70,category:'Offers'},{id:'video',name:'Video.mp4',mimeType:'video/mp4',size:70}]}};if(data.action==='previewImage'){if(data.mediaId==='photo-a'&&w.__deferPhoto)await new Promise(r=>{w.__releasePhoto=r});return {data:{id:data.mediaId,name:data.mediaId==='photo-a'?'First.png':'Second.png',mimeType:'image/png',size:70,digest:(data.mediaId==='photo-a'?'a':'b').repeat(64),base64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgqGf4DwACgQF/Y85xKgAAAABJRU5ErkJggg=='}};}throw Error('Unexpected saved media action');}if(name==='sendApprovedWhatsAppTemplate')return {data:{sent:true,wamid:'wamid.synthetic_photo',logged:true}};return {data:{templates:[]}};};`;
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-wa-chat-regression-vite',server:{host:'127.0.0.1',port:5177,strictPort:true},plugins:[{name:'wa-chat-fixture',enforce:'pre',transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Inbox from './modules/whatsapp/WhatsAppInbox.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';document.getElementById('app').innerHTML='<div class="app-frame whatsapp-focus"><main class="main-area"><section class="page-content" id="fixture"></section></main></div>';mount(Inbox,{target:document.getElementById('fixture')});`;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'synthetic',getIdTokenResult:async()=>({claims:{role:'owner'}})}},functions={},app=null,db=null,hasConfig=true;`;
 if(id.endsWith('/WhatsAppCrmContext.svelte'))return source.replace("import {onIdTokenChanged} from 'firebase/auth';","const onIdTokenChanged=(auth:any,cb:any)=>{queueMicrotask(()=>cb(auth.currentUser));return ()=>{};};").replace("import {httpsCallable} from 'firebase/functions';",mock);
 if(id.endsWith('/SavedTemplateImagePicker.svelte'))return source.replace("import { onAuthStateChanged } from 'firebase/auth';","const onAuthStateChanged=(auth:any,cb:any)=>{queueMicrotask(()=>cb(auth.currentUser));return ()=>{};};").replace("import { httpsCallable } from 'firebase/functions';",mock);
 if(id.endsWith('/WhatsAppInbox.svelte')||id.endsWith('/WhatsAppInboundAttachment.svelte')||id.endsWith('/WhatsAppConversationAutomation.svelte'))return source.replace("import { httpsCallable } from 'firebase/functions';",mock).replace("import {httpsCallable} from 'firebase/functions';",mock);
}},svelte()]});await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 for(const width of [320,390,768,1280]){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(90000);
  await p.addInitScript(({conversations,messages})=>{window.__conversations=conversations;window.__messages=messages;window.__calls=[];window.__profile={name:'Fixture person',alternateMobile:'9000000003',address:'Fixture address',pincode:'575001',city:'Mangaluru',state:'Karnataka'}},{conversations,messages});
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5177/',{waitUntil:'domcontentloaded',timeout:180000});
  const row=p.locator('.conversation').filter({hasText:'Registered fixture'});await row.waitFor();await row.click();
  await p.locator('.thread-contact strong').getByText('Registered fixture',{exact:true}).waitFor();
  await p.getByRole('button',{name:'View Photo'}).waitFor();
  assert.deepEqual(await p.locator('.interactive-history-button').allTextContents(),['Order Now','Product Info','Talk to Us']);assert.equal(await p.getByRole('button',{name:'Order Now',exact:true}).count(),0);assert.equal(await p.getByText('Button details unavailable',{exact:true}).count(),1);
  const assignment=p.getByRole('combobox',{name:'Assign conversation'});await assignment.waitFor();assert.equal(await assignment.inputValue(),'');
  const header=await assignment.evaluate(e=>{const a=e.getBoundingClientRect(),w=document.querySelector('.thread-head .window-pill').getBoundingClientRect();return {width:a.width,height:a.height,overlap:a.right>w.left&&a.left<w.right&&a.bottom>w.top&&a.top<w.bottom};});
  assert.ok(header.width<=156.5&&header.height>=30&&header.height<=33&&!header.overlap,'assignment pill compact and separate from window: '+JSON.stringify(header));
  assert.equal(await p.getByRole('combobox',{name:'Conversation status'}).inputValue(),'open');
  if(width>1050){
    const widths=await p.evaluate(()=>['.conversation-list','.thread','.context-pane'].map(sel=>document.querySelector(sel).getBoundingClientRect().width));
    const total=widths.reduce((a,b)=>a+b,0);for(const [i,ratio] of [.26,.42,.32].entries())assert.ok(Math.abs(widths[i]/total-ratio)<.01,JSON.stringify(widths));
    const wrap=await p.locator('.filter-tabs').evaluate(e=>getComputedStyle(e).flexWrap);assert.equal(wrap,'nowrap');
    const archive=p.locator('.row-chosen .row-archive');await p.mouse.move(0,0);await archive.focus();assert.equal(await archive.evaluate(e=>getComputedStyle(e).opacity),'1');
  }
  if(width<=1050)await p.getByRole('button',{name:'Customer details',exact:true}).click();
  const context=p.locator('.context-pane');
  const nav=p.locator('.context-subnav');assert.ok(await nav.evaluate(e=>e.clientHeight>=36&&[...e.querySelectorAll('button')].every(b=>b.getBoundingClientRect().top>=e.getBoundingClientRect().top&&b.getBoundingClientRect().bottom<=e.getBoundingClientRect().bottom+1)),'all context tabs have full vertical hit area');
  await context.getByRole('textbox',{name:'Name',exact:true}).waitFor();
  assert.equal(await context.getByRole('textbox',{name:'WhatsApp number'}).evaluate(e=>e.readOnly),true);
  assert.equal(await context.getByRole('link',{name:'Call saved alternate number'}).getAttribute('href'),'tel:+919000000003');
  await context.getByRole('textbox',{name:'Name',exact:true}).fill('Fixture revised');
  await context.getByRole('button',{name:'Orders',exact:true}).click();
  assert.ok(await context.getByRole('button',{name:'＋ Create order'}).isDisabled());
  await context.getByRole('button',{name:'Lead fields',exact:true}).click();
  await context.getByRole('button',{name:'Save',exact:false}).click();
  await p.waitForFunction(()=>window.__calls.some(c=>c.name==='manageWhatsAppSalesDesk'&&c.data.action==='saveProfile'));
  await context.getByText('Customer details saved.',{exact:true}).waitFor();
  // Backend native form update becomes visible without another lead save.
  await p.evaluate(()=>{window.__profile={...window.__profile,name:'Form supplied name',address:'Form supplied address',city:'Mysuru',pincode:'570001',state:'Karnataka'};window.__messages.push({id:'4'.repeat(64),direction:'inbound',type:'interactive',content:{text:'Form submitted',flowResponseDigest:'9'.repeat(64)},status:'received',messageAt:new Date(Date.now()+1000).toISOString(),senderName:''});});
  await p.waitForFunction(()=>document.querySelector('.profile-only input[placeholder="Customer name"]')?.value==='Form supplied name');
  assert.equal(await context.getByRole('textbox',{name:'Address',exact:true}).inputValue(),'Form supplied address');
  await context.getByRole('textbox',{name:'Name',exact:true}).fill('Unsaved staff name');
  await p.evaluate(()=>{window.__profile={...window.__profile,name:'New form second name'};window.__messages.push({id:'5'.repeat(64),direction:'inbound',type:'interactive',content:{text:'Form submitted',flowResponseDigest:'8'.repeat(64)},status:'received',messageAt:new Date(Date.now()+2000).toISOString(),senderName:''});});
  await context.getByText('New form submitted. Save or discard your edits before refreshing.',{exact:true}).waitFor();
  assert.equal(await context.getByRole('textbox',{name:'Name',exact:true}).inputValue(),'Unsaved staff name');
  await context.getByRole('textbox',{name:'Name',exact:true}).fill('Form supplied name');
  await p.waitForFunction(()=>document.querySelector('.profile-only input[placeholder="Customer name"]')?.value==='New form second name');
  await p.evaluate(()=>window.__orderIdentityHeld=true);await context.getByRole('button',{name:'Refresh lead fields'}).click();await context.getByText('Verified CRM lead fields · read only. Order identity requires review; no order can be created from these details.',{exact:true}).waitFor();
  assert.equal(await context.getByRole('textbox',{name:'Name',exact:true}).inputValue(),'New form second name');assert.ok(await context.getByRole('textbox',{name:'Name',exact:true}).isDisabled());assert.ok(await context.getByRole('button',{name:'Save to CRM',exact:true}).isDisabled());
  await p.evaluate(()=>window.__orderIdentityHeld=false);await context.getByRole('button',{name:'Refresh lead fields'}).click();await context.getByRole('textbox',{name:'Name',exact:true}).waitFor();await p.waitForFunction(()=>!document.querySelector('.profile-only fieldset')?.disabled);

  await context.getByRole('button',{name:'Open CRM lead →'}).waitFor();
  await context.getByRole('button',{name:'Orders',exact:true}).click();
  await context.locator('section:not([hidden])').getByText('ONL-FIXTURE',{exact:true}).waitFor();
  assert.ok(await context.getByRole('button',{name:'＋ Create order'}).isEnabled());
  await context.getByRole('button',{name:'Payments',exact:true}).click();
  await context.getByText('Order total ₹749 · paid',{exact:true}).waitFor();
  assert.equal(await context.getByRole('button',{name:'Send Payment Link'}).count(),0);
  await context.getByRole('button',{name:'Automations',exact:true}).click();
  assert.ok(await context.getByRole('button',{name:'Choose approved template'}).isVisible());
  await context.getByText('Automation allowed',{exact:true}).waitFor();await context.getByRole('button',{name:'Pause',exact:true}).click();await context.getByText('Automation paused',{exact:true}).waitFor();await context.getByRole('button',{name:'Resume',exact:true}).click();await context.getByText('Automation allowed',{exact:true}).waitFor();await context.getByRole('button',{name:'Stop Flow',exact:true}).click();await context.getByRole('button',{name:'Confirm stop',exact:true}).click();await context.getByText('Flow stopped',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppConversationAutomation'&&c.data.action!=='status').length),3);
  assert.ok(await context.getByRole('button',{name:'Add note'}).isVisible());
  assert.ok(await p.evaluate(()=>window.__calls.every(c=>c.name!=='sendWhatsAppMessage'&&c.name!=='sendApprovedWhatsAppTemplate')));
  if(width<=1050)await p.getByRole('button',{name:'Back to chat'}).click();
  const orderLink=p.getByRole('link',{name:'https://example.com/order?q=1&x=2',exact:true});
  assert.equal(await orderLink.getAttribute('href'),'https://example.com/order?q=1&x=2');
  assert.equal(await orderLink.getAttribute('target'),'_blank');
  assert.equal(await orderLink.getAttribute('rel'),'noopener noreferrer');
  assert.equal(await p.getByRole('link',{name:'www.example.org/path',exact:true}).getAttribute('href'),'https://www.example.org/path');
  assert.equal(await p.getByRole('link',{name:'https://example.com/caption',exact:true}).getAttribute('href'),'https://example.com/caption');
  assert.equal(await p.locator('.message-link-text a').count(),3);
  assert.equal(await p.locator('.message-link-text img').count(),0);
  assert.ok(await p.getByText('javascript:alert(1)',{exact:false}).isVisible());
  assert.ok(await p.getByText('Fixture.pdf',{exact:true}).isVisible());
  assert.ok(await p.getByText('The original attachment reference is missing.',{exact:false}).isVisible());
  await p.getByRole('button',{name:'View Photo'}).click();await p.locator('.incoming-attachment img').waitFor();
  await p.getByRole('button',{name:'View Fixture.pdf'}).click();await p.getByRole('link',{name:'Open PDF'}).waitFor();
  assert.ok(await p.getByRole('link',{name:'Download Fixture.pdf'}).isVisible());
  await p.getByRole('button',{name:'View WELLWITH-Test.pdf'}).click();await p.getByRole('link',{name:'Download WELLWITH-Test.pdf'}).waitFor();
  assert.ok(await p.getByText('Verified invoice copy', {exact:false}).isVisible());
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'horizontal overflow '+width);
  const calls=await p.evaluate(()=>window.__calls.filter(c=>c.name==='getWhatsAppInboundMedia'));
  assert.deepEqual(calls.map(c=>c.data),[{conversationId:id,messageId:messages[0].id},{conversationId:id,messageId:messages[1].id},{conversationId:id,messageId:messages[4].id,direction:'outbound'}]);
  if(width<=760)await p.getByRole('button',{name:'Back to conversations'}).click();
  await p.locator('.conversation').filter({hasText:'Other fixture'}).click();
  await p.getByText('24h window closed',{exact:true}).waitFor();
  if(width===390){await p.getByRole('button',{name:'Customer details',exact:true}).click();const leadFields=p.locator('.context-pane');await leadFields.getByRole('button',{name:'＋ Create CRM Lead',exact:true}).waitFor();assert.equal(await leadFields.getByRole('textbox',{name:'Name',exact:true}).inputValue(),'Other fixture');assert.equal(await leadFields.getByRole('textbox',{name:'WhatsApp number'}).inputValue(),'9000000002');await leadFields.getByRole('button',{name:'＋ Create CRM Lead',exact:true}).click();await leadFields.getByRole('button',{name:'Open CRM lead →'}).waitFor();assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppSalesDesk'&&c.data.action==='createProfile').length),1);await p.getByRole('button',{name:'Back to chat',exact:true}).click();}
  assert.ok(await p.getByRole('button',{name:'Send approved template',exact:true}).isVisible());
  assert.equal(await p.locator('.incoming-attachment img').count(),0);
  assert.ok(await p.evaluate(()=>window.__calls.every(c=>c.name!=='sendWhatsAppMessage'&&c.name!=='sendApprovedWhatsAppTemplate')));
  await p.getByRole('button',{name:'Send approved template',exact:true}).click();await p.getByText('fixture_photo',{exact:true}).waitFor();await p.getByRole('button',{name:'Attach & use',exact:true}).click();const send=p.getByRole('button',{name:'Send template',exact:true});assert(await send.isDisabled());
  await p.getByRole('button',{name:'Choose from saved photos',exact:true}).click();const photos=p.getByLabel('Saved photo',{exact:true});await photos.locator('option[value="photo-a"]').waitFor({state:'attached'});assert.equal(await photos.locator('option[value="video"]').count(),0);
  if(width===390){await p.evaluate(()=>window.__deferPhoto=true);await photos.selectOption('photo-a');await p.waitForFunction(()=>typeof window.__releasePhoto==='function');assert(await send.isDisabled());await photos.selectOption('photo-b');await p.getByText('Selected saved photo: Second.png',{exact:true}).waitFor();await p.evaluate(()=>{window.__deferPhoto=false;window.__releasePhoto()});assert.equal(await p.getByText('Selected saved photo: First.png',{exact:true}).count(),0);}
  else {await photos.selectOption('photo-b');await p.getByText('Selected saved photo: Second.png',{exact:true}).waitFor();}
  assert.ok(await p.getByAltText('Reviewed saved template photo').isVisible());assert(await send.isEnabled());assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='sendApprovedWhatsAppTemplate').length),0);
  if(width===390){await p.getByRole('button',{name:'Remove saved photo',exact:true}).click();assert(await send.isDisabled());await photos.selectOption('photo-b');await p.getByText('Selected saved photo: Second.png',{exact:true}).waitFor();await send.click();await p.waitForFunction(()=>window.__calls.filter(c=>c.name==='sendApprovedWhatsAppTemplate').length===1);await send.waitFor({state:'hidden'});const sent=await p.evaluate(()=>window.__calls.filter(c=>c.name==='sendApprovedWhatsAppTemplate'));assert.equal(sent.length,1);assert.deepEqual(sent[0].data,{to:'919000000002',name:'fixture_photo',language:'en',bodyValues:[],templateId:'1001',savedImage:{mediaId:'photo-b',digest:'b'.repeat(64)}});}
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  console.log(width+'px: verified name, two attachment buttons, image and PDF, expired-window controls verified');
  await p.close();
 }
}finally{await browser.close();await vite.close();}
