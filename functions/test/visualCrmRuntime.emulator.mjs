import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {randomUUID,createHash,createHmac} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const project='demo-visual-crm-internal',scope={accountId:'1024692244044681',phoneNumberId:'999'},sha=x=>createHash('sha256').update(x).digest('hex');
assert.equal(process.env.GCLOUD_PROJECT,project);assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18595');
const app=initializeApp({projectId:project},'visual-crm-internal-test'),db=getFirestore(app);after(async()=>{await db.terminate();await deleteApp(app)});
const {visualCrmRuntimeEmulatorHarness,writeSignedVisualCrmInbound}=await import('../lib/whatsapp/visualCrmRuntime.js');
const {manageAutomationWorkflowDraft}=await import('../lib/whatsapp/automationWorkflowDrafts.js');
const harness=visualCrmRuntimeEmulatorHarness(db),owner='fixture-super',role='super_admin',cap='visual_crm_assign_followup_v1',wid=randomUUID(),base=Math.floor(Date.now()/1000)*1000-10000;
const graph={schemaVersion:1,name:'New WhatsApp → Assign lead → Call follow-up',nodes:[
 ['incoming','trigger','whatsapp.inbound',{match:'any',value:''}],['assign','action','crm.assign',{policy:'existing_round_robin',staffUid:''}],['follow','action','crm.create_follow_up',{minutes:60}],['end','action','end',{}]
].map(([id,type,kind,config],i)=>({id,type,position:{x:i*300,y:0},data:{kind,config}})),edges:[['incoming','assign'],['assign','follow'],['follow','end']].map(([source,target],i)=>({id:'edge'+i,source,sourceHandle:'next',target,targetHandle:'in'}))};

const cmd={action:'activateCrmWorkflow',workflowId:wid,requestId:randomUUID(),expectedVersion:1,expectedEpoch:0,confirmed:true};
await db.doc('users/'+owner).set({role,status:'active'});await db.doc('whatsappWorkflowRuntime/crmLead').set({enabled:false,version:1});await db.doc('whatsappWorkflowRuntime/adInquiryEvidence').set({enabled:false,prepaidEnabled:false});
await manageAutomationWorkflowDraft(db,owner,role,scope,{action:'save',workflowId:wid,requestId:randomUUID(),expectedRevision:0,graph});
const review=await manageAutomationWorkflowDraft(db,owner,role,scope,{action:'reviewPublication',workflowId:wid,expectedRevision:1});
await manageAutomationWorkflowDraft(db,owner,role,scope,{action:'publish',workflowId:wid,requestId:randomUUID(),expectedRevision:1,expectedDigest:review.digest,expectedPublicationVersion:0,expectedCapability:cap,confirmed:true});
cmd.expectedDigest=review.digest;await harness.control(owner,role,scope,cmd,base);
async function queue(mobile,at=base+3000){const waId='91'+mobile,wamid='wamid.synthetic'+randomUUID(),cid=sha(scope.phoneNumberId+':'+waId),mid=sha(scope.phoneNumberId+':'+wamid),m={id:wamid,from:waId,timestamp:String(at/1000),type:'text',text:{body:'Synthetic enquiry'}};
 const raw=Buffer.from(JSON.stringify({object:'whatsapp_business_account',entry:[{id:scope.accountId,changes:[{field:'messages',value:{messaging_product:'whatsapp',metadata:{phone_number_id:scope.phoneNumberId},messages:[m]}}]}]})),sig='sha256='+createHmac('sha256','emulator-secret').update(raw).digest('hex');
 const p=await db.runTransaction(async tx=>{const p=await harness.inspectSigned(tx,raw,sig,'emulator-secret',scope,false,base+5000);assert.ok(p);writeSignedVisualCrmInbound(db,tx,p);tx.set(db.doc('whatsappConversations/'+cid),{waId,phoneNumberId:scope.phoneNumberId,lastInboundAt:Timestamp.fromMillis(at)});tx.create(db.doc('whatsappConversations/'+cid+'/messages/'+mid),{waId,wamid,phoneNumberId:scope.phoneNumberId,messageAt:Timestamp.fromMillis(at),type:'text',content:{text:m.text.body},direction:'inbound',visualCrmEvidenceId:mid,visualWorkflowClaimId:mid});return p;});return {id:p.writes.find(w=>w.path.startsWith('whatsappLinearWorkflowOutbox/')).path.split('/')[1],cid,mobile};
}
const lead=mobile=>db.collection('leads').where('mobile','==',mobile).get();
test('worker holds a signed queued event if pause changes after ingress',async()=>{const j=await queue('9100000021');await db.doc('whatsappConversationAutomationControls/'+j.cid).set({schema:1,revision:1,mode:'paused',changedAt:Timestamp.fromMillis(base+4000),stoppedAt:null});assert.equal(await harness.execute(j.id,scope,base+5000),false);assert.equal((await lead(j.mobile)).empty,true);assert.equal((await db.doc('whatsappLinearWorkflowOutbox/'+j.id).get()).get('state'),'held');});
test('worker holds a signed queued event after owner stops exact configuration',async()=>{const j=await queue('9100000022');await harness.control(owner,role,scope,{...cmd,action:'stopCrmWorkflow',requestId:randomUUID(),expectedEpoch:1},base+6000);assert.equal(await harness.execute(j.id,scope,base+7000),false);assert.equal((await lead(j.mobile)).empty,true);assert.equal((await db.doc('whatsappLinearWorkflowOutbox/'+j.id).get()).get('state'),'held');});
