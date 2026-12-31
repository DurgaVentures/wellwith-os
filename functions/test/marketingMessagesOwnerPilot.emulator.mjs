import assert from 'node:assert/strict';import {test} from 'node:test';import {createHash,createHmac} from 'node:crypto';import {initializeApp,deleteApp} from 'firebase-admin/app';import {getFirestore,Timestamp} from 'firebase-admin/firestore';import {getAuth} from 'firebase-admin/auth';
import {issueOwnerSignedChallenge,inspectSignedOwnerChallenge,writeSignedOwnerChallenge} from '../lib/whatsapp/ownerSignedChallenge.js';
import {ownerMarketingPilotAvailable,ownerMarketingPilotReview,executeMarketingPilotCore,readMarketingPilotAttempt,captureMarketingPilotStatus} from '../lib/whatsapp/marketingMessagesOwnerPilotRepository.js';
import {validSignature} from '../lib/whatsapp/whatsappWebhookSignature.js';
const project='demo-mm-owner-pilot';assert.equal(process.env.GCLOUD_PROJECT,project);assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^127\.0\.0\.1:\d+$/);assert.match(process.env.FIREBASE_AUTH_EMULATOR_HOST??'',/^127\.0\.0\.1:\d+$/);
const app=initializeApp({projectId:project},'mm-owner-pilot-test'),db=getFirestore(app),auth=getAuth(app);
const accountId='1024692244044681',root=Date.UTC(2026,0,1),sha=s=>createHash('sha256').update(s).digest('hex'),purpose='marketing_messages_pilot';
const template={id:'1001',name:'fixture_mm_test',language:'en',category:'MARKETING',status:'APPROVED',parameter_format:'POSITIONAL',components:[{type:'BODY',text:'Synthetic owner test. No action required.'}]};
let count=0;
async function fixture(){
 const serial=++count,actorUid='synthetic-mm-'+serial,recipient='91900000000'+serial,scope={accountId,phoneNumberId:'12345678'+serial},cid=sha(scope.phoneNumberId+':'+recipient),user=db.doc('users/'+actorUid),conv=db.doc('whatsappConversations/'+cid);
 await auth.createUser({uid:actorUid,phoneNumber:'+'+recipient});await auth.setCustomUserClaims(actorUid,{role:'super_admin'});
 await user.set({status:'active',role:'super_admin',phone:recipient});await db.doc('whatsappWorkflowRuntime/adInquiryEvidence').set({enabled:false,prepaidEnabled:false});await conv.set({waId:recipient,phoneNumberId:scope.phoneNumberId,ctwaTracked:true});
 const input={scope,actorUid,auth,token:'synthetic-token'},challenge=await db.runTransaction(tx=>issueOwnerSignedChallenge(db,tx,{scope,actorUid,purpose,now:root,auth}));
 const at=root+2000,wamid='wamid.syntheticNonce'+serial,messageId=sha(scope.phoneNumberId+':'+wamid);
 const msg={type:'text',from:recipient,id:wamid,timestamp:String(at/1000),text:{body:challenge.challengeText}};
 const event={scope,accountId,phoneNumberId:scope.phoneNumberId,waId:recipient,conversationId:cid,messageId,wamid,message:msg,now:at+1000,claimedByOther:false};
 const raw=Buffer.from(JSON.stringify(event)),secret='synthetic-HMAC-secret',sig='sha256='+createHmac('sha256',secret).update(raw).digest('hex');
 assert.equal(validSignature(raw,'sha256='+'0'.repeat(64),secret),false);assert.equal(validSignature(raw,sig,secret),true);
 // Same signed-transaction ingress helper used by hard-OFF registered webhook.
 await db.runTransaction(async tx=>{assert.equal(validSignature(raw,sig,secret),true);const p=await inspectSignedOwnerChallenge(db,tx,event);assert.ok(p);writeSignedOwnerChallenge(db,tx,p);tx.create(conv.collection('messages').doc(messageId),{ownerSignedChallengeId:p.challengeId,direction:'inbound',type:'text',waId:recipient,phoneNumberId:scope.phoneNumberId,wamid,messageAt:Timestamp.fromMillis(at),content:{text:challenge.challengeText}});tx.update(conv,{lastInboundAt:Timestamp.fromMillis(at),lastMessageDirection:'inbound'});});
 return {input,challenge,cid,recipient,at,now:at+2000,scope};
}
function provider(f,{unknown=false,beforeLine}={}){
 const posts=[];const calls=[];let checked=false;
 const fetcher=async(u,init)=>{const url=new URL(u),method=init?.method??'GET';calls.push({method,path:url.pathname});if(method==='POST'){posts.push({path:url.pathname,body:JSON.parse(init.body)});if(unknown)throw Error('synthetic timeout');return Response.json({contacts:[{wa_id:f.recipient}],messages:[{id:'wamid.syntheticOutbound'+f.scope.phoneNumberId}]});}
 if(url.pathname.endsWith('/message_templates'))return Response.json({data:[template]});
 if(url.pathname.endsWith('/phone_numbers')){if(beforeLine&&!checked){checked=true;await beforeLine();}return Response.json({data:[{id:f.scope.phoneNumberId}]});}
 if(url.pathname.endsWith('/'+accountId))return Response.json({id:accountId,marketing_messages_onboarding_status:'ONBOARDED'});throw Error('Unexpected synthetic provider');
 };return {fetcher,posts,calls};}
