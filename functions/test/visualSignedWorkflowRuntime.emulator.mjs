import {test,after} from 'node:test';import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase-admin/app';import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {VISUAL_SIGNED_PLANNING_ENABLED,VISUAL_SIGNED_DISPATCH_ENABLED,VISUAL_SIGNED_RECONCILIATION_ENABLED,visualRuntimeEmulatorHarness,writeSignedVisualInbound,inspectSignedVisualInbound,dispatchVisualSignedReply,captureVisualSignedProviderStatus} from '../lib/whatsapp/visualSignedWorkflowRuntime.js';
import {VISUAL_RUNTIME_CAPABILITY,VISUAL_VIDEO_RUNTIME_CAPABILITY,reviewVisualRuntime,readVisualRuntimeManifest} from '../lib/whatsapp/automationWorkflowPublication.js';
import {VISUAL_MEDIA_RUNTIME_ENABLED} from '../lib/whatsapp/visualRuntimeRelease.js';
import {reviewOwnerWorkflowVideo,uploadReviewedWorkflowVideo,workflowVideoDigest} from '../lib/whatsapp/visualWorkflowVideoAsset.js';
import {messageContent} from '../lib/whatsapp/messageContent.js';
import {sendVisualReviewedServiceReply,VISUAL_CALLBACK_PREFIX} from '../lib/whatsapp/visualServiceReplyProvider.js';
import {readVisualRuntimeStatus,readVisualRunLogs} from '../lib/whatsapp/visualRuntimeControl.js';
const project='demo-visual-signed-planner';if(process.env.GCLOUD_PROJECT!==project||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18565')throw Error('Exact emulator required');
const app=initializeApp({projectId:project},'visual-signed-test'),db=getFirestore(app),h=s=>createHash('sha256').update(s).digest('hex'),d=v=>h(JSON.stringify(v));
const scope={accountId:'1024692244044681',phoneNumberId:'1234'},sk=d(['automation-authoring-v1',scope.accountId,scope.phoneNumberId]),wid='10000000-0000-4000-8000-000000000001',base=1700000000000,secret='synthetic-signature-only';
const harness=visualRuntimeEmulatorHarness(db),job=j=>db.doc('whatsappLinearWorkflowOutbox/'+j),session=c=>db.doc('automationVisualWorkflowSessions/'+c);
const n=(id,type,kind,config={})=>({id,type,position:{x:0,y:0},data:{kind,config}}),e=(source,sourceHandle,target,id)=>({id,source,sourceHandle,target,targetHandle:'in'});
const b=id=>n(id,'action','whatsapp.interactive',{body:'Choose '+id,productId:'',header:{kind:'none',mediaId:''},buttons:[{id:'again',title:'Again'},{id:'done',title:'Finish'}]});
const graph={schemaVersion:1,name:'Synthetic signed loop',nodes:[n('start','trigger','whatsapp.inbound',{match:'any',value:''}),b('a'),b('b'),n('end','action','end')],edges:[e('start','next','a','e1'),e('a','button:again','b','e2'),e('a','button:done','end','e3'),e('b','button:again','a','e4'),e('b','button:done','end','e5')]};
const digest=d(reviewVisualRuntime(graph).graph);
const recipient=i=>'9190000000'+String(i).padStart(2,'0'),cid=to=>h(scope.phoneNumberId+':'+to),mid=w=>h(scope.phoneNumberId+':'+w);
const text=(to,key,t,body='Hello')=>({from:to,id:'wamid.'+key,timestamp:String(t/1000),type:'text',text:{body}});
const click=(to,key,t,context,token)=>({from:to,id:'wamid.'+key,timestamp:String(t/1000),type:'interactive',context:{id:context},interactive:{type:'button_reply',button_reply:{id:token,title:'Untrusted title'}}});
async function seed(){
 await db.doc('users/synthetic-owner').set({status:'active',role:'owner'});
 const ref=db.doc('automationWorkflows/'+wid);
 await ref.set({scopeKey:sk,scope,activationState:'active',activeVersion:1,activationEpoch:1,publicationVersion:1,publishedDigest:digest,publishedDraftRevision:1});
 await ref.collection('versions').doc('published-1').set({schemaVersion:1,kind:'published_review',scopeKey:sk,publicationVersion:1,sourceDraftRevision:1,digest,graph,createdBy:'synthetic-owner',capability:VISUAL_RUNTIME_CAPABILITY,executionEnabled:false,publicationEnabled:false});
 await db.doc('automationWorkflowRuntime/'+sk).set({schema:1,mode:'visual_graph_v1',enabled:true,scope,workflowId:wid,version:1,epoch:1,digest,enabledAtMs:base-1000,executionScope:'single_verified_owner',recipientHash:h(recipient(1)),providerProofDigest:h('synthetic-proof'),expiresAtMs:base+899000,activatedBy:'synthetic-owner'});
}
async function allowSyntheticRecipient(to){await db.doc('automationWorkflowRuntime/'+sk).update({recipientHash:h(to)});}
async function intake(m,{claimed=false,valid=true,account=scope.accountId,line=scope.phoneNumberId,now=Number(m.timestamp)*1000+500,store=true,allowMedia=false}={}){
 const raw=Buffer.from(JSON.stringify({object:'whatsapp_business_account',entry:[{id:account,changes:[{field:'messages',value:{messaging_product:'whatsapp',metadata:{phone_number_id:line},messages:[m]}}]}]})),sig='sha256='+createHmac('sha256',valid?secret:'incorrect').update(raw).digest('hex'),c=cid(m.from),id=mid(m.id);
 return db.runTransaction(async tx=>{
  const plan=await harness.inspectSigned(tx,raw,sig,secret,scope,claimed,now,allowMedia);
  if(!plan)return null;if(store){writeSignedVisualInbound(db,tx,plan);const at=Timestamp.fromMillis(Number(m.timestamp)*1000);tx.create(db.doc('whatsappConversations/'+c+'/messages/'+id),{wamid:m.id,type:m.type,direction:'inbound',waId:m.from,phoneNumberId:scope.phoneNumberId,content:messageContent(m),messageAt:at,visualWorkflowClaimId:plan.claimId});tx.set(db.doc('whatsappConversations/'+c),{waId:m.from,phoneNumberId:scope.phoneNumberId,lastInboundAt:at,lastMessageAt:at},{merge:true});}
  return plan.writes.find(x=>x.path.startsWith('whatsappLinearWorkflowOutbox/'))?.data.jobId??'terminal';
 });
}
async function accept(id,w,t){const reserve=await harness.reserve(id,scope,t);assert.ok(reserve);assert.equal(await harness.reserve(id,scope,t),null);assert.equal(await harness.preflight(reserve,t+1),true);assert.equal(await harness.preflight(reserve,t+2),false);assert.equal(await harness.finish(reserve,w,t+3),true);return reserve.payload;}
after(async()=>{await db.terminate();await deleteApp(app)});
test('hard OFF production gate, synthetic signed first insert, nonce/WAMID loop and exact no duplicate',async()=>{
 await seed();assert.equal(VISUAL_SIGNED_PLANNING_ENABLED,false);assert.equal(VISUAL_SIGNED_DISPATCH_ENABLED,false);assert.equal(VISUAL_SIGNED_RECONCILIATION_ENABLED,false);
 const to=recipient(1),first=text(to,'first',base);assert.equal(await intake(first,{valid:false}),null);assert.equal(await intake(first,{account:'wrong'}),null);assert.equal(await intake(first,{line:'9999'}),null);assert.equal(await intake(first,{claimed:true}),null);
 const off=await db.runTransaction(tx=>inspectSignedVisualInbound(db,tx,{scope,accountId:scope.accountId,phoneNumberId:scope.phoneNumberId,waId:to,wamid:first.id,messageId:mid(first.id),conversationId:cid(to),message:first,conversation:undefined,claimedByOther:false,now:base+1}));assert.equal(off,null);
 const [a,b]=await Promise.all([intake(first),intake(first)]);assert.equal([a,b].filter(Boolean).length,1);const id=a??b;assert.ok(id);assert.equal((await job(id).get()).get('schema'),2);
 const payload=await accept(id,'wamid.accept-one',base+1000),token=payload.interactive.action.buttons[0].reply.id;
 assert.equal((await session(cid(to)).get()).get('state'),'waiting_reply');
 assert.equal(await intake(click(to,'wrong-context',base+2000,'wamid.other',token)),null);
 assert.equal(await intake(click(to,'wrong-nonce',base+2000,'wamid.accept-one','vw1_'+'a'.repeat(32))),null);
 assert.equal(await intake(click(recipient(2),'cross',base+2000,'wamid.accept-one',token)),null);
 assert.equal(await intake(click(to,'same-second',base,'wamid.accept-one',token)),null);
 const second=click(to,'second',base+2000,'wamid.accept-one',token),id2=await intake(second);assert.ok(id2);assert.equal(await intake(second),null);
 const payload2=await accept(id2,'wamid.accept-two',base+3000);assert.equal(payload2.interactive.body.text,'Choose b');
 assert.equal(await intake(click(to,'old-context',base+4000,'wamid.accept-one',token)),null);
 const id3=await intake(click(to,'third',base+4000,'wamid.accept-two',payload2.interactive.action.buttons[0].reply.id));assert.ok(id3);assert.equal((await job(id3).get()).get('payload.interactive.body.text'),'Choose a');
 const a3=await harness.reserve(id3,scope,base+4500);assert.ok(a3);
 await db.doc('whatsappConversationAutomationControls/'+cid(to)).set({schema:1,revision:1,mode:'paused',changedAt:Timestamp.fromMillis(base+4501),stoppedAt:null});
 assert.equal(await harness.preflight(a3,base+4502),false);assert.equal((await job(id3).get()).get('state'),'held');
 assert.equal(await harness.finish(a3,'wamid.must-not-accept',base+4503),false);
 const logs=await readVisualRunLogs(db,'synthetic-owner','owner',scope,wid,null);assert.equal(logs.rows.length,1);assert.equal(logs.rows[0].events,3);assert.equal(logs.rows[0].attempts,2);assert.equal(logs.rows[0].accepted,2);assert.equal(logs.rows[0].state,'held');assert.equal(logs.rows[0].currentActivation,false);for(const field of ['waId','recipient','wamid','payload','scope'])assert.equal(Object.hasOwn(logs.rows[0],field),false);
});
test('STOP, stale queue, 24-hour expiry and ambiguous outcome hold without retries',async()=>{
 const to=recipient(3);await allowSyntheticRecipient(to);const j=await intake(text(to,'stop-start',base+10000));assert.ok(j);const a=await harness.reserve(j,scope,base+10500);assert.ok(a);
 assert.equal(await intake(text(to,'signed-stop',base+11000,'STOP')),'terminal');assert.equal(await harness.preflight(a,base+11500),false);assert.equal((await job(j).get()).get('state'),'held');assert.equal(await intake(text(to,'after-stop',base+12000)),null);
 const to2=recipient(4);await allowSyntheticRecipient(to2);const j2=await intake(text(to2,'expired',base+20000));assert.ok(j2);assert.equal(await harness.reserve(j2,scope,base+20000+86400000),null);assert.equal((await job(j2).get()).get('state'),'held');
 const to3=recipient(5);await allowSyntheticRecipient(to3);const j3=await intake(text(to3,'unknown',base+30000));const a3=await harness.reserve(j3,scope,base+30500);assert.ok(a3);assert.equal(await harness.preflight(a3,base+30501),true);assert.equal(await harness.finish(a3,null,base+30502),false);assert.equal((await job(j3).get()).get('state'),'send_unknown');assert.equal(await harness.reserve(j3,scope,base+30503),null);assert.equal(await harness.preflight(a3,base+30503),false);assert.equal(await intake(text(to3,'after-unknown',base+31000)),null);
 const to4=recipient(6);await allowSyntheticRecipient(to4);const j4=await intake(text(to4,'stale-job',base+40000));await db.doc('whatsappConversations/'+cid(to4)).update({lastInboundAt:Timestamp.fromMillis(base+41000)});assert.equal(await harness.reserve(j4,scope,base+41500),null);
 const to5=recipient(7);await allowSyntheticRecipient(to5);const j5=await intake(text(to5,'stop-existing',base+50000));await db.doc('whatsappInvoiceStops/'+cid(to5)).set({synthetic:true});assert.equal(await harness.reserve(j5,scope,base+50500),null);
 // Two accepted outbound timeline records, no duplicate/unknown speculative sends.
 assert.equal((await db.collection('whatsappLinearWorkflowAccepted').get()).size,2);
 assert.equal((await db.collection('whatsappConversations/'+cid(recipient(1))+'/messages').get()).docs.filter(x=>x.get('direction')==='outbound').length,2);
});

async function callback(a,w,state,at,{token=VISUAL_CALLBACK_PREFIX+a.attemptId,recipient=a.waId,account=scope.accountId,line=scope.phoneNumberId,valid=true,now=at+1000}={}){
 const status={id:w,recipient_id:recipient,status:state,timestamp:String(at/1000),...(token===null?{}:{biz_opaque_callback_data:token})};
 const raw=Buffer.from(JSON.stringify({object:'whatsapp_business_account',entry:[{id:account,changes:[{field:'messages',value:{messaging_product:'whatsapp',metadata:{phone_number_id:line},statuses:[status]}}]}]})),sig='sha256='+createHmac('sha256',valid?secret:'bad').update(raw).digest('hex');
 return db.runTransaction(tx=>harness.reconcileSigned(tx,raw,sig,secret,now));
}
test('sealed unknown acceptance only exact signed callback, never recipient inference; byte-identical mock payload',async()=>{
 const to=recipient(8);await allowSyntheticRecipient(to);const id=await intake(text(to,'sealed-start',base+60000));const a=await harness.reserve(id,scope,base+60500);assert.ok(a);
 const invalid={...a,payloadDigest:'a'.repeat(64)};assert.equal(await harness.preflight(invalid,base+60501),false);
 const modified=structuredClone(a);modified.wirePayload.interactive.body.text='wrong';assert.equal(await harness.preflight(modified,base+60501),false);
 assert.equal(await harness.preflight(a,base+60501),true);assert.equal(await harness.preflight(a,base+60502),false);
 let calls=0;const mock=async(url,opts)=>{calls++;assert.equal(url,'https://graph.facebook.com/v27.0/'+scope.phoneNumberId+'/messages');assert.equal(opts.body,JSON.stringify(a.wirePayload));throw Error('Synthetic ambiguous response');};
 await assert.rejects(sendVisualReviewedServiceReply(scope.phoneNumberId,a,'synthetic-access',mock));assert.equal(calls,1);
 assert.equal(await harness.finish(a,null,base+60502),false);assert.equal((await job(id).get()).get('state'),'send_unknown');
 const w='wamid.callback-exact',at=base+61000;
 assert.equal(await callback(a,w,'sent',at,{valid:false}),false);assert.equal(await callback(a,w,'sent',at,{token:null}),false);
 assert.equal(await callback(a,w,'sent',at,{token:VISUAL_CALLBACK_PREFIX+'0'.repeat(64)}),false);assert.equal(await callback(a,w,'sent',at,{recipient:recipient(9)}),false);
 assert.equal(await callback(a,w,'sent',at,{account:'other'}),false);assert.equal(await callback(a,w,'sent',at,{line:'9999'}),false);
 assert.equal(await callback(a,w,'sent',base+59000),false);assert.equal((await job(id).get()).get('state'),'send_unknown');
 assert.equal(await callback(a,w,'sent',at),true);assert.equal((await job(id).get()).get('state'),'accepted');
 assert.equal(await callback(a,w,'read',at+1000,{token:null}),true);assert.equal(await callback(a,w,'sent',at+2000),true);
 const row=await db.doc('whatsappConversations/'+cid(to)+'/messages/'+mid(w)).get();assert.equal(row.get('status'),'read');assert.equal(await callback(a,'wamid.conflicting','sent',at+3000),false);
 assert.equal(await harness.finish(a,w,at+3001),true);assert.equal(await harness.reserve(id,scope,at+4000),null);assert.equal(calls,1);
 const off=await dispatchVisualSignedReply(db,id,scope,async()=>{calls++;return w;},()=>at+4001);assert.equal(off,false);assert.equal(calls,1);
 assert.equal(await db.runTransaction(tx=>captureVisualSignedProviderStatus(db,tx,scope.accountId,scope.phoneNumberId,{id:w,recipient_id:to,status:'sent',timestamp:String(at/1000),biz_opaque_callback_data:VISUAL_CALLBACK_PREFIX+a.attemptId},at+1000)),false);
});
test('same dispatcher mock once, exact failed callback holds, tampered persisted payload cannot preflight or settle',async()=>{
 const to=recipient(9);await allowSyntheticRecipient(to);const id=await intake(text(to,'mock-dispatch',base+70000));let calls=0,t=base+70500;
 const ok=await harness.dispatch(id,scope,async a=>sendVisualReviewedServiceReply(scope.phoneNumberId,a,'synthetic-access',async(url,opts)=>{calls++;assert.equal(opts.body,JSON.stringify(a.wirePayload));return new Response(JSON.stringify({contacts:[{wa_id:to}],messages:[{id:'wamid.mock-accepted'}]}));}),()=>++t);assert.equal(ok,true);assert.equal(calls,1);
 assert.equal(await harness.dispatch(id,scope,async()=>{calls++;return 'wamid.duplicate';},()=>++t),false);assert.equal(calls,1);
 const to2=recipient(10);await allowSyntheticRecipient(to2);const j2=await intake(text(to2,'failed-callback',base+80000)),a2=await harness.reserve(j2,scope,base+80500);assert.equal(await harness.preflight(a2,base+80501),true);assert.equal(await harness.finish(a2,null,base+80502),false);
 assert.equal(await callback(a2,'wamid.rejected','failed',base+81000),true);assert.equal((await job(j2).get()).get('state'),'held');assert.equal(await callback(a2,'wamid.rejected','sent',base+82000),false);
 const to3=recipient(11);await allowSyntheticRecipient(to3);const j3=await intake(text(to3,'tamper-queue',base+90000)),a3=await harness.reserve(j3,scope,base+90500);await job(j3).update({'payload.interactive.body.text':'tampered'});assert.equal(await harness.preflight(a3,base+90501),false);
 const to4=recipient(12);await allowSyntheticRecipient(to4);const j4=await intake(text(to4,'tamper-settle',base+100000)),a4=await harness.reserve(j4,scope,base+100500);assert.equal(await harness.preflight(a4,base+100501),true);await job(j4).update({'payload.interactive.body.text':'tampered'});assert.equal(await harness.finish(a4,'wamid.tampered',base+100502),false);assert.equal(await callback(a4,'wamid.tampered','sent',base+101000),false);
});

test('deactivation epoch stops future planning/preflight; exact old signed callback records acceptance without resuming',async()=>{
 const to=recipient(13);await allowSyntheticRecipient(to);const id=await intake(text(to,'deactivate-pending',base+110000)),a=await harness.reserve(id,scope,base+110500);assert.equal(await harness.preflight(a,base+110501),true);assert.equal(await harness.finish(a,null,base+110502),false);
 const ref=db.doc('automationWorkflows/'+wid);await db.runTransaction(async tx=>{tx.update(db.doc('automationWorkflowRuntime/'+sk),{enabled:false,epoch:2,disabledAtMs:base+110503});tx.update(ref,{activationState:'off',activeVersion:null,activationEpoch:2});});
 assert.equal(await intake(text(to,'after-deactivate',base+111000)),null);
 assert.equal(await callback(a,'wamid.deactivated-accept','sent',base+111000),true);assert.equal((await job(id).get()).get('state'),'accepted');assert.equal((await session(cid(to)).get()).get('state'),'held');assert.equal((await session(cid(to)).get()).get('waiting'),null);
 const status=await readVisualRuntimeStatus(db,'synthetic-owner','owner',scope,wid);assert.equal(status.lineEpoch,2);assert.equal(status.runtimeEnabled,false);assert.equal(status.activationAvailable,false);assert.equal(status.storedState,'off');
 const runs=await readVisualRunLogs(db,'synthetic-owner','owner',scope,wid,null),entry=runs.rows.find(r=>r.runId===a.runId);assert.equal(entry.state,'held');assert.equal(entry.reason,'runtime_inactive');assert.equal(entry.accepted,1);assert.equal(entry.attempts,1);
});

test('media v2: one pinned upload, final exact message, callback unknown and no replay across control changes',async()=>{
 assert.equal(VISUAL_MEDIA_RUNTIME_ENABLED,false);
 await seed();const videoGraph=structuredClone(graph);videoGraph.nodes.find(x=>x.id==='a').data.config.header={kind:'video',mediaId:'fixture-video'};
 const bytes=Buffer.alloc(28);bytes.writeUInt32BE(20);bytes.write('ftyp',4);bytes.write('isom',8);bytes.write('mp42',16);bytes.writeUInt32BE(8,20);bytes.write('mdat',24);
 const asset=db.doc('whatsappMedia/fixture-video'),assetRow={type:'video',mimeType:'video/mp4',uploadedBy:'synthetic-owner',storagePath:'whatsappMedia/synthetic-owner/fixture.mp4',name:'fixture.mp4',size:bytes.length};
 await asset.set(assetRow);let generation='12345';const reader=async path=>{assert.equal(path,assetRow.storagePath);return {bytes,generation,mimeType:'video/mp4',size:bytes.length}};
 const binding=await reviewOwnerWorkflowVideo(db,'synthetic-owner','owner',scope,'fixture-video',reader);
 const videoAssets=[{nodeId:'a',binding}],manifest=readVisualRuntimeManifest(videoGraph,VISUAL_VIDEO_RUNTIME_CAPABILITY,videoAssets,scope);assert.ok(manifest);
 const dg=d(manifest.graph),runtimeDigest=manifest.runtimeDigest,ref=db.doc('automationWorkflows/'+wid);
 await ref.set({scopeKey:sk,scope,activationState:'active',activeVersion:2,activationEpoch:2,publicationVersion:2,publishedDigest:dg,publishedRuntimeDigest:runtimeDigest,publishedDraftRevision:2});
 await ref.collection('versions').doc('published-2').set({schemaVersion:1,kind:'published_review',scopeKey:sk,publicationVersion:2,sourceDraftRevision:2,digest:dg,runtimeDigest,videoAssets,graph:manifest.graph,createdBy:'synthetic-owner',capability:VISUAL_VIDEO_RUNTIME_CAPABILITY,executionEnabled:false,publicationEnabled:false});
 const head=db.doc('automationWorkflowRuntime/'+sk);await head.set({schema:1,mode:'visual_graph_v1',enabled:true,scope,workflowId:wid,version:2,epoch:2,digest:dg,runtimeDigest,enabledAtMs:base-1000,executionScope:'single_verified_owner',recipientHash:h(recipient(50)),providerProofDigest:h('synthetic-proof'),expiresAtMs:base+899000,activatedBy:'synthetic-owner'});
 const newJob=async (i,key,t)=>{const to=recipient(i);await allowSyntheticRecipient(to);const j=await intake(text(to,key,t),{allowMedia:true});assert.ok(j);return {to,j}};
 const success=await newJob(50,'mp4-success',base+300000);let uploads=0,sends=0,captured,mockError;
 const media={reader,upload:(pin,b)=>uploadReviewedWorkflowVideo(scope,pin,b,'mock-only',async(url,opts)=>{uploads++;assert.equal(url,'https://graph.facebook.com/v27.0/'+scope.phoneNumberId+'/media');assert.equal(opts.method,'POST');assert.equal(opts.body.get('type'),'video/mp4');return new Response(JSON.stringify({id:'1234567'}),{status:200})})};
 const sender=a=>{captured=a;return sendVisualReviewedServiceReply(scope.phoneNumberId,a,'mock-only',async(url,opts)=>{sends++;assert.equal(url,'https://graph.facebook.com/v27.0/'+scope.phoneNumberId+'/messages');const wire=JSON.parse(opts.body);assert.deepEqual(wire.interactive.header,{type:'video',video:{id:'1234567'}});assert.equal(wire.interactive.body.text,'Choose a');assert.equal(wire.biz_opaque_callback_data,VISUAL_CALLBACK_PREFIX+a.attemptId);return new Response(JSON.stringify({contacts:[{wa_id:success.to}],messages:[{id:'wamid.mp4-provider-accepted'}]}),{status:200})}).catch(e=>{mockError=e;throw e;})};
 const outcomes=await Promise.all([harness.dispatch(success.j,scope,sender,()=>base+300500,media),harness.dispatch(success.j,scope,sender,()=>base+300500,media)]);assert.deepEqual(outcomes.sort(),[false,true]);assert.equal(uploads,1);assert.equal(sends,1);assert.equal(captured.providerMediaId,'1234567');{const stored=await job(success.j).get();assert.ifError(mockError);assert.equal(stored.get('state'),'accepted','media hold reason: '+stored.get('holdReason'));}
 const button=captured.payload.interactive.action.buttons[0].reply.id,clickJob=await intake(click(success.to,'mp4-click',base+302000,'wamid.mp4-provider-accepted',button),{allowMedia:true});assert.ok(clickJob);assert.equal((await job(clickJob).get()).get('step.outbound.videoBinding'),undefined);
 // changed storage generation before upload is held; no provider call.
 const changed=await newJob(51,'mp4-generation',base+310000);generation='12346';assert.equal(await harness.dispatch(changed.j,scope,sender,()=>base+310500,media),false);assert.equal(uploads,1);assert.equal((await job(changed.j).get()).get('state'),'held');generation='12345';
 // Pause after upload; no final messages request and no callback inference.
 const paused=await newJob(52,'mp4-pause',base+320000);const pauseMedia={reader,upload:async(pin,b)=>{const result=await media.upload(pin,b);await db.doc('whatsappConversationAutomationControls/'+cid(paused.to)).set({schema:1,revision:1,mode:'paused',changedAt:Timestamp.fromMillis(base+320501),stoppedAt:null});return result;}};
 assert.equal(await harness.dispatch(paused.j,scope,sender,()=>base+320600,pauseMedia),false);assert.equal(uploads,2);assert.equal(sends,1);assert.equal((await job(paused.j).get()).get('state'),'held');
 const pr=await job(paused.j).get();assert.equal(pr.get('providerAttemptStarted'),undefined);assert.equal(await callback({attemptId:pr.get('attemptId'),waId:paused.to},'wamid.must-not-accept','sent',base+321000),false);
 // Ambiguous upload never triggers message and never retries.
 const ambiguous=await newJob(53,'mp4-upload-unknown',base+330000),badUpload={reader,upload:async()=>{uploads++;throw Error('mock upload unknown')}};
 assert.equal(await harness.dispatch(ambiguous.j,scope,sender,()=>base+330500,badUpload),false);assert.equal(await harness.dispatch(ambiguous.j,scope,sender,()=>base+330501,badUpload),false);assert.equal(uploads,3);assert.equal(sends,1);
 // Ambiguous *message* can settle only with exact signed opaque and WAMID.
 const unknown=await newJob(54,'mp4-message-unknown',base+340000);let unknownAttempt;assert.equal(await harness.dispatch(unknown.j,scope,async a=>{unknownAttempt=a;sends++;throw Error('mock message unknown')},()=>base+340500,media),true);assert.equal(uploads,4);assert.equal(sends,2);assert.equal((await job(unknown.j).get()).get('state'),'send_unknown');
 assert.equal(await callback(unknownAttempt,'wamid.mp4-unknown','sent',base+341000,{token:null}),false);assert.equal(await callback(unknownAttempt,'wamid.mp4-unknown','sent',base+341000,{recipient:recipient(55)}),false);assert.equal(await callback(unknownAttempt,'wamid.mp4-unknown','sent',base+341000),true);
 assert.equal((await job(unknown.j).get()).get('state'),'accepted');assert.equal(await harness.dispatch(unknown.j,scope,sender,()=>base+342000,media),false);assert.equal(uploads,4);assert.equal(sends,2);
});
