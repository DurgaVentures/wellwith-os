import {deploymentBatches} from '../../scripts/deploy-functions-serial.mjs';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore, Timestamp} from 'firebase-admin/firestore';
import fs from 'node:fs';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {manageMarketingCampaigns}=await import('../lib/marketing/manageMarketingCampaigns.js');
initializeApp({projectId:'demo-marketing-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['market','marketing','active'],['manager','manager','active'],['owner','owner','active'],['admin','super_admin','active'],['accounts','accounts','active'],['cashier','cashier','active'],['inactive','marketing','inactive']])await db.doc('users/'+uid).set({role,status});
const valid={name:'Synthetic Campaign',platform:'Meta Ads',objective:'WhatsApp conversations',resultMetric:'conversations',destination:'WhatsApp',geography:'Demo',startDate:'2026-12-24',endDate:'',dailyBudget:50,totalBudget:500,spend:2.50,impressions:100,reach:50,clicks:5,conversations:3,leads:2,orders:1,storeVisits:0,revenue:100,status:'draft',notes:'Synthetic only'};
const run=(data,uid='market')=>manageMarketingCampaigns.run({auth:uid?{uid}:undefined,data});
const make=(campaign=valid,requestId=randomUUID())=>({action:'create',campaign,requestId});
const docs=()=>db.collection('marketingCampaigns').get();
test('deploy target includes callable',()=>{
 const workflow=fs.readFileSync(new URL('../../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 const raw=workflow.match(/node scripts\/deploy-functions-serial[.]mjs deploy (functions:[^\n]+)/)?.[1].trim();
 assert.equal(deploymentBatches(raw,'full').flat().filter(target=>target==='functions:manageMarketingCampaigns').length,1);
});
test('unauthenticated/inactive/reader/wrong roles cannot write',async()=>{
 await assert.rejects(run(make(),''),{code:'unauthenticated'});
 for(const uid of ['accounts','cashier','inactive','missing'])await assert.rejects(run(make(),uid),{code:'permission-denied'});
 assert.equal((await docs()).size,0);
});
test('invalid field, dates, reach, currency and spoofed audit rejected',async()=>{
 for(const campaign of [{...valid,name:''},{...valid,startDate:'2026-02-30'},{...valid,endDate:'2026-12-23'},{...valid,reach:101},{...valid,spend:-1},{...valid,spend:1.001},{...valid,orders:0.5},{...valid,createdBy:'owner'},{...valid,status:'bogus'}]){
  await assert.rejects(run(make(campaign)),{code:'invalid-argument'});
 }
 assert.equal((await docs()).size,0);
});
test('concurrent creates replay exactly one record; changed payload cannot reuse receipt',async()=>{
 const request=make();const results=await Promise.all([run(request),run(request)]);
 assert.equal(results[0].id,results[1].id);
 assert.equal(results.filter(r=>r.replayed===false).length,1);
 assert.equal((await docs()).size,1);
 const doc=(await db.doc('marketingCampaigns/'+results[0].id).get()).data();
 assert.equal(doc.createdBy,'market');assert.equal(doc.updatedBy,'market');assert.match(doc.campaignCode,/^MKT-\d{8}-[0-9A-F]{10}$/);
 await assert.rejects(run({...request,campaign:{...valid,name:'Changed'}}),{code:'already-exists'});
});
test('edit and status transition preserve original attribution, prevent stale version',async()=>{
 const created=await run(make(),'owner');
 const ref=db.doc('marketingCampaigns/'+created.id);let current=(await ref.get()).data();const version=current.updatedAt.toMillis();
 await run({action:'update',campaignId:created.id,expectedUpdatedAt:version,campaign:{...valid,name:'Changed',status:'active'}},'manager');
 current=(await ref.get()).data();assert.equal(current.createdBy,'owner');assert.equal(current.updatedBy,'manager');assert.equal(current.campaignCode,created.campaignCode);
 await assert.rejects(run({action:'update',campaignId:created.id,expectedUpdatedAt:version,campaign:valid}),{code:'failed-precondition'});
 await run({action:'setStatus',campaignId:created.id,expectedUpdatedAt:current.updatedAt.toMillis(),status:'paused'},'admin');
 current=(await ref.get()).data();assert.equal(current.status,'paused');assert.equal(current.updatedBy,'admin');
 await assert.rejects(run({action:'setStatus',campaignId:created.id,expectedUpdatedAt:current.updatedAt.toMillis(),status:'completed'}),{code:'failed-precondition'});
 assert.equal((await ref.get()).data().status,'paused');
});
test('legacy document without revision remains editable, missing record never created',async()=>{
 const ref=db.doc('marketingCampaigns/legacy');await ref.set({...valid,campaignCode:'MKT-legacy',createdBy:'legacy'});
 await run({action:'update',campaignId:'legacy',expectedUpdatedAt:null,campaign:{...valid,name:'Legacy edit'}});
 assert.equal((await ref.get()).data().campaignCode,'MKT-legacy');
 await assert.rejects(run({action:'update',campaignId:'missing',expectedUpdatedAt:null,campaign:valid}),{code:'not-found'});
 assert.equal((await db.doc('marketingCampaigns/missing').get()).exists,false);
});
