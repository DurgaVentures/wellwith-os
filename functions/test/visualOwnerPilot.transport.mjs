import assert from 'node:assert/strict';import {createHash,createHmac,randomUUID} from 'node:crypto';import {readFileSync} from 'node:fs';import {setTimeout} from 'node:timers/promises';import {initializeApp,deleteApp} from 'firebase-admin/app';import {getStorage} from 'firebase-admin/storage';import {getFirestore,Timestamp} from 'firebase-admin/firestore';import {getAuth} from 'firebase-admin/auth';
const project='demo-visual-owner-transport',accountId='1024692244044681',line='999',recipient='919000000001';
assert.equal(process.env.GCLOUD_PROJECT,project);assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.VISUAL_OWNER_GRAPH_MOCK,'1');
const app=initializeApp({projectId:project,storageBucket:project+'.appspot.com'},'visual-owner-http'),db=getFirestore(app),auth=getAuth(app),root='http://127.0.0.1:5001/'+project+'/asia-south1/',sha=x=>createHash('sha256').update(x).digest('hex');
function trace(){try{return readFileSync(process.env.VISUAL_OWNER_TRACE,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);}catch{return [];}}
async function identity(uid,role,phone){await auth.createUser({uid,email:uid+'@example.test',...(phone?{phoneNumber:'+'+phone}:{})});await auth.setCustomUserClaims(uid,{role});await db.doc('users/'+uid).set({role,status:'active',...(phone?{phone}:{})});const custom=await auth.createCustomToken(uid),r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});assert.ok(r.ok);return (await r.json()).idToken;}
async function call(token,data){const r=await fetch(root+'manageAutomationWorkflowDrafts',{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({data})});const body=await r.json();return {status:r.status,body};}
async function signed(value,correct=true){const raw=JSON.stringify({object:'whatsapp_business_account',entry:[{id:accountId,changes:[{field:'messages',value:{messaging_product:'whatsapp',metadata:{phone_number_id:line},...value}}]}]});const sig='sha256='+createHmac('sha256','synthetic-webhook-secret').update(raw).digest('hex');return fetch(root+'whatsappWebhook',{method:'POST',headers:{'Content-Type':'application/json','x-hub-signature-256':correct?sig:'sha256='+'0'.repeat(64)},body:raw});}

