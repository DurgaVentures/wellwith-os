import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve,dirname,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {classifyReviewedScope,reviewedEvent,requireScopedAutomaticMode,deploymentBatches,deploySerial,verifyFunctionOutput} from '../scripts/deploy-functions-serial.mjs';
const workflow=readFileSync(new URL('../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
const raw=workflow.match(/node scripts\/deploy-functions-serial[.]mjs deploy (functions:[^\n]+)/)?.[1].trim();
const manifest={reviewKind:'reviewed_crm_telecalling_stage3',reviewedExports:["readCrmCallingQueuePage","manageMyCrmAlerts","manageCrmReorderFollowUps","manageOnlineOrders","syncCustomerOrderDispatchStatus","correctCrmLeadRecords","manageWhatsAppCrmLeadWorkflow","captureWhatsAppCrmLead","manageWhatsAppSalesDesk","getWhatsAppCrmLeadContext","scheduleCrmReorderFromDelivery","syncCrmReorderLeadAssignment","flagCrmOverdueFollowUps","reassignStaleCrmLeads","manageCrmAutomation"],before:'0f1c515862b48258d3690b578d34b7224d250eb2',paths:['functions/src/whatsapp/one.ts','scripts/ci.mjs','scripts/functions-deploy-reviewed-scope.json'],blobs:{'functions/src/whatsapp/one.ts':'c'.repeat(40),'scripts/ci.mjs':'d'.repeat(40)}};
const evidence={event:{ref:'refs/heads/main',forced:false,deleted:false,before:manifest.before,after:'b'.repeat(40)},head:'b'.repeat(40),files:manifest.paths,blobs:manifest.blobs,manifest};
const scoped=["functions:readCrmCallingQueuePage","functions:manageMyCrmAlerts","functions:manageCrmReorderFollowUps","functions:manageOnlineOrders","functions:syncCustomerOrderDispatchStatus","functions:correctCrmLeadRecords","functions:manageWhatsAppCrmLeadWorkflow","functions:captureWhatsAppCrmLead","functions:manageWhatsAppSalesDesk","functions:getWhatsAppCrmLeadContext","functions:scheduleCrmReorderFromDelivery","functions:syncCrmReorderLeadAssignment","functions:flagCrmOverdueFollowUps","functions:reassignStaleCrmLeads","functions:manageCrmAutomation"];
const stage3Added=["functions:readCrmCallingQueuePage","functions:manageMyCrmAlerts","functions:manageCrmReorderFollowUps","functions:scheduleCrmReorderFromDelivery","functions:syncCrmReorderLeadAssignment","functions:flagCrmOverdueFollowUps","functions:reassignStaleCrmLeads","functions:manageCrmAutomation"];
const reportAdded=["functions:projectCrmCallerActivity","functions:projectCrmCallerSale","functions:readCrmReporting","functions:setCrmLeadDisposition"];
const output=(targets)=>targets.filter(t=>t!=='storage').map(t=>'functions['+t.slice(10)+'(asia-south1)] Successful update operation.').join('\n');
const mock=args=>({status:0,output:output(args[2].split(','))});
test('full fallback retains complete allowlist once each, bounded batches, storage last and trigger first separately',()=>{
 const b=deploymentBatches(raw,'full');assert.deepEqual(b.flat(),raw.split(','));assert.equal(new Set(b.flat()).size,b.flat().length);
 assert.equal(b.flat().length,167);assert.deepEqual(b.flat().slice(-5,-1),reportAdded);const priorAllowlist=b.flat().filter(x=>!reportAdded.includes(x));assert.equal(priorAllowlist.length,163);assert.equal(priorAllowlist.at(-2),'functions:manageAutomationWorkflowDrafts');const previous=priorAllowlist.filter(x=>x!=='functions:manageAutomationWorkflowDrafts');assert.equal(previous.length,162);const prior=previous.filter(x=>!stage3Added.includes(x));assert.equal(prior.length,154);assert.deepEqual(previous.slice(-9,-1),stage3Added);
 const added=['functions:readMetaAdsInsights','functions:manageWhatsAppOrderServiceMapping','functions:manageCustomerStoreOrderServiceEnrollment','functions:manageWhatsAppOrderServiceActivation','functions:notifyWhatsAppOrderService','functions:dispatchQueuedPrivateGraphReply','functions:manageWhatsAppPrivateGraphPilot'];
 assert.ok(added.every(target=>prior.filter(v=>v===target).length===1));
 assert.equal(createHash('sha256').update(prior.filter(v=>!['functions:readMetaAdsInsights','functions:dispatchQueuedPrivateGraphReply','functions:manageWhatsAppPrivateGraphPilot','functions:manageCustomerLists','functions:manageWhatsAppConversationAutomation'].includes(v)).join(',')).digest('hex'),'01e2418aaf613490217285c6a0ed889243a3eb1363a634b88073d0415b42d3a9','all existing 149 entries exactly preserved');
 assert.equal(createHash('sha256').update(prior.filter(v=>v!=='functions:readMetaAdsInsights'&&v!=='functions:manageCustomerLists'&&v!=='functions:manageWhatsAppConversationAutomation').join(',')).digest('hex'),'29be257ccf8c6ca1430bbd64b5403687b020621356d69f95c0d1f8deca70680b','all existing 151 entries exactly preserved');
 assert.equal(createHash('sha256').update(prior.filter(v=>v!=='functions:manageCustomerLists'&&v!=='functions:manageWhatsAppConversationAutomation').join(',')).digest('hex'),'02b538a7d737efe9aa395d18d820766903d12295ac125201bdd2c6f74db49922','all existing 152 targets exactly unchanged');
 assert.equal(createHash('sha256').update(prior.filter(v=>v!=='functions:manageWhatsAppConversationAutomation').join(',')).digest('hex'),'84a5e9b099cd727102ac4804961ff06862dd953c8c25a474ebed1c4cb1435aae','prior full allowlist retained and new control last');
 const flat=prior;assert.equal(flat.at(-2),'functions:manageWhatsAppConversationAutomation');assert.equal(flat.at(-3),'functions:manageCustomerLists');assert.equal(flat.filter(v=>v==='functions:manageCustomerLists').length,1);assert.ok(flat.indexOf('functions:dispatchQueuedPrivateGraphReply')<flat.indexOf('functions:whatsappWebhook')&&flat.indexOf('functions:manageWhatsAppPrivateGraphPilot')>flat.indexOf('functions:captureWhatsAppCrmLead')&&flat.indexOf('functions:manageWhatsAppPrivateGraphPilot')>flat.indexOf('functions:whatsappWebhook'));const activation=flat.indexOf('functions:manageWhatsAppOrderServiceActivation');assert.ok(activation>flat.indexOf('functions:notifyWhatsAppOrderService')&&activation>flat.indexOf('functions:whatsappWebhook')&&activation>flat.indexOf('functions:manageCustomerStoreCommunicationPreferences')&&activation>flat.indexOf('functions:manageWhatsAppOrderServiceMapping')&&activation>flat.indexOf('functions:manageCustomerStoreOrderServiceEnrollment'));
 assert.equal(createHash('sha256').update(prior.filter(v=>!added.includes(v)&&v!=='functions:manageCustomerLists'&&v!=='functions:manageWhatsAppConversationAutomation').join(',')).digest('hex'),'4ed43926b3ec6a6809f446fcb3f07fbebb93c232388e70ed78d851ffaf7522aa','all prior production targets retained in their exact order');assert.ok(b.every(x=>x.length<=5));assert.deepEqual(b.at(-1),['storage']);assert.ok(!b.flat().includes('functions:materializeTelecallerPosFollowUp'));
 assert.deepEqual(deploymentBatches(raw,'scoped'),scoped.map(x=>[x]));assert.equal(scoped.at(-1),'functions:manageCrmAutomation','owner activation route deploys last after readers, writers and workers');assert.throws(()=>deploymentBatches(raw.replace(',storage',''),'full'));assert.throws(()=>deploymentBatches(raw.replace(',storage',',functions:saveCustomerMaster,storage'),'full'));
});
test('only exact reviewed push/source blobs qualify, all unknown/force/mixed paths full fallback',()=>{
 assert.equal(classifyReviewedScope(evidence),'scoped');
 for(const e of [{...evidence,event:{...evidence.event,forced:true}},{...evidence,event:{...evidence.event,before:'d'.repeat(40)}},{...evidence,event:{...evidence.event,ref:'refs/heads/other'}},{...evidence,files:[...evidence.files,'functions/src/index.ts']},{...evidence,files:evidence.files.slice(0,1)},{...evidence,blobs:{'functions/src/whatsapp/one.ts':'d'.repeat(40)}},{...evidence,manifest:{...manifest,reviewedExports:['reviewExhibitionDatedRoster']}},{...evidence,manifest:{...manifest,before:'8ddad93f9373c1bc56968f42d943ba8e06c3dfcf'}},{...evidence,manifest:{...manifest,reviewKind:'unknown'}},{...evidence,manifest:null}])assert.equal(classifyReviewedScope(e),'full');
});
test('exact CRM Stage 3 scope runs serially, all full-mode and failure invariants preserved',()=>{
 const calls=[],logs=[];const run=args=>{calls.push(args);return mock(args);};
 assert.deepEqual(deploySerial(raw,'scoped',run,line=>logs.push(line)),scoped.map(x=>[x]));assert.deepEqual(calls.map(c=>c[2]),scoped);assert.ok(calls.every(c=>c[4]==='wellwithosnew'&&c.includes('--non-interactive')&&c.includes('--force')));
 const fullCalls=[];deploySerial(raw,'full',args=>{fullCalls.push(args);return mock(args);},()=>{});assert.deepEqual(fullCalls.map(c=>c[2]).flatMap(x=>x.split(',')),raw.split(','));assert.ok(fullCalls.every(c=>c[4]==='wellwithosnew'&&c.includes('--non-interactive')&&c.includes('--force')));
 for(const fail of [{status:2,output:''},{status:0,output:''}]){let count=0;assert.throws(()=>deploySerial(raw,'full',args=>{count++;return count===2?fail:mock(args);},()=>{}));assert.equal(count,2);}
 assert.doesNotThrow(()=>verifyFunctionOutput(['functions:manageCustomerLists'],'functions[manageCustomerLists(asia-south1)] Successful create operation.','scoped'));
 assert.throws(()=>verifyFunctionOutput(['functions:manageWhatsAppMedia'],'functions[manageWhatsAppMedia(asia-south1)] Skipped (No changes detected)','scoped'));
 assert.doesNotThrow(()=>verifyFunctionOutput(['functions:manageWhatsAppMedia'],'functions[manageWhatsAppMedia(asia-south1)] Skipped (No changes detected)','full'));
 assert.throws(()=>verifyFunctionOutput(['functions:manageWhatsAppMedia'],'functions[manageWhatsAppMedia(us-central1)] Successful update operation.','full'));
});

test('exact repair pins original CRM source and deploys only the two unfinished functions',()=>{
 const actual={
  "before": "d91734e2e02589a127ca1421515da7e91e67a67c",
  "previousVerifiedProduction": "a549c58b2a73f83eb325f113b1c7da961e92e31b",
  "reviewKind": "reviewed_crm_verified_status_deploy_repair",
  "reviewedExports": [
    "readCrmReporting",
    "setCrmLeadDisposition"
  ],
  "paths": [
    ".github/workflows/deploy-role-claim-functions.yml",
    "scripts/deploy-functions-serial.mjs",
    "scripts/functions-deploy-reviewed-scope.json",
    "tests/functions-deploy-serial.test.mjs"
  ],
  "blobs": {
    ".github/workflows/deploy-role-claim-functions.yml": "75421db0090d0c8b2e1f5a4f121ff7fd96a4d580",
    "scripts/deploy-functions-serial.mjs": "72b821517038b80bd0bfcb2a03de0c6929c64b9e",
    "tests/functions-deploy-serial.test.mjs": "0e70014e37aae333ecc6653a53e4471bca7d5f0d"
  },
  "unchangedBlobs": {
    "functions/src/crm/crmReportingCallable.ts": "a895d5fbedb969bbb2cdbf5d0bc253011f615e50",
    "functions/src/crm/crmStatusEvidence.ts": "3d7ef2093654cf8f2e270e61057ca887d02a5705",
    "functions/src/whatsapp/crmLeadContextCallable.ts": "fb0f2ed340b3b41349bd706afbf51bc71155b61d"
  }
};
 const exports=['readCrmReporting','setCrmLeadDisposition'];assert.equal(actual.before,'d91734e2e02589a127ca1421515da7e91e67a67c');assert.equal(actual.reviewKind,'reviewed_crm_verified_status_deploy_repair');assert.deepEqual(actual.reviewedExports,exports);
 const blobs={...actual.blobs};for(const p of Object.keys(actual.unchangedBlobs)){const bytes=readFileSync(new URL('../'+p,import.meta.url));blobs[p]=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');assert.equal(blobs[p],actual.unchangedBlobs[p],p);}
 assert.equal(Object.keys(actual.unchangedBlobs).length,3);assert.ok(Object.keys(actual.unchangedBlobs).every(p=>!actual.paths.includes(p)));
 const e={event:{ref:'refs/heads/main',forced:false,deleted:false,before:actual.before,after:'b'.repeat(40)},head:'b'.repeat(40),files:actual.paths,blobs,manifest:actual};assert.equal(classifyReviewedScope(e),'scoped');
 for(const p of Object.keys(blobs))assert.equal(classifyReviewedScope({...e,blobs:{...blobs,[p]:'0'.repeat(40)}}),'full',p);
 for(const p of ['firestore.indexes.json','firestore.rules','functions/src/crm/crmTelecallingWorkers.ts','functions/src/whatsapp/salesDeskCallable.ts','functions/src/customerLists/manageCustomerLists.ts'])assert.equal(classifyReviewedScope({...e,files:[...e.files,p]}),'full',p);
 assert.deepEqual(deploymentBatches(raw,'scoped',actual.reviewKind).flat(),exports.map(v=>'functions:'+v));
 const calls=[];assert.deepEqual(deploySerial(raw,'scoped',args=>{calls.push(args);return mock(args);},()=>{},actual.reviewKind),exports.map(v=>['functions:'+v]));assert.equal(calls.length,exports.length);
 assert.throws(()=>deploymentBatches(raw,'scoped','unreviewed'));
 assert.equal(classifyReviewedScope({...e,manifest:{...actual,unchangedBlobs:{}}}),'full');
 assert.equal(classifyReviewedScope({...e,manifest:{...actual,unchangedBlobs:{...actual.unchangedBlobs,'functions/src/crm/crmReportingCallable.ts':'0'.repeat(40)}}}),'full');
 assert.throws(()=>requireScopedAutomaticMode('push','full'));assert.throws(()=>requireScopedAutomaticMode('pull_request','full'));
 assert.equal(requireScopedAutomaticMode('push','scoped'),'scoped');assert.equal(requireScopedAutomaticMode('pull_request','scoped'),'scoped');
 assert.equal(requireScopedAutomaticMode('workflow_dispatch','full'),'full'); // historical non-production rehearsal
});


test('historical reviewed cleanup and WhatsApp intake scopes remain exact and ordered',()=>{
 const kinds=[['reviewed_owner_mm_pilot','23e9ef8d5b42c00b956eb1d5399589cb6670a43f',['whatsappWebhook','manageWhatsAppBroadcastCentre']],['reviewed_visual_crm_internal','0ef5d197eaac4b7b582831c24f5b1111d164317f',['dispatchQueuedLinearKeywordReply','whatsappWebhook','manageAutomationWorkflowDrafts']],['reviewed_crm_verified_status_display','a549c58b2a73f83eb325f113b1c7da961e92e31b',['readCrmReporting','setCrmLeadDisposition','getWhatsAppCrmLeadContext']],['reviewed_meta_ads_catalogue_read_only','567404301053f3c91be4c193866fb1dc764278e0',['readMetaAdsInsights']],['reviewed_crm_stage4_reporting','473110349646f08a8cfd09c7ef8185fad2bd5ce8',['projectCrmCallerActivity','projectCrmCallerSale','readCrmReporting','setCrmLeadDisposition']],['reviewed_visual_mp4_runtime_off','a0b7ef6c126f47eb227308d638a4585bac95e10e',['dispatchQueuedCtwaReply','dispatchQueuedPrivateGraphReply','manageWhatsAppPrivateGraphPilot','dispatchQueuedLinearKeywordReply','whatsappWebhook','manageAutomationWorkflowDrafts']],["reviewed_visual_runtime_readiness_off","6b2097814a8e8b83be6c987a9c0b8432b61cf2f7",["dispatchQueuedLinearKeywordReply","whatsappWebhook","manageAutomationWorkflowDrafts"]],['reviewed_visual_signed_dispatch_off','9c79475816f0f98853018b2abde5cc7bb4e520c7',['dispatchQueuedCtwaReply','dispatchQueuedPrivateGraphReply','manageWhatsAppPrivateGraphPilot','dispatchQueuedLinearKeywordReply','whatsappWebhook']],['reviewed_visual_signed_planner_off','d46f131fd3860bc85931d603872f953b463ed885',['whatsappWebhook']],['reviewed_automation_workflow_publication','db7f1379be9e98b25b7673d397efeeac0f9b6ea4',['manageAutomationWorkflowDrafts']],['reviewed_automation_workflow_archive','735aa04f5d97b6202991f1456f43b38657a22abe',['manageAutomationWorkflowDrafts']],['reviewed_automation_workflow_draft_management','f9d78cdde315a739daf464c61a982b97e2087957',['manageAutomationWorkflowDrafts']],['reviewed_automation_workflow_phase11','12b2767d7e42e80469de22278d5f1fee6ff78e5d',['manageAutomationWorkflowDrafts']],['reviewed_automation_workflow_phase1','8479ca8d3ede6502c096f68c9e82580880006500',['manageAutomationWorkflowDrafts']],['reviewed_crm_legacy_cleanup','9c1ed8acfdf26efc8b5a6b99bcd695e0a5436630',['correctCrmLeadRecords']],['reviewed_marketing_messages_off_capability','33eadce766a6b6021bc406a49e342ff8b20cf8ed',['whatsappWebhook','manageCustomerLists','manageWhatsAppBroadcastCentre']],['reviewed_whatsapp_only_intake','0ad8478bb5320970e74f1aa1e67c64c74c6fd9b7',['materializeTelecallerPosFollowUp','storeCashCheckout','replaceStoreInvoiceWithExhibition','correctCrmLeadRecords','manageWhatsAppSalesDesk']]];
 for(const [kind,before,exports] of kinds){const m={...manifest,reviewKind:kind,before,reviewedExports:exports};const e={...evidence,event:{...evidence.event,before},manifest:m};assert.equal(classifyReviewedScope(e),'scoped');assert.equal(classifyReviewedScope({...e,manifest:{...m,reviewedExports:[...exports,'manageWhatsAppBroadcastCentre']}}),'full');assert.deepEqual(deploymentBatches(raw,'scoped',kind).flat(),exports.map(v=>'functions:'+v));}
});

test('PR classifier validates the actual merge tree scope, no unverified push fallback or workflow-dispatch deployment',()=>{
 const pr={pull_request:{base:{ref:'main',sha:'a'.repeat(40)},head:{sha:'b'.repeat(40)}}},head='c'.repeat(40);
 assert.deepEqual(reviewedEvent('pull_request',pr,head),{ref:'refs/heads/main',forced:false,deleted:false,before:'a'.repeat(40),after:head});
 assert.equal(reviewedEvent('pull_request',{...pr,pull_request:{...pr.pull_request,base:{ref:'other',sha:'a'.repeat(40)}}},head),null);
 assert.equal(reviewedEvent('workflow_dispatch',pr,head),null);
 assert.equal(reviewedEvent('push',evidence.event,head),evidence.event);
 const plan=workflow.indexOf('Classify actual Git diff before credentials');
 const auth=workflow.indexOf('Authenticate to Google Cloud with Workload Identity Federation');
 assert.ok(plan>=0&&auth>plan);
 assert.match(workflow.slice(auth,auth+350),/steps[.]deploy-plan[.]outputs[.]mode == 'scoped'/);
});

test('exact historical internal CRM scope, worker before webhook before owner activation callable and no full fallback',()=>{
 const actual={"reviewKind":"reviewed_visual_crm_internal","before":"0ef5d197eaac4b7b582831c24f5b1111d164317f","reviewedExports":["dispatchQueuedLinearKeywordReply","whatsappWebhook","manageAutomationWorkflowDrafts"],"paths":[".github/workflows/deploy-role-claim-functions.yml",".github/workflows/visual-crm-internal-validation.yml","functions/src/whatsapp/automationWorkflowDrafts.ts","functions/src/whatsapp/automationWorkflowPublication.ts","functions/src/whatsapp/crmLeadWorkflow.ts","functions/src/whatsapp/linearKeywordReplyWorker.ts","functions/src/whatsapp/visualCrmCapability.ts","functions/src/whatsapp/visualCrmLeadAdapter.ts","functions/src/whatsapp/visualCrmRelease.ts","functions/src/whatsapp/visualCrmRuntime.ts","functions/src/whatsapp/visualRuntimeControl.ts","functions/src/whatsapp/webhook.ts","functions/test/visualCrmAdapter.emulator.mjs","functions/test/visualCrmGraphMock.mjs","functions/test/visualCrmRuntime.emulator.mjs","functions/test/visualCrmRuntime.transport.mjs","scripts/deploy-functions-serial.mjs","scripts/functions-deploy-reviewed-scope.json","src/modules/whatsapp/AutomationWorkflowDraftManager.svelte","src/modules/whatsapp/AutomationWorkflowStudio.svelte","tests/functions-deploy-serial.test.mjs","tests/visual-crm-internal-scope.test.mjs","tests/visual-crm-runtime.browser.mjs"],"blobs":{".github/workflows/deploy-role-claim-functions.yml":"fb7264b6971284ea886983bdcf250552898bb250",".github/workflows/visual-crm-internal-validation.yml":"32737cb8f6d550c9f28499268f938a8c47073398","functions/src/whatsapp/automationWorkflowDrafts.ts":"ca417b2dc23e2113c04f72dd20bed4660c055491","functions/src/whatsapp/automationWorkflowPublication.ts":"1fc58edf18f4e4113debef8d9ce6e7277256e1b5","functions/src/whatsapp/crmLeadWorkflow.ts":"628ef39f1f6b060ea7e01f4e847c3adad4290655","functions/src/whatsapp/linearKeywordReplyWorker.ts":"4e08d91d7865e864863b301f8865e06a014a9272","functions/src/whatsapp/visualCrmCapability.ts":"0141b41882c10e0eb575da08bb1bcd80835a54e6","functions/src/whatsapp/visualCrmLeadAdapter.ts":"c05a3b57bbaba569d9c557897421581bf5688f0a","functions/src/whatsapp/visualCrmRelease.ts":"442537eab00cd3dcd91732807b959c527b3e5cd8","functions/src/whatsapp/visualCrmRuntime.ts":"d5503f8520083f35fd9d8ae4ca8c6d18e2a0ed62","functions/src/whatsapp/visualRuntimeControl.ts":"075277bf3b154282d054e277151d1477d2af8f3e","functions/src/whatsapp/webhook.ts":"26e29c072e9a7f2adcaa6f416a164d3a1c3906b6","functions/test/visualCrmAdapter.emulator.mjs":"b3dab88144e3d91b06e185965e2ab630c5aeebc1","functions/test/visualCrmGraphMock.mjs":"b3260b6559f0b5d7bdd2132d621858ec63f78a55","functions/test/visualCrmRuntime.emulator.mjs":"6b20d49e4b7a16a5035a8aa28e5f6c26b2b8d994","functions/test/visualCrmRuntime.transport.mjs":"8660470276d8f72979db3e7e632dee05a6a87af2","scripts/deploy-functions-serial.mjs":"3b196755f82b94b608fb709854da6251d1510d89","src/modules/whatsapp/AutomationWorkflowDraftManager.svelte":"ca545897bc12c28a8cc984449c11864335bbad31","src/modules/whatsapp/AutomationWorkflowStudio.svelte":"96e8fd11c7af445dcca3d42e84ce3541524d3292","tests/functions-deploy-serial.test.mjs":"fd06f8d632dad015060923b5ca5f602c0e7f5f66","tests/visual-crm-internal-scope.test.mjs":"ba66941ecdede111d444dc4db6d77e598436f9b0","tests/visual-crm-runtime.browser.mjs":"d5e341c3b59cfd694703a34c9a0256e3a0fdf6f7"}},exports=['dispatchQueuedLinearKeywordReply','whatsappWebhook','manageAutomationWorkflowDrafts'];assert.equal(actual.before,'0ef5d197eaac4b7b582831c24f5b1111d164317f');assert.equal(actual.reviewKind,'reviewed_visual_crm_internal');assert.deepEqual(actual.reviewedExports,exports);
 const blobs={...actual.blobs};
 assert.ok(!actual.unchangedBlobs);const e={event:{ref:'refs/heads/main',forced:false,deleted:false,before:actual.before,after:'b'.repeat(40)},head:'b'.repeat(40),files:actual.paths,blobs,manifest:actual};assert.equal(classifyReviewedScope(e),'scoped');
 for(const p of Object.keys(blobs))assert.equal(classifyReviewedScope({...e,blobs:{...blobs,[p]:'0'.repeat(40)}}),'full',p);
 for(const p of ['firestore.rules','firestore.indexes.json','functions/src/whatsapp/marketingMessagesTransport.ts','functions/src/customerLists/manageCustomerLists.ts','functions/src/whatsapp/marketingMessagesOwnerPilot.ts'])assert.equal(classifyReviewedScope({...e,files:[...e.files,p]}),'full',p);
 assert.deepEqual(deploymentBatches(raw,'scoped',actual.reviewKind),exports.map(x=>['functions:'+x]));assert.throws(()=>requireScopedAutomaticMode('push','full'));assert.throws(()=>requireScopedAutomaticMode('pull_request','full'));
});

test('historical own Super Admin phone scope and existing staff profile reverse closure',()=>{
 const root=fileURLToPath(new URL('../functions/src/',import.meta.url)),all=[];const walk=dir=>{for(const e of readdirSync(dir,{withFileTypes:true})){const p=resolve(dir,e.name);if(e.isDirectory())walk(p);else if(e.name.endsWith('.ts'))all.push(p);}};walk(root);
 const map=new Map(all.map(p=>[p,readFileSync(p,'utf8')]));
 const changed=new Set(['administration/manageStaffProfiles.ts','administration/manageOwnSuperAdminPhone.ts'].map(p=>resolve(root,p)));let grew=true;while(grew){grew=false;for(const [p,s] of map){if(changed.has(p)||relative(root,p)==='index.ts')continue;for(const m of s.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.[^'"]+)['"]/g)){const dest=resolve(dirname(p),m[1].replace(/\.js$/,'.ts'));if(changed.has(dest)){changed.add(p);grew=true;break;}}}}
 const registered=[...changed].flatMap(p=>[...(map.get(p)??'').matchAll(/export\s+const\s+(\w+)\s*=\s*on(?:Call|Request|DocumentCreated|DocumentUpdated|DocumentWritten|Schedule)\s*\(/g)].map(m=>m[1])).sort();assert.deepEqual(registered,['manageStaffProfiles']);
 const own={"before":"4b2dd1862dd5ef8d21045ec741a24f023bcd2ac1","reviewKind":"reviewed_own_super_admin_phone","reviewedExports":["manageStaffProfiles"],"paths":["functions/src/administration/manageOwnSuperAdminPhone.ts","functions/src/administration/manageStaffProfiles.ts","functions/test/manageStaffProfiles.auth.emulator.mjs","scripts/deploy-functions-serial.mjs","scripts/functions-deploy-reviewed-scope.json","src/modules/administration/OwnSuperAdminPhone.svelte","src/modules/administration/SuperAdmin.svelte","tests/functions-deploy-serial.test.mjs","tests/super-admin-control-centre.browser.mjs"],"blobs":{"functions/src/administration/manageOwnSuperAdminPhone.ts":"09f5042f89159be8d19db473b0a1e605fc5df005","functions/src/administration/manageStaffProfiles.ts":"3d0916e35cf07389bd8ee6a3bc483ebbfe38b0da","functions/test/manageStaffProfiles.auth.emulator.mjs":"85920e64545e1eef6afcb414e932b5aa615c6fdb","scripts/deploy-functions-serial.mjs":"0be46fda22ec36fc3acc188e5059e30e8b135379","src/modules/administration/OwnSuperAdminPhone.svelte":"cc1b0c300d77f7d7d1cadbd0c48f26ae2203be95","src/modules/administration/SuperAdmin.svelte":"02716ade5d915a0a682adc64109a66501274a176","tests/functions-deploy-serial.test.mjs":"2b31a5ff5e54d8b6de82be152f20ff06a617ee7c","tests/super-admin-control-centre.browser.mjs":"9753c95edbf7c5c09fec18cf3169bacb866568e9"}};assert.equal(own.reviewKind,'reviewed_own_super_admin_phone');assert.equal(own.before,'4b2dd1862dd5ef8d21045ec741a24f023bcd2ac1');assert.deepEqual(own.reviewedExports,['manageStaffProfiles']);
 const blobs={...own.blobs};
 const e={...evidence,event:{...evidence.event,before:own.before},files:own.paths,blobs,manifest:own};
 for(const p of Object.keys(blobs))assert.equal(classifyReviewedScope({...e,blobs:{...blobs,[p]:'0'.repeat(40)}}),'full',p);
 assert.equal(classifyReviewedScope(e),'scoped');
 assert.equal(classifyReviewedScope({...e,files:[...e.files,'firestore.rules']}),'full');
 assert.deepEqual(deploymentBatches(raw,'scoped',own.reviewKind),[['functions:manageStaffProfiles']]);
});

test('owner MM verification recovery only updates Broadcast Centre; exact release source closure',()=>{
 const root=fileURLToPath(new URL('../functions/src/',import.meta.url)),all=[];const walk=dir=>{for(const e of readdirSync(dir,{withFileTypes:true})){const p=resolve(dir,e.name);if(e.isDirectory())walk(p);else if(e.name.endsWith('.ts'))all.push(p);}};walk(root);
 const map=new Map(all.map(p=>[p,readFileSync(p,'utf8')]));
 const changed=new Set(['whatsapp/exhibitionBroadcastCallable.ts','whatsapp/marketingMessagesOwnerPilotResume.ts'].map(p=>resolve(root,p)));let grew=true;while(grew){grew=false;for(const [p,s] of map){if(changed.has(p)||relative(root,p)==='index.ts')continue;for(const m of s.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.[^'"]+)['"]/g)){const dest=resolve(dirname(p),m[1].replace(/\.js$/,'.ts'));if(changed.has(dest)){changed.add(p);grew=true;break;}}}}
 const registered=[...changed].flatMap(p=>[...(map.get(p)??'').matchAll(/export\s+const\s+(\w+)\s*=\s*on(?:Call|Request|DocumentCreated|DocumentUpdated|DocumentWritten|Schedule)\s*\(/g)].map(m=>m[1])).sort();assert.deepEqual(registered,['manageWhatsAppBroadcastCentre']);
 const own=JSON.parse(readFileSync(new URL('../scripts/functions-deploy-reviewed-scope.json',import.meta.url),'utf8'));
 assert.equal(own.reviewKind,'reviewed_owner_mm_resume');assert.equal(own.before,'606d48d2e5c8a5b6e4981ed59804627c1aad1d8c');assert.deepEqual(own.reviewedExports,['manageWhatsAppBroadcastCentre']);
 const blobs={};for(const p of Object.keys(own.blobs)){const bytes=readFileSync(new URL('../'+p,import.meta.url));blobs[p]=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');assert.equal(blobs[p],own.blobs[p],p);}
 const e={...evidence,event:{...evidence.event,before:own.before},files:own.paths,blobs,manifest:own};
 for(const p of Object.keys(blobs))assert.equal(classifyReviewedScope({...e,blobs:{...blobs,[p]:'0'.repeat(40)}}),'full',p);
 assert.equal(classifyReviewedScope(e),'scoped');
 for(const p of ['firestore.rules','firestore.indexes.json','functions/src/whatsapp/ownerSignedChallenge.ts','functions/src/whatsapp/webhook.ts'])assert.equal(classifyReviewedScope({...e,files:[...e.files,p]}),'full');
 assert.deepEqual(deploymentBatches(raw,'scoped',own.reviewKind),[['functions:manageWhatsAppBroadcastCentre']]);
});
