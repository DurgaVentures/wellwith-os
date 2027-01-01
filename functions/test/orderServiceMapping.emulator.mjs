import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {test,after} from 'node:test';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {manageOrderServiceMapping,fixedOrderCatalogueReader} from '../lib/whatsapp/orderServiceMapping.js';
import {ORDER_SERVICE_TEMPLATE_SPECS,ORDER_SERVICE_DISPATCH_V2_BODY} from '../lib/whatsapp/orderStageCatalogue.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID as accountId} from '../lib/whatsapp/templateSync.js';
if(!/^(127\.0\.0\.1|localhost):[0-9]+$/.test(process.env.FIRESTORE_EMULATOR_HOST??''))throw Error('Loopback emulator only');
const app=initializeApp({projectId:'demo-wa-order-mapping'}),db=getFirestore(app);after(async()=>{await db.terminate();await deleteApp(app)});
const uid='fixture-owner',role='owner',actor=db.doc('users/'+uid),cfg=db.doc('whatsappOrderServiceRuntime/config'),scope={accountId,phoneNumberId:'12345'},now=Date.parse('2026-12-29T12:00:00Z');
const rows=ORDER_SERVICE_TEMPLATE_SPECS.map((spec,i)=>({id:String(12345+i),name:spec.name,language:'en',status:'APPROVED',category:'UTILITY',components:[{type:'BODY',text:spec.body}]}));
let reads=0,providerRows=rows,clock=()=>now;
const read=async()=>{reads++;return {data:providerRows}};
const call=(data,reader=read,over={})=>manageOrderServiceMapping(db,uid,role,data,over.scope??scope,reader,over.clock??clock);
const save=r=>({action:'save',confirmed:true,expectedVersion:r.version,reviewedAtMs:r.reviewedAtMs,reviewToken:r.reviewToken});
test('owner status read, exact review, config-only save and replay without external request',async()=>{
 await actor.set({role,status:'active'});const before=reads;assert.equal((await call({action:'status'})).version,0);assert.equal(reads,before);
 const r=await call({action:'review'});assert.equal(r.rows.filter(x=>x.state==='matched').length,5);assert.equal((await cfg.get()).exists,false);
 const a=await call(save(r));assert.equal(a.saved,true);assert.equal(a.version,1);assert.equal((await cfg.get()).get('enabled'),false);assert.equal((await cfg.get()).get('stopIntakeReviewed'),false);
 const t=(await db.doc('whatsappOrderServiceTemplateProof/confirmation').get()).data();assert.equal(t.mappingVersion,1);assert.equal(t.phoneNumberId,scope.phoneNumberId);assert.equal(t.exactBody,rows[0].components[0].text);
 const dispatch=(await db.doc('whatsappOrderServiceTemplateProof/dispatched').get()).data();assert.equal(dispatch.name,'wellwith_order_dispatched_v2');assert.equal(dispatch.exactBody,ORDER_SERVICE_DISPATCH_V2_BODY);
 const count=reads;assert.equal((await call(save(r),async()=>{throw Error('No provider on replay')})).replayed,true);assert.equal(reads,count);
 const beforeDetails=reads,details=await call({action:'canvasDetails'},async()=>{throw Error('Canvas must not call provider')});
 assert.equal(reads,beforeDetails);assert.equal(details.version,1);assert.equal(details.rows.length,5);
 assert.ok(details.rows.every(row=>row.state==='saved_verified'));assert.equal(details.rows[3].name,'wellwith_order_dispatched_v2');assert.equal(details.rows[3].body,ORDER_SERVICE_DISPATCH_V2_BODY);
 const proof=db.doc('whatsappOrderServiceTemplateProof/packing');await proof.update({exactBody:'forged'});
 const invalid=await call({action:'canvasDetails'});assert.equal(invalid.rows[1].state,'review_required');assert.equal('body' in invalid.rows[1],false);
 await proof.update({exactBody:rows[1].components[0].text});assert.equal((await cfg.get()).get('version'),1);

});
test('stale metadata, incomplete page, role/line change and active configuration held; no fake dispatch mapping',async()=>{
 const r=await call({action:'review'});providerRows=rows.map((v,i)=>i===3?{...v,name:'wellwith_order_dispatched_v1'}:v);
 await assert.rejects(call(save(r)),/Catalogue changed/);assert.equal((await cfg.get()).get('version'),1);
 await assert.rejects(call({action:'review'},async()=>({data:rows,paging:{next:'opaque'}})),/Complete catalogue/);
 const x=await call({action:'review'});assert.equal(x.rows[3].state,'review_required');
 await assert.rejects(call(save(x),read,{scope:{...scope,phoneNumberId:'54321'}}),/Catalogue changed/);
 await assert.rejects(call(save(x),read,{clock:()=>now+300001}),/expired/);
 const a=await call(save(x));assert.equal(a.version,2);assert.equal(a.configuredStages.includes('dispatched'),false);assert.equal((await db.doc('whatsappOrderServiceTemplateProof/dispatched').get()).get('mappingVersion'),1);assert.equal((await cfg.get()).get('enabled'),false);
 await assert.rejects(call({action:'review'},async()=>{await actor.update({role:'manager'});return {data:rows};}),/active Owner/);
 await actor.set({role,status:'active'});await cfg.update({enabled:true});await assert.rejects(call({action:'review'}),/Pause/);await cfg.update({enabled:false});
 await assert.rejects(manageOrderServiceMapping(db,uid,'cashier',{action:'status'},scope,async()=>{throw Error('No provider')}),/active Owner/);
 await assert.rejects(manageOrderServiceMapping(db,uid,'cashier',{action:'canvasDetails'},scope,async()=>{throw Error('No provider')}),/active Owner/);
 for(const c of ['whatsappOrderServiceOutbox','whatsappOrderServiceEnrollments','sales','customerStoreOrders','customers'])assert.equal((await db.collection(c).get()).size,0);
});
test('fixed provider only exact WABA scoped bounded GET, no submit, no redirect or foreign URL',async()=>{
 let calls=0;const fetcher=async(url,options)=>{calls++;assert.equal(url.origin,'https://graph.facebook.com');assert.equal(options.redirect,'error');assert.equal(options.method,undefined);assert.equal(options.headers.Authorization,'Bearer synthetic');if(calls===1){assert.equal(url.pathname,'/v27.0/'+accountId);return Response.json({id:accountId});}assert.equal(url.pathname,'/v27.0/'+accountId+'/message_templates');assert.equal(url.searchParams.get('limit'),'100');return Response.json({data:rows});};
 const x=await fixedOrderCatalogueReader('synthetic',fetcher)();assert.equal(x.data.length,5);assert.equal(calls,2);
 await assert.rejects(fixedOrderCatalogueReader('synthetic',async()=>Response.json({id:'foreign'}))(),/account mismatch/);
});

