import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID,createHash} from 'node:crypto';
import {businessRecipe,businessStageRecipe,ORDER_STAGE_ACTION,readBusinessPlan,BUSINESS_RUNTIME_CAPABILITY,INVOICE_CHANNELS,SERVICE_STAGES} from '../lib/whatsapp/businessAutomationGraph.js';
import {parseGraph,validateGraph} from '../lib/whatsapp/automationWorkflowModel.js';
import {reviewVisualRuntime} from '../lib/whatsapp/automationWorkflowPublication.js';
import {manageAutomationWorkflowDraft} from '../lib/whatsapp/automationWorkflowDrafts.js';
import {readBusinessRoute,sameBusinessRoute,manageBusinessWorkflowRoute} from '../lib/whatsapp/businessAutomationRoute.js';
const owner='fixture-owner',role='owner',scope={accountId:'1024692244044681',phoneNumberId:'123456789'};const scopeKey=createHash('sha256').update(JSON.stringify(['automation-authoring-v1',scope.accountId,scope.phoneNumberId])).digest('hex');
function release(db,kind){db.rows.set('automationBusinessRouteRelease/'+kind,{schema:1,kind,scope,scopeKey,adapterRevision:'business_canvas_adapter_v1',verified:true,verifiedExports:kind==='invoice'?['captureEligibleInvoice','captureInvoiceAfterPermission']:['notifyWhatsAppOrderService']});}
class FakeDB {
 constructor(){this.rows=new Map([['users/'+owner,{status:'active',role}],['users/staff',{status:'active',role:'cashier'}],['whatsappInvoiceConfig/delivery',{enabled:true}]]);}
 doc(path){const db=this;return {path,id:path.split('/').at(-1),collection:k=>db.collection(path+'/'+k),get:async()=>db.snapshot(path)};}
 snapshot(path){const v=this.rows.get(path);return {id:path.split('/').at(-1),ref:this.doc(path),exists:v!==undefined,data:()=>v,get:k=>k.split('.').reduce((a,b)=>a?.[b],v)};}
 collection(path){const db=this,query={path,doc:k=>db.doc(path+'/'+k),where(){return query},orderBy(){return query},limit(){return query},get:async()=>({docs:[...db.rows.keys()].filter(k=>k.startsWith(path+'/')&&!k.slice(path.length+1).includes('/')).map(k=>db.snapshot(k))})};return query;}
 async runTransaction(fn){const writes=[];const tx={get:async r=>r.get(),getAll:async(...r)=>Promise.all(r.map(x=>x.get())),create:(r,v)=>writes.push(['create',r.path,v]),update:(r,v)=>writes.push(['update',r.path,v]),set:(r,v)=>writes.push(['set',r.path,v])};const result=await fn(tx);for(const [op,k,v] of writes){if(op==='create'&&this.rows.has(k))throw Error('duplicate');this.rows.set(k,op==='update'?{...this.rows.get(k),...v}:v);}return result;}
}
const entry=(db,i)=>manageAutomationWorkflowDraft(db,owner,role,scope,i);
async function publish(db,workflowId,graph,revision=0){const draft=await entry(db,{action:'save',workflowId,requestId:randomUUID(),expectedRevision:revision,graph});assert.equal(draft.draftRevision,revision+1);const review=await entry(db,{action:'reviewPublication',workflowId,expectedRevision:revision+1});assert.equal(review.capability,BUSINESS_RUNTIME_CAPABILITY);assert.deepEqual(review.issues,[]);const receipt=await entry(db,{action:'publish',workflowId,requestId:randomUUID(),expectedRevision:revision+1,expectedDigest:review.digest,expectedPublicationVersion:review.publicationVersion,expectedCapability:BUSINESS_RUNTIME_CAPABILITY,confirmed:true});assert.equal(receipt.executionEnabled,false);return {version:receipt.publicationVersion,digest:review.digest};}
const route=(db,kind,key,at)=>db.runTransaction(tx=>readBusinessRoute(db,tx,kind,scope,at,key));
const status=(db,kind,workflowId)=>entry(db,{action:'businessRouteStatus',kind,workflowId});
const switchAt=(db,kind,workflowId,generation,version,digest,at)=>manageBusinessWorkflowRoute(db,owner,role,scope,{action:'activateBusinessWorkflow',kind,workflowId,expectedGeneration:generation,expectedVersion:version,expectedDigest:digest,confirmed:true},()=>at);
for(const [kind,keys] of [['invoice',INVOICE_CHANNELS],['order_service',SERVICE_STAGES]])test(kind+' real save/publish entrypoint, equivalent switch, editable version, stale fence and rollback',async()=>{
 const db=new FakeDB(),workflowId=randomUUID(),graph=businessRecipe(kind);assert.deepEqual(validateGraph(parseGraph(graph)),[]);assert.equal(reviewVisualRuntime(graph,BUSINESS_RUNTIME_CAPABILITY).issues.length,0);assert.ok(reviewVisualRuntime(graph).issues.length);assert.deepEqual(Object.keys(readBusinessPlan(graph).allowed),[...keys]);
 const draft=await publish(db,workflowId,graph);assert.equal((await status(db,kind,workflowId)).mode,'legacy');assert.equal((await route(db,kind,keys[0],1000)).mode,'legacy');assert.equal(db.rows.has('automationBusinessRoutes/'+kind),false);
 await assert.rejects(switchAt(db,kind,workflowId,0,draft.version,draft.digest,2000),/changed/);release(db,kind);
 const first=await switchAt(db,kind,workflowId,0,draft.version,draft.digest,2000);assert.equal(first.mode,'visual');assert.equal(first.transportEnabled,kind==='invoice');assert.equal(db.rows.get('whatsappInvoiceConfig/delivery').enabled,true);assert.equal(db.rows.has('whatsappOrderServiceRuntime/config'),false);
 assert.equal((await route(db,kind,keys[0],2000)).allowed,false,'past events held');for(const key of keys)assert.equal((await route(db,kind,key,2001)).allowed,true,'exact legacy scope preserved');const claim=await route(db,kind,keys[0],2001);
 const next=structuredClone(graph);const node=next.nodes.find(n=>n.id===(kind==='invoice'?'event':'deliver'));node.data.config[keys[0]]=false;const version=await publish(db,workflowId,next,1);assert.equal((await route(db,kind,keys[0],2500)).allowed,true,'draft/publication not execution');
 await assert.rejects(switchAt(db,kind,workflowId,0,version.version,version.digest,3000),/changed/);await switchAt(db,kind,workflowId,1,version.version,version.digest,3000);assert.equal((await route(db,kind,keys[0],3001)).allowed,false);const latest=await route(db,kind,keys[1],3001);assert.equal(latest.allowed,true);assert.equal(sameBusinessRoute(claim,latest),false,'in-flight legacy/old generation cannot pass send guard');
 const listing=await entry(db,{action:'list'});assert.equal(listing.workflows.find(x=>x.id===workflowId).businessBound,true);const corrupt=db.rows.get('automationBusinessRoutes/'+kind);db.rows.set('automationBusinessRoutes/'+kind,{...corrupt,digest:'0'.repeat(64)});assert.equal((await route(db,kind,keys[1],3001)).allowed,false,'invalid active route never falls back');db.rows.set('automationBusinessRoutes/'+kind,corrupt);
 await manageBusinessWorkflowRoute(db,owner,role,scope,{action:'rollbackBusinessWorkflow',kind,workflowId,expectedGeneration:2,confirmed:true},()=>4000);assert.equal((await route(db,kind,keys[0],4001)).mode,'legacy');assert.equal((await route(db,kind,keys[0],3999)).allowed,false);assert.equal(db.rows.has('automationBusinessRoutes/'+kind+'/history/3'),true);assert.equal(db.rows.has('automationWorkflows/'+workflowId+'/versions/published-1'),true);assert.equal(db.rows.has('automationWorkflows/'+workflowId+'/versions/published-2'),true);
});
test('first migration cannot silently narrow, staff cannot activate, malformed action path cannot publish',async()=>{const db=new FakeDB(),workflowId=randomUUID(),g=businessRecipe('invoice');g.nodes[0].data.config.store=false;const d=await publish(db,workflowId,g);release(db,'invoice');await assert.rejects(switchAt(db,'invoice',workflowId,0,d.version,d.digest,1000),/changed/);await assert.rejects(manageAutomationWorkflowDraft(db,'staff','cashier',scope,{action:'businessRouteStatus',kind:'invoice',workflowId}),/Owner/);g.edges[0].target='end';assert.ok(reviewVisualRuntime(g,BUSINESS_RUNTIME_CAPABILITY).issues.length);assert.equal(db.rows.has('automationBusinessRoutes/invoice'),false);});

