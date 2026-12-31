import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildOrderLifecycleDraft,ORDER_LIFECYCLE_STAGES,ORDER_STAGE_ACTION} from '../lib/whatsapp/orderLifecycleCanvasModel.js';
import {parseGraph,validateGraph,ports} from '../lib/whatsapp/automationWorkflowModel.js';
import {simulateAuthoringGraph} from '../lib/whatsapp/automationAuthoringSimulation.js';
test('single order status trigger routes all five genuine stages to exactly one mapped template',()=>{
 const graph=buildOrderLifecycleDraft(); assert.deepEqual(validateGraph(parseGraph(graph)),[]);
 assert.equal(graph.nodes.filter(n=>n.type==='trigger').length,1);
 assert.deepEqual(ports(graph.nodes[0]),ORDER_LIFECYCLE_STAGES.map(s=>s.id));
 for(const stage of ORDER_LIFECYCLE_STAGES){
  const r=simulateAuthoringGraph(graph,{windowOpen:false,leadStage:'new',leadTags:[],orderTotalPaise:75000,orderStage:stage.id,replies:{}});
  assert.equal(r.executed,false);assert.equal(r.trace.filter(t=>t.kind===ORDER_STAGE_ACTION&&t.state==='held').length,1);
  assert.equal(r.trace.find(t=>t.kind===ORDER_STAGE_ACTION&&t.state==='held').output,stage.template);
 }
});
test('missing branches and incorrect stage mapping are rejected',()=>{
 let g=buildOrderLifecycleDraft();g.edges=g.edges.filter(e=>e.id!=='route-paid'&&e.id!=='route-delivered');
 assert.ok(validateGraph(parseGraph(g)).length);
 g=buildOrderLifecycleDraft();g.nodes.find(n=>n.id==='stage-packed').data.config.orderStage='delivered';
 assert.ok(validateGraph(parseGraph(g)).some(s=>s.includes('matching verified')));
});
test('legacy individual order trigger keeps its single next port',()=>{const g=buildOrderLifecycleDraft();g.nodes[0].data.config.to='delivered';assert.deepEqual(ports(g.nodes[0]),['next']);});

test('every existing runtime capability rejects the draft-only lifecycle graph',async()=>{
 const {reviewVisualRuntime}=await import('../lib/whatsapp/automationWorkflowPublication.js');
 for(const capability of ['visual_text_buttons_v1','visual_text_buttons_mp4_v2','visual_text_buttons_address_v3','visual_checkout_v1','visual_crm_assign_followup_v1']){
  const r=reviewVisualRuntime(buildOrderLifecycleDraft(),capability);
  assert.equal(r.executionEnabled,false); assert.ok(r.issues.length>0,capability);
 }
});
