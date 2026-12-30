import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {classifyReviewedScope,deploymentBatches,deploySerial,verifyFunctionOutput} from '../scripts/deploy-functions-serial.mjs';
const workflow=readFileSync(new URL('../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
const raw=workflow.match(/node scripts\/deploy-functions-serial[.]mjs deploy (functions:[^\n]+)/)?.[1].trim();
const manifest={reviewKind:'reviewed_crm_telecalling_stage3',reviewedExports:["readCrmCallingQueuePage","manageMyCrmAlerts","manageCrmReorderFollowUps","manageOnlineOrders","syncCustomerOrderDispatchStatus","correctCrmLeadRecords","manageWhatsAppCrmLeadWorkflow","captureWhatsAppCrmLead","manageWhatsAppSalesDesk","getWhatsAppCrmLeadContext","scheduleCrmReorderFromDelivery","syncCrmReorderLeadAssignment","flagCrmOverdueFollowUps","reassignStaleCrmLeads","manageCrmAutomation"],before:'0f1c515862b48258d3690b578d34b7224d250eb2',paths:['functions/src/whatsapp/one.ts','scripts/ci.mjs','scripts/functions-deploy-reviewed-scope.json'],blobs:{'functions/src/whatsapp/one.ts':'c'.repeat(40),'scripts/ci.mjs':'d'.repeat(40)}};
const evidence={event:{ref:'refs/heads/main',forced:false,deleted:false,before:manifest.before,after:'b'.repeat(40)},head:'b'.repeat(40),files:manifest.paths,blobs:manifest.blobs,manifest};
const scoped=["functions:readCrmCallingQueuePage","functions:manageMyCrmAlerts","functions:manageCrmReorderFollowUps","functions:manageOnlineOrders","functions:syncCustomerOrderDispatchStatus","functions:correctCrmLeadRecords","functions:manageWhatsAppCrmLeadWorkflow","functions:captureWhatsAppCrmLead","functions:manageWhatsAppSalesDesk","functions:getWhatsAppCrmLeadContext","functions:scheduleCrmReorderFromDelivery","functions:syncCrmReorderLeadAssignment","functions:flagCrmOverdueFollowUps","functions:reassignStaleCrmLeads","functions:manageCrmAutomation"];
const stage3Added=["functions:readCrmCallingQueuePage","functions:manageMyCrmAlerts","functions:manageCrmReorderFollowUps","functions:scheduleCrmReorderFromDelivery","functions:syncCrmReorderLeadAssignment","functions:flagCrmOverdueFollowUps","functions:reassignStaleCrmLeads","functions:manageCrmAutomation"];
const output=(targets)=>targets.filter(t=>t!=='storage').map(t=>'functions['+t.slice(10)+'(asia-south1)] Successful update operation.').join('\n');
const mock=args=>({status:0,output:output(args[2].split(','))});
test('full fallback retains complete allowlist once each, bounded batches, storage last and trigger first separately',()=>{
 const b=deploymentBatches(raw,'full');assert.deepEqual(b.flat(),raw.split(','));assert.equal(new Set(b.flat()).size,b.flat().length);
 assert.equal(b.flat().length,162);const prior=b.flat().filter(x=>!stage3Added.includes(x));assert.equal(prior.length,154);assert.deepEqual(b.flat().slice(-9,-1),stage3Added);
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

test('exact OFF Marketing Messages manifest validates every file and deploys only reviewed runtime closure',()=>{
 const actual=JSON.parse(readFileSync(new URL('../scripts/functions-deploy-reviewed-scope.json',import.meta.url),'utf8'));
 const exports=['whatsappWebhook','manageCustomerLists','manageWhatsAppBroadcastCentre'];assert.equal(actual.before,'33eadce766a6b6021bc406a49e342ff8b20cf8ed');assert.equal(actual.reviewKind,'reviewed_marketing_messages_off_capability');assert.deepEqual(actual.reviewedExports,exports);
 const blobs={};for(const p of Object.keys(actual.blobs)){const bytes=readFileSync(new URL('../'+p,import.meta.url));blobs[p]=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');assert.equal(blobs[p],actual.blobs[p],p);}
 const e={event:{ref:'refs/heads/main',forced:false,deleted:false,before:actual.before,after:'b'.repeat(40)},head:'b'.repeat(40),files:actual.paths,blobs,manifest:actual};assert.equal(classifyReviewedScope(e),'scoped');
 for(const p of Object.keys(blobs))assert.equal(classifyReviewedScope({...e,blobs:{...blobs,[p]:'0'.repeat(40)}}),'full',p);
 for(const p of ['firestore.indexes.json','firestore.rules','functions/src/crm/crmTelecallingWorkers.ts','functions/src/whatsapp/salesDeskCallable.ts','functions/src/customerLists/manageCustomerLists.ts'])assert.equal(classifyReviewedScope({...e,files:[...e.files,p]}),'full',p);
 assert.deepEqual(deploymentBatches(raw,'scoped',actual.reviewKind).flat(),exports.map(v=>'functions:'+v));
 const calls=[];assert.deepEqual(deploySerial(raw,'scoped',args=>{calls.push(args);return mock(args);},()=>{},actual.reviewKind),exports.map(v=>['functions:'+v]));assert.equal(calls.length,exports.length);
 assert.throws(()=>deploymentBatches(raw,'scoped','unreviewed'));
});


test('historical reviewed cleanup and WhatsApp intake scopes remain exact and ordered',()=>{
 const kinds=[['reviewed_crm_legacy_cleanup','9c1ed8acfdf26efc8b5a6b99bcd695e0a5436630',['correctCrmLeadRecords']],['reviewed_whatsapp_only_intake','0ad8478bb5320970e74f1aa1e67c64c74c6fd9b7',['materializeTelecallerPosFollowUp','storeCashCheckout','replaceStoreInvoiceWithExhibition','correctCrmLeadRecords','manageWhatsAppSalesDesk']]];
 for(const [kind,before,exports] of kinds){const m={...manifest,reviewKind:kind,before,reviewedExports:exports};const e={...evidence,event:{...evidence.event,before},manifest:m};assert.equal(classifyReviewedScope(e),'scoped');assert.equal(classifyReviewedScope({...e,manifest:{...m,reviewedExports:[...exports,'manageWhatsAppBroadcastCentre']}}),'full');assert.deepEqual(deploymentBatches(raw,'scoped',kind).flat(),exports.map(v=>'functions:'+v));}
});
