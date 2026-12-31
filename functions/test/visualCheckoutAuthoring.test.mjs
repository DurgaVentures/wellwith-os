import test from 'node:test';
import assert from 'node:assert/strict';
import {parseGraph,validateGraph,defaultConfig,ports} from '../lib/whatsapp/automationWorkflowModel.js';
import {CHECKOUT_QUOTE_KIND as Q,CHECKOUT_CONFIRM_KIND as C,reviewCheckoutTopology} from '../lib/whatsapp/automationCheckoutModel.js';
import {simulateAuthoringGraph} from '../lib/whatsapp/automationAuthoringSimulation.js';
import {reviewVisualRuntime,VISUAL_ADDRESS_RUNTIME_CAPABILITY} from '../lib/whatsapp/automationWorkflowPublication.js';
const node=(id,kind,type='action',config=defaultConfig(kind))=>({id,type,position:{x:0,y:0},data:{kind,config}});
const line=(source,sourceHandle,target)=>({id:'e'+source+sourceHandle.replaceAll(':','_')+target,source,sourceHandle,target,targetHandle:'in'});
function graph(mode='prepaid'){
 const menu=defaultConfig('whatsapp.interactive');menu.body='Order';menu.buttons=[{id:'order',title:'Order Now'}];
 return {schemaVersion:1,name:'Configurable checkout',nodes:[node('start','whatsapp.inbound','trigger'),node('menu','whatsapp.interactive','action',menu),node('form','whatsapp.address_form'),node('quote',Q,'action',{productId:'product-1',paymentMode:mode,quantitySource:'address_form'}),node('commit',C,'action',{paymentMode:mode}),node('end','end')],edges:[line('start','next','menu'),line('menu','button:order','form'),line('form','submitted','quote'),line('quote','button:confirm_order','commit'),line('quote','button:edit_address','form'),line('quote','button:main_menu','menu'),line('commit','next','end')]};
}
test('both checkout modes author reusable exact ports, synthetic only and old runtime refuses',()=>{
 for(const mode of ['prepaid','cod']){const g=parseGraph(graph(mode));assert.ok(g);assert.deepEqual(validateGraph(g),[]);assert.deepEqual(ports(g.nodes[3]),['button:confirm_order','button:edit_address','button:main_menu']);assert.ok(reviewVisualRuntime(g,VISUAL_ADDRESS_RUNTIME_CAPABILITY).issues.length);const result=simulateAuthoringGraph(g,{windowOpen:true,leadStage:'new',leadTags:[],orderTotalPaise:999,replies:{menu:'button:order',form:'submitted',quote:'button:confirm_order'}});assert.equal(result.executed,false);assert.match(result.trace.find(x=>x.nodeId==='commit').output,mode==='cod'?/unpaid COD/:/verified payment link/);assert.equal(result.trace.find(x=>x.nodeId==='commit').state,'held');}
});
test('no arbitrary amount, unbound confirmation, mismatched mode, duplicate quote or edit to foreign form',()=>{
 const g=graph();g.nodes[3].data.config.amount=1;assert.equal(parseGraph(g),null);
 for(const change of [x=>x.edges.find(e=>e.source==='form').sourceHandle='next',x=>x.nodes[4].data.config.paymentMode='cod',x=>x.edges.find(e=>e.sourceHandle==='button:edit_address').target='menu',x=>x.edges.push(line('menu','button:fake','commit')),x=>x.nodes[3].data.config.productId='']){const v=graph();change(v);assert.ok(reviewCheckoutTopology(v).length);}
});
test('edit/main menu synthetic loops require fresh external reply and never reach commit',()=>{
 for(const choice of ['button:edit_address','button:main_menu']){const g=parseGraph(graph());const r=simulateAuthoringGraph(g,{windowOpen:true,leadStage:'new',leadTags:[],orderTotalPaise:1,replies:{menu:'button:order',form:'submitted',quote:choice}});assert.equal(r.executed,false);assert.equal(r.trace.find(x=>x.nodeId==='commit').state,'skipped');}
});