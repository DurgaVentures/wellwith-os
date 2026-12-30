import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {APPROVED,verifyDeclaration,currentIndexState,createArgs,ensureReviewedCrmIndexes} from '../scripts/ensure-crm-telecalling-indexes.mjs';
const declaration=JSON.parse(readFileSync(new URL('../firestore.indexes.json',import.meta.url),'utf8'));
const row=(def,state='READY')=>({name:'projects/wellwithosnew/databases/(default)/collectionGroups/'+def[0]+'/indexes/test',queryScope:def[1],fields:[...def[2],['__name__','ASCENDING']].map(([fieldPath,order])=>({fieldPath,order})),state});
test('exact approved seven + ten definitions, no field overrides or duplicates',()=>{
 assert.equal(verifyDeclaration(declaration).length,10);
 const broken=structuredClone(declaration);broken.indexes[0].fields.reverse();assert.throws(()=>verifyDeclaration(broken),/exact seven/);
 const missing=structuredClone(declaration);missing.indexes.pop();assert.throws(()=>verifyDeclaration(missing),/exact seven/);
 const extra=structuredClone(declaration);extra.indexes.push(extra.indexes.at(-1));assert.throws(()=>verifyDeclaration(extra),/exact seven/);
});
test('matching uses exact field order, scope, tie-break and rejects duplicate or unsafe states',()=>{
 const d=APPROVED[0],r=row(d);assert.equal(currentIndexState([r],d),'READY');
 assert.equal(currentIndexState([{...r,queryScope:'COLLECTION_GROUP'}],d),'MISSING');
 assert.equal(currentIndexState([{...r,fields:[r.fields[1],r.fields[0],...r.fields.slice(2)]}],d),'MISSING');
 assert.equal(currentIndexState([{...r,fields:[...r.fields.slice(0,-1),{fieldPath:'__name__',order:'DESCENDING'}]}],d),'MISSING');
 assert.throws(()=>currentIndexState([r,{...r}],d),/Duplicate exact index/);
 assert.throws(()=>currentIndexState([{...r,state:'NEEDS_REPAIR'}],d),/requires operator review/);
 const group=APPROVED.find(d=>d[1]==='COLLECTION_GROUP');assert.ok(createArgs(group).includes('--query-scope=collection-group'));
});
test('creates only missing reviewed definitions once, rechecks all ready, ignores unrelated definitions',async()=>{
 let reads=0;const creates=[],sleeps=[];const all=APPROVED.map(d=>row(d));const missing=APPROVED[2],unrelated={...row(APPROVED[0]),queryScope:'COLLECTION_GROUP'};
 await ensureReviewedCrmIndexes({list:async()=>++reads===1?[...all.filter((_,i)=>i!==2),unrelated]:reads===2?all.map((r,i)=>i===2?{...r,state:'CREATING'}:r):all,
 create:async args=>creates.push(args),sleep:async ms=>sleeps.push(ms),log:()=>{},maxPolls:3});
 assert.deepEqual(creates,[createArgs(missing)]);assert.deepEqual(sleeps,[20000]);assert.equal(reads,3);
});
test('does not write when already ready or existing exact index has unsafe state; bounded timeout fails closed',async()=>{
 const all=APPROVED.map(d=>row(d));let writes=0;
 await ensureReviewedCrmIndexes({list:async()=>all,create:async()=>writes++,sleep:async()=>{},log:()=>{}});
 assert.equal(writes,0);
 await assert.rejects(ensureReviewedCrmIndexes({list:async()=>all.filter((_,i)=>i!==0).map((r,i)=>i===0?{...r,state:'NEEDS_REPAIR'}:r),create:async()=>writes++,sleep:async()=>{},log:()=>{}}),/operator review/);assert.equal(writes,0);
 let reads=0;
 await assert.rejects(ensureReviewedCrmIndexes({list:async()=>{reads++;return all.map((r,i)=>i===0?{...r,state:'CREATING'}:r);},create:async()=>writes++,sleep:async()=>{},log:()=>{},maxPolls:2}),/not all READY/);
 assert.equal(reads,3);assert.equal(writes,0);
});
test('PR and ordinary runtime cannot invoke production index create; verify-only works without gcloud',()=>{
 const path=new URL('../scripts/ensure-crm-telecalling-indexes.mjs',import.meta.url);
 const env={...process.env,GITHUB_EVENT_NAME:'pull_request',GITHUB_REF:'refs/pull/697/merge',DEPLOY_MODE:'scoped',REVIEWED_DEPLOY_KIND:'reviewed_crm_telecalling_stage2',PATH:''};
 const ensure=spawnSync(process.execPath,[path.pathname,'ensure'],{encoding:'utf8',env});assert.equal(ensure.status,1);assert.match(ensure.stderr,/reviewed scoped main push/);
 const verify=spawnSync(process.execPath,[path.pathname,'verify'],{encoding:'utf8',env});assert.equal(verify.status,0);assert.match(verify.stdout,/No production writes/);
});
test('reviewed scope readiness gate precedes callable release and cannot run on PR or unrelated scopes',()=>{
 const workflow=readFileSync(new URL('../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 const a=workflow.indexOf('Authenticate to Google Cloud with Workload Identity Federation'),b=workflow.indexOf('Ensure additive reviewed CRM composite indexes are READY before callable release'),c=workflow.indexOf('Deploy role-claim, HR, customer-store, and WhatsApp Functions',b);
 assert.ok(a>=0&&b>a&&c>b);
 const gate=workflow.slice(b,c);
 assert.match(gate,/github.event_name == 'push'/);assert.match(gate,/github.ref == 'refs\/heads\/main'/);assert.match(gate,/steps.deploy-plan.outputs.mode == 'scoped'/);assert.match(gate,/steps.deploy-plan.outputs.review_kind == 'reviewed_crm_telecalling_stage2'/);
 assert.match(gate,/run: node scripts\/ensure-crm-telecalling-indexes\.mjs ensure/);
});
