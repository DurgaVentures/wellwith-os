import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {classifyReviewedScope,deploymentBatches,deploySerial,verifyFunctionOutput} from '../scripts/deploy-functions-serial.mjs';
const workflow=readFileSync(new URL('../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
const raw=workflow.match(/node scripts\/deploy-functions-serial[.]mjs deploy (functions:[^\n]+)/)?.[1].trim();
const manifest={reviewKind:'reviewed_reusable_list_broadcast',reviewedExports:["whatsappWebhook","manageCustomerLists","manageWhatsAppBroadcastCentre"],before:'6a8f24eed1a3e377b0391e61594a68d8d4f5f13b',paths:['functions/src/whatsapp/one.ts','scripts/ci.mjs','scripts/functions-deploy-reviewed-scope.json'],blobs:{'functions/src/whatsapp/one.ts':'c'.repeat(40),'scripts/ci.mjs':'d'.repeat(40)}};
const evidence={event:{ref:'refs/heads/main',forced:false,deleted:false,before:manifest.before,after:'b'.repeat(40)},head:'b'.repeat(40),files:manifest.paths,blobs:manifest.blobs,manifest};
const scoped=["functions:whatsappWebhook","functions:manageCustomerLists","functions:manageWhatsAppBroadcastCentre"];
const output=(targets)=>targets.filter(t=>t!=='storage').map(t=>'functions['+t.slice(10)+'(asia-south1)] Successful update operation.').join('\n');
const mock=args=>({status:0,output:output(args[2].split(','))});
test('full fallback retains complete allowlist once each, bounded batches, storage last and trigger first separately',()=>{
 const b=deploymentBatches(raw,'full');assert.deepEqual(b.flat(),raw.split(','));assert.equal(new Set(b.flat()).size,b.flat().length);
 assert.equal(b.flat().length,154);
 const added=['functions:readMetaAdsInsights','functions:manageWhatsAppOrderServiceMapping','functions:manageCustomerStoreOrderServiceEnrollment','functions:manageWhatsAppOrderServiceActivation','functions:notifyWhatsAppOrderService','functions:dispatchQueuedPrivateGraphReply','functions:manageWhatsAppPrivateGraphPilot'];
 assert.ok(added.every(target=>b.flat().filter(v=>v===target).length===1));
 assert.equal(createHash('sha256').update(b.flat().filter(v=>!['functions:readMetaAdsInsights','functions:dispatchQueuedPrivateGraphReply','functions:manageWhatsAppPrivateGraphPilot','functions:manageCustomerLists','functions:manageWhatsAppConversationAutomation'].includes(v)).join(',')).digest('hex'),'01e2418aaf613490217285c6a0ed889243a3eb1363a634b88073d0415b42d3a9','all existing 149 entries exactly preserved');
 assert.equal(createHash('sha256').update(b.flat().filter(v=>v!=='functions:readMetaAdsInsights'&&v!=='functions:manageCustomerLists'&&v!=='functions:manageWhatsAppConversationAutomation').join(',')).digest('hex'),'29be257ccf8c6ca1430bbd64b5403687b020621356d69f95c0d1f8deca70680b','all existing 151 entries exactly preserved');
 assert.equal(createHash('sha256').update(b.flat().filter(v=>v!=='functions:manageCustomerLists'&&v!=='functions:manageWhatsAppConversationAutomation').join(',')).digest('hex'),'02b538a7d737efe9aa395d18d820766903d12295ac125201bdd2c6f74db49922','all existing 152 targets exactly unchanged');
 assert.equal(createHash('sha256').update(b.flat().filter(v=>v!=='functions:manageWhatsAppConversationAutomation').join(',')).digest('hex'),'84a5e9b099cd727102ac4804961ff06862dd953c8c25a474ebed1c4cb1435aae','prior full allowlist retained and new control last');
 const flat=b.flat();assert.equal(flat.at(-2),'functions:manageWhatsAppConversationAutomation');assert.equal(flat.at(-3),'functions:manageCustomerLists');assert.equal(flat.filter(v=>v==='functions:manageCustomerLists').length,1);assert.ok(flat.indexOf('functions:dispatchQueuedPrivateGraphReply')<flat.indexOf('functions:whatsappWebhook')&&flat.indexOf('functions:manageWhatsAppPrivateGraphPilot')>flat.indexOf('functions:captureWhatsAppCrmLead')&&flat.indexOf('functions:manageWhatsAppPrivateGraphPilot')>flat.indexOf('functions:whatsappWebhook'));const activation=flat.indexOf('functions:manageWhatsAppOrderServiceActivation');assert.ok(activation>flat.indexOf('functions:notifyWhatsAppOrderService')&&activation>flat.indexOf('functions:whatsappWebhook')&&activation>flat.indexOf('functions:manageCustomerStoreCommunicationPreferences')&&activation>flat.indexOf('functions:manageWhatsAppOrderServiceMapping')&&activation>flat.indexOf('functions:manageCustomerStoreOrderServiceEnrollment'));
 assert.equal(createHash('sha256').update(b.flat().filter(v=>!added.includes(v)&&v!=='functions:manageCustomerLists'&&v!=='functions:manageWhatsAppConversationAutomation').join(',')).digest('hex'),'4ed43926b3ec6a6809f446fcb3f07fbebb93c232388e70ed78d851ffaf7522aa','all prior production targets retained in their exact order');assert.ok(b.every(x=>x.length<=5));assert.deepEqual(b.at(-1),['storage']);assert.ok(!b.flat().includes('functions:materializeTelecallerPosFollowUp'));
 assert.deepEqual(deploymentBatches(raw,'scoped'),scoped.map(x=>[x]));assert.throws(()=>deploymentBatches(raw.replace(',storage',''),'full'));assert.throws(()=>deploymentBatches(raw.replace(',storage',',functions:saveCustomerMaster,storage'),'full'));
});
test('only exact reviewed push/source blobs qualify, all unknown/force/mixed paths full fallback',()=>{
 assert.equal(classifyReviewedScope(evidence),'scoped');
 for(const e of [{...evidence,event:{...evidence.event,forced:true}},{...evidence,event:{...evidence.event,before:'d'.repeat(40)}},{...evidence,event:{...evidence.event,ref:'refs/heads/other'}},{...evidence,files:[...evidence.files,'functions/src/index.ts']},{...evidence,files:evidence.files.slice(0,1)},{...evidence,blobs:{'functions/src/whatsapp/one.ts':'d'.repeat(40)}},{...evidence,manifest:{...manifest,reviewedExports:['reviewExhibitionDatedRoster']}},{...evidence,manifest:{...manifest,before:'8ddad93f9373c1bc56968f42d943ba8e06c3dfcf'}},{...evidence,manifest:{...manifest,reviewKind:'unknown'}},{...evidence,manifest:null}])assert.equal(classifyReviewedScope(e),'full');
});
test('exact reusable list broadcast scope runs serially, all full-mode and failure invariants preserved',()=>{
 const calls=[],logs=[];const run=args=>{calls.push(args);return mock(args);};
 assert.deepEqual(deploySerial(raw,'scoped',run,line=>logs.push(line)),scoped.map(x=>[x]));assert.deepEqual(calls.map(c=>c[2]),scoped);assert.ok(calls.every(c=>c[4]==='wellwithosnew'&&c.includes('--non-interactive')&&c.includes('--force')));
 const fullCalls=[];deploySerial(raw,'full',args=>{fullCalls.push(args);return mock(args);},()=>{});assert.deepEqual(fullCalls.map(c=>c[2]).flatMap(x=>x.split(',')),raw.split(','));assert.ok(fullCalls.every(c=>c[4]==='wellwithosnew'&&c.includes('--non-interactive')&&c.includes('--force')));
 for(const fail of [{status:2,output:''},{status:0,output:''}]){let count=0;assert.throws(()=>deploySerial(raw,'full',args=>{count++;return count===2?fail:mock(args);},()=>{}));assert.equal(count,2);}
 assert.doesNotThrow(()=>verifyFunctionOutput(['functions:manageCustomerLists'],'functions[manageCustomerLists(asia-south1)] Successful create operation.','scoped'));
 assert.throws(()=>verifyFunctionOutput(['functions:manageWhatsAppMedia'],'functions[manageWhatsAppMedia(asia-south1)] Skipped (No changes detected)','scoped'));
 assert.doesNotThrow(()=>verifyFunctionOutput(['functions:manageWhatsAppMedia'],'functions[manageWhatsAppMedia(asia-south1)] Skipped (No changes detected)','full'));
 assert.throws(()=>verifyFunctionOutput(['functions:manageWhatsAppMedia'],'functions[manageWhatsAppMedia(us-central1)] Successful update operation.','full'));
});

test('actual exact reviewed manifest witnesses every path and forces full fallback for each drift',()=>{
 const actual=JSON.parse(readFileSync(new URL('../scripts/functions-deploy-reviewed-scope.json',import.meta.url),'utf8'));
 assert.equal(actual.before,'6a8f24eed1a3e377b0391e61594a68d8d4f5f13b');assert.equal(actual.reviewedSourceHead,'a206c5aabe7ad289ae8befb4e54da6fff2ec8fd1');assert.deepEqual(actual.reviewedExports,["whatsappWebhook","manageCustomerLists","manageWhatsAppBroadcastCentre"]);
 const blobs={};for(const p of Object.keys(actual.blobs)){const bytes=readFileSync(new URL('../'+p,import.meta.url));blobs[p]=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');assert.equal(blobs[p],actual.blobs[p],p);}
 const e={event:{ref:'refs/heads/main',forced:false,deleted:false,before:actual.before,after:'b'.repeat(40)},head:'b'.repeat(40),files:actual.paths,blobs,manifest:actual};assert.equal(classifyReviewedScope(e),'scoped');
 for(const p of Object.keys(blobs))assert.equal(classifyReviewedScope({...e,blobs:{...blobs,[p]:'0'.repeat(40)}}),'full',p);
 for(const p of ['firestore.rules','firestore.indexes.json','.github/workflows/deploy-role-claim-functions.yml','functions/src/index.ts'])assert.equal(classifyReviewedScope({...e,files:[...e.files,p]}),'full',p);
 assert.deepEqual(deploymentBatches(raw,'scoped').flat(),["functions:whatsappWebhook","functions:manageCustomerLists","functions:manageWhatsAppBroadcastCentre"]);assert.ok(["functions:whatsappWebhook","functions:manageCustomerLists","functions:manageWhatsAppBroadcastCentre"].every(v=>raw.split(',').includes(v)));
});
