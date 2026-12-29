import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {validateTemplateMedia} from '../src/whatsapp/templateMediaValidation.ts';
import {validateMediaTemplateBody} from '../src/whatsapp/mediaTemplateBody.ts';
import {mediaTemplateProvider,runMediaTemplateSubmission} from '../src/whatsapp/mediaTemplateProvider.ts';
const dir=mkdtempSync(join(tmpdir(),'wa-template-media-'));
const ff=(args,name)=>{execFileSync('ffmpeg',['-nostdin','-y','-loglevel','error','-f','lavfi','-i','color=c=green:s=160x120:r=15',...args,join(dir,name)]);return readFileSync(join(dir,name));};
let png,jpeg,video,audio,unsupported;
try{
 png=ff(['-frames:v','1','-threads','1'],'sample.png');
 jpeg=ff(['-frames:v','1','-threads','1'],'sample.jpg');
 video=ff(['-t','1','-c:v','libx264','-pix_fmt','yuv420p'],'silent.mp4');
 audio=ff(['-f','lavfi','-i','sine=frequency=440:sample_rate=44100','-t','1','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac'],'audio.mp4');
 unsupported=ff(['-t','1','-c:v','mpeg4'],'unsupported.mp4');
}finally{rmSync(dir,{recursive:true,force:true});}
const sample=(bytes,name,mimeType,format)=>({name,mimeType,format,base64:bytes.toString('base64')});
const draft=validateMediaTemplateBody({name:'synthetic_media_template',category:'UTILITY',language:'en',body:'Example {{1}}',examples:['Example product'],confirmed:true});
test('real synthetic JPEG/PNG and H.264 silent/AAC-LC clips pass structural validation',()=>{
 for(const args of [[png,'a.png','image/png','IMAGE'],[jpeg,'a.jpg','image/jpeg','IMAGE'],[video,'a.mp4','video/mp4','VIDEO'],[audio,'b.mp4','video/mp4','VIDEO']]){
  const result=validateTemplateMedia(sample(...args));assert.ok(result.data.equals(args[0]));assert.match(result.sha256,/^[a-f0-9]{64}$/);
 }
});
test('malformed, fake, truncated, unsupported codec, noncanonical data, over-boundary and mismatched types denied',()=>{
 for(const args of [[png,'a.jpg','image/jpeg','IMAGE'],[jpeg,'a.jpg','image/jpeg','VIDEO'],[video.subarray(0,20),'a.mp4','video/mp4','VIDEO'],[unsupported,'bad.mp4','video/mp4','VIDEO'],[Buffer.alloc(17*1024*1024),'large.mp4','video/mp4','VIDEO'],[png.subarray(0,png.length-5),'a.png','image/png','IMAGE']])assert.throws(()=>validateTemplateMedia(sample(...args)));
 const corrupt=Buffer.from(png);corrupt[30]^=1;assert.throws(()=>validateTemplateMedia(sample(corrupt,'a.png','image/png','IMAGE')),/checksum/);
 assert.throws(()=>validateTemplateMedia({...sample(png,'a.png','image/png','IMAGE'),base64:'AAAA='}));
});
test('media-specific confirmed positional payload; reserved order names and unsupported categories denied',()=>{
 assert.deepEqual(draft.examples,['Example product']);
 for(const change of [{confirmed:false},{category:'AUTHENTICATION'},{name:'wellwith_order_received_image_v1'},{body:'Hi {{2}}'},{body:'Hi {{name}}'},{examples:[]}]){
  assert.throws(()=>validateMediaTemplateBody({...draft,confirmed:true,...change}));
 }
});
test('mock provider exact resumable upload with sample bytes, trusted handle and guarded final POST',async()=>{
 for(const [bytes,name,mimeType,format] of [[png,'a.png','image/png','IMAGE'],[video,'a.mp4','video/mp4','VIDEO']]){
  const media=validateTemplateMedia(sample(bytes,name,mimeType,format));const events=[];
  const provider=mediaTemplateProvider('synthetic-token','42',draft,media,async(url,options)=>{
   const u=new URL(url);assert.equal(u.origin,'https://graph.facebook.com');assert.equal(options.redirect,'error');assert.equal(u.searchParams.has('access_token'),false);
   if(u.pathname.endsWith('/message_templates')&&options.method!=='POST'){events.push('list');return Response.json({data:[]});}
   if(u.pathname.endsWith('/uploads')){events.push('session');assert.equal(u.searchParams.get('file_type'),mimeType);assert.equal(Number(u.searchParams.get('file_length')),bytes.length);return Response.json({id:'upload:abc?sig=fixture'});}
   if(u.pathname.endsWith('/upload:abc')){events.push('upload');assert.equal(options.headers.Authorization,'OAuth synthetic-token');assert.equal(options.headers.file_offset,'0');assert.deepEqual(Buffer.from(options.body),bytes);return Response.json({h:'synthetic-handle'});}
   assert.equal(u.pathname,'/v27.0/42/message_templates');events.push('post');const payload=JSON.parse(options.body);
   assert.deepEqual(payload.components,[{type:'HEADER',format,example:{header_handle:['synthetic-handle']}},{type:'BODY',text:draft.body,example:{body_text:[draft.examples]}}]);return Response.json({id:'123'});
  });
  const result=await runMediaTemplateSubmission(provider,{claim:async()=>{events.push('claim');return 'receipt';},authorizePost:async()=>{events.push('authorize');},record:async(c,state,id)=>{assert.equal(c,'receipt');assert.equal(id,'123');events.push(state);}});
  assert.deepEqual(result,{state:'pending',id:'123'});assert.deepEqual(events,['list','claim','session','upload','list','authorize','post','pending']);
 }
});
test('duplicate, unsafe upload ID, role loss and uncertain POST do not trigger duplicate provider submission',async()=>{
 const media=validateTemplateMedia(sample(png,'a.png','image/png','IMAGE'));
 let duplicate=false,badSession=false,deny=false,claimed=false,post=0,states=[];
 const provider=mediaTemplateProvider('synthetic-token','42',draft,media,async(url,options)=>{
   const u=new URL(url);
   if(u.pathname.endsWith('/message_templates')&&options.method!=='POST')return Response.json({data:duplicate?[{name:draft.name,language:draft.language}]:[]});
   if(u.pathname.endsWith('/uploads'))return Response.json({id:badSession?'https://attacker.invalid/x':'upload:abc'});
   if(u.pathname.endsWith('/upload:abc'))return Response.json({h:'synthetic-handle'});
   post++;throw Error('mock lost response');
 });
 const run=()=>runMediaTemplateSubmission(provider,{claim:async()=>{if(claimed)throw Error('already claimed');claimed=true;return 'receipt';},authorizePost:async()=>{if(deny)throw Error('role revoked');},record:async(c,state)=>{states.push(state);}});
 duplicate=true;await assert.rejects(run,/already exist/);assert.equal(claimed,false);duplicate=false;
 badSession=true;assert.deepEqual(await run(),{state:'upload_unconfirmed'});assert.equal(post,0);await assert.rejects(run,/already claimed/);
 claimed=false;badSession=false;deny=true;await assert.rejects(run,/role revoked/);assert.equal(post,0);
 claimed=false;deny=false;assert.deepEqual(await run(),{state:'post_unconfirmed'});await assert.rejects(run,/already claimed/);assert.equal(post,1);
 assert.deepEqual(states,['upload_unconfirmed','post_unconfirmed']);
});