const wid=randomUUID(),sk=sha(JSON.stringify(['automation-authoring-v1',accountId,line])),head=db.doc('automationWorkflowRuntime/'+sk),gate=db.doc('whatsappWorkflowRuntime/crmLead');
const cid=to=>sha(line+':'+to),mid=w=>sha(line+':'+w);
const msg=(to,body)=>({id:'wamid.fixture'+randomUUID(),from:to,type:'text',timestamp:String(Math.floor(Date.now()/1000)),text:{body}});
const click=(to,context,id)=>({id:'wamid.fixture'+randomUUID(),from:to,type:'interactive',timestamp:String(Math.floor(Date.now()/1000)),context:{id:context},interactive:{type:'button_reply',button_reply:{id,title:'Untrusted title'}}});
const n=(id,type,kind,config={})=>({id,type,position:{x:0,y:0},data:{kind,config}}),e=(source,sourceHandle,target,id)=>({id,source,sourceHandle,target,targetHandle:'in'});
const btn=(id,title)=>({id,title}),order=btn('order','Order Now'),how=btn('how','How to Use'),benefit=btn('benefits','Benefits');
const b=(id,body,buttons,video=false)=>n(id,'action','whatsapp.interactive',{body,productId:'',header:video?{kind:'video',mediaId:'fixture-video'}:{kind:'none',mediaId:''},buttons});
const graph={schemaVersion:1,name:'Synthetic video button loop',nodes:[n('start','trigger','whatsapp.inbound',{match:'any',value:''}),b('welcome','Synthetic owner welcome ಕನ್ನಡ',[order,how,benefit],true),b('how','Synthetic how',[order,benefit]),b('benefits','Synthetic benefits',[order,how]),n('end','action','end')],edges:[e('start','next','welcome','e1'),e('welcome','button:order','end','e2'),e('welcome','button:how','how','e3'),e('welcome','button:benefits','benefits','e4'),e('how','button:order','end','e5'),e('how','button:benefits','benefits','e6'),e('benefits','button:order','end','e7'),e('benefits','button:how','how','e8')]};
async function waitFor(fn,label){for(let i=0;i<90;i++){const x=await fn();if(x)return x;await setTimeout(500);}throw Error('Timed out '+label)}
const messages=()=>trace().filter(x=>x.kind==='message'),uploads=()=>trace().filter(x=>x.kind==='media');
const send=async m=>{const r=await signed({messages:[m]});assert.equal(r.status,200);return m;};
const accepted=async count=>{await waitFor(()=>messages().length===count,'mock provider '+count);const rec=messages()[count-1];await waitFor(async()=>{const s=await db.doc('automationVisualWorkflowSessions/'+cid(recipient)).get();return s.get('state')==='waiting_reply'&&s.get('waiting.outboundWamid')===rec.wamid;},'accepted session '+count);return rec;};
try{
 const owner=await identity('fixture-owner','super_admin',recipient),cashier=await identity('fixture-cashier','cashier','919000000002');
 await gate.set({enabled:false,version:1});await db.doc('whatsappWorkflowRuntime/adInquiryEvidence').set({enabled:false,prepaidEnabled:false});
 const bytes=Buffer.alloc(28);bytes.writeUInt32BE(20);bytes.write('ftyp',4);bytes.write('isom',8);bytes.write('mp42',16);bytes.writeUInt32BE(8,20);bytes.write('mdat',24);
 const path='whatsappMedia/fixture-owner/fixture.mp4',f=getStorage(app).bucket().file(path);await f.save(bytes,{metadata:{contentType:'video/mp4'},resumable:false});const [meta]=await f.getMetadata();
 await db.doc('whatsappMedia/fixture-video').set({type:'video',mimeType:'video/mp4',uploadedBy:'fixture-owner',storagePath:path,name:'fixture.mp4',size:bytes.length,storageGeneration:String(meta.generation)});
 const sv=await call(owner,{action:'save',workflowId:wid,requestId:randomUUID(),expectedRevision:0,graph});assert.equal(sv.status,200,JSON.stringify(sv.body));
 const review=await call(owner,{action:'reviewPublication',workflowId:wid,expectedRevision:1});assert.equal(review.status,200,JSON.stringify(review.body));assert.deepEqual(review.body.result.issues,[],JSON.stringify(review.body));assert.equal(review.body.result.capability,'visual_text_buttons_mp4_v2');assert.match(review.body.result.runtimeDigest,/^[a-f0-9]{64}$/);
 const pub=await call(owner,{action:'publish',workflowId:wid,requestId:randomUUID(),expectedRevision:1,expectedDigest:review.body.result.digest,expectedRuntimeDigest:review.body.result.runtimeDigest,expectedPublicationVersion:0,confirmed:true});assert.equal(pub.status,200,JSON.stringify(pub.body));
 assert.equal((await head.get()).exists,false);assert.equal(trace().length,0);
 const cmd={workflowId:wid,expectedVersion:1,expectedDigest:review.body.result.digest,expectedRuntimeDigest:review.body.result.runtimeDigest,expectedEpoch:0};
 const request={action:'issueOwnerTest',requestId:randomUUID(),...cmd};assert.equal((await call(cashier,request)).body.error.status,'PERMISSION_DENIED');
 const crmWid=randomUUID(),crmGraph={schemaVersion:1,name:'Synthetic CRM only',nodes:[n('start','trigger','whatsapp.inbound',{match:'any',value:''}),n('assign','action','crm.assign',{policy:'existing_round_robin',staffUid:''}),n('follow','action','crm.create_follow_up',{minutes:60}),n('end','action','end')],edges:[e('start','next','assign','c1'),e('assign','next','follow','c2'),e('follow','next','end','c3')]};
 const crmSaved=await call(owner,{action:'save',workflowId:crmWid,requestId:randomUUID(),expectedRevision:0,graph:crmGraph});assert.equal(crmSaved.status,200,JSON.stringify(crmSaved.body));
 const crmReview=await call(owner,{action:'reviewPublication',workflowId:crmWid,expectedRevision:1});assert.equal(crmReview.body.result.capability,'visual_crm_assign_followup_v1');
 const crmPub=await call(owner,{action:'publish',workflowId:crmWid,requestId:randomUUID(),expectedRevision:1,expectedDigest:crmReview.body.result.digest,expectedPublicationVersion:0,expectedCapability:'visual_crm_assign_followup_v1',confirmed:true});assert.equal(crmPub.status,200,JSON.stringify(crmPub.body));
 const crmStatus=await call(owner,{action:'runtimeStatus',workflowId:crmWid});assert.equal(crmStatus.body.result.crmActivationAvailable,true);assert.equal(crmStatus.body.result.ownerTestAvailable,undefined);
 const crmCmd={workflowId:crmWid,expectedVersion:1,expectedDigest:crmReview.body.result.digest,confirmed:true};const crmStart=await call(owner,{action:'activateCrmWorkflow',requestId:randomUUID(),expectedEpoch:0,...crmCmd});assert.equal(crmStart.body.result.crmExecutionEnabled,true);
 assert.equal((await call(owner,{...request,expectedEpoch:1})).body.error.status,'FAILED_PRECONDITION');assert.equal((await head.get()).get('executionScope'),'crm_internal_only');
 const crmStop=await call(owner,{action:'stopCrmWorkflow',requestId:randomUUID(),expectedEpoch:1,...crmCmd});assert.equal(crmStop.body.result.crmExecutionEnabled,false);assert.equal((await head.get()).get('enabled'),false);
 cmd.expectedEpoch=2;request.expectedEpoch=2;
 const issue=await call(owner,request);assert.equal(issue.status,200,JSON.stringify(issue.body));assert.equal(issue.body.result.ownerPhoneLast4,'0001');const ch=issue.body.result.challengeId,code=issue.body.result.challengeText;
 const start={action:'startOwnerTest',requestId:randomUUID(),challengeId:ch,confirmed:true,...cmd};assert.equal((await call(owner,start)).body.error.status,'FAILED_PRECONDITION');
 await setTimeout(1400);const nonce=msg(recipient,code);assert.notEqual((await signed({messages:[nonce]},false)).status,200);assert.equal((await db.doc('whatsappConversations/'+cid(recipient)+'/messages/'+mid(nonce.id)).get()).exists,false);
 await send(msg('919000000003',code));assert.equal(trace().length,0);
 await send(nonce);assert.equal((await db.doc('whatsappConversations/'+cid(recipient)+'/messages/'+mid(nonce.id)).get()).get('ownerSignedChallengeId'),ch);assert.equal(trace().length,0);
 const armed=await call(owner,start);assert.equal(armed.status,200,JSON.stringify(armed.body));assert.equal(armed.body.result.ownerTestState,'armed');assert.equal(armed.body.result.runtimeEnabled,false);assert.equal((await call(owner,start)).body.result.replayed,true);
 await setTimeout(1400);await send(msg('919000000004','Other customer'));assert.equal(trace().length,0);
 const first=await send(msg(recipient,'Fresh owner pilot hello'));const a=await accepted(1);assert.equal(uploads().length,1);assert.equal(a.wire.to,recipient);assert.equal(a.wire.interactive.header.type,'video');assert.equal(a.wire.interactive.header.video.id,'1234567');assert.deepEqual(a.wire.interactive.action.buttons.map(x=>x.reply.title),['Order Now','How to Use','Benefits']);
 await send(first);assert.equal(messages().length,1);const callback={statuses:[{id:a.wamid,recipient_id:recipient,status:'delivered',timestamp:String(Math.floor(Date.now()/1000)),biz_opaque_callback_data:a.wire.biz_opaque_callback_data}]};assert.notEqual((await signed(callback,false)).status,200);assert.equal((await signed(callback,true)).status,200);await waitFor(async()=>(await db.doc('whatsappConversations/'+cid(recipient)+'/messages/'+mid(a.wamid)).get()).get('status')==='delivered','exact signed delivered callback');
 await setTimeout(1400);const wrong=await send(click(recipient,'wamid.wrongContext',a.wire.interactive.action.buttons[1].reply.id));assert.equal(messages().length,1);
 await setTimeout(1400);const howClick=await send(click(recipient,a.wamid,a.wire.interactive.action.buttons[1].reply.id));const b1=await accepted(2);assert.deepEqual(b1.wire.interactive.action.buttons.map(x=>x.reply.title),['Order Now','Benefits']);assert.equal(uploads().length,1);
 await send(howClick);assert.equal(messages().length,2);
 await setTimeout(1400);await send(click(recipient,b1.wamid,b1.wire.interactive.action.buttons[1].reply.id));const b2=await accepted(3);assert.deepEqual(b2.wire.interactive.action.buttons.map(x=>x.reply.title),['Order Now','How to Use']);
 await setTimeout(1400);await send(click(recipient,b2.wamid,b2.wire.interactive.action.buttons[1].reply.id));const b3=await accepted(4);assert.deepEqual(b3.wire.interactive.action.buttons.map(x=>x.reply.title),['Order Now','Benefits']);
 assert.equal(uploads().length,1);assert.ok(messages().every(x=>x.wire.to===recipient));assert.equal((await db.collection('leads').get()).empty,true);
 const status=await call(owner,{action:'runtimeStatus',workflowId:wid});assert.equal(status.body.result.ownerTestState,'armed');assert.equal(status.body.result.runtimeEnabled,false);
 await setTimeout(1300);await send(msg(recipient,'STOP'));assert.equal((await db.doc('automationVisualWorkflowStops/'+cid(recipient)).get()).exists,true);await setTimeout(1300);await send(msg(recipient,'No reply after STOP'));assert.equal(messages().length,4);const heldStatus=await call(owner,{action:'runtimeStatus',workflowId:wid});assert.equal(heldStatus.body.result.ownerTestState,'held');assert.equal(heldStatus.body.result.ownerTestStopAvailable,true);
 const stop=await call(owner,{action:'stopOwnerTest',requestId:randomUUID(),confirmed:true,...cmd,expectedEpoch:3});assert.equal(stop.status,200,JSON.stringify(stop.body));assert.equal(stop.body.result.ownerTestState,'off');
 await setTimeout(1400);await send(msg(recipient,'After stop'));assert.equal(messages().length,4);assert.equal((await head.get()).get('enabled'),false);

 assert.equal((await db.collection('leads').where('mobile','==','9000000001').get()).empty,true,'No owner lead before deliberate legacy fixture');
 const legacyId=randomUUID();
 await db.doc('whatsappWorkflowDrafts/'+legacyId).set({status:'draft',revision:1,definition:{trigger:{kind:'message_received',match:'',template:''},requireConsent:false,steps:[{kind:'create_crm_lead',value:'default',language:''}]}});
 const legacyAt=Timestamp.now();await gate.set({enabled:true,version:2,draftId:legacyId,draftRevision:1,enabledBy:'fixture-owner',enabledAt:legacyAt});
 // Deterministic delivery-race fixture: signed webhook evidence already stored
 // when the independent legacy trigger runs after a legacy gate re-enable.
 const fixtureMarked=async (body,marker)=>{
  const m=msg(recipient,body),id=mid(m.id),at=Timestamp.now();
  await db.doc('whatsappConversations/'+cid(recipient)+'/messages/'+id).create({wamid:m.id,direction:'inbound',type:'text',content:{text:body},waId:recipient,phoneNumberId:line,messageAt:at,createdAt:at,...marker(id)});return id;
 };
 const raceNonce=await fixtureMarked(code,()=>({ownerSignedChallengeId:ch,automationSuppressed:true,ownerVerificationCommand:true}));
 const raceVisual=await fixtureMarked('Synthetic previously signed owner pilot',id=>({visualOwnerPilotEvidenceId:id,visualWorkflowClaimId:id}));
 await setTimeout(1100);const ordinary=await send(msg('919000000005','WW OWNER VERIFY '+'f'.repeat(32)));
 await waitFor(async()=>{const d=await db.doc('whatsappWorkflowRuns/'+sha(cid(ordinary.from)+':'+mid(ordinary.id))).get();return d.exists?d:null;},'ordinary signed customer unaffected');
 assert.equal((await db.collection('leads').where('mobile','==','9000000005').get()).size,1);
 await setTimeout(2500);assert.equal((await db.doc('whatsappWorkflowRuns/'+sha(cid(recipient)+':'+raceNonce)).get()).exists,false,'Exact owner nonce exclusion');assert.equal((await db.doc('whatsappWorkflowRuns/'+sha(cid(recipient)+':'+raceVisual)).get()).exists,false,'Exact owner visual marker exclusion');
 assert.equal((await db.collection('leads').where('mobile','==','9000000001').get()).empty,true,'No owner lead after legacy fixture');assert.equal(messages().length,4);
 console.log('Actual registered owner Auth, signed nonce, exact MP4 upload and button navigation loop, other recipients/replay/STOP excluded, no real provider calls passed.');
}finally{await db.terminate();await deleteApp(app)}
