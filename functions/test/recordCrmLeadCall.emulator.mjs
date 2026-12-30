import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {recordCrmLeadCall}=await import('../lib/crm/recordCrmLeadCall.js');
initializeApp({projectId:'demo-lead-call-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['manager','manager','active'],['marketing','marketing','active'],['caller','telecaller','active'],['other','telecaller','active'],['inactive','manager','inactive'],['cashier','cashier','active']])await db.doc('users/'+uid).set({role,status,displayName:uid});
const lead=db.doc('leads/l1'),initial={name:'Synthetic',mobile:'9000000000',assignedToUid:'caller',stage:'new',followUpDate:'2020-01-01',estimatedValue:50,createdBy:'manager',createdAt:Timestamp.fromMillis(1)};
await lead.set(initial);await db.doc('leads/converted').set({...initial,stage:'converted'});
const date='2099-01-01';
const input=(extra={})=>({leadId:'l1',requestId:randomUUID(),expectedStage:'new',expectedFollowUpDate:'2020-01-01',nextFollowUpDate:date,outcome:'answered',notes:'Synthetic call',...extra});
const run=(d,uid='caller')=>recordCrmLeadCall.run({data:d,auth:uid?{uid,token:{}}:undefined});
test('role and assignment; unauthorized attempts never modify lead or history',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const uid of ['other','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 assert.deepEqual((await lead.get()).data(),initial);
 assert.equal((await lead.collection('activities').get()).size,0);
});
test('invalid dates, required follow-up, converted re-opening and stale state denied',async()=>{
 await assert.rejects(run(input({nextFollowUpDate:''})),{code:'invalid-argument'});
 await assert.rejects(run(input({nextFollowUpDate:'2026-02-30'})),{code:'invalid-argument'});
 await assert.rejects(run(input({nextFollowUpDate:'2020-01-02'})),{code:'invalid-argument'});
 await assert.rejects(run(input({expectedStage:'contacted'})),{code:'failed-precondition'});
 await assert.rejects(run(input({leadId:'converted',expectedStage:'converted',outcome:'callback'})),{code:'failed-precondition'});
});
test('concurrent retry applies once, increments count, preserves identity and ownership',async()=>{
 const d=input(),rs=await Promise.all([run(d),run(d)]);assert.equal(rs[0].id,rs[1].id);assert.equal(rs.filter(x=>!x.replayed).length,1);
 const current=(await lead.get()).data();assert.equal(current.callCount,1);assert.equal(current.stage,'contacted');assert.equal(current.assignedToUid,'caller');assert.equal(current.estimatedValue,50);assert.equal(current.followUpDate,date);
 const activity=(await lead.collection('activities').get()).docs[0].data();assert.equal(activity.completedFollowUpDate,'2020-01-01');assert.equal(activity.createdBy,'caller');
 await assert.rejects(run({...d,notes:'changed'}),{code:'already-exists'});
});
test('next distinct missed call records default note; no completed follow-up',async()=>{
 const d=input({expectedStage:'contacted',expectedFollowUpDate:date,outcome:'busy',notes:'',nextFollowUpDate:'2099-01-02'});
 const saved=await run(d,'marketing');const current=(await lead.get()).data();assert.equal(current.callCount,2);assert.equal(current.stage,'contacted');
 const a=(await lead.collection('activities').doc(saved.id).get()).data();assert.equal(a.completedFollowUpDate,'');assert.match(a.notes,/busy/);
});
test('stale campaign metadata and malformed legacy lead deny server mutation',async()=>{
 await db.doc('leads/bad').set({...initial,campaignId:'c1',campaignCode:'OLD',campaignName:'Old name'});
 await db.doc('marketingCampaigns/c1').set({campaignCode:'NEW',name:'New name'});
 await assert.rejects(run(input({leadId:'bad'})),{code:'failed-precondition'});
 await db.doc('leads/malformed').set({...initial,mobile:''});
 await assert.rejects(run(input({leadId:'malformed'})),{code:'failed-precondition'});
});
test('deployment includes recordCrmLeadCall',async()=>{
 const {readFile}=await import('node:fs/promises');
 const deploy=await readFile(new URL('../../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 assert.match(deploy,/functions:recordCrmLeadCall(?:,|\s)/);
});
test('converted lead follow-up cannot be changed by a call activity',async()=>{
 const ref=db.doc('leads/converted');
 const before=(await ref.get()).data();
 await assert.rejects(run(input({leadId:'converted',expectedStage:'converted',outcome:'answered',nextFollowUpDate:'2099-01-03'})),{code:'failed-precondition'});
 assert.deepEqual((await ref.get()).data(),before);
});

test('active cashier may record a normal call on any lead; attribution stays unchanged',async()=>{const ref=db.doc('leads/cashier-call');await ref.set(initial);const result=await run(input({leadId:'cashier-call'}),'cashier');assert.equal(result.saved,true);const d=(await ref.get()).data();assert.equal(d.assignedToUid,'caller');assert.equal(d.estimatedValue,50);assert.equal(d.callCount,1);});

test('versioned manual call timer uses recorded alternate, exact role and immutable replay; missed talk zero',async()=>{
 const ref=db.doc('leads/manual-timer');await ref.set({...initial,alternateMobile:'9000000001'});
 const now=Date.now(),timing={phoneDialed:'+919000000001',startedAtMs:now-60000,endedAtMs:now-1000,measuredDurationSeconds:50,durationSeconds:35,durationSource:'manual_override',connectedReported:true};
 const v={...input({leadId:'manual-timer',outcome:'busy',notes:'',nextFollowUpDate:'2099-01-03'}),expectedAssignedToUid:'caller',expectedFollowUpAtMs:null,expectedFollowUpPrecision:null,nextFollowUpTime:'14:30',timing};
 const timed=(data,uid='caller',role='telecaller')=>recordCrmLeadCall.run({data,auth:{uid,token:{role}}});
 await assert.rejects(timed(v,'caller','manager'),{code:'permission-denied'});
 await assert.rejects(timed(v,'other','telecaller'),{code:'permission-denied'});
 await assert.rejects(timed({...v,expectedAssignedToUid:'other'}),{code:'failed-precondition'});
 await assert.rejects(timed({...v,timing:{...timing,phoneDialed:'+919000000002'}}),{code:'failed-precondition'});
 const both=await Promise.all([timed(v),timed(v)]);assert.equal(both[0].id,both[1].id);assert.equal(both.filter(r=>!r.replayed).length,1);
 const a=(await ref.collection('activities').doc(both[0].id).get()).data();assert.equal(a.source,'manual_timer');assert.equal(a.provider,'manual');assert.equal(a.recordingUrl,null);assert.equal(a.phoneDialed,timing.phoneDialed);assert.equal(a.durationSeconds,35);assert.equal(a.measuredDurationSeconds,50);assert.equal(a.talkDurationSeconds,0);assert.equal(a.connectedReported,false);assert.equal(a.createdBy,'caller');
 const lead=(await ref.get()).data();assert.equal(lead.callCount,1);assert.equal(lead.followUpPrecision,'minute');assert.equal(lead.nextFollowUpAt.toDate().toISOString(),'2099-01-03T09:00:00.000Z');assert.equal(lead.staleReviewAt,null);assert.equal(lead.firstResponseAt,undefined);
 await assert.rejects(timed({...v,timing:{...timing,durationSeconds:36}}),{code:'already-exists'});
 await assert.rejects(timed({...v,requestId:randomUUID()}),{code:'failed-precondition'});
});

test('converted lead cannot change precise follow-up time on the same date',async()=>{
 const ref=db.doc('leads/converted-precise'),at=Timestamp.fromDate(new Date('2099-01-03T09:00:00.000Z'));await ref.set({...initial,stage:'converted',followUpDate:'2099-01-03',nextFollowUpAt:at,followUpPrecision:'minute'});
 const v={...input({leadId:'converted-precise',expectedStage:'converted',expectedFollowUpDate:'2099-01-03',nextFollowUpDate:'2099-01-03'}),expectedAssignedToUid:'caller',expectedFollowUpAtMs:at.toMillis(),expectedFollowUpPrecision:'minute',nextFollowUpTime:'15:00',timing:null};
 const timed=data=>recordCrmLeadCall.run({data,auth:{uid:'caller',token:{role:'telecaller'}}});
 await assert.rejects(timed(v),{code:'failed-precondition'});assert.equal((await ref.get()).get('nextFollowUpAt').toMillis(),at.toMillis());assert.equal((await ref.collection('activities').get()).size,0);
 const saved=await timed({...v,nextFollowUpTime:'14:30'});assert.equal(saved.saved,true);assert.equal((await ref.get()).get('stage'),'converted');assert.equal((await ref.get()).get('nextFollowUpAt').toMillis(),at.toMillis());
});
