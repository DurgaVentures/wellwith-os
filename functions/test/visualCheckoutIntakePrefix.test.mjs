import test from 'node:test';import assert from 'node:assert/strict';
import {readVisualCheckoutIntakePrefix} from '../lib/whatsapp/visualCheckoutIntakePrefix.js';
import {defaultAddressForm,addressFormConfigDigest,buildAddressFlowSchema} from '../lib/whatsapp/visualAddressForm.js';
import {canonicalAddressFlowDigest} from '../lib/whatsapp/visualAddressFlowAsset.js';
import {readVisualRuntimeManifest,VISUAL_CHECKOUT_RUNTIME_CAPABILITY,reviewVisualRuntime} from '../lib/whatsapp/automationWorkflowPublication.js';
import {reviewVisualCheckoutRoutes} from '../lib/whatsapp/visualCheckoutRoutes.js';
const n=(id,type,kind,config={})=>({id,type,position:{x:0,y:0},data:{kind,config}}),e=(id,source,target,sourceHandle='next')=>({id,source,sourceHandle,target,targetHandle:'in'});
const welcome=n('welcome','action','whatsapp.interactive',{body:'Sample',header:{kind:'none',mediaId:''},productId:'',buttons:[{id:'order',title:'Order Now'}]});
const graph={schemaVersion:1,name:'Fixture checkout',nodes:[n('trigger','trigger','whatsapp.inbound',{match:'any',value:''}),n('assign','action','crm.assign',{policy:'existing_round_robin',staffUid:''}),n('follow','action','crm.create_follow_up',{minutes:60}),welcome,n('address','action','whatsapp.address_form',defaultAddressForm()),n('quote','action','order.checkout_quote',{productId:'sample',paymentMode:'cod',quantitySource:'address_form'}),n('confirm','action','order.checkout_confirm',{paymentMode:'cod'}),n('end','action','end')],edges:[e('e1','trigger','assign'),e('e2','assign','follow'),e('e3','follow','welcome'),e('e4','welcome','address','button:order'),e('e5','address','quote','submitted'),e('e6','quote','confirm','button:confirm_order'),e('e7','quote','address','button:edit_address'),e('e8','quote','welcome','button:main_menu'),e('e9','confirm','end')]};
test('exact prefix projects only message graph without changing original authority graph or click-driven loop',()=>{
 const raw=structuredClone(graph),r=readVisualCheckoutIntakePrefix(raw);assert.ok(r);assert.deepEqual(raw,graph);assert.deepEqual(r.original,graph);assert.equal(r.assignNodeId,'assign');assert.equal(r.followUpNodeId,'follow');assert.equal(r.followUpMinutes,60);assert.equal(r.firstMessageNodeId,'welcome');
 assert.equal(r.messageGraph.nodes.length,6);assert.equal(r.messageGraph.edges.length,7);assert.equal(r.messageGraph.edges.find(x=>x.source==='trigger').target,'welcome');assert.equal(r.messageGraph.edges.find(x=>x.sourceHandle==='button:main_menu').target,'welcome');
});
test('reject wrong trigger/assignment/follow-up, loop into intake, unrelated CRM action, and arbitrary missing checkout',()=>{
 const bads=[
  g=>g.nodes.find(x=>x.id==='trigger').data.config={match:'keyword',value:'order'},
  g=>g.nodes.find(x=>x.id==='assign').data.config={policy:'staff',staffUid:'staff'},
  g=>g.nodes.find(x=>x.id==='follow').data.config.minutes=15,
  g=>g.edges.find(x=>x.id==='e8').target='assign',
  g=>{g.nodes.push(n('tag','action','crm.add_tag',{tagId:'flag'}));g.edges.find(x=>x.id==='e9').target='tag';g.edges.push(e('tag_edge','tag','end'));},
  g=>g.nodes.find(x=>x.id==='confirm').data.kind='end'
 ];for(const alter of bads){const g=structuredClone(graph);alter(g);assert.equal(readVisualCheckoutIntakePrefix(g),null);}
});

