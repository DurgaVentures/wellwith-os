import assert from 'node:assert/strict';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {setTimeout} from 'node:timers/promises';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {getAuth} from 'firebase-admin/auth';
const project='demo-visual-crm-transport',accountId='1024692244044681',line='999',sha=x=>createHash('sha256').update(x).digest('hex'),cap='visual_crm_assign_followup_v1';
assert.equal(process.env.GCLOUD_PROJECT,project);assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const app=initializeApp({projectId:project},'crm-http'),db=getFirestore(app),auth=getAuth(app),root='http://127.0.0.1:5001/'+project+'/asia-south1/';
async function identity(uid,role){await auth.createUser({uid,email:uid+'@example.test'});await auth.setCustomUserClaims(uid,{role});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid),r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});assert.ok(r.ok);return (await r.json()).idToken;}
async function call(token,data){const r=await fetch(root+'manageAutomationWorkflowDrafts',{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({data})});const body=await r.json();return {status:r.status,body};}
function event(mobile,body='Interested'){const m={id:'wamid.synthetic'+randomUUID(),from:'91'+mobile,type:'text',timestamp:String(Math.floor(Date.now()/1000)),text:{body}};return {m,mid:sha(line+':'+m.id),cid:sha(line+':'+m.from)};}
async function signed(e,correct=true,account=accountId){const raw=JSON.stringify({object:'whatsapp_business_account',entry:[{id:account,changes:[{field:'messages',value:{messaging_product:'whatsapp',metadata:{phone_number_id:line},messages:[e.m]}}]}]});const sig='sha256='+createHmac('sha256','synthetic-webhook-secret').update(raw).digest('hex');return fetch(root+'whatsappWebhook',{method:'POST',headers:{'Content-Type':'application/json','x-hub-signature-256':correct?sig:'sha256='+'0'.repeat(64)},body:raw});}
async function waitFor(fn,label){for(let i=0;i<80;i++){const x=await fn();if(x)return x;await setTimeout(600);}throw Error('Timed out: '+label);}
const {indiaAttendanceClock}=await import('../lib/hr/attendanceSites.js');
const graph={schemaVersion:1,name:'New WhatsApp → Assign lead → Call follow-up',nodes:[
 ['incoming','trigger','whatsapp.inbound',{match:'any',value:''}],['assign','action','crm.assign',{policy:'existing_round_robin',staffUid:''}],['follow','action','crm.create_follow_up',{minutes:60}],['end','action','end',{}]
].map(([id,type,kind,config],i)=>({id,type,position:{x:i*300,y:0},data:{kind,config}})),edges:[['incoming','assign'],['assign','follow'],['follow','end']].map(([source,target],i)=>({id:'edge'+i,source,sourceHandle:'next',target,targetHandle:'in'}))};
const wid=randomUUID(),gate=db.doc('whatsappWorkflowRuntime/crmLead'),head=db.doc('automationWorkflowRuntime/'+sha(JSON.stringify(['automation-authoring-v1',accountId,line]))),lead=mobile=>db.collection('leads').where('mobile','==',mobile).get();
try{
 const owner=await identity('fixture-super','super_admin'),notOwner=await identity('fixture-owner','owner');
 await gate.set({enabled:false,version:1});await db.doc('whatsappWorkflowRuntime/adInquiryEvidence').set({enabled:false,prepaidEnabled:false});
 const day=indiaAttendanceClock().date;await db.doc('users/caller').set({role:'telecaller',status:'active',displayName:'Caller'});await db.doc('staffAttendanceProfiles/caller').set({status:'active',employeeId:'caller',gpsRequired:false});await db.doc('staffShiftSessions/caller_'+day.replaceAll('-','')).set({date:day,staffUid:'caller',employeeId:'caller',status:'checked_in',checkInAt:Timestamp.now()});
 const sav=await call(owner,{action:'save',workflowId:wid,requestId:randomUUID(),expectedRevision:0,graph});assert.equal(sav.status,200,JSON.stringify(sav.body));
 const review=await call(owner,{action:'reviewPublication',workflowId:wid,expectedRevision:1});assert.equal(review.status,200,JSON.stringify(review.body));assert.equal(review.body.result.capability,cap);assert.deepEqual(review.body.result.issues,[]);
 const digest=review.body.result.digest,pub=await call(owner,{action:'publish',workflowId:wid,requestId:randomUUID(),expectedRevision:1,expectedDigest:digest,expectedPublicationVersion:0,expectedCapability:cap,confirmed:true});assert.equal(pub.status,200,JSON.stringify(pub.body));
 assert.equal((await head.get()).exists,false);assert.equal((await db.collection('whatsappLinearWorkflowOutbox').get()).empty,true);assert.equal((await db.collection('leads').get()).empty,true);
 const cmd={action:'activateCrmWorkflow',workflowId:wid,requestId:randomUUID(),expectedVersion:1,expectedDigest:digest,expectedEpoch:0,confirmed:true};
 assert.equal((await call(notOwner,cmd)).body.error.status,'PERMISSION_DENIED');assert.equal((await call(owner,{...cmd,expectedDigest:'0'.repeat(64)})).body.error.status,'FAILED_PRECONDITION');
 const start=await call(owner,cmd);assert.equal(start.status,200,JSON.stringify(start.body));assert.equal(start.body.result.crmExecutionEnabled,true);assert.equal(start.body.result.runtimeEnabled,false);
 assert.equal((await gate.get()).get('enabled'),false);await setTimeout(1500);
 const unauth=event('9100000011');assert.notEqual((await signed(unauth,false)).status,200);assert.equal((await lead('9100000011')).empty,true);
 const incoming=event('9100000012');assert.equal((await signed(incoming)).status,200);assert.equal((await signed(incoming)).status,200);
 const receipt=await waitFor(async()=>{const d=await db.doc('whatsappWorkflowRuns/'+sha(incoming.cid+':'+incoming.mid)).get();return d.exists?d:null;},'registered queue worker receipt');
 assert.equal(receipt.get('visualAssignNodeId'),'assign');assert.equal(receipt.get('visualFollowUpNodeId'),'follow');const doc=(await lead('9100000012')).docs[0];assert.ok(doc);assert.equal(doc.get('assignedToUid'),'caller');assert.equal(doc.get('nextFollowUpAt').toMillis(),Number(incoming.m.timestamp)*1000+3600000);
 const queued=await db.collection('whatsappLinearWorkflowOutbox').get();assert.equal(queued.size,1);assert.equal(queued.docs[0].get('state'),'ended');assert.equal(queued.docs[0].get('internalCapability'),cap);assert.equal(queued.docs[0].get('payload'),undefined);
 await setTimeout(1300);const repeat=event('9100000012');assert.equal((await signed(repeat)).status,200);await waitFor(async()=>{const d=await db.doc('whatsappWorkflowRuns/'+sha(repeat.cid+':'+repeat.mid)).get();return d.exists?d:null;},'repeat receipt');
 assert.equal((await lead('9100000012')).size,1);assert.equal((await doc.ref.get()).get('nextFollowUpAt').toMillis(),doc.get('nextFollowUpAt').toMillis());assert.equal((await doc.ref.collection('assignmentHistory').get()).size,1);
 await setTimeout(1200);const stop=event('9100000013','STOP');assert.equal((await signed(stop)).status,200);assert.equal((await lead('9100000013')).empty,true);assert.equal((await db.doc('automationVisualWorkflowStops/'+stop.cid).get()).exists,true);
 await setTimeout(1200);const paused=event('9100000014');await db.doc('whatsappConversationAutomationControls/'+paused.cid).set({schema:1,revision:1,mode:'paused',changedAt:Timestamp.now(),stoppedAt:null});assert.equal((await signed(paused)).status,200);assert.equal((await lead('9100000014')).empty,true);
 const end=await call(owner,{...cmd,action:'stopCrmWorkflow',requestId:randomUUID(),expectedEpoch:1});assert.equal(end.status,200,JSON.stringify(end.body));assert.equal(end.body.result.crmExecutionEnabled,false);await setTimeout(1200);
 const after=event('9100000015');assert.equal((await signed(after)).status,200);assert.equal((await lead('9100000015')).empty,true);assert.equal((await head.get()).get('enabled'),false);
 console.log('Registered signed webhook, same outbox worker, explicit CRM activation, one assigned lead and 60-minute follow-up, replay, repeat, pause, STOP, deactivate passed. No provider transport.')
}finally{await db.terminate();await deleteApp(app)}