test('five-stage graph is persisted, exact branch/action equivalence, v1 stays bound until separately verified v2 switch',async()=>{
 const db=new FakeDB(),workflowId=randomUUID(),legacy=businessRecipe('order_service'),g=businessStageRecipe();
 assert.equal(g.nodes.length,7);assert.equal(g.edges.length,10);assert.deepEqual(validateGraph(parseGraph(g)),[]);
 assert.deepEqual(readBusinessPlan(g).allowed,readBusinessPlan(legacy).allowed);assert.equal(readBusinessPlan(g).layoutVersion,2);
 const duplicate=structuredClone(g);duplicate.nodes.find(n=>n.id==='template-packed').data.config.stage='packing';assert.equal(readBusinessPlan(duplicate),null);
 const crossed=structuredClone(g);[crossed.edges[0].target,crossed.edges[2].target]=[crossed.edges[2].target,crossed.edges[0].target];assert.equal(readBusinessPlan(crossed),null);
 const extra=structuredClone(g);extra.nodes.find(n=>n.id==='template-packed').data.config.name='fake_template';assert.equal(parseGraph(extra),null);
 assert.ok(reviewVisualRuntime(g).issues.length,'no generic text sender');
 const v1=await publish(db,workflowId,legacy);release(db,'order_service');await switchAt(db,'order_service',workflowId,0,v1.version,v1.digest,1000);
 const narrowed=structuredClone(g);narrowed.nodes.find(n=>n.data.kind===ORDER_STAGE_ACTION&&n.data.config.stage==='packed').data.config.enabled=false;
 const v2=await publish(db,workflowId,narrowed,1);
 assert.equal((await status(db,'order_service',workflowId)).cutoverReady,false);assert.equal((await status(db,'order_service',workflowId)).boundReady,true);
 for(const stage of SERVICE_STAGES)assert.equal((await route(db,'order_service',stage,1001)).allowed,true);
 await assert.rejects(switchAt(db,'order_service',workflowId,1,v2.version,v2.digest,2000),/changed/);
 db.rows.set('automationBusinessRouteRelease/order_service_stage_v2',{schema:1,kind:'order_service',scope,scopeKey,adapterRevision:'business_canvas_stage_adapter_v2',verified:true,verifiedExports:['manageAutomationWorkflowDrafts','manageWhatsAppOrderServiceActivation','manageWhatsAppOrderServiceMapping','notifyWhatsAppOrderService']});
 await assert.rejects(switchAt(db,'order_service',workflowId,0,v2.version,v2.digest,2000),/changed/);
 await switchAt(db,'order_service',workflowId,1,v2.version,v2.digest,2000);
 for(const stage of SERVICE_STAGES)assert.equal((await route(db,'order_service',stage,2001)).allowed,stage!=='packed');
 assert.equal((await route(db,'order_service','packed',1999)).allowed,false);db.rows.delete('automationBusinessRouteRelease/order_service_stage_v2');
 assert.equal((await route(db,'order_service','confirmation',2001)).allowed,false,'invalid v2 release evidence fails closed; no duplicate legacy fallback');
 assert.equal(db.rows.has('whatsappOrderServiceRuntime/config'),false,'no mapping/transport changes');
 const deletion={action:'deleteWorkflow',workflowId,requestId:randomUUID(),expectedRevision:2,confirmed:true};
 await assert.rejects(entry(db,deletion),/Stop the active workflow/);
 await manageBusinessWorkflowRoute(db,owner,role,scope,{action:'pauseBusinessWorkflow',kind:'order_service',workflowId,expectedGeneration:2,confirmed:true},()=>3000);
 assert.equal((await route(db,'order_service','confirmation',3001)).allowed,false,'OFF cannot fall back to legacy');
 db.rows.set('automationWorkflowRuntime/'+scopeKey,{enabled:true,workflowId});await assert.rejects(entry(db,deletion),/Stop the active workflow/);db.rows.delete('automationWorkflowRuntime/'+scopeKey);
 const deleted=await entry(db,deletion);assert.equal(deleted.deleted,true);assert.equal((await entry(db,deletion)).replayed,true);
 assert.equal(db.rows.has('automationWorkflows/'+workflowId+'/versions/published-1'),true);assert.equal(db.rows.has('automationWorkflows/'+workflowId+'/versions/published-2'),true);
 assert.equal((await entry(db,{action:'list'})).workflows.some(row=>row.id===workflowId),false);
 await assert.rejects(entry(db,{action:'get',workflowId}),/Draft unavailable/);

});