test('checkout route review refuses swapped payment mode, form return and arbitrary confirmation edges',()=>{
 assert.deepEqual(reviewVisualCheckoutRoutes(graph),[]);
 const malformed=[
  g=>g.nodes.find(x=>x.id==='confirm').data.config.paymentMode='prepaid',
  g=>g.edges.find(x=>x.id==='e7').target='welcome',
  g=>g.edges.find(x=>x.id==='e8').target='address',
  g=>g.edges.find(x=>x.id==='e9').target='welcome',
  g=>g.edges.push(e('bypass','welcome','confirm','button:unknown'))
 ];for(const alter of malformed){const g=structuredClone(graph);alter(g);assert.ok(reviewVisualCheckoutRoutes(g).length);}
});

test('one reusable customer menu provides two exact native-address and quote routes in same immutable checkout manifest',()=>{
 const g=structuredClone(graph);g.nodes=g.nodes.filter(x=>!['assign','follow'].includes(x.id));g.edges=g.edges.filter(x=>!['e1','e2','e3'].includes(x.id));g.edges.push(e('start','trigger','welcome'));
 const menu=g.nodes.find(x=>x.id==='welcome'),form=g.nodes.find(x=>x.id==='address');
 menu.data.config.buttons=[{id:'online',title:'Online payment'},{id:'cod',title:'Cash on delivery'}];g.edges.find(x=>x.id==='e4').sourceHandle='button:cod';
 form.data.config={...defaultAddressForm(),providerFlowId:'123456789'};
 g.nodes.push(n('pre_address','action','whatsapp.address_form',{...defaultAddressForm(),providerFlowId:'123456780'}),n('pre_quote','action','order.checkout_quote',{productId:'sample',paymentMode:'prepaid',quantitySource:'address_form'}),n('pre_confirm','action','order.checkout_confirm',{paymentMode:'prepaid'}));
 g.edges.push(e('p1','welcome','pre_address','button:online'),e('p2','pre_address','pre_quote','submitted'),e('p3','pre_quote','pre_confirm','button:confirm_order'),e('p4','pre_quote','pre_address','button:edit_address'),e('p5','pre_quote','welcome','button:main_menu'),e('p6','pre_confirm','end'));
 const scope={accountId:'1024692244044681',phoneNumberId:'999'},pins=g.nodes.filter(x=>x.data.kind==='whatsapp.address_form').sort((a,b)=>a.id.localeCompare(b.id)).map(x=>({nodeId:x.id,binding:{accountId:scope.accountId,flowId:x.data.config.providerFlowId,screen:'DELIVERY_ADDRESS',schemaDigest:canonicalAddressFlowDigest(buildAddressFlowSchema(x.data.config)),configDigest:addressFormConfigDigest(x.data.config)}})),
 price={schema:1,productId:'sample',sku:'sample-p',name:'Sample',productRevision:'1'.repeat(64),mrpPaise:84900,standardOnlinePaise:75000,floorPaise:70000};
 assert.deepEqual(reviewVisualRuntime(g,VISUAL_CHECKOUT_RUNTIME_CAPABILITY).issues,[]);const ready=readVisualRuntimeManifest(g,VISUAL_CHECKOUT_RUNTIME_CAPABILITY,[],scope,pins,price);assert.ok(ready);assert.equal(ready.formAssets.length,2);assert.equal(ready.productPrice.standardOnlinePaise,75000);
 assert.equal(readVisualRuntimeManifest(g,VISUAL_CHECKOUT_RUNTIME_CAPABILITY,[],scope,pins.slice(0,1),price),null);
 const wrong=structuredClone(g);wrong.edges.find(x=>x.id==='p3').target='confirm';assert.ok(reviewVisualRuntime(wrong,VISUAL_CHECKOUT_RUNTIME_CAPABILITY).issues.length);
});
