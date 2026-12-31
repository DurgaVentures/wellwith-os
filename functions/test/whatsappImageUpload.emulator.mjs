import test from 'node:test';import assert from 'node:assert/strict';
import {initializeApp,getApps} from 'firebase-admin/app';import {getFirestore} from 'firebase-admin/firestore';import {getStorage} from 'firebase-admin/storage';
import {manageWhatsAppMedia} from '../lib/whatsapp/media.js';import {sendApprovedWhatsAppTemplate,manageWhatsAppTemplates} from '../lib/whatsapp/inbox.js';import {readBroadcastImagePreview} from '../lib/whatsapp/exhibitionBroadcastImage.js';
import {parseWhatsAppImageUpload,uploadWhatsAppLibraryImage} from '../lib/whatsapp/whatsappImageUpload.js';
import {resolveSavedTemplateImage,resolveSavedTemplateSample} from '../lib/whatsapp/savedTemplateImage.js';
import {readManualMedia} from '../lib/whatsapp/manualTemplateMedia.js';
import {validateTemplateMedia} from '../lib/whatsapp/templateMediaValidation.js';
const project='demo-whatsapp-image-upload';
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18711'||!['127.0.0.1:18710','http://127.0.0.1:18710'].includes(process.env.FIREBASE_STORAGE_EMULATOR_HOST??'')||process.env.GCLOUD_PROJECT!==project)throw Error('Exact isolated storage and Firestore demo required');
const app=getApps()[0]??initializeApp({projectId:project,storageBucket:project+'.appspot.com'});assert.equal(app.options.projectId,project);const db=getFirestore(app),bucket=getStorage(app).bucket();
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgqGf4DwACgQF/Y85xKgAAAABJRU5ErkJggg==','base64');
const jpg=Buffer.from([255,216,255,224,0,16,74,70,73,70,0,1,1,0,0,1,0,1,0,0,255,217]); // Signature fixture, no external image decoding.
const input={action:'uploadImage',requestId:'fixture-image',name:'Phone.jpg',mimeType:'image/png',base64:png.toString('base64'),category:'Offers'};
test('actual registered shared upload callable: exact isolated storage object and library preview, role, replays and no provider sends',async()=>{
 for(const [uid,role,status] of [['owner-fixture','owner','active'],['manager-fixture','manager','active'],['cashier-fixture','cashier','active'],['hr-fixture','hr','active'],['inactive-fixture','owner','inactive']])await db.doc('users/'+uid).set({role,status,displayName:'Synthetic'});
 const run=(uid,role,data)=>manageWhatsAppMedia.run({auth:{uid,token:{role}},data});
 await assert.rejects(()=>manageWhatsAppMedia.run({data:input}),/Sign in/);
 await assert.rejects(()=>run('cashier-fixture','cashier',input),/Authorized active/);
 await assert.rejects(()=>run('owner-fixture','manager',input),/Authorized active/);
 await assert.rejects(()=>run('owner-fixture','',input),/Authorized active/);
 await assert.rejects(()=>run('inactive-fixture','owner',input),/role cannot access/);
 await assert.rejects(()=>run('hr-fixture','hr',input),/role cannot access/);
 await assert.rejects(()=>run('owner-fixture','owner',{...input,mimeType:'image/jpeg'}),/valid JPG or PNG/);
 await assert.rejects(()=>run('owner-fixture','owner',{...input,uid:'manager-fixture',storagePath:'whatsappMedia/manager-fixture/fake.png'}),/valid JPG or PNG/);
 assert.equal((await db.collection('whatsappMedia').get()).size,0);
 const [a,b]=await Promise.all([run('owner-fixture','owner',input),run('owner-fixture','owner',input)]);assert.equal(a.id,b.id);assert.equal(Number(a.duplicate)+Number(b.duplicate),1);
 const d=(await db.doc('whatsappMedia/'+a.id).get()).data();assert.equal(d.name,'Phone.png');assert.equal(d.uploadedBy,'owner-fixture');assert.equal(d.mimeType,'image/png');assert.equal(d.size,png.length);assert.equal(d.storagePath,'whatsappMedia/owner-fixture/'+a.id+'.png');
 const [object]=await bucket.file(d.storagePath).download();assert.deepEqual(object,png);
 const preview=await readBroadcastImagePreview(db,a.id);assert.equal(preview.base64,input.base64);assert.equal(preview.mimeType,'image/png');assert.match(preview.digest,/^[a-f0-9]{64}$/);
 await assert.rejects(()=>run('owner-fixture','owner',{...input,base64:Buffer.concat([png,Buffer.from([0])]).toString('base64')}),/different image/);
 const again=await run('owner-fixture','owner',input);assert.equal(again.duplicate,true);assert.equal(again.id,a.id);
 const manager=await run('manager-fixture','manager',{...input,requestId:'fixture-jpeg',name:'Fake.HEIC',mimeType:'image/jpeg',base64:jpg.toString('base64')});assert.notEqual(manager.id,a.id);assert.equal((await db.doc('whatsappMedia/'+manager.id).get()).get('name'),'Fake.jpg');
 // Registered preview is a private library read, not a provider upload.
 const selected=await run('owner-fixture','owner',{action:'previewImage',mediaId:a.id});assert.deepEqual(selected,preview);
 assert.deepEqual(await run('cashier-fixture','cashier',{action:'previewImage',mediaId:a.id}),selected);
 await assert.rejects(()=>run('hr-fixture','hr',{action:'previewImage',mediaId:a.id}),/role cannot access/);
 await assert.rejects(()=>run('inactive-fixture','owner',{action:'previewImage',mediaId:a.id}),/role cannot access/);
 await assert.rejects(()=>run('owner-fixture','owner',{action:'previewImage',mediaId:a.id,url:'https://example.test/'}),/Choose one registered image/);
 assert.equal(JSON.stringify(selected).includes(d.storagePath),false);
 const saved={mediaId:a.id,digest:selected.digest};
 const attachment=await resolveSavedTemplateImage(db,'IMAGE',saved,undefined);assert.deepEqual(readManualMedia('IMAGE',attachment).data,png);
 const sample=await resolveSavedTemplateSample(db,{format:'IMAGE',savedImage:saved});assert.deepEqual(validateTemplateMedia(sample).data,png);
 for(const bad of [null,{}, {...saved,url:'https://example.test/'},{...saved,digest:'a'.repeat(63)},{...saved,mediaId:'../other'}])await assert.rejects(()=>resolveSavedTemplateImage(db,'IMAGE',bad,undefined));
 for(const format of ['TEXT','DOCUMENT','VIDEO',''])await assert.rejects(()=>resolveSavedTemplateImage(db,format,saved,undefined),/IMAGE header only/);
 await assert.rejects(()=>resolveSavedTemplateImage(db,'IMAGE',saved,{name:'other.png'}),/Choose one reviewed/);
 await assert.rejects(()=>resolveSavedTemplateSample(db,{format:'VIDEO',savedImage:saved}),/reviewed saved IMAGE/);
 await assert.rejects(()=>resolveSavedTemplateSample(db,{format:'IMAGE',savedImage:saved,base64:input.base64}),/reviewed saved IMAGE/);
 await assert.rejects(()=>resolveSavedTemplateImage(db,'IMAGE',{...saved,digest:'f'.repeat(64)},undefined),/Preview it again/);
 const ref=db.doc('whatsappMedia/'+a.id);
 await ref.update({category:'Changed'});await assert.rejects(()=>resolveSavedTemplateImage(db,'IMAGE',saved,undefined),/Preview it again/);
 const fresh=await run('owner-fixture','owner',{action:'previewImage',mediaId:a.id});assert.notEqual(fresh.digest,saved.digest);assert.deepEqual(readManualMedia('IMAGE',await resolveSavedTemplateImage(db,'IMAGE',{mediaId:a.id,digest:fresh.digest},undefined)).data,png);
 await ref.update({size:5*1024*1024+1});await assert.rejects(()=>run('owner-fixture','owner',{action:'previewImage',mediaId:a.id}),/Registered image is unavailable/);await ref.update({size:png.length});
 await ref.update({type:'document'});await assert.rejects(()=>run('owner-fixture','owner',{action:'previewImage',mediaId:a.id}),/Registered image is unavailable/);await ref.update({type:'image'});
 const direct={format:'IMAGE',name:'Existing local.png',mimeType:'image/png',base64:input.base64};assert.equal(await resolveSavedTemplateImage(db,'IMAGE',undefined,direct),direct);assert.equal(await resolveSavedTemplateSample(db,direct),direct);
 const list=await run('owner-fixture','owner',{action:'list'});assert.equal(list.media.length,2);assert.ok(!JSON.stringify(list).includes('whatsappMedia/'));
 assert.equal((await db.collection('whatsappBroadcastAttempts').get()).size,0);assert.equal((await db.collection('whatsappConversations').get()).size,0);
});