test('Canvas selection exact approved alternate while route OFF, no provider send and no historical resend',async()=>{
 providerRows=[...rows,{...rows[0],id:'567890',name:'order_received_alternate',parameter_format:'POSITIONAL'},{...rows[0],id:'567891',name:'order_wrong_body',components:[{type:'BODY',text:'Wrong {{1}}'}]},{...rows[0],id:'567892',name:'order_named',parameter_format:'NAMED'}];
 await actor.set({role,status:'active'});const r=await call({action:'review'});await call(save(r));
 const scopeKey=createHash('sha256').update(JSON.stringify(['automation-authoring-v1',accountId,scope.phoneNumberId])).digest('hex');
 let review=await call({action:'canvasCandidates',stage:'confirmation'});assert.equal(review.editable,false);assert.deepEqual(review.candidates.map(x=>x.name).sort(),['order_received_alternate','wellwith_order_received_v1']);
 await db.doc('automationBusinessRouteRelease/order_service_stage_v2').set({schema:1,kind:'order_service',scope,scopeKey,adapterRevision:'business_canvas_stage_adapter_v2',verified:true,verifiedExports:['manageAutomationWorkflowDrafts','manageWhatsAppOrderServiceActivation','manageWhatsAppOrderServiceMapping','notifyWhatsAppOrderService']});
 const route=db.doc('automationBusinessRoutes/order_service');await route.set({schema:1,scope,scopeKey,mode:'off',generation:1,effectiveAtMs:now-100});review=await call({action:'canvasCandidates',stage:'confirmation'});assert.equal(review.editable,true);
 const alt=review.candidates.find(x=>x.name==='order_received_alternate'),command={action:'canvasSelect',stage:'confirmation',expectedVersion:review.version,templateId:alt.templateId,expectedDigest:alt.componentDigest,confirmed:true,requestId:randomUUID()};
 await assert.rejects(call({...command,expectedDigest:'a'.repeat(64)}),/Selected approved template changed/);const result=await call(command);assert.equal(result.saved,true);assert.equal((await call(command)).replayed,true);
 assert.equal((await cfg.get()).get('stages.confirmation.name'),alt.name);assert.equal((await call({action:'canvasDetails'})).rows[0].name,alt.name);
 const gate=db.doc('whatsappOrderServiceRuntime/activation');await cfg.update({enabled:true,stopIntakeReviewed:true,enabledAtMs:now-5000,enabledBy:uid});await gate.set({schema:1,enabled:true,generation:1,mappingVersion:result.version,enabledAtMs:now-5000,...scope,enabledBy:uid});
 await route.update({mode:'visual'});review=await call({action:'canvasCandidates',stage:'confirmation'});assert.equal(review.editable,false);const canonical=review.candidates.find(x=>x.name==='wellwith_order_received_v1');const change={...command,expectedVersion:review.version,templateId:canonical.templateId,expectedDigest:canonical.componentDigest,requestId:randomUUID()};await assert.rejects(call(change),/Turn the workflow OFF/);
 await route.update({mode:'off',generation:2});review=await call({action:'canvasCandidates',stage:'confirmation'});assert.equal(review.editable,true);const final=await call(change);assert.equal(final.automationEnabled,true);assert.equal((await gate.get()).get('mappingVersion'),final.version);assert.equal((await gate.get()).get('generation'),2);assert.equal((await cfg.get()).get('enabledAtMs'),now-5000);assert.equal((await route.get()).get('mode'),'off');assert.equal((await db.collection('whatsappOrderServiceOutbox').get()).size,0);
});
