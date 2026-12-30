import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {classifyReviewedScope,deploymentBatches,deploySerial,verifyFunctionOutput} from '../scripts/deploy-functions-serial.mjs';
const workflow=readFileSync(new URL('../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
const raw=workflow.match(/node scripts\/deploy-functions-serial[.]mjs deploy (functions:[^\n]+)/)?.[1].trim();
const manifest={reviewedExports:['dispatchQueuedLinearKeywordReply','manageWhatsAppGraphConfigurations','manageWhatsAppLinearWorkflow','manageWhatsAppLinearOwnerPilot','whatsappWebhook'],before:'3365b96803d7985025f5fbdd904d03570ce4beaa',paths:['functions/src/whatsapp/one.ts','scripts/ci.mjs','scripts/functions-deploy-reviewed-scope.json'],blobs:{'functions/src/whatsapp/one.ts':'c'.repeat(40),'scripts/ci.mjs':'d'.repeat(40)}};
const evidence={event:{ref:'refs/heads/main',forced:false,deleted:false,before:manifest.before,after:'b'.repeat(40)},head:'b'.repeat(40),files:manifest.paths,blobs:manifest.blobs,manifest};
const scoped=['functions:dispatchQueuedLinearKeywordReply','functions:manageWhatsAppGraphConfigurations','functions:manageWhatsAppLinearWorkflow','functions:manageWhatsAppLinearOwnerPilot','functions:whatsappWebhook'];
const output=(targets)=>targets.filter(t=>t!=='storage').map(t=>'functions['+t.slice(10)+'(asia-south1)] Successful update operation.').join('\n');
const mock=args=>({status:0,output:output(args[2].split(','))});
test('full fallback retains complete allowlist once each, bounded batches, storage last and trigger first separately',()=>{
 const b=deploymentBatches(raw,'full');assert.deepEqual(b.flat(),raw.split(','));assert.equal(new Set(b.flat()).size,b.flat().length);
 assert.equal(b.flat().length,145);assert.ok(b.every(x=>x.length<=5));assert.deepEqual(b.at(-1),['storage']);assert.ok(!b.flat().includes('functions:materializeTelecallerPosFollowUp'));
 assert.deepEqual(deploymentBatches(raw,'scoped'),scoped.map(x=>[x]));assert.throws(()=>deploymentBatches(raw.replace(',storage',''),'full'));assert.throws(()=>deploymentBatches(raw.replace(',storage',',functions:saveCustomerMaster,storage'),'full'));
});
test('only exact reviewed push/source blobs qualify, all unknown/force/mixed paths full fallback',()=>{
 assert.equal(classifyReviewedScope(evidence),'scoped');
 for(const e of [{...evidence,event:{...evidence.event,forced:true}},{...evidence,event:{...evidence.event,before:'d'.repeat(40)}},{...evidence,event:{...evidence.event,ref:'refs/heads/other'}},{...evidence,files:[...evidence.files,'functions/src/index.ts']},{...evidence,files:evidence.files.slice(0,1)},{...evidence,blobs:{'functions/src/whatsapp/one.ts':'d'.repeat(40)}},{...evidence,manifest:{...manifest,reviewedExports:['reviewExhibitionDatedRoster']}},{...evidence,manifest:{...manifest,before:'8ddad93f9373c1bc56968f42d943ba8e06c3dfcf'}},{...evidence,manifest:null}])assert.equal(classifyReviewedScope(e),'full');
});
test('actual command runner receives exact ordered scopes, stops on failed/missing output and no storage for scoped release',()=>{
 const calls=[];const run=args=>{calls.push(args);return mock(args);};
 deploySerial(raw,'scoped',run,()=>{});assert.deepEqual(calls.map(c=>c[2]),scoped);assert.ok(calls.every(c=>c[4]==='wellwithosnew'&&c.includes('--non-interactive')&&c.includes('--force')));
 const fullCalls=[];deploySerial(raw,'full',args=>{fullCalls.push(args);return mock(args);},()=>{});assert.deepEqual(fullCalls.map(c=>c[2]).flatMap(x=>x.split(',')),raw.split(','));
 for(const fail of [{status:2,output:''},{status:0,output:''}]){let count=0;assert.throws(()=>deploySerial(raw,'full',args=>{count++;return count===2?fail:mock(args);},()=>{}));assert.equal(count,2);}
 assert.throws(()=>verifyFunctionOutput([scoped[0]],'functions[dispatchQueuedLinearKeywordReply(asia-south1)] Skipped (No changes detected)','scoped'));
 assert.doesNotThrow(()=>verifyFunctionOutput([scoped[0]],'functions[dispatchQueuedLinearKeywordReply(asia-south1)] Skipped (No changes detected)','full'));
 assert.throws(()=>verifyFunctionOutput([scoped[0]],'functions[dispatchQueuedLinearKeywordReply(us-central1)] Successful update operation.','full'));
});
