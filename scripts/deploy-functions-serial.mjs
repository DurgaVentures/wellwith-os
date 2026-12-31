import {execFileSync,spawnSync} from 'node:child_process';
import {readFileSync,appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const PROJECT='wellwithosnew',REGION='asia-south1',MAX_BATCH=5;
const REVIEWED_BEFORE='0f1c515862b48258d3690b578d34b7224d250eb2';
const MANIFEST_PATH='scripts/functions-deploy-reviewed-scope.json';
const TRIGGER='functions:materializeTelecallerPosFollowUp';
const SCOPED_TARGETS=["functions:readCrmCallingQueuePage","functions:manageMyCrmAlerts","functions:manageCrmReorderFollowUps","functions:manageOnlineOrders","functions:syncCustomerOrderDispatchStatus","functions:correctCrmLeadRecords","functions:manageWhatsAppCrmLeadWorkflow","functions:captureWhatsAppCrmLead","functions:manageWhatsAppSalesDesk","functions:getWhatsAppCrmLeadContext","functions:scheduleCrmReorderFromDelivery","functions:syncCrmReorderLeadAssignment","functions:flagCrmOverdueFollowUps","functions:reassignStaleCrmLeads","functions:manageCrmAutomation"];
const REVIEWED_SCOPE_KIND='reviewed_crm_telecalling_stage3';
const CLEANUP_KIND='reviewed_crm_legacy_cleanup',CLEANUP_BEFORE='9c1ed8acfdf26efc8b5a6b99bcd695e0a5436630',CLEANUP_TARGETS=['functions:correctCrmLeadRecords'];
const INTAKE_KIND='reviewed_whatsapp_only_intake',INTAKE_BEFORE='0ad8478bb5320970e74f1aa1e67c64c74c6fd9b7',INTAKE_TARGETS=[TRIGGER,'functions:storeCashCheckout','functions:replaceStoreInvoiceWithExhibition','functions:correctCrmLeadRecords','functions:manageWhatsAppSalesDesk'];
const MM_KIND='reviewed_marketing_messages_off_capability',MM_BEFORE='33eadce766a6b6021bc406a49e342ff8b20cf8ed',MM_TARGETS=['functions:whatsappWebhook','functions:manageCustomerLists','functions:manageWhatsAppBroadcastCentre'];
const PHASE1_KIND='reviewed_automation_workflow_phase1',PHASE1_BEFORE='8479ca8d3ede6502c096f68c9e82580880006500',PHASE1_TARGETS=['functions:manageAutomationWorkflowDrafts'];
const PHASE11_KIND='reviewed_automation_workflow_phase11',PHASE11_BEFORE='12b2767d7e42e80469de22278d5f1fee6ff78e5d';
const PHASE12_KIND='reviewed_automation_workflow_draft_management',PHASE12_BEFORE='f9d78cdde315a739daf464c61a982b97e2087957';
const ARCHIVE_KIND='reviewed_automation_workflow_archive',ARCHIVE_BEFORE='735aa04f5d97b6202991f1456f43b38657a22abe';
const PUBLICATION_KIND='reviewed_automation_workflow_publication',PUBLICATION_BEFORE='db7f1379be9e98b25b7673d397efeeac0f9b6ea4';
const VISUAL_SIGNED_KIND='reviewed_visual_signed_planner_off',VISUAL_SIGNED_BEFORE='d46f131fd3860bc85931d603872f953b463ed885',VISUAL_SIGNED_TARGETS=['functions:whatsappWebhook'];
const VISUAL_DISPATCH_KIND='reviewed_visual_signed_dispatch_off',VISUAL_DISPATCH_BEFORE='9c79475816f0f98853018b2abde5cc7bb4e520c7',VISUAL_DISPATCH_TARGETS=["functions:dispatchQueuedCtwaReply","functions:dispatchQueuedPrivateGraphReply","functions:manageWhatsAppPrivateGraphPilot","functions:dispatchQueuedLinearKeywordReply","functions:whatsappWebhook"];
const VISUAL_MP4_KIND='reviewed_visual_mp4_runtime_off',VISUAL_MP4_BEFORE='a0b7ef6c126f47eb227308d638a4585bac95e10e',VISUAL_MP4_TARGETS=['functions:dispatchQueuedCtwaReply','functions:dispatchQueuedPrivateGraphReply','functions:manageWhatsAppPrivateGraphPilot','functions:dispatchQueuedLinearKeywordReply','functions:whatsappWebhook','functions:manageAutomationWorkflowDrafts'];
const VISUAL_CONTROL_KIND='reviewed_visual_runtime_readiness_off',VISUAL_CONTROL_BEFORE='6b2097814a8e8b83be6c987a9c0b8432b61cf2f7',VISUAL_CONTROL_TARGETS=["functions:dispatchQueuedLinearKeywordReply","functions:whatsappWebhook","functions:manageAutomationWorkflowDrafts"];
const REPORT_KIND='reviewed_crm_stage4_reporting',REPORT_BEFORE='473110349646f08a8cfd09c7ef8185fad2bd5ce8',REPORT_TARGETS=["functions:projectCrmCallerActivity","functions:projectCrmCallerSale","functions:readCrmReporting","functions:setCrmLeadDisposition"];
const META_CATALOGUE_KIND='reviewed_meta_ads_catalogue_read_only',META_CATALOGUE_BEFORE='567404301053f3c91be4c193866fb1dc764278e0',META_CATALOGUE_TARGETS=['functions:readMetaAdsInsights'];
const CRM_STATUS_KIND='reviewed_crm_verified_status_display',CRM_STATUS_BEFORE='a549c58b2a73f83eb325f113b1c7da961e92e31b',CRM_STATUS_TARGETS=['functions:readCrmReporting','functions:setCrmLeadDisposition','functions:getWhatsAppCrmLeadContext'];
const VISUAL_CRM_KIND='reviewed_visual_crm_internal',VISUAL_CRM_BEFORE='0ef5d197eaac4b7b582831c24f5b1111d164317f',VISUAL_CRM_TARGETS=['functions:dispatchQueuedLinearKeywordReply','functions:whatsappWebhook','functions:manageAutomationWorkflowDrafts'];
const MM_RESUME_KIND='reviewed_owner_mm_resume',MM_RESUME_BEFORE='606d48d2e5c8a5b6e4981ed59804627c1aad1d8c',MM_RESUME_TARGETS=['functions:manageWhatsAppBroadcastCentre'];
const VISUAL_ADDRESS_KIND='reviewed_visual_owner_address_form',VISUAL_ADDRESS_BEFORE='d446416a8be539c668704ee435a4cb37521d44d7',VISUAL_ADDRESS_TARGETS=['functions:dispatchQueuedLinearKeywordReply','functions:whatsappWebhook','functions:manageAutomationWorkflowDrafts'];
const VISUAL_OWNER_KIND='reviewed_visual_owner_pilot',VISUAL_OWNER_BEFORE='cd4e7696f3326756e23d9cbf4537b54d0fa43599',VISUAL_OWNER_TARGETS=['functions:captureWhatsAppCrmLead','functions:dispatchQueuedLinearKeywordReply','functions:whatsappWebhook','functions:manageAutomationWorkflowDrafts'];
const OWN_PHONE_KIND='reviewed_own_super_admin_phone',OWN_PHONE_BEFORE='4b2dd1862dd5ef8d21045ec741a24f023bcd2ac1',OWN_PHONE_TARGETS=['functions:manageStaffProfiles'];
const OWNER_MM_KIND='reviewed_owner_mm_pilot',OWNER_MM_BEFORE='23e9ef8d5b42c00b956eb1d5399589cb6670a43f',OWNER_MM_TARGETS=['functions:whatsappWebhook','functions:manageWhatsAppBroadcastCentre'];
const CRM_STATUS_REPAIR_KIND='reviewed_crm_verified_status_deploy_repair',CRM_STATUS_REPAIR_BEFORE='d91734e2e02589a127ca1421515da7e91e67a67c',CRM_STATUS_REPAIR_TARGETS=['functions:readCrmReporting','functions:setCrmLeadDisposition'];
const CRM_STATUS_REPAIR_PATHS=['.github/workflows/deploy-role-claim-functions.yml','scripts/deploy-functions-serial.mjs',MANIFEST_PATH,'tests/functions-deploy-serial.test.mjs'];
const CRM_STATUS_REPAIR_PINS={
 'functions/src/crm/crmReportingCallable.ts':'a895d5fbedb969bbb2cdbf5d0bc253011f615e50',
 'functions/src/crm/crmStatusEvidence.ts':'3d7ef2093654cf8f2e270e61057ca887d02a5705',
 'functions/src/whatsapp/crmLeadContextCallable.ts':'fb0f2ed340b3b41349bd706afbf51bc71155b61d'
};
const CRM_READY_KIND='reviewed_crm_automation_feature_readiness',CRM_READY_BEFORE='a9500f613c3e6101ebab204c0261cc9f24f27798',CRM_READY_TARGETS=['functions:manageCrmAutomation'];
const CRM_READY_PATHS=["functions/src/crm/manageCrmAutomation.ts","functions/test/crmAutomationStage3.transport.mjs","scripts/deploy-functions-serial.mjs","scripts/functions-deploy-reviewed-scope.json","src/modules/crm/components/CrmAutomationPanel.svelte","tests/crm-verified-report.browser.mjs","tests/functions-deploy-serial.test.mjs"],CRM_READY_PINS={"functions/src/crm/crmTelecallingWorkers.ts":"b907475757847940e2ff4a0be1f10a78f0885ee3","functions/src/crm/crmReorderFollowUps.ts":"3aa12b4aaeae59010929ffe0055992ab4c67eb42","functions/src/crm/crmAutomationConfig.ts":"7c9f7c965fdaa6d7fc62047b7ec19c5c5ba0c412","functions/src/whatsapp/attendanceRouting.ts":"a3d19c9ccef9a41a01d91e01ef6bdd957c32246a","functions/src/whatsapp/visualCrmLeadAdapter.ts":"c05a3b57bbaba569d9c557897421581bf5688f0a","functions/src/whatsapp/crmLeadWorkflow.ts":"0ef2d45b4fa7a1c2c1d9ee9fc66cbb9854445ab4",".github/workflows/deploy-role-claim-functions.yml":"a05f0b7065f007afa2432c7071908f39a36cfa65","firestore.rules":"59a50f9eaf6adc13f69fa49ee46931607828e5a3","firestore.indexes.json":"272b66d3ae6fbb63cce506107e91a63e288a9333"};
const REORDER_KIND='reviewed_product_reorder_cadence',REORDER_BEFORE='f4d64fd12d8ed295adf4aac12e029fe8504f51d1',REORDER_TARGETS=["functions:saveProductMaster","functions:manageCrmReorderFollowUps","functions:scheduleCrmReorderFromDelivery","functions:syncCrmReorderLeadAssignment","functions:manageCrmAutomation"],REORDER_PATHS=[".github/workflows/product-reorder-cadence-validation.yml","functions/src/crm/crmReorderFollowUps.ts","functions/src/crm/manageCrmAutomation.ts","functions/src/products/productReorderPolicy.ts","functions/src/products/saveProductMaster.ts","functions/test/crmAutomationStage3.emulator.mjs","functions/test/crmAutomationStage3.transport.mjs","functions/test/productMaster.transport.mjs","scripts/deploy-functions-serial.mjs","scripts/functions-deploy-reviewed-scope.json","src/modules/crm/components/CrmAutomationPanel.svelte","src/modules/products/ProductMaster.svelte","tests/crm-verified-report.browser.mjs","tests/functions-deploy-serial.test.mjs","tests/product-master.browser.mjs"],REORDER_PINS={"functions/src/crm/crmTelecallingWorkers.ts":"b907475757847940e2ff4a0be1f10a78f0885ee3","functions/src/crm/crmAutomationConfig.ts":"7c9f7c965fdaa6d7fc62047b7ec19c5c5ba0c412","functions/src/whatsapp/attendanceRouting.ts":"a3d19c9ccef9a41a01d91e01ef6bdd957c32246a","functions/src/whatsapp/visualCrmLeadAdapter.ts":"c05a3b57bbaba569d9c557897421581bf5688f0a","functions/src/whatsapp/crmLeadWorkflow.ts":"0ef2d45b4fa7a1c2c1d9ee9fc66cbb9854445ab4","functions/src/whatsapp/visualSignedWorkflowRuntime.ts":"af026825588026406de93d794058085381904eae","functions/src/whatsapp/visualAddressRelease.ts":"43aea527ba7a385dfa33237bb09bd74df14a2afe",".github/workflows/deploy-role-claim-functions.yml":"aa1217ada44fad568906e7d3cdb87342aaf7fb76","firestore.rules":"59a50f9eaf6adc13f69fa49ee46931607828e5a3","firestore.indexes.json":"272b66d3ae6fbb63cce506107e91a63e288a9333","functions/src/index.ts":"f7e84e19a6658492e75addc45b9fb7d257cf2337"};
const MP4_UPLOAD_KIND='reviewed_private_mp4_upload',MP4_UPLOAD_BEFORE='2289620d5eb5a1feacf539bb1f7c30f6fb58312b',MP4_UPLOAD_TARGETS=['functions:manageWhatsAppMedia'],MP4_UPLOAD_PATHS=[".github/workflows/mp4-media-upload-validation.yml","functions/src/whatsapp/media.ts","functions/src/whatsapp/whatsappImageUpload.ts","functions/test/whatsappVideoUpload.transport.mjs","scripts/deploy-functions-serial.mjs","scripts/functions-deploy-reviewed-scope.json","src/modules/whatsapp/WhatsAppMediaLibrary.svelte","tests/functions-deploy-serial.test.mjs","tests/whatsapp-mp4-upload-scope.test.mjs","tests/whatsapp-reviewed-templates.browser.mjs"],MP4_UPLOAD_PINS={"src/modules/whatsapp/whatsappImageFile.ts":"3bfd7cd97e5a255b2dae6b542178f14b4409aa9b","functions/src/index.ts":"f7e84e19a6658492e75addc45b9fb7d257cf2337","functions/src/whatsapp/whatsappServiceTransport.ts":"e7ae110dd468dbb3d79e2ef9bef7d6d886f3d67a","firestore.indexes.json":"272b66d3ae6fbb63cce506107e91a63e288a9333","functions/src/whatsapp/visualWorkflowVideoAsset.ts":"ac1e7a95b821e1dc720cdf65efa05b7857f00475","functions/test/whatsappImageUpload.emulator.mjs":"bb0ebff8cfa7ad9ebecd32c169690e76d8e80dbb","functions/src/whatsapp/inbox.ts":"4a079a0a0cd6682e8dbbe59abac682560e0ce6a2","firestore.rules":"59a50f9eaf6adc13f69fa49ee46931607828e5a3","functions/src/whatsapp/exhibitionBroadcastImage.ts":"0d2c813fed4c15b78f756f5e2b608d48c136d67a",".github/workflows/deploy-role-claim-functions.yml":"aa1217ada44fad568906e7d3cdb87342aaf7fb76","storage.rules":"2f32edd1baeaf88c918b6e0a4bb85ef1f322be54"};
const CHECKOUT_AUTHORING_KIND='reviewed_visual_checkout_authoring_preview',CHECKOUT_AUTHORING_BEFORE='162163a1a699d63e56c7aec8f2c95901e11e422e',CHECKOUT_AUTHORING_TARGETS=["functions:dispatchQueuedLinearKeywordReply","functions:whatsappWebhook","functions:manageAutomationWorkflowDrafts"],CHECKOUT_AUTHORING_PATHS=[".github/workflows/deploy-role-claim-functions.yml",".github/workflows/visual-checkout-authoring-validation.yml","functions/src/whatsapp/automationAuthoringSimulation.ts","functions/src/whatsapp/automationCheckoutModel.ts","functions/src/whatsapp/automationWorkflowDrafts.ts","functions/src/whatsapp/automationWorkflowModel.ts","functions/src/whatsapp/visualCheckoutProductPrice.ts","functions/test/visualCheckoutAuthoring.test.mjs","functions/test/visualCheckoutCatalogue.emulator.mjs","functions/test/visualCheckoutCatalogue.transport.mjs","functions/test/visualCheckoutProductPrice.test.mjs","functions/test/visualServiceReplyProvider.test.mjs","scripts/deploy-functions-serial.mjs","scripts/functions-deploy-reviewed-scope.json","src/modules/whatsapp/AutomationCheckoutEditor.svelte","src/modules/whatsapp/AutomationFlowNode.svelte","src/modules/whatsapp/AutomationInteractiveMessageEditor.svelte","src/modules/whatsapp/AutomationNodeInspector.svelte","src/modules/whatsapp/AutomationProductPicker.svelte","src/modules/whatsapp/AutomationSimulationPanel.svelte","tests/functions-deploy-serial.test.mjs","tests/visual-checkout-authoring-scope.test.mjs","tests/visual-checkout-authoring.browser.mjs"],CHECKOUT_AUTHORING_PINS={"functions/src/index.ts":"f7e84e19a6658492e75addc45b9fb7d257cf2337","firestore.rules":"59a50f9eaf6adc13f69fa49ee46931607828e5a3","firestore.indexes.json":"272b66d3ae6fbb63cce506107e91a63e288a9333","storage.rules":"2f32edd1baeaf88c918b6e0a4bb85ef1f322be54","functions/src/whatsapp/visualSignedWorkflowRuntime.ts":"af026825588026406de93d794058085381904eae","functions/src/whatsapp/visualRuntimeRelease.ts":"0717b2ff9d73fca51b0091e696521f99a5d34a41","functions/src/whatsapp/visualRuntimeControl.ts":"f858062474dbb1bc8ad34fa9aa65f1267226fe5f","functions/src/whatsapp/visualOwnerPilotRelease.ts":"58105597dfc264b2af6351b126ff605c556a5050","functions/src/whatsapp/visualAddressRelease.ts":"43aea527ba7a385dfa33237bb09bd74df14a2afe","functions/src/whatsapp/linearKeywordReplyWorker.ts":"6477798aac049865ce7ab93dbf4aec1e22290dbb","functions/src/whatsapp/automationWorkflowPublication.ts":"b4a827f034386c2b9408407e6c5e79a68354ec71","functions/src/whatsapp/paymentLinkProvider.ts":"6b8ce4f9acdbf5f166a0b31780e5c4439445d463","functions/src/whatsapp/paymentLinkQuote.ts":"107c0f2c685642489f24dfcf4b4dd5eaed5e51a5","functions/src/customerStore/razorpay.ts":"fa5faafabecf8df4d4638b29b1d6877a34ff1d65","functions/src/whatsapp/crmLeadWorkflow.ts":"0ef2d45b4fa7a1c2c1d9ee9fc66cbb9854445ab4","functions/src/whatsapp/ownerSignedChallenge.ts":"2a87d29956ebf5be989635540331a11b1553a46e"};
const CAPTURE_KIND='reviewed_visual_checkout_capture_dormant',CAPTURE_BEFORE='5269eac44245d7da56273c1bdbc46a9d2b63ea23',CAPTURE_TARGETS=["functions:razorpayCustomerWebhook","functions:createCustomerCheckoutOrder","functions:verifyCustomerCheckoutPayment"],CAPTURE_PATHS=[".github/workflows/visual-checkout-capture-validation.yml","docs/visual-checkout-capture-dormant.md","functions/src/customerStore/razorpay.ts","functions/src/whatsapp/visualCheckoutAdoptionReceipt.ts","functions/src/whatsapp/visualCheckoutCaptureRoute.ts","functions/src/whatsapp/visualCheckoutIdentity.ts","functions/src/whatsapp/visualCheckoutIntent.ts","functions/src/whatsapp/visualCheckoutProvider.ts","functions/src/whatsapp/visualCheckoutQuote.ts","functions/src/whatsapp/visualCheckoutSignedProof.ts","functions/src/whatsapp/visualFullCodConfirmation.ts","functions/src/whatsapp/visualFullCodModel.ts","functions/test/visualCheckoutCapture.transport.mjs","functions/test/visualCheckoutIntent.emulator.mjs","scripts/deploy-functions-serial.mjs","scripts/functions-deploy-reviewed-scope.json","tests/functions-deploy-serial.test.mjs","tests/visual-checkout-capture-scope.test.mjs"],CAPTURE_PINS={"functions/src/index.ts":"f7e84e19a6658492e75addc45b9fb7d257cf2337","firestore.rules":"59a50f9eaf6adc13f69fa49ee46931607828e5a3","firestore.indexes.json":"272b66d3ae6fbb63cce506107e91a63e288a9333","storage.rules":"2f32edd1baeaf88c918b6e0a4bb85ef1f322be54","functions/src/whatsapp/paymentLinkProvider.ts":"6b8ce4f9acdbf5f166a0b31780e5c4439445d463","functions/src/whatsapp/paymentLinkQuote.ts":"107c0f2c685642489f24dfcf4b4dd5eaed5e51a5","functions/src/whatsapp/paymentLinkRuntime.ts":"04a04b75655d90bdabbd086a7189c9f08e61c593","functions/src/whatsapp/paymentLinkRuntimeConfig.ts":"ff285bfa90615d12cd7c8a1560fc72ba5aea1663","functions/src/whatsapp/paymentLinkCampaignOffer.ts":"cae7d25fa68ef70a88b00f9aad578a64865ba970","functions/src/whatsapp/paymentLinkOwnerLiveVerification.ts":"9725f847004e5caa0d96ec6921c1b59c744a768e","functions/src/whatsapp/linearKeywordReplyWorker.ts":"6477798aac049865ce7ab93dbf4aec1e22290dbb","functions/src/whatsapp/visualSignedWorkflowRuntime.ts":"af026825588026406de93d794058085381904eae","functions/src/whatsapp/visualRuntimeRelease.ts":"0717b2ff9d73fca51b0091e696521f99a5d34a41","functions/src/whatsapp/visualRuntimeControl.ts":"f858062474dbb1bc8ad34fa9aa65f1267226fe5f","functions/src/whatsapp/visualOwnerPilotRelease.ts":"58105597dfc264b2af6351b126ff605c556a5050","functions/src/whatsapp/visualAddressRelease.ts":"43aea527ba7a385dfa33237bb09bd74df14a2afe","functions/src/whatsapp/automationWorkflowPublication.ts":"b4a827f034386c2b9408407e6c5e79a68354ec71","functions/src/whatsapp/ownerSignedChallenge.ts":"2a87d29956ebf5be989635540331a11b1553a46e","functions/src/whatsapp/crmLeadWorkflow.ts":"0ef2d45b4fa7a1c2c1d9ee9fc66cbb9854445ab4","functions/src/customerStore/acceptOnlineOrder.ts":"c83c6b4158de5c2395dc9c8aa80786c194e49285","functions/src/customerStore/onlineOrders.ts":"b4fea52b68ea84aa89077dbf0dbeb402e81b3cda","functions/src/customers/recordCustomerReceipt.ts":"0ae655d2a80a910e2d0530f684d54dc5b8e0d45f",".github/workflows/deploy-role-claim-functions.yml":"d4c5752da1c5ed888947fda8d47f7d347b96744c"};
function scopeDefinition(kind){return kind===CAPTURE_KIND?{before:CAPTURE_BEFORE,targets:CAPTURE_TARGETS,paths:CAPTURE_PATHS,pins:CAPTURE_PINS}:kind===CHECKOUT_AUTHORING_KIND?{before:CHECKOUT_AUTHORING_BEFORE,targets:CHECKOUT_AUTHORING_TARGETS,paths:CHECKOUT_AUTHORING_PATHS,pins:CHECKOUT_AUTHORING_PINS}:kind===MP4_UPLOAD_KIND?{before:MP4_UPLOAD_BEFORE,targets:MP4_UPLOAD_TARGETS,paths:MP4_UPLOAD_PATHS,pins:MP4_UPLOAD_PINS}:kind===REORDER_KIND?{before:REORDER_BEFORE,targets:REORDER_TARGETS,paths:REORDER_PATHS,pins:REORDER_PINS}:kind===VISUAL_ADDRESS_KIND?{before:VISUAL_ADDRESS_BEFORE,targets:VISUAL_ADDRESS_TARGETS}:kind===CRM_READY_KIND?{before:CRM_READY_BEFORE,targets:CRM_READY_TARGETS,paths:CRM_READY_PATHS,pins:CRM_READY_PINS}:kind===VISUAL_OWNER_KIND?{before:VISUAL_OWNER_BEFORE,targets:VISUAL_OWNER_TARGETS}:kind===MM_RESUME_KIND?{before:MM_RESUME_BEFORE,targets:MM_RESUME_TARGETS}:kind===OWN_PHONE_KIND?{before:OWN_PHONE_BEFORE,targets:OWN_PHONE_TARGETS}:kind===VISUAL_CRM_KIND?{before:VISUAL_CRM_BEFORE,targets:VISUAL_CRM_TARGETS}:kind===OWNER_MM_KIND?{before:OWNER_MM_BEFORE,targets:OWNER_MM_TARGETS}:kind===CRM_STATUS_REPAIR_KIND?{before:CRM_STATUS_REPAIR_BEFORE,targets:CRM_STATUS_REPAIR_TARGETS,pins:CRM_STATUS_REPAIR_PINS,paths:CRM_STATUS_REPAIR_PATHS}:kind===CRM_STATUS_KIND?{before:CRM_STATUS_BEFORE,targets:CRM_STATUS_TARGETS}:kind===META_CATALOGUE_KIND?{before:META_CATALOGUE_BEFORE,targets:META_CATALOGUE_TARGETS}:kind===VISUAL_MP4_KIND?{before:VISUAL_MP4_BEFORE,targets:VISUAL_MP4_TARGETS}:kind===REPORT_KIND?{before:REPORT_BEFORE,targets:REPORT_TARGETS}:kind===VISUAL_CONTROL_KIND?{before:VISUAL_CONTROL_BEFORE,targets:VISUAL_CONTROL_TARGETS}:kind===VISUAL_DISPATCH_KIND?{before:VISUAL_DISPATCH_BEFORE,targets:VISUAL_DISPATCH_TARGETS}:kind===VISUAL_SIGNED_KIND?{before:VISUAL_SIGNED_BEFORE,targets:VISUAL_SIGNED_TARGETS}:kind===PUBLICATION_KIND?{before:PUBLICATION_BEFORE,targets:PHASE1_TARGETS}:kind===ARCHIVE_KIND?{before:ARCHIVE_BEFORE,targets:PHASE1_TARGETS}:kind===PHASE12_KIND?{before:PHASE12_BEFORE,targets:PHASE1_TARGETS}:kind===PHASE11_KIND?{before:PHASE11_BEFORE,targets:PHASE1_TARGETS}:kind===PHASE1_KIND?{before:PHASE1_BEFORE,targets:PHASE1_TARGETS}:kind===REVIEWED_SCOPE_KIND?{before:REVIEWED_BEFORE,targets:SCOPED_TARGETS}:kind===CLEANUP_KIND?{before:CLEANUP_BEFORE,targets:CLEANUP_TARGETS}:kind===INTAKE_KIND?{before:INTAKE_BEFORE,targets:INTAKE_TARGETS}:kind===MM_KIND?{before:MM_BEFORE,targets:MM_TARGETS}:null;}
const sha=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const exact=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&new Set(a).size===a.length&&a.slice().sort().every((v,i)=>v===b.slice().sort()[i]);
const reviewed=()=>JSON.parse(readFileSync(new URL('./functions-deploy-reviewed-scope.json',import.meta.url),'utf8'));

/** One reviewed exception tied to exact previous main and exact changed blobs.
 * The classifier's historic 'full' result is a diagnostic/rehearsal only.
 * Automatic PR and main push plans reject it before production credentials.
 * No caller-provided target list. */
export function classifyReviewedScope({event,head,files,blobs,manifest}){
 const definition=scopeDefinition(manifest?.reviewKind);
 if(!manifest||!definition||manifest.before!==definition.before||!exact(manifest.reviewedExports,definition.targets.map(t=>t.slice('functions:'.length)))||event?.ref!=='refs/heads/main'||event.forced!==false||event.deleted!==false||event.before!==manifest.before||event.after!==head||!sha(head)||!exact(files,manifest.paths))return 'full';
 if(!manifest.blobs||typeof manifest.blobs!=='object'||!exact(Object.keys(manifest.blobs),manifest.paths.filter(p=>p!==MANIFEST_PATH))||!Object.entries(manifest.blobs).every(([p,v])=>manifest.paths.includes(p)&&sha(v)&&blobs[p]===v))return 'full';
 if(definition.pins){
  if(!exact(files,definition.paths)||!manifest.unchangedBlobs||!exact(Object.keys(manifest.unchangedBlobs),Object.keys(definition.pins))||!Object.entries(definition.pins).every(([p,v])=>manifest.unchangedBlobs[p]===v&&blobs[p]===v&&!files.includes(p)))return 'full';
 }else if(manifest.unchangedBlobs!==undefined)return 'full';
 return 'scoped';
}
export function classifyGit(event,head,manifest,cwd=process.cwd()){
 try{
  if(!sha(head)||!sha(event?.before)||event.after!==head)return 'full';
  execFileSync('git',['merge-base','--is-ancestor',event.before,head],{cwd,stdio:'ignore'});
  const files=execFileSync('git',['diff','--name-only','--no-renames','-z',event.before,head,'--'],{cwd,encoding:'utf8',maxBuffer:1024*1024}).split('\0').filter(Boolean);
  const blobs={};for(const p of new Set([...Object.keys(manifest.blobs),...Object.keys(manifest.unchangedBlobs??{})]))blobs[p]=execFileSync('git',['rev-parse',head+':'+p],{cwd,encoding:'utf8'}).trim();
  return classifyReviewedScope({event,head,files,blobs,manifest});
 }catch{return 'full';}
}
export function deploymentBatches(raw,mode,reviewKind=REVIEWED_SCOPE_KIND){
 if(!['full','scoped'].includes(mode)||typeof raw!=='string')throw Error('Invalid reviewed deployment plan');
 const all=raw.split(',');
 if(all.length<2||all.at(-1)!=='storage'||new Set(all).size!==all.length||all.slice(0,-1).some(v=>!/^functions:[A-Za-z][A-Za-z0-9_]*$/.test(v)||v===TRIGGER)||![...SCOPED_TARGETS,...PHASE1_TARGETS,...REPORT_TARGETS].every(v=>all.includes(v)))throw Error('Invalid complete deployment allowlist');
 if(mode==='scoped'){const definition=scopeDefinition(reviewKind);if(!definition||!definition.targets.every(t=>t===TRIGGER||all.includes(t)))throw Error('Unknown reviewed scope');return definition.targets.map(v=>[v]);}
 const batches=[];for(let i=0;i<all.length-1;i+=MAX_BATCH)batches.push(all.slice(i,Math.min(i+MAX_BATCH,all.length-1)));
 batches.push(['storage']);return batches;
}
export function verifyFunctionOutput(targets,output,mode){
 const plain=String(output).replace(/\x1b\[[0-9;]*m/g,'');
 for(const target of targets){
  if(target==='storage')continue;
  const name=target.slice('functions:'.length),marker='functions['+name+'('+REGION+')]';
  const lines=plain.split('\n').filter(line=>line.includes(marker));
  if(!lines.some(line=>line.includes(marker+' Successful update operation.')||line.includes(marker+' Successful create operation.')||mode==='full'&&line.includes(marker+' Skipped (No changes detected)')))throw Error('No exact successful deployment evidence for '+name);
 }
}
export function deploySerial(raw,mode,run,log=console.log,reviewKind=REVIEWED_SCOPE_KIND){
 const batches=deploymentBatches(raw,mode,reviewKind);
 if(mode==='scoped'&&batches.length===0){log('Exact reviewed registered runtime unchanged. No Firebase Functions or Storage deployment performed.');return batches;}
 for(let i=0;i<batches.length;i++){
  const targets=batches[i];log('Deployment '+(i+1)+'/'+batches.length+': '+targets.join(', '));
  const result=run(['deploy','--only',targets.join(','),'--project',PROJECT,'--non-interactive','--force']);
  if(result.status!==0)throw Error('Deployment batch failed; remaining targets not attempted.');
  verifyFunctionOutput(targets,result.output,mode);
 }
 log('All required '+mode+' deployment batches completed successfully.');
 return batches;
}
/** PR evidence uses the actual checked-out merge tree. The synthetic ref is
 * classification-only; deployment requires actual main push and matching SHA. */
export function reviewedEvent(eventName,event,head){
 if(eventName==='push')return event;
 if(eventName==='pull_request'&&event?.pull_request?.base?.ref==='main'&&sha(event.pull_request.base.sha)&&sha(event.pull_request.head?.sha)&&sha(head))return {ref:'refs/heads/main',forced:false,deleted:false,before:event.pull_request.base.sha,after:head};
 return null;
}
export function requireScopedAutomaticMode(eventName,mode){
 if(['push','pull_request'].includes(eventName)&&mode!=='scoped')throw Error('Unreviewed or mismatched deployment scope. Automatic production release blocked; review exact Git diff and source blobs.');
 return mode;
}
function determine(){
 const eventName=process.env.GITHUB_EVENT_NAME;
 if(!['push','pull_request'].includes(eventName))return 'full'; // non-deploying rehearsal
 try{
  const event=JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,'utf8'));
  const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
  if(head!==process.env.GITHUB_SHA)return 'full';
  if(eventName==='pull_request'){if(!sha(event?.pull_request?.head?.sha))return 'full';execFileSync('git',['merge-base','--is-ancestor',event.pull_request.head.sha,head],{stdio:'ignore'});}
  return classifyGit(reviewedEvent(eventName,event,head),head,reviewed());
 }catch{return 'full';}
}
function main(){
 const action=process.argv[2];
 if(action==='plan'){
  const mode=requireScopedAutomaticMode(process.env.GITHUB_EVENT_NAME,determine()),kind=mode==='scoped'?reviewed().reviewKind:'';appendFileSync(process.env.GITHUB_OUTPUT,'mode='+mode+'\nreview_kind='+kind+'\n');
  console.log(mode==='scoped'?'Exact reviewed source closure: '+scopeDefinition(kind).targets.join(', ')+'.':'Complete existing allowlist: rehearsal only; no automatic deployment.');
 }else if(action==='deploy'){
  if(process.env.GITHUB_EVENT_NAME!=='push'||process.env.GITHUB_REF!=='refs/heads/main')throw Error('Production deployment requires main push');
  const mode=requireScopedAutomaticMode('push',determine());if(mode!=='scoped'||mode!==process.env.DEPLOY_MODE)throw Error('Deployment plan changed after review');
  deploySerial(process.argv[3],mode,args=>{
   const r=spawnSync('firebase',args,{encoding:'utf8',maxBuffer:32*1024*1024});
   process.stdout.write(r.stdout??'');process.stderr.write(r.stderr??'');
   return {status:r.status,output:(r.stdout??'')+'\n'+(r.stderr??'')};
  },console.log,mode==='scoped'?reviewed().reviewKind:REVIEWED_SCOPE_KIND);
 }else throw Error('Unknown deployment action');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main();