test('registered IMAGE template send and creation use exact private saved bytes with synthetic provider only',async t=>{
 process.env.WHATSAPP_ACCESS_TOKEN='synthetic-not-real';process.env.WHATSAPP_PHONE_NUMBER_ID='999000111';
 const row=(await db.collection('whatsappMedia').where('name','==','Phone.png').get()).docs[0];assert(row);
 const p=await readBroadcastImagePreview(db,row.id),savedImage={mediaId:row.id,digest:p.digest};
 const payload={to:'919999999999',name:'synthetic_saved_image',language:'en',templateId:'123456',bodyValues:[],savedImage};
 let header='IMAGE',posts=0,gets=0,mode='send';const originalFetch=globalThis.fetch;
 const mock=t.mock.method(globalThis,'fetch',async(url,init)=>{
  const u=new URL(String(url));if(['localhost','127.0.0.1'].includes(u.hostname))return originalFetch(url,init);assert.equal(u.origin,'https://graph.facebook.com');
  const method=init?.method??'GET';if(method==='POST')posts++;else gets++;
  if(mode==='send'){
   if(method!=='POST')return new Response(JSON.stringify({data:[{id:'123456',name:payload.name,language:'en',status:'APPROVED',components:[{type:'HEADER',format:header},{type:'BODY',text:'Fixture'}]}]}));
   if(u.pathname.endsWith('/media')){assert.equal(init.body.get('type'),'image/png');assert.deepEqual(Buffer.from(await init.body.get('file').arrayBuffer()),png);return new Response(JSON.stringify({id:'123456789'}));}
   assert.match(u.pathname,/\/999000111\/messages$/);assert.deepEqual(JSON.parse(init.body).template.components,[{type:'header',parameters:[{type:'image',image:{id:'123456789'}}]}]);return new Response(JSON.stringify({messages:[{id:'wamid.synthetic_saved_image'}]}));
  }
  if(u.pathname.endsWith('/me/permissions'))return new Response(JSON.stringify({data:[{permission:'whatsapp_business_management',status:'granted'}]}));
  if(method!=='POST'&&!u.pathname.endsWith('/message_templates'))return new Response(JSON.stringify({id:u.pathname.split('/').at(-1)}));
  if(method!=='POST')return new Response(JSON.stringify({data:[]}));
  if(u.pathname.endsWith('/uploads')){assert.equal(u.searchParams.get('file_type'),'image/png');assert.equal(u.searchParams.get('file_length'),String(png.length));return new Response(JSON.stringify({id:'upload:synthetic_fixture'}));}
  if(u.pathname.includes('/upload:')){assert.deepEqual(Buffer.from(init.body),png);return new Response(JSON.stringify({h:'synthetic_sample_handle'}));}
  assert.ok(u.pathname.endsWith('/message_templates'));assert.deepEqual(JSON.parse(init.body).components,[{type:'HEADER',format:'IMAGE',example:{header_handle:['synthetic_sample_handle']}},{type:'BODY',text:'Synthetic sample body'}]);return new Response(JSON.stringify({id:'123456789123'}));
 });
 const send=(data=payload,uid='cashier-fixture')=>sendApprovedWhatsAppTemplate.run({auth:{uid},data});
 await assert.rejects(()=>send(payload,'hr-fixture'),{code:'permission-denied'});assert.equal(gets,0);
 await assert.rejects(()=>send({...payload,savedImage:{...savedImage,digest:'f'.repeat(64)}}),/Preview it again/);assert.equal(posts,0);
 await assert.rejects(()=>send({...payload,templateId:'54321'}),/template changed/);assert.equal(posts,0);
 header='VIDEO';await assert.rejects(()=>send(),/IMAGE header only/);assert.equal(posts,0);header='IMAGE';
 await assert.rejects(()=>send({...payload,attachment:{name:'mixed.png'}}),/IMAGE header only/);assert.equal(posts,0);
 await assert.rejects(()=>send({...payload,action:'queueInvoiceAttachment'}),/ordinary approved IMAGE/);assert.equal(posts,0);
 const sent=await send();assert.equal(sent.sent,true);assert.equal(posts,2);
 const logged=(await db.collectionGroup('messages').where('wamid','==','wamid.synthetic_saved_image').get()).docs[0].data();assert.equal(logged.content.attachmentType,'image');assert.equal(logged.content.documentName,'Phone.png');assert.equal(logged.content.base64,undefined);
 mode='create';posts=0;gets=0;const create={action:'createMedia',name:'synthetic_saved_sample',category:'UTILITY',language:'en',body:'Synthetic sample body',reviewedMedia:true,bodyExamples:[],sample:{format:'IMAGE',savedImage}};
 const submit=(data=create,uid='owner-fixture')=>manageWhatsAppTemplates.run({auth:{uid},data});
 await assert.rejects(()=>submit(create,'manager-fixture'),{code:'permission-denied'});assert.equal(gets,0);assert.equal(posts,0);
 await assert.rejects(()=>submit({...create,action:'create'}),/explicit IMAGE media sample/);assert.equal(posts,0);assert.equal(gets,0);
 await assert.rejects(()=>submit({...create,sample:{format:'IMAGE',savedImage:{...savedImage,digest:'f'.repeat(64)}}}),/Preview it again/);assert.equal(posts,0);assert.equal(gets,0);
 const result=await submit();assert.equal(result.submitted,true);assert.equal(result.status,'PENDING');assert.equal(posts,3);
 assert.equal((await db.collection('whatsappMedia').get()).size,2);mock.mock.restore();
});

