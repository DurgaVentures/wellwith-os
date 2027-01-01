import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
export function readReviewedReleaseContext(){
 let current=JSON.parse(readFileSync(new URL('../scripts/functions-deploy-reviewed-scope.json',import.meta.url),'utf8'));
 if(current.reviewKind==="reviewed_registration_notification_ui_noop"){
  assert.equal(current.before,"c5d7ab29d2d80206a389e3f65b2088ae26a6390b");assert.deepEqual(current.reviewedExports,[]);
  const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-order-contact-788.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
  assert.equal(sha,"5ecd066f7103e2a38877964822716f48e47319db");assert.equal(current.blobs["scripts/functions-deploy-reviewed-order-contact-788.json"],sha);
  const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_order_contact_declared_notice_v1');assert.deepEqual(previous.reviewedExports,["notifyWhatsAppOrderService","acceptPaidOnlineOrder","manageOnlineOrders","manageWhatsAppBroadcastCentre","manageWhatsAppOrderServiceActivation","manageWhatsAppOrderServiceMapping","razorpayCustomerWebhook","verifyCustomerCheckoutPayment","createCustomerCheckoutOrder"]);
  for(const [p,h] of Object.entries({...previous.unchangedBlobs,...previous.blobs}))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
  current=previous;
 }
 if(current.reviewKind==="reviewed_order_contact_declared_notice_v1"){
  assert.equal(current.before,"e834b757e57031b798343eb1436a9522ebf16443");assert.deepEqual(current.reviewedExports,["notifyWhatsAppOrderService","acceptPaidOnlineOrder","manageOnlineOrders","manageWhatsAppBroadcastCentre","manageWhatsAppOrderServiceActivation","manageWhatsAppOrderServiceMapping","razorpayCustomerWebhook","verifyCustomerCheckoutPayment","createCustomerCheckoutOrder"]);
  const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-required-checkout-tick-787.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
  assert.equal(sha,"bc5bed63fd648ef671365e4d8551f20477f5945c");assert.equal(current.blobs["scripts/functions-deploy-reviewed-required-checkout-tick-787.json"],sha);
  const previous=JSON.parse(bytes);assert.equal(previous.reviewKind,'reviewed_required_checkout_service_tick_ui_noop');assert.deepEqual(previous.reviewedExports,[]);
  const changed=new Set(["functions/src/customerStore/acceptOnlineOrder.ts","functions/src/customerStore/newYearStoreOffer.ts","functions/src/customerStore/onlineOrders.ts","functions/src/customerStore/orderContactSnapshot.ts","functions/src/customerStore/razorpay.ts","functions/src/whatsapp/orderDeclaredNoticeReview.ts","functions/src/whatsapp/orderServiceDelivery.ts","functions/src/whatsapp/orderServiceDeliveryProvider.ts","functions/src/whatsapp/orderServiceMapping.ts","functions/src/whatsapp/orderStageCatalogue.ts","functions/src/whatsapp/orderStatusOutboxPlan.ts","functions/src/whatsapp/orderStatusOutboxPrivate.ts","functions/test/newYearStoreOffer.emulator.mjs","functions/test/orderServiceDeliveryProvider.test.mjs","functions/test/orderStatusOutboxPlan.test.mjs","functions/test/orderStatusOutboxPrivate.emulator.mjs"]);
  for(const [p,h] of Object.entries(previous.unchangedBlobs))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.indexes.json','storage.rules'].includes(p)){if(changed.has(p))assert.match(current.blobs[p],/^[a-f0-9]{40}$/);else assert.equal(current.unchangedBlobs[p],h,p);}
  current=previous;
 }
 if(current.reviewKind==="reviewed_required_checkout_service_tick_ui_noop"){
  assert.equal(current.before,"1ba7237970f6dbe9b167812593b31752887e1291");assert.deepEqual(current.reviewedExports,[]);
  const archive=readFileSync(new URL('../scripts/functions-deploy-reviewed-workspace-navigation-786.json',import.meta.url)),archiveSha=createHash('sha1').update('blob '+archive.length).update(Buffer.from([0])).update(archive).digest('hex');
  assert.equal(archiveSha,"8142209a5eb7c4208e284e175a4101e50b0321c9");assert.equal(current.blobs["scripts/functions-deploy-reviewed-workspace-navigation-786.json"],archiveSha);
  const previous=JSON.parse(archive);assert.equal(previous.reviewKind,"reviewed_workspace_navigation_ui_noop");assert.deepEqual(previous.reviewedExports,[]);
  for(const [p,h] of Object.entries(previous.unchangedBlobs))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
  current=previous;
 }
 if(current.reviewKind==="reviewed_workspace_navigation_ui_noop"){
  assert.equal(current.before,"848d8c15e921703436f93a70c81af760265a6831");assert.deepEqual(current.reviewedExports,[]);
  const archive=readFileSync(new URL('../scripts/functions-deploy-reviewed-checkout-pins-783.json',import.meta.url)),archiveSha=createHash('sha1').update('blob '+archive.length).update(Buffer.from([0])).update(archive).digest('hex');
  assert.equal(archiveSha,"aef91bbdd2e05222b0edf3b6486eaf21391f5ca0");assert.equal(current.blobs["scripts/functions-deploy-reviewed-checkout-pins-783.json"],archiveSha);
  const previous=JSON.parse(archive);assert.equal(previous.reviewKind,"reviewed_checkout_ui_pin_reconciliation_noop");assert.deepEqual(previous.reviewedExports,[]);
  for(const [p,h] of Object.entries(previous.unchangedBlobs))if(p.startsWith('functions/')||['firebase.json','firestore.rules','firestore.indexes.json','storage.rules'].includes(p))assert.equal(current.unchangedBlobs[p],h,p);
  current=previous;
 }
 if(current.reviewKind!=="reviewed_checkout_ui_pin_reconciliation_noop")return current;
 assert.equal(current.before,"ab0fc60e0c4a9647ee8f00f095799258969dad05");assert.deepEqual(current.reviewedExports,[]);
 const bytes=readFileSync(new URL('../scripts/functions-deploy-reviewed-legacy-retirement-782.json',import.meta.url)),sha=createHash('sha1').update('blob '+bytes.length).update(Buffer.from([0])).update(bytes).digest('hex');
 assert.equal(sha,'0b1acc99f149ae251bce521d077084413c59e6bb');assert.equal(current.blobs['scripts/functions-deploy-reviewed-legacy-retirement-782.json'],sha);
 const old=JSON.parse(bytes);assert.equal(old.reviewKind,'reviewed_legacy_business_retirement_v1');
 for(const p of ['functions/src/whatsapp/newYearMarketingProvider.ts','functions/src/whatsapp/customerMasterOfferQueue.ts','functions/src/whatsapp/exhibitionBroadcastCallable.ts','functions/src/whatsapp/businessAutomationRoute.ts','functions/src/whatsapp/businessAutomationGraph.ts','functions/src/whatsapp/automationWorkflowModel.ts','functions/src/whatsapp/orderServiceDelivery.ts','functions/src/whatsapp/orderServiceActivation.ts','functions/src/whatsapp/orderServiceMapping.ts'])assert.equal(current.unchangedBlobs[p],old.unchangedBlobs[p],p);
 return old;
}
