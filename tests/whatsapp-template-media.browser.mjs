import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
const dir=mkdtempSync(join(tmpdir(),'wa-media-browser-'));
const ff=(args,name)=>{execFileSync('ffmpeg',['-nostdin','-y','-loglevel','error','-f','lavfi','-i','color=c=green:s=160x120:r=15',...args,join(dir,name)]);return readFileSync(join(dir,name));};
let png,video;try{png=ff(['-frames:v','1','-threads','1'],'sample.png');video=ff(['-t','1','-c:v','libx264','-pix_fmt','yuv420p'],'sample.mp4');}finally{rmSync(dir,{recursive:true,force:true});}
const mock=`const httpsCallable=(_:unknown,name:string)=>async(data:any)=>{
 const w=window as any;w.__calls.push({name,data});if(name==='manageWhatsAppMedia'){if(data.action==='list')return {data:{media:[{id:'photo-a',name:'First.png',mimeType:'image/png',size:70,category:'Offers'},{id:'photo-b',name:'Second.png',mimeType:'image/png',size:70,category:'Offers'},{id:'video',name:'Video.mp4',mimeType:'video/mp4',size:70}]}};if(data.action==='previewImage')return {data:{id:data.mediaId,name:data.mediaId==='photo-a'?'First.png':'Second.png',mimeType:'image/png',size:70,digest:(data.mediaId==='photo-a'?'a':'b').repeat(64),base64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgqGf4DwACgQF/Y85xKgAAAABJRU5ErkJggg=='}};throw Error('Unexpected media action');}if(name!=='manageWhatsAppTemplates')throw Error('Unexpected callable');
 if(data.action==='list')return {data:{canCreateMedia:w.__owner,templates:w.__templates}};
 if(data.action==='createMedia'){if(!w.__owner)throw Error('permission-denied');w.__templates.push({id:String(w.__templates.length+1),name:data.name,category:data.category,language:data.language,body:data.body,status:'PENDING',rejectedReason:''});return {data:{submitted:true}};}
 if(data.action==='create')return {data:{submitted:true}};
 throw Error('Unexpected action');};`;
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-wa-media-template-vite',server:{host:'127.0.0.1',port:5177,strictPort:true},plugins:[
 {name:'media-template-fixture',enforce:'pre',transform(source,id){
   if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Hub from './modules/whatsapp/WhatsAppHub.svelte';import './styles/global.css';import './styles/mobile-foundation.css';mount(Hub,{target:document.getElementById('app')});`;
   if(id.endsWith('/services/firebase/client.ts'))return 'export const db=null,functions={},auth={currentUser:{uid:"fixture-owner"}};';
   if(id.endsWith('/SavedTemplateImagePicker.svelte'))return source.replace("import { onAuthStateChanged } from 'firebase/auth';","const onAuthStateChanged=(auth:any,cb:any)=>{queueMicrotask(()=>cb(auth.currentUser));return ()=>{};};").replace("import { httpsCallable } from 'firebase/functions';",mock);
   if(id.endsWith('/WhatsAppHub.svelte'))return source.replace("import { httpsCallable } from 'firebase/functions';",mock);
   if(id.endsWith('/WhatsAppWorkflows.svelte')||id.endsWith('/WhatsAppInvoiceDeliveryConfig.svelte'))return '<script>let {call}=$props();</script>';
 }},svelte()]});await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{for(const width of [320,390,768,1280])for(const owner of [true,false]){
 const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);
 await p.addInitScript(owner=>{window.__calls=[];window.__templates=[];window.__owner=owner;},owner);
 await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)||r.request().url().startsWith('blob:')?r.continue():r.abort());
 await p.goto('http://127.0.0.1:5177/',{waitUntil:'domcontentloaded',timeout:90000});
 await p.getByRole('button',{name:/Configuration & templates/}).click();await p.getByRole('button',{name:'Templates',exact:true}).click();
 await p.getByText('0 loaded · 0 approved').waitFor();await p.getByRole('button',{name:'＋ Create',exact:true}).click();
 const media=p.getByLabel('Media header'),submit=p.getByRole('button',{name:'Submit for Meta approval'});
 if(!owner){assert.equal(await media.count(),0);await p.getByLabel('Template name').fill('custom_fixture');await p.getByLabel('Message body').fill('Manual text');await submit.click();await p.getByText('Template submitted to Meta for approval.').waitFor();}
 else{
  for(const [format,bytes,name,mimeType] of [['IMAGE',png,'sample.png','image/png'],['VIDEO',video,'sample.mp4','video/mp4']]){
    await p.getByLabel('Template name').fill('synthetic_'+format.toLowerCase());await p.getByLabel('Message body').fill('Example {{1}}');
    await media.selectOption(format);assert.ok(await submit.isDisabled());
    const file=p.getByLabel('Choose sample file');await file.setInputFiles({name:'bad.txt',mimeType:'text/plain',buffer:Buffer.from('not media')});assert.ok(await submit.isDisabled());
    await file.setInputFiles({name,mimeType,buffer:bytes});
    await p.locator(format==='IMAGE'?'img.sample-preview':'video.sample-preview').waitFor();
    await p.getByLabel(/Example values/).fill('Example product');const confirm=p.getByRole('checkbox',{name:/reviewed the exact sample/});
    assert.ok(await submit.isDisabled());await confirm.check();
    await p.getByLabel('Message body').fill('Example revised {{1}}');assert.equal(await confirm.isChecked(),false);await confirm.check();
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'overflow '+width);
    await submit.click();await p.getByText('Template submitted to Meta for approval.').waitFor();
    await p.getByRole('button',{name:'＋ Create',exact:true}).click();
  }
  await p.getByLabel('Template name').fill('synthetic_saved_image');await p.getByLabel('Message body').fill('Example saved photo');
  await media.selectOption('IMAGE');await p.getByRole('button',{name:'Choose from saved photos',exact:true}).click();
  const photos=p.getByLabel('Saved photo',{exact:true});await photos.locator('option[value="photo-a"]').waitFor({state:'attached'});assert.equal(await photos.locator('option[value="video"]').count(),0);
  await photos.selectOption('photo-a');await p.getByText('Selected saved photo: First.png',{exact:true}).waitFor();assert.ok(await p.getByAltText('Reviewed saved template photo').isVisible());
  const reviewed=p.getByRole('checkbox',{name:/reviewed the exact sample/});assert(await submit.isDisabled());await reviewed.check();assert(await submit.isEnabled());
  await photos.selectOption('photo-b');await p.getByText('Selected saved photo: Second.png',{exact:true}).waitFor();assert.equal(await reviewed.isChecked(),false);assert(await submit.isDisabled());
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppTemplates'&&c.data.action==='createMedia').length),2);
  await reviewed.check();await submit.click();await p.getByText('Template submitted to Meta for approval.').waitFor();await p.getByRole('button',{name:'＋ Create',exact:true}).click();
  // Revocation cannot silently switch a selected media draft into text-only submission.
  await p.getByLabel('Template name').fill('revocation_fixture');await p.getByLabel('Message body').fill('Example');
  await media.selectOption('IMAGE');await p.getByLabel('Choose sample file').setInputFiles({name:'sample.png',mimeType:'image/png',buffer:png});
  await p.locator('img.sample-preview').waitFor();await p.getByRole('checkbox',{name:/reviewed the exact sample/}).check();
  await p.evaluate(()=>{window.__owner=false;});await p.getByRole('button',{name:'Refresh templates'}).click();
  await media.waitFor({state:'hidden'});assert.ok(await submit.isDisabled());assert.equal(await p.locator('img.sample-preview').count(),0);
  await p.getByRole('button',{name:'Switch to text only'}).click();assert.equal(await submit.isDisabled(),false);
 }
 const calls=await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppTemplates'&&c.data.action!=='list').map(c=>c.data));
 if(owner){assert.equal(calls.length,3);for(const [i,format,bytes,name,mimeType] of [[0,'IMAGE',png,'sample.png','image/png'],[1,'VIDEO',video,'sample.mp4','video/mp4']]){
   assert.deepEqual(calls[i],{action:'createMedia',name:'synthetic_'+format.toLowerCase(),category:'UTILITY',language:'en',body:'Example revised {{1}}',reviewedMedia:true,bodyExamples:['Example product'],sample:{format,name,mimeType,base64:bytes.toString('base64')}});
 }assert.deepEqual(calls[2],{action:'createMedia',name:'synthetic_saved_image',category:'UTILITY',language:'en',body:'Example saved photo',reviewedMedia:true,bodyExamples:[],sample:{format:'IMAGE',savedImage:{mediaId:'photo-b',digest:'b'.repeat(64)}}});}
 else assert.deepEqual(calls,[{action:'create',name:'custom_fixture',category:'UTILITY',language:'en',body:'Manual text'}]);
 await p.close();console.log(width+'px role '+owner+': exact media selector and preview, explicit review, unchanged text form');
}}finally{await browser.close();await vite.close();}
