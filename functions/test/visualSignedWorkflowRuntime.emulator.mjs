import {test,after} from 'node:test';import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase-admin/app';import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {VISUAL_SIGNED_PLANNING_ENABLED,visualRuntimeEmulatorHarness,writeSignedVisualInbound,inspectSignedVisualInbound} from '../lib/whatsapp/visualSignedWorkflowRuntime.js';
import {VISUAL_RUNTIME_CAPABILITY,reviewVisualRuntime} from '../lib/whatsapp/automationWorkflowPublication.js';
import {messageContent} from '../lib/whatsapp/messageContent.js';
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
 await db.doc('automationWorkflowRuntime/'+sk).set({schema:1,mode:'visual_graph_v1',enabled:true,scope,workflowId:wid,version:1,epoch:1,digest,enabledAtMs:base-1000});
}
async function intake(m,{claimed=false,valid=true,account=scope.accountId,line=scope.phoneNumberId,now=Number(m.timestamp)*1000+500,store=true}={}){
 const raw=Buffer.from(JSON.stringify({object:'whatsapp_business_account',entry:[{id:account,changes:[{field:'messages',value:{messaging_product:'whatsapp',metadata:{phone_number_id:line},messages:[m]}}]}]})),sig='sha256='+createHmac('sha256',valid?secret:'incorrect').update(raw).digest('hex'),c=cid(m.from),id=mid(m.id);
 return db.runTransaction(async tx=>{
  const plan=await harness.inspectSigned(tx,raw,sig,secret,scope,claimed,now);
  if(!plan)return null;if(store){writeSignedVisualInbound(db,tx,plan);const at=Timestamp.fromMillis(Number(m.timestamp)*1000);tx.create(db.doc('whatsappConversations/'+c+'/messages/'+id),{wamid:m.id,type:m.type,direction:'inbound',waId:m.from,phoneNumberId:scope.phoneNumberId,content:messageContent(m),messageAt:at,visualWorkflowClaimId:plan.claimId});tx.set(db.doc('whatsappConversations/'+c),{waId:m.from,phoneNumberId:scope.phoneNumberId,lastInboundAt:at,lastMessageAt:at},{merge:true});}
  return plan.writes.find(x=>x.path.startsWith('whatsappLinearWorkflowOutbox/'))?.data.jobId??'terminal';
 });
}
async function accept(id,w,t){const reserve=await harness.reserve(id,scope,t);assert.ok(reserve);assert.equal(await harness.reserve(id,scope,t),null);assert.equal(await harness.preflight(id,scope,t+1),true);assert.equal(await harness.preflight(id,scope,t+2),false);assert.equal(await harness.finish(id,scope,w,t+3),true);return reserve.payload;}
after(async()=>{await db.terminate();await deleteApp(app)});
test('hard OFF production gate, synthetic signed first insert, nonce/WAMID loop and exact no duplicate',async()=>{
 await seed();assert.equal(VISUAL_SIGNED_PLANNING_ENABLED,false);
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
 assert.ok(await harness.reserve(id3,scope,base+4500));
 await db.doc('whatsappConversationAutomationControls/'+cid(to)).set({schema:1,revision:1,mode:'paused',changedAt:Timestamp.fromMillis(base+4501),stoppedAt:null});
 assert.equal(await harness.preflight(id3,scope,base+4502),false);assert.equal((await job(id3).get()).get('state'),'held');
 assert.equal(await harness.finish(id3,scope,'wamid.must-not-accept',base+4503),false);
});
test('STOP, stale queue, 24-hour expiry and ambiguous outcome hold without retries',async()=>{
 const to=recipient(3),j=await intake(text(to,'stop-start',base+10000));assert.ok(j);assert.ok(await harness.reserve(j,scope,base+10500));
 assert.equal(await intake(text(to,'signed-stop',base+11000,'STOP')),'terminal');assert.equal(await harness.preflight(j,scope,base+11500),false);assert.equal((await job(j).get()).get('state'),'held');assert.equal(await intake(text(to,'after-stop',base+12000)),null);
 const to2=recipient(4),j2=await intake(text(to2,'expired',base+20000));assert.ok(j2);assert.equal(await harness.reserve(j2,scope,base+20000+86400000),null);assert.equal((await job(j2).get()).get('state'),'held');
 const to3=recipient(5),j3=await intake(text(to3,'unknown',base+30000));assert.ok(await harness.reserve(j3,scope,base+30500));assert.equal(await harness.preflight(j3,scope,base+30501),true);assert.equal(await harness.finish(j3,scope,null,base+30502),false);assert.equal((await job(j3).get()).get('state'),'send_unknown');assert.equal(await harness.reserve(j3,scope,base+30503),null);assert.equal(await harness.preflight(j3,scope,base+30503),false);assert.equal(await intake(text(to3,'after-unknown',base+31000)),null);
 const to4=recipient(6),j4=await intake(text(to4,'stale-job',base+40000));await db.doc('whatsappConversations/'+cid(to4)).update({lastInboundAt:Timestamp.fromMillis(base+41000)});assert.equal(await harness.reserve(j4,scope,base+41500),null);
 const to5=recipient(7),j5=await intake(text(to5,'stop-existing',base+50000));await db.doc('whatsappInvoiceStops/'+cid(to5)).set({synthetic:true});assert.equal(await harness.reserve(j5,scope,base+50500),null);
 // Two accepted outbound timeline records, no duplicate/unknown speculative sends.
 assert.equal((await db.collection('whatsappLinearWorkflowAccepted').get()).size,2);
 assert.equal((await db.collection('whatsappConversations/'+cid(recipient(1))+'/messages').get()).docs.filter(x=>x.get('direction')==='outbound').length,2);
});