async function request(f,p){const r=await ownerMarketingPilotReview(db,f.input,template.id,null,p.fetcher);assert.equal(r.sendEnabled,false);return {challengeId:f.challenge.challengeId,templateId:template.id,eventId:null,reviewDigest:r.reviewDigest,authorizeOneOwnNumber:true};}
test('actual Firestore/Auth emulator, signed nonce, exact one attempt concurrency; provider is HTTP mock only',async()=>{
 try{
 assert.equal(ownerMarketingPilotAvailable(),false);
 const f=await fixture(),p=provider(f),r=await request(f,p);
 const core=(req,allow)=>executeMarketingPilotCore(db,f.input,req,()=>f.now,p.fetcher,allow);
 assert.deepEqual(await core(r,()=>false),{state:'release_disabled',sendEnabled:false});assert.equal(p.posts.length,0);
 await assert.rejects(core({...r,authorizeOneOwnNumber:false},()=>true),/authorization/);
 const outcome=await Promise.allSettled([core(r,()=>true),core(r,()=>true)]);assert.equal(outcome.filter(x=>x.status==='fulfilled').length,2);
 const final=await readMarketingPilotAttempt(db,f.input,r.challengeId);assert.equal(final.state,'accepted');assert.equal(p.posts.length,1);
 const post=p.posts[0];assert.equal(post.path,'/v27.0/'+f.scope.phoneNumberId+'/marketing_messages');assert.equal(post.body.product_policy,'STRICT');assert.equal(post.body.to,f.recipient);assert.match(post.body.biz_opaque_callback_data,/^ww-mm-owner:[a-f0-9]{64}$/);
 assert.equal((await core(r,()=>true)).state,'accepted');assert.equal(p.posts.length,1);
 const status={recipient_id:f.recipient,timestamp:String(f.now/1000),status:'delivered',id:'wamid.syntheticOutbound'+f.scope.phoneNumberId,biz_opaque_callback_data:post.body.biz_opaque_callback_data};
 assert.equal(await db.runTransaction(tx=>captureMarketingPilotStatus(db,tx,accountId,'wrong-line',status)),false);
 assert.equal(await db.runTransaction(tx=>captureMarketingPilotStatus(db,tx,accountId,f.scope.phoneNumberId,{...status,id:'wamid.other'})),false);
 assert.equal(await db.runTransaction(tx=>captureMarketingPilotStatus(db,tx,accountId,f.scope.phoneNumberId,status)),true);
 assert.equal(await db.runTransaction(tx=>captureMarketingPilotStatus(db,tx,accountId,f.scope.phoneNumberId,{...status,status:'sent'})),true);
 assert.equal((await readMarketingPilotAttempt(db,f.input,r.challengeId)).deliveryStatus,'delivered');
 const g=await fixture(),q=provider(g,{unknown:true}),rr=await request(g,q),u=await executeMarketingPilotCore(db,g.input,rr,()=>g.now,q.fetcher,()=>true);assert.equal(u.state,'unknown');assert.equal(q.posts.length,1);
 assert.equal((await executeMarketingPilotCore(db,g.input,rr,()=>g.now,q.fetcher,()=>true)).state,'unknown');assert.equal(q.posts.length,1);
 const cb={recipient_id:g.recipient,timestamp:String(g.now/1000),status:'read',id:'wamid.signedUnknown',biz_opaque_callback_data:q.posts[0].body.biz_opaque_callback_data};
 assert.equal(await db.runTransaction(tx=>captureMarketingPilotStatus(db,tx,accountId,g.scope.phoneNumberId,{...cb,biz_opaque_callback_data:''})),false);
 assert.equal(await db.runTransaction(tx=>captureMarketingPilotStatus(db,tx,accountId,g.scope.phoneNumberId,cb)),true);assert.equal((await readMarketingPilotAttempt(db,g.input,rr.challengeId)).deliveryStatus,'read');
 const h=await fixture(),stop=db.doc('whatsappAdStops/'+h.cid),m=provider(h,{beforeLine:()=>stop.set({stop:true})}),rh=await request(h,m);
 assert.equal((await executeMarketingPilotCore(db,h.input,rh,()=>h.now,m.fetcher,()=>true)).state,'held');assert.equal(m.posts.length,0);
 }finally{await deleteApp(app);}
});