test('registered Marketing IMAGE template supports one static shop CTA; malformed, foreign role and unknown outcomes stay held',async t=>{
 process.env.WHATSAPP_ACCESS_TOKEN='synthetic-only';process.env.WHATSAPP_PHONE_NUMBER_ID='999000111';
 const row=(await db.collection('whatsappMedia').where('name','==','Phone.png').get()).docs[0];assert(row);const p=await readBroadcastImagePreview(db,row.id);
 const body='ನಮಸ್ಕಾರ! ಹೊಸ ವರ್ಷದ ಶುಭಾಶಯಗಳು! 🌿\n\nHappy New Year! 🎉\nWELLWITH Karnataka app ಮತ್ತು ವೆಬ್‌ಸೈಟ್ ಮೂಲಕ ಈಗ ಮರುಆರ್ಡರ್ ಮಾಡಿ.',urlButton={label:'Shop & Reorder',url:'https://store.wellwithkarnataka.in/'};
 const draft={action:'createMedia',name:'wellwith_newyear_reorder_v2',category:'MARKETING',language:'en',body,reviewedMedia:true,bodyExamples:[],sample:{format:'IMAGE',savedImage:{mediaId:row.id,digest:p.digest}},urlButton};
 let posts=0,gets=0,failPost=false;const originalFetch=globalThis.fetch;
 const mock=t.mock.method(globalThis,'fetch',async(url,init)=>{
  const u=new URL(String(url));if(['localhost','127.0.0.1'].includes(u.hostname))return originalFetch(url,init);assert.equal(u.origin,'https://graph.facebook.com');
  if(init?.method!=='POST'){gets++;if(u.pathname.endsWith('/me/permissions'))return new Response(JSON.stringify({data:[{permission:'whatsapp_business_management',status:'granted'}]}));if(u.pathname.endsWith('/message_templates'))return new Response(JSON.stringify({data:[]}));return new Response(JSON.stringify({id:u.pathname.split('/').at(-1)}));}
  posts++;if(u.pathname.endsWith('/uploads')){assert.equal(u.searchParams.get('file_type'),'image/png');return new Response(JSON.stringify({id:'upload:cta_fixture'}));}
  if(u.pathname.includes('/upload:')){assert.deepEqual(Buffer.from(init.body),png);return new Response(JSON.stringify({h:'synthetic_cta_handle'}));}
  assert.ok(u.pathname.endsWith('/message_templates'));assert.deepEqual(JSON.parse(init.body).components,[{type:'HEADER',format:'IMAGE',example:{header_handle:['synthetic_cta_handle']}},{type:'BODY',text:body},{type:'BUTTONS',buttons:[{type:'URL',text:urlButton.label,url:urlButton.url}]}]);
  if(failPost)throw Error('synthetic lost response');return new Response(JSON.stringify({id:'123456789456'}));
 });
 const submit=(d=draft,uid='owner-fixture')=>manageWhatsAppTemplates.run({auth:{uid},data:d});
 for(const bad of [{...draft,category:'UTILITY'},{...draft,action:'create'},{...draft,urlButton:{...urlButton,url:'https://example.test/' }},{...draft,urlButton:{...urlButton,url:'https://store.wellwithkarnataka.in/{{1}}'}},{...draft,urlButton:{...urlButton,label:'Shop {{1}}'}},{...draft,urlButton:{...urlButton,label:'x'.repeat(26)}},{...draft,urlButton:{...urlButton,extra:1}},{...draft,urlButton:[urlButton]},{...draft,sample:{format:'VIDEO',savedImage:draft.sample.savedImage}}])await assert.rejects(()=>submit(bad),{code:'invalid-argument'});
 for(const uid of ['cashier-fixture','manager-fixture','hr-fixture','inactive-fixture'])await assert.rejects(()=>submit(draft,uid),{code:'permission-denied'});
 assert.equal(posts,0);assert.equal(gets,0);
 const a=await submit();assert.equal(a.submitted,true);assert.equal(posts,3);
 await assert.rejects(()=>submit(),/already attempted/);assert.equal(posts,3);
 failPost=true;const unknown={...draft,name:'synthetic_unknown_cta'};
 await assert.rejects(()=>submit(unknown),/not confirmed/);assert.equal(posts,6);
 await assert.rejects(()=>submit(unknown),/already attempted/);assert.equal(posts,6);
 await assert.rejects(()=>submit({...unknown,urlButton:{...urlButton,label:'Different CTA'}}),/already attempted/);assert.equal(posts,6);
 const snapshots=(await db.collection('whatsappMediaTemplateSubmissions').get()).docs;assert.ok(snapshots.some(d=>d.get('name')==='wellwith_newyear_reorder_v2'&&d.get('state')==='pending'));assert.ok(snapshots.some(d=>d.get('name')==='synthetic_unknown_cta'&&d.get('state')==='post_unconfirmed'));
 mock.mock.restore();
});
