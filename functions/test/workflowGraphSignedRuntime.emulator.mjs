import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {WHATSAPP_GRAPH_SIGNED_RUNTIME_ENABLED,captureGraphRuntimeDisabled,syntheticCatalogueId,stageSyntheticGraphVersion,pauseSyntheticGraph,reserveSyntheticGraphOutbound,recordSyntheticGraphAccepted,captureSyntheticGraphSignedEvidence} from '../lib/whatsapp/workflowGraphSignedRuntime.js';
const project='demo-wa-graph-runtime';
assert.equal(process.env.GCLOUD_PROJECT,project);assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18561');
const app=initializeApp({projectId:project},'workflow-graph-runtime-test'),db=getFirestore(app);
after(()=>deleteApp(app));
const scope={accountId:'123456',phoneNumberId:'234567'},recipient='919876541234',secret='synthetic-graph-webhook-secret-123456',actorUid='owner1',now=1700000000500;
const graph={schemaVersion:1,mode:'local-preview',id:'graph1',name:'Synthetic menu',template:{id:'1001',name:'demo_menu',language:'en',buttons:[{index:0,kind:'reply',label:'Order now'},{index:1,kind:'external_url',label:'Website'},{index:2,kind:'reply',label:'Talk to us'}]},nodes:[{id:'n1',kind:'end',config:{}},{id:'n2',kind:'handoff',config:{team:'support'}}],edges:[{id:'e1',from:'source',port:'reply:0',to:'n1'},{id:'e2',from:'source',port:'reply:2',to:'n2'}]};
const h=s=>createHash('sha256').update(s).digest('hex'),componentDigest='a'.repeat(64),catalogueId=syntheticCatalogueId(scope,graph.template,componentDigest),conversation=h(scope.phoneNumberId+':'+recipient);
const mkResponse=(id='wamid.synthetic-out',to=recipient)=>({messaging_product:'whatsapp',contacts:[{wa_id:to}],messages:[{id}]});
async function reset(){for(const col of await db.listCollections())await db.recursiveDelete(col);await db.doc('users/'+actorUid).set({role:'super_admin',status:'active'});await db.doc('whatsappGraphTemplateProofs/'+catalogueId).set({schema:1,mode:'synthetic_preview',source:'synthetic_catalogue_fixture',status:'APPROVED',...scope,template:graph.template,componentDigest,checkedAtMs:now-1000});}
const stage=(g=graph,expectedVersion=0)=>stageSyntheticGraphVersion(db,{graph:g,actorUid,scope,catalogueId,expectedVersion,now});
const reserve=(requestId='request1',version=1)=>reserveSyntheticGraphOutbound(db,{actorUid,graphId:graph.id,version,recipient,requestId,now});
async function setup(out='wamid.synthetic-out',g=graph){await reset();const ver=await stage(g),r=await reserve();assert.equal((await recordSyntheticGraphAccepted(db,r.reservationId,mkResponse(out),now)).state,'accepted');return {ver,r,out};}
function envelope(message,{accountId=scope.accountId,line=scope.phoneNumberId}={}){
 return Buffer.from(JSON.stringify({object:'whatsapp_business_account',entry:[{id:accountId,changes:[{field:'messages',value:{metadata:{phone_number_id:line},messages:[message]}}]}]}));
}
const sign=raw=>'sha256='+createHmac('sha256',secret).update(raw).digest('hex');
const send=(message,at=now+5000,options)=>{const raw=envelope(message,options);return captureSyntheticGraphSignedEvidence(db,raw,sign(raw),secret,scope,at);};
const reply=(payload,context='wamid.synthetic-out',id='wamid.synthetic-in',at=now+1000,from=recipient)=>({id,from,timestamp:String(Math.floor(at/1000)),type:'button',context:{id:context},button:{payload,text:'Any display label'}});
test('hard OFF, exact approved graph revision and server opaque payload choices; one reservation and exact accepted WAMID',async()=>{
 assert.equal(WHATSAPP_GRAPH_SIGNED_RUNTIME_ENABLED,false);assert.deepEqual(await captureGraphRuntimeDisabled(),{state:'release_disabled',executionEnabled:false});
 await reset();const a=await stage(),b=await stage();assert.equal(b.replayed,true);assert.deepEqual(a.choices,b.choices);assert.deepEqual(a.choices.map(c=>c.index),[0,2]);assert(a.choices.every(c=>/^wg1_[a-f0-9]{32}$/.test(c.payload)));assert.notEqual(a.choices[0].payload,a.choices[1].payload);
 const r=await reserve();assert.equal(r.components.length,2);assert.deepEqual(r.components.map(c=>c.index),['0','2']);assert.deepEqual((await reserve()).components,[]);
 assert.equal((await recordSyntheticGraphAccepted(db,r.reservationId,mkResponse(),now)).state,'accepted');assert.equal((await recordSyntheticGraphAccepted(db,r.reservationId,mkResponse(),now)).replayed,true);
 assert.equal((await recordSyntheticGraphAccepted(db,r.reservationId,mkResponse('wamid.foreign'),now)).state,'held');
 const bad=await reserve('request2');assert.equal((await recordSyntheticGraphAccepted(db,bad.reservationId,mkResponse('wamid.bad','918765432109'),now)).state,'uncertain');assert.equal((await recordSyntheticGraphAccepted(db,bad.reservationId,mkResponse('wamid.bad'),now)).state,'uncertain');assert.equal((await db.collection('whatsappGraphOutboundBindings').get()).size,1);
});
test('HMAC and exact template type/context/recipient/line/payload; one accepted binding consumed without any execution',async()=>{
 const {ver}=await setup(),p=ver.choices[1].payload;
 const invalidRaw=envelope(reply(p));assert.equal((await captureSyntheticGraphSignedEvidence(db,invalidRaw,'sha256='+'0'.repeat(64),secret,scope,now+5000)).state,'invalid_signature_or_scope');
 assert.equal((await send(reply(p),now+5000,{accountId:'99999'})).state,'invalid_signature_or_scope');
 assert.equal((await send(reply(p),now+5000,{line:'99999'})).state,'invalid_signature_or_scope');
 const batch=JSON.parse(invalidRaw.toString('utf8'));batch.entry.push(batch.entry[0]);const rawBatch=Buffer.from(JSON.stringify(batch));assert.equal((await captureSyntheticGraphSignedEvidence(db,rawBatch,sign(rawBatch),secret,scope,now+5000)).state,'invalid_signature_or_scope');
 assert.equal((await send({...reply(p),type:'interactive',interactive:{type:'button_reply',button_reply:{id:p}},button:undefined},now+5000)).state,'ignored');
 assert.equal((await send(reply(p,'wamid.foreign','wamid.wrongcontext',now+2000),now+5000)).state,'held');
 assert.equal((await send(reply('wg1_'+'f'.repeat(32),'wamid.synthetic-out','wamid.wrongpayload',now+3000),now+5000)).state,'held');
 assert.equal((await send(reply(p,'wamid.synthetic-out','wamid.wrongrecipient',now+3000,'918765432109'),now+5000)).state,'held');
 const m=reply(p,'wamid.synthetic-out','wamid.exact',now+4000);assert.equal((await send(m,now+5000)).state,'evidence_only');assert.equal((await send(m,now+5000)).state,'duplicate');assert.equal((await send(reply(p,'wamid.synthetic-out','wamid.second',now+5000),now+6000)).state,'held');
 const evidence=(await db.collection('whatsappGraphSignedEvidence').get()).docs;assert.equal(evidence.length,1);assert.equal(evidence[0].data().replyIndex,2);assert.equal(evidence[0].data().executionEnabled,false);assert.deepEqual(evidence[0].data().replyPlan,{state:'preview_only',reason:'unsupported_branch'});assert.equal(JSON.stringify(evidence[0].data()).includes(p),false);assert.equal(JSON.stringify(evidence[0].data()).includes(recipient),false);
 assert.equal((await db.collection('sales').get()).empty,true);assert.equal((await db.collection('customerStoreOrders').get()).empty,true);
});
test('concurrent distinct signed quick replies consume exactly one binding and no action',async()=>{
 const {ver}=await setup(),results=await Promise.all([send(reply(ver.choices[0].payload,'wamid.synthetic-out','wamid.concurrent1',now+1000)),send(reply(ver.choices[1].payload,'wamid.synthetic-out','wamid.concurrent2',now+2000))]);assert.equal(results.filter(x=>x.state==='evidence_only').length,1);assert.equal((await db.collection('whatsappGraphSignedEvidence').get()).size,1);
});
test('explicit STOP and existing suppression, same-second cursor ambiguity, no stale reply',async()=>{
 let x=await setup();const stop={id:'wamid.stop',from:recipient,timestamp:String(Math.floor((now+2000)/1000)),type:'text',text:{body:'STOP'}};assert.equal((await send(stop)).state,'stopped');assert.equal((await send(reply(x.ver.choices[0].payload,'wamid.synthetic-out','wamid.afterstop',now+3000))).state,'held');
 x=await setup();await db.doc('whatsappInvoiceStops/'+conversation).set({source:'synthetic'});assert.equal((await send(reply(x.ver.choices[0].payload))).state,'held');
 x=await setup();const earlier={id:'wamid.ordinary',from:recipient,timestamp:String(Math.floor((now+1000)/1000)),type:'text',text:{body:'hello'}};assert.equal((await send(earlier)).state,'ignored');assert.equal((await send(reply(x.ver.choices[0].payload,'wamid.synthetic-out','wamid.tie',now+1000))).state,'held');assert.equal((await db.doc('whatsappGraphInboundCursor/'+conversation).get()).data().ambiguous,true);
 x=await setup();const stale=reply(x.ver.choices[0].payload,'wamid.synthetic-out','wamid.beforeaccept',now-2000);assert.equal((await send(stale)).state,'held');
 x=await setup();const sameSecond=reply(x.ver.choices[0].payload,'wamid.synthetic-out','wamid.exactsame',now);assert.equal((await send(sameSecond)).state,'evidence_only');
});
test('pause/revision, revoked actor, stale catalogue and unrelated outbound log fail closed',async()=>{
 let x=await setup();assert.equal((await pauseSyntheticGraph(db,actorUid,graph.id,1)).state,'paused');assert.equal((await send(reply(x.ver.choices[0].payload))).state,'held');const next=await stage(graph,1);assert.equal(next.version,2);assert.notDeepEqual(next.choices,x.ver.choices);assert.equal((await send(reply(x.ver.choices[0].payload,'wamid.synthetic-out','wamid.oldversion',now+3000))).state,'held');
 const r2=await reserve('request2',2);assert.equal((await recordSyntheticGraphAccepted(db,r2.reservationId,mkResponse('wamid.newcontext'),now+3000)).state,'accepted');assert.equal((await send(reply(x.ver.choices[0].payload,'wamid.newcontext','wamid.oldpayloadnewcontext',now+4000),now+5000)).state,'held');assert.equal((await send(reply(next.choices[0].payload,'wamid.newcontext','wamid.newpayload',now+5000),now+6000)).state,'evidence_only');
 x=await setup();await db.doc('users/'+actorUid).update({status:'inactive'});assert.equal((await send(reply(x.ver.choices[0].payload))).state,'held');
 x=await setup();await db.doc('whatsappGraphTemplateProofs/'+catalogueId).update({checkedAtMs:now-400000});assert.equal((await send(reply(x.ver.choices[0].payload))).state,'held');
 x=await setup();await db.doc('whatsappConversations/'+conversation+'/messages/'+h(scope.phoneNumberId+':'+x.out)).update({'content.templateSnapshot.templateId':'9999'});assert.equal((await send(reply(x.ver.choices[0].payload))).state,'held');
 x=await setup();await db.doc('whatsappGraphOutboundReservations/'+x.r.reservationId).update({outboundWamid:'wamid.unrelated'});assert.equal((await send(reply(x.ver.choices[0].payload))).state,'held');
 assert.equal((await db.collection('whatsappGraphSignedEvidence').get()).empty,true);
});


