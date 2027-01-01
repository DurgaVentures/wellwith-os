import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {BI_VERSION} from '../lib/bi/biContract.js';
import {publishBiPilot,reservePilotSlot,publishSanitizedProjection} from '../lib/bi/biProjectionPublisher.js';
import {projectionKey} from '../lib/bi/biProjectionAdapter.js';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8790');
const destinationApp=initializeApp({projectId:'demo-wellwith-bi-projection'}),destination=getFirestore(destinationApp);after(()=>destination.terminate());
const now=Date.parse('2027-01-02T12:00:00+05:30'),day='2027-01-02',input={report:'sales',from:'2027-01-01',to:'2027-01-01'},config={enabled:true,ownerUid:'synthetic-owner',readerUid:'synthetic-reader',ownerRole:'owner',allowedReports:['sales']};
const good={version:BI_VERSION,report:'sales',period:{from:input.from,to:input.to,timeZone:'Asia/Kolkata'},state:'complete',data:{netPaise:12345},warnings:[],readBudgetLimit:9000,queryBudgetLimit:500,queriesChargedUpperBound:2,sourceCounts:{authorization:2}};
const fake=(overrides={})=>({verifyReader:async()=>({readerUid:config.readerUid,ownerUid:config.ownerUid}),checkGrant:async()=>true,reserve:async()=>1,readSource:async()=>good,publish:async()=>{},...overrides});
test('real Spark emulator create-only reservations permit exactly two concurrent generations',async()=>{
 const result=await Promise.allSettled([1,2,3,4].map(()=>reservePilotSlot(destinationApp,day,config.ownerUid,'sales',now)));
 assert.deepEqual(result.filter(r=>r.status==='fulfilled').map(r=>r.value).sort(),[1,2]);
 for(const r of result.filter(r=>r.status==='rejected'))assert.equal(r.reason.code,'resource-exhausted');
 assert.equal((await destination.collection('biGenerationSlots').get()).size,2);
});
test('denied scope, disabled publisher and third-slot failure do not read operational data',async()=>{
 let reads=0,publishes=0,reservations=0;
 const deps=fake({reserve:async()=>{reservations++;return 1},readSource:async()=>{reads++;return good},publish:async()=>{publishes++}});
 await assert.rejects(publishBiPilot({...config,enabled:false},deps,'token',input,now),{code:'failed-precondition'});
 await assert.rejects(publishBiPilot(config,deps,'token',{...input,report:'inventory'},now),{code:'permission-denied'});
 await assert.rejects(publishBiPilot(config,{...deps,checkGrant:async()=>false},'token',input,now),{code:'permission-denied'});
 await assert.rejects(publishBiPilot(config,{...deps,reserve:async()=>{throw Object.assign(new Error(),{code:'resource-exhausted'})}},'token',input,now),{code:'resource-exhausted'});
 assert.deepEqual([reads,publishes,reservations],[0,0,0]);
});
test('reservation precedes read, revoked or malformed results never published',async()=>{
 const calls=[];let grants=0;
 const deps=fake({checkGrant:async()=>++grants===1,reserve:async()=>{calls.push('reserve');return 1},readSource:async()=>{calls.push('read');return good},publish:async()=>calls.push('write')});
 await assert.rejects(publishBiPilot(config,deps,'token',input,now),{code:'permission-denied'});
 assert.deepEqual(calls,['reserve','read']);
 await assert.rejects(publishBiPilot(config,fake({readSource:async()=>({...good,sourceCounts:{rows:9001}})}),'token',input,now),{code:'resource-exhausted'});
 await assert.rejects(publishBiPilot(config,fake({readSource:async()=>({...good,data:{mobile:'9999999999'}})}),'token',input,now),{code:'data-loss'});
});
test('only verified sanitized report is written to exact isolated projection',async()=>{
 const before=(await destination.collection('sales').get()).docs.map(d=>({id:d.id,data:d.data(),update:d.updateTime.toMillis()}));
 const out=await publishBiPilot(config,fake({publish:(i,u,p,e)=>publishSanitizedProjection(destinationApp,i,u,p,e)}),'token',input,now);
 assert.equal(out.state,'published');
 const d=await destination.doc('analyticsOwners/'+config.ownerUid+'/reports/'+projectionKey(input)).get();
 assert.equal(d.exists,true);const v=d.data();assert.deepEqual(JSON.parse(v.payloadJson),good);assert.equal(v.expiresAt.toMillis(),now+7*86400000);
 assert.deepEqual(Object.keys(v).sort(),['expiresAt','from','ownerUid','payloadJson','report','to']);assert.deepEqual((await destination.collection('sales').get()).docs.map(d=>({id:d.id,data:d.data(),update:d.updateTime.toMillis()})),before);
});
