import assert from 'node:assert/strict';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {inspectSignedCtwa} from '../lib/whatsapp/ctwaPrepaidRuntime.js';
import {linearInboundClaimedByOther} from '../lib/whatsapp/linearWorkflowRuntime.js';
import {ORDER_ONLY_PERMISSION_TEXT} from '../lib/whatsapp/orderEnrollmentChallengePlan.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from '../lib/whatsapp/templateSync.js';
import {VISUAL_SIGNED_PLANNING_ENABLED,VISUAL_SIGNED_DISPATCH_ENABLED,VISUAL_SIGNED_RECONCILIATION_ENABLED} from '../lib/whatsapp/visualSignedWorkflowRuntime.js';
import {VISUAL_MEDIA_RUNTIME_ENABLED} from '../lib/whatsapp/visualRuntimeRelease.js';
import {VISUAL_VIDEO_RUNTIME_CAPABILITY,readVisualRuntimeManifest} from '../lib/whatsapp/automationWorkflowPublication.js';
import {buildVisualServicePayload} from '../lib/whatsapp/visualSignedReplyAdapter.js';
import {VISUAL_CALLBACK_PREFIX} from '../lib/whatsapp/visualServiceReplyProvider.js';
const project='demo-wa-linear-protected-transport';
if(process.env.GCLOUD_PROJECT!==project||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8080'||process.env.FIREBASE_AUTH_EMULATOR_HOST!=='127.0.0.1:9099')throw Error('Demo transport only.');
const app=initializeApp({projectId:project},'linear-protected-transport'),auth=getAuth(app),db=getFirestore(app);
const sha=x=>createHash('sha256').update(x).digest('hex'),hash=x=>sha(JSON.stringify(x));
const draftId=randomUUID(),definition={name:'Transport fixture',trigger:{kind:'keyword',match:'sea buckthorn',template:''},requireConsent:false,steps:[{kind:'reply_text',value:'Thanks for asking.',language:''},{kind:'add_tag',value:'Enquiry',language:''}]};
const original={status:'draft',executionEnabled:false,revision:1,definition,fingerprint:hash(definition)};
const url='http://127.0.0.1:5001/'+project+'/asia-south1/';
async function identity(uid,role){
 await auth.createUser({uid,email:uid+'@example.test',password:'fixture-password-123'});await db.doc('users/'+uid).set({uid,role,status:'active'});
 const token=await auth.createCustomToken(uid),r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,returnSecureToken:true})});
 assert.equal(r.ok,true);return (await r.json()).idToken;
}
async function call(token,data,name='manageWhatsAppLinearWorkflow'){const r=await fetch(url+name,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({data})});return {status:r.status,body:await r.json()};}
try{
 const owner=await identity('owner-fixture','super_admin'),cashier=await identity('cashier-fixture','cashier');
 await db.doc('whatsappWorkflowDrafts/'+draftId).set(original);
 assert.equal((await call(null,{action:'status'})).body.error.status,'UNAUTHENTICATED');
 assert.equal((await call(cashier,{action:'status'})).body.error.status,'PERMISSION_DENIED');
 const review={action:'review',requestId:randomUUID(),expectedVersion:0,draftId,draftRevision:1};
 const reviewed=await call(owner,review);assert.equal(reviewed.status,200,JSON.stringify(reviewed.body));assert.equal(reviewed.body.result.executionEnabled,false);
 const publication={action:'publish',requestId:randomUUID(),expectedVersion:0,reviewToken:reviewed.body.result.reviewToken,confirmedServiceReply:true};
 const p=await call(owner,publication);assert.equal(p.status,200,JSON.stringify(p.body));assert.equal(p.body.result.state,'published_configuration');assert.equal(p.body.result.executionEnabled,false);
 assert.equal((await call(owner,publication)).body.result.replayed,true);
 assert.equal((await call(owner,{...publication,requestId:randomUUID()})).body.error.status,'FAILED_PRECONDITION');
 assert.equal((await call(null,{action:'status'},'manageWhatsAppLinearOwnerPilot')).body.error.status,'UNAUTHENTICATED');
 assert.equal((await call(cashier,{action:'status'},'manageWhatsAppLinearOwnerPilot')).body.error.status,'PERMISSION_DENIED');
 assert.equal((await call(null,{action:'status'},'manageWhatsAppPrivateGraphPilot')).body.error.status,'UNAUTHENTICATED');
 assert.equal((await call(cashier,{action:'status'},'manageWhatsAppPrivateGraphPilot')).body.error.status,'PERMISSION_DENIED');
 const graphStatus=await call(owner,{action:'status'},'manageWhatsAppPrivateGraphPilot');assert.equal(graphStatus.body.result.runtimeReleaseEnabled,false);assert.equal(graphStatus.body.result.state,'not_armed');
 assert.equal((await call(owner,{action:'review',graphId:'privateGraph',version:1,requestId:randomUUID()},'manageWhatsAppPrivateGraphPilot')).body.error.status,'FAILED_PRECONDITION');
 const ownerStatus=await call(owner,{action:'status'},'manageWhatsAppLinearOwnerPilot');assert.equal(ownerStatus.body.result.state,'not_armed');assert.equal(ownerStatus.body.result.runtimeReleaseEnabled,true);
 assert.equal((await call(owner,{action:'review',requestId:randomUUID(),expectedVersion:1},'manageWhatsAppLinearOwnerPilot')).body.error.status,'FAILED_PRECONDITION');
 const privateDoc=(await db.collection('whatsappLinearWorkflowHeads').limit(1).get()).docs[0];
 for(const path of [privateDoc.ref.path,'whatsappLinearWorkflowActivations/probe','whatsappLinearWorkflowOutbox/probe','whatsappPrivateGraphPilots/probe','whatsappPrivateGraphPilotReviews/probe','whatsappPrivateGraphPilotReceipts/probe','whatsappPrivateGraphPilotBindings/probe','whatsappPrivateGraphPilotOutbox/probe','whatsappPrivateGraphPilotStops/probe','whatsappPrivateGraphPilotHeldEvidence/probe','automationWorkflowRuntime/probe','automationVisualWorkflowSessions/probe','automationVisualWorkflowClaims/probe','automationVisualWorkflowStops/probe','automationVisualWorkflowAttempts/probe','automationWorkflows/probe/runs/probe']){
  const rest='http://127.0.0.1:8080/v1/projects/'+project+'/databases/(default)/documents/'+path,headers={Authorization:'Bearer '+owner,'Content-Type':'application/json'};
  assert.equal((await fetch(rest,{headers})).status,403);assert.equal((await fetch(rest,{method:'PATCH',headers,body:JSON.stringify({fields:{probe:{booleanValue:true}}})})).status,403);
 }
 // Actual HMAC registered webhook receives a mock inbound source while compiled release is available but private activation is absent/OFF. Only synthetic ordinary inbox message exists.
 const line='999',recipient='919876500001',wamid='wamid.synthetic_transport',raw=JSON.stringify({object:'whatsapp_business_account',entry:[{id:WHATSAPP_BUSINESS_ACCOUNT_ID,changes:[{field:'messages',value:{messaging_product:'whatsapp',metadata:{phone_number_id:line},messages:[{id:wamid,from:recipient,type:'text',timestamp:String(Math.floor(Date.now()/1000)),text:{body:'sea buckthorn'}}]}}]}]});
 // Even a complete synthetically active visual configuration cannot bypass the hard-OFF code path.
 const visualScope={accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:line},visualKey=hash(['automation-authoring-v1',visualScope.accountId,line]),visualId=randomUUID();
 const visualGraph={schemaVersion:1,name:'Synthetic OFF visual configuration',nodes:[{id:'t',type:'trigger',position:{x:0,y:0},data:{kind:'whatsapp.inbound',config:{match:'any',value:''}}},{id:'r',type:'action',position:{x:240,y:0},data:{kind:'whatsapp.reply_text',config:{body:'Synthetic only'}}},{id:'end',type:'action',position:{x:480,y:0},data:{kind:'end',config:{}}}],edges:[{id:'e1',source:'t',sourceHandle:'next',target:'r',targetHandle:'in'},{id:'e2',source:'r',sourceHandle:'next',target:'end',targetHandle:'in'}]};
 const visualDigest=hash(visualGraph),visualRef=db.doc('automationWorkflows/'+visualId);
 await visualRef.set({scopeKey:visualKey,scope:visualScope,activationState:'active',activeVersion:1,activationEpoch:1,publicationVersion:1,publishedDigest:visualDigest,publishedDraftRevision:1});
 await visualRef.collection('versions').doc('published-1').set({schemaVersion:1,kind:'published_review',scopeKey:visualKey,publicationVersion:1,sourceDraftRevision:1,digest:visualDigest,graph:visualGraph,createdBy:'owner-fixture',capability:'visual_text_buttons_v1',executionEnabled:false,publicationEnabled:false});
 await db.doc('automationWorkflowRuntime/'+visualKey).set({schema:1,mode:'visual_graph_v1',enabled:true,scope:visualScope,workflowId:visualId,version:1,epoch:1,digest:visualDigest,enabledAtMs:Date.now()-60000,executionScope:'single_verified_owner',recipientHash:sha(recipient),providerProofDigest:sha('synthetic-proof'),expiresAtMs:Date.now()+600000,activatedBy:'owner-fixture'});
 const signature='sha256='+createHmac('sha256','synthetic-webhook-secret').update(raw).digest('hex');
 const send=sig=>fetch(url+'whatsappWebhook',{method:'POST',headers:{'Content-Type':'application/json','x-hub-signature-256':sig},body:raw});
 assert.equal((await send('sha256='+'0'.repeat(64))).status,401);
 assert.equal((await send(signature)).status,200);
 const msg=db.doc('whatsappConversations/'+sha(line+':'+recipient)+'/messages/'+sha(line+':'+wamid));assert.equal((await msg.get()).data().content.text,'sea buckthorn');
 assert.equal((await msg.get()).data().linearWorkflowEvidenceId,undefined);assert.equal((await msg.get()).data().visualWorkflowClaimId,undefined);assert.equal((await db.collection('automationVisualWorkflowClaims').limit(1).get()).empty,true);assert.equal((await db.collection('automationVisualWorkflowSessions').limit(1).get()).empty,true);assert.equal((await msg.get()).data().privateGraphPilotEvidenceId,undefined);assert.equal((await db.collection('whatsappPrivateGraphPilotOutbox').limit(1).get()).empty,true);
 assert.equal((await send(signature)).status,200);
 assert.equal((await db.collection('whatsappLinearWorkflowOutbox').limit(1).get()).empty,true);
 // Even with compiled release ON, legacy activation or explicit private OFF
 // cannot queue a real send. No activation callable is committed in this test.
 const scope={accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:line},scopeId=hash(['linear-scope-v1',scope.accountId,line]),activation=db.doc('whatsappLinearWorkflowActivations/'+scopeId);
 const sendFresh=async(suffix,text='sea buckthorn')=>{const obj=JSON.parse(raw),m=obj.entry[0].changes[0].value.messages[0];m.id='wamid.synthetic_'+suffix;m.text.body=text;m.timestamp=String(Math.floor(Date.now()/1000));const body=JSON.stringify(obj),sig='sha256='+createHmac('sha256','synthetic-webhook-secret').update(body).digest('hex');const res=await fetch(url+'whatsappWebhook',{method:'POST',headers:{'Content-Type':'application/json','x-hub-signature-256':sig},body});assert.equal(res.status,200);return sha(line+':'+m.id);};
 // A complete v2 configuration still cannot claim actual registered signed ingress.
 assert.equal(VISUAL_MEDIA_RUNTIME_ENABLED,false);
 const videoGraph=structuredClone(visualGraph);videoGraph.nodes[1].data={kind:'whatsapp.interactive',config:{body:'Synthetic video only',productId:'',header:{kind:'video',mediaId:'fixture-media'},buttons:[{id:'next',title:'Next'}]}};
 videoGraph.edges[1].sourceHandle='button:next';
 const pin={schema:1,scope:visualScope,id:'fixture-media',recordRevision:'a'.repeat(64),generation:'12345',sha256:'b'.repeat(64),mimeType:'video/mp4',size:28,name:'fixture.mp4'},videoAssets=[{nodeId:'r',binding:pin}],manifest=readVisualRuntimeManifest(videoGraph,VISUAL_VIDEO_RUNTIME_CAPABILITY,videoAssets,visualScope);assert.ok(manifest);
 const videoDigest=hash(manifest.graph),runtimeDigest=manifest.runtimeDigest;
 await visualRef.update({activeVersion:2,activationEpoch:2,publicationVersion:2,publishedDraftRevision:2,publishedDigest:videoDigest,publishedRuntimeDigest:runtimeDigest});
 await visualRef.collection('versions').doc('published-2').set({schemaVersion:1,kind:'published_review',scopeKey:visualKey,publicationVersion:2,sourceDraftRevision:2,digest:videoDigest,runtimeDigest,graph:manifest.graph,videoAssets,createdBy:'owner-fixture',capability:VISUAL_VIDEO_RUNTIME_CAPABILITY,executionEnabled:false,publicationEnabled:false});
 await db.doc('automationWorkflowRuntime/'+visualKey).update({version:2,epoch:2,digest:videoDigest,runtimeDigest});
 const videoOff=await sendFresh('mp4_off');assert.equal((await db.doc('whatsappConversations/'+sha(line+':'+recipient)+'/messages/'+videoOff).get()).get('visualWorkflowClaimId'),undefined);
 assert.equal((await db.collection('whatsappLinearWorkflowOutbox').limit(1).get()).empty,true);
 await activation.set({schema:1,enabled:true,mode:'single_verified_recipient',scope,recipientHash:sha(recipient)});
 const oldGate=await sendFresh('old_gate');assert.equal((await db.doc('whatsappLinearWorkflowEvidence/'+oldGate).get()).exists,false);
 // Existing generic greeting configuration is enabled only in isolated emulator;
 // an exact recent outbound forces a diagnostic (no CTWA queue/provider call).
 await db.doc('whatsappWorkflowRuntime/adInquiryEvidence').set({enabled:true,accountId:scope.accountId,phoneNumberId:line,version:1,enabledBy:'owner-fixture',enabledAt:Timestamp.fromMillis(Date.now()-60000)});
 const conv=msg.parent.parent,manual='wamid.synthetic_manual',manualAt=Timestamp.fromMillis(Date.now()-2000);
 await conv.collection('messages').doc(sha(line+':'+manual)).set({direction:'outbound',type:'text',wamid:manual,phoneNumberId:line,waId:recipient,messageAt:manualAt});
 await activation.set({schema:2,enabled:false,mode:'single_verified_owner_keyword_pilot_v1',scope,recipientHash:sha(recipient)});
 const privateOff=await sendFresh('private_off');assert.equal((await db.doc('whatsappLinearWorkflowEvidence/'+privateOff).get()).data().queued,false);
 assert.equal((await db.doc('whatsappAdOrderRuns/'+privateOff).get()).data().result,'incoming_history_review');
 assert.equal((await db.collection('whatsappLinearWorkflowOutbox').limit(1).get()).empty,true);
 assert.equal((await db.collection('whatsappAdOrderOutbox').limit(1).get()).empty,true);
 // Read-only actual generic intake planner: ordinary guest remains tracked
 // and would retain priority. Never write or dispatch this synthetic plan.
 const guest='919876500009',guestWamid='wamid.synthetic_guest',guestId=sha(line+':'+guestWamid),guestCid=sha(line+':'+guest);
 const guestProof=await db.runTransaction(tx=>inspectSignedCtwa(db,tx,{accountId:scope.accountId,phoneNumberId:line,waId:guest,wamid:guestWamid,messageId:guestId,conversationId:guestCid,message:{id:guestWamid,from:guest,type:'text',timestamp:String(Math.floor(Date.now()/1000)),text:{body:'Hello'}},conversation:undefined,now:Date.now()}));
 assert.equal(guestProof.kind,'tracked');assert.equal(linearInboundClaimedByOther(null,guestProof),true);
 // Reserved exact order-permission text and order-specific STOP are not generic welcome enquiries, even when the consent challenge is unavailable or expired.
 const permission=await sendFresh('order_permission',ORDER_ONLY_PERMISSION_TEXT+' Code: '+'a'.repeat(22));
 assert.equal((await db.doc('whatsappAdOrderRuns/'+permission).get()).exists,false);
 assert.equal((await db.doc('whatsappLinearWorkflowEvidence/'+permission).get()).data().queued,false);
 const scopedStop=await sendFresh('order_only_stop','STOP ORDER UPDATES');
 assert.equal((await db.doc('whatsappAdOrderRuns/'+scopedStop).get()).exists,false);
 assert.equal((await db.doc('whatsappLinearWorkflowEvidence/'+scopedStop).get()).data().queued,false);
 assert.equal((await db.doc('whatsappLinearWorkflowStops/'+sha(line+':'+recipient)).get()).exists,false);
 // General STOP must still create the existing linear fence; no unrelated reply or replay.
 const generalStop=await sendFresh('general_stop','STOP');
 assert.equal((await db.doc('whatsappLinearWorkflowEvidence/'+generalStop).get()).data().kind,'stop');
 assert.equal((await db.doc('whatsappLinearWorkflowStops/'+sha(line+':'+recipient)).get()).exists,true);
 assert.equal((await db.collection('whatsappLinearWorkflowOutbox').limit(1).get()).empty,true);
 assert.equal((await db.collection('whatsappAdOrderOutbox').limit(1).get()).empty,true);
 assert.equal((await call(owner,{action:'pause',requestId:randomUUID(),expectedVersion:1})).body.result.state,'paused');
 assert.deepEqual((await db.doc('whatsappWorkflowDrafts/'+draftId).get()).data(),original);
 await db.doc('users/owner-fixture').update({status:'inactive'});assert.equal((await call(owner,publication)).body.error.status,'PERMISSION_DENIED');

 // Actual existing registered outbox trigger and signed status callback remain OFF,
 // despite a fully sealed synthetic unknown attempt and matching callback.
 assert.equal(VISUAL_SIGNED_PLANNING_ENABLED,false);assert.equal(VISUAL_SIGNED_DISPATCH_ENABLED,false);assert.equal(VISUAL_SIGNED_RECONCILIATION_ENABLED,false);
 const visualJob=sha('visual-job'),visualAttempt=sha('visual-attempt'),visualRun=sha('visual-run'),visualCid=sha(line+':'+recipient),at=Date.now()-5000;
 const step={hops:3,outbound:{action:'text',nodeId:'r',body:'Synthetic only',buttons:[]},terminal:'end',awaitingReply:false},built=buildVisualServicePayload(recipient,step.outbound.body),payloadDigest=hash([built.payload,built.choices,step]),wirePayload={...built.payload,biz_opaque_callback_data:VISUAL_CALLBACK_PREFIX+visualAttempt},sendPayloadDigest=hash(wirePayload);
 const reservationSeal=hash(['visual_graph_v1',visualJob,visualAttempt,visualScope.accountId,line,recipient,visualCid,visualId,1,1,visualRun,'r',at-1000,0,payloadDigest,sendPayloadDigest]);
 const qref=db.doc('whatsappLinearWorkflowOutbox/'+visualJob),aref=db.doc('automationVisualWorkflowAttempts/'+visualAttempt);
 await aref.set({schema:2,mode:'visual_graph_v1',attemptId:visualAttempt,jobId:visualJob,scope:visualScope,waIdHash:sha(recipient),conversationId:visualCid,payloadDigest,sendPayloadDigest,reservationSeal,reservedAtMs:at-100,providerAttemptAtMs:at,state:'unknown'});
 await qref.set({schema:2,mode:'visual_graph_v1',state:'send_unknown',scope:visualScope,jobId:visualJob,attemptId:visualAttempt,waId:recipient,waIdHash:sha(recipient),conversationId:visualCid,workflowId:visualId,version:1,epoch:1,runId:visualRun,nodeId:'r',eventAtMs:at-1000,controlRevision:0,step,payload:built.payload,choices:built.choices,payloadDigest,sendPayloadDigest,reservationSeal,reservedAtMs:at-100,providerAttemptStarted:true,providerAttemptAtMs:at,expiresAtMs:at+86400000});
 const w='wamid.visual_off_status',statusBody=JSON.stringify({object:'whatsapp_business_account',entry:[{id:visualScope.accountId,changes:[{field:'messages',value:{messaging_product:'whatsapp',metadata:{phone_number_id:line},statuses:[{id:w,recipient_id:recipient,status:'sent',timestamp:String(Math.floor(Date.now()/1000)),biz_opaque_callback_data:VISUAL_CALLBACK_PREFIX+visualAttempt}]}}]}]});
 const statusSig='sha256='+createHmac('sha256','synthetic-webhook-secret').update(statusBody).digest('hex');
 const response=await fetch(url+'whatsappWebhook',{method:'POST',headers:{'Content-Type':'application/json','x-hub-signature-256':statusSig},body:statusBody});assert.equal(response.status,200);
 assert.equal((await qref.get()).get('state'),'send_unknown');assert.equal((await aref.get()).get('state'),'unknown');assert.equal((await db.doc('whatsappLinearWorkflowAccepted/'+sha(line+':'+w)).get()).exists,false);
 assert.equal((await db.doc('whatsappConversations/'+visualCid+'/messages/'+sha(line+':'+w)).get()).exists,false);
 const videoQueue=db.doc('whatsappLinearWorkflowOutbox/'+sha('visual-video-off-queued'));
 const videoStep={hops:2,outbound:{action:'buttons',nodeId:'r',body:'Synthetic video only',buttons:[{id:'next',title:'Next'}],videoBinding:pin},terminal:null,awaitingReply:true},videoBuilt=buildVisualServicePayload(recipient,videoStep.outbound.body,videoStep.outbound.buttons);
 await videoQueue.set({schema:2,mode:'visual_graph_v1',state:'queued',scope:visualScope,jobId:videoQueue.id,waId:recipient,waIdHash:sha(recipient),conversationId:visualCid,workflowId:visualId,version:2,epoch:2,runtimeDigest,runId:visualRun,nodeId:'r',eventAtMs:at,controlRevision:0,step:videoStep,payload:videoBuilt.payload,choices:videoBuilt.choices,payloadDigest:hash([videoBuilt.payload,videoBuilt.choices,videoStep])});
 await new Promise(resolve=>setTimeout(resolve,1000));assert.equal((await videoQueue.get()).get('state'),'queued');assert.equal((await videoQueue.get()).get('providerAttemptStarted'),undefined);assert.equal((await videoQueue.get()).get('mediaUploadStarted'),undefined);
 console.log('Registered linear configuration owner/denied/replay/stale, direct-rule deny and actual signed webhook with private activation absent/OFF transport PASS.');
}finally{await deleteApp(app);}