test('exact signed button creates one immutable no-send static reply intent; STOP and stale versions cannot plan',async()=>{
 const g=structuredClone(graph);g.nodes.push({id:'reply',kind:'reply_text',config:{text:'Thanks for asking.'}},{id:'tag',kind:'add_tag',config:{tag:'Product enquiry'}});g.edges.find(e=>e.from==='source'&&e.port==='reply:0').to='reply';g.edges.push({id:'e3',from:'reply',port:'next',to:'tag'},{id:'e4',from:'tag',port:'next',to:'n1'});
 let x=await setup('wamid.synthetic-out',g),m=reply(x.ver.choices[0].payload,'wamid.synthetic-out','wamid.graph-plan');assert.equal((await send(m)).state,'evidence_only');
 const ref=db.doc('whatsappGraphSignedEvidence/'+h(scope.phoneNumberId+':'+m.id));const first=(await ref.get()).data();assert.equal(first.replyPlan.state,'no_send_candidate');assert.equal(first.replyPlan.plan.replyIndex,0);assert.equal(first.replyPlan.plan.text,'Thanks for asking.');assert.equal(first.replyPlan.plan.tag,'Product enquiry');assert.equal(first.replyPlan.plan.executionEnabled,false);assert.equal(first.executionEnabled,false);assert.match(first.replyPlan.digest,/^[a-f0-9]{64}$/);assert.equal(JSON.stringify(first.replyPlan).includes(recipient),false);assert.equal(JSON.stringify(first.replyPlan).includes(x.ver.choices[0].payload),false);
 assert.equal((await send(m)).state,'duplicate');assert.deepEqual((await ref.get()).data(),first);assert.equal((await send(reply(x.ver.choices[0].payload,'wamid.synthetic-out','wamid.graph-second',now+2000))).state,'held');assert.equal((await db.collection('whatsappGraphSignedEvidence').get()).size,1);
 for(const name of ['whatsappGraphActionOutbox','whatsappLinearWorkflowOutbox','whatsappAdOrderOutbox','customers','leads','customerStoreOrders','sales','whatsappPaymentLinkConfirmations'])assert.equal((await db.collection(name).limit(1).get()).empty,true);
 const messages=(await db.collection('whatsappConversations/'+conversation+'/messages').get()).docs;assert.equal(messages.length,1);assert.equal(messages[0].data().direction,'outbound');assert.equal((await db.doc('whatsappConversations/'+conversation).get()).data()?.tags,undefined);
 x=await setup('wamid.synthetic-out',g);await pauseSyntheticGraph(db,actorUid,graph.id,1);assert.equal((await send(reply(x.ver.choices[0].payload))).state,'held');assert.equal((await db.collection('whatsappGraphSignedEvidence').get()).empty,true);
 x=await setup('wamid.synthetic-out',g);await db.doc('whatsappGraphStops/'+conversation).set({source:'synthetic'});assert.equal((await send(reply(x.ver.choices[0].payload))).state,'held');assert.equal((await db.collection('whatsappGraphSignedEvidence').get()).empty,true);
});
