import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviewGraphStaticReplyBranch} from '../lib/whatsapp/workflowGraphReplyPlan.js';
import {validateGraphDraft,simulateGraphDraft,graphNodePorts,matchPreviewTemplateReply} from '../lib/whatsapp/workflowGraphModel.js';
const template={id:'1001',name:'fixture_welcome',language:'en',buttons:[{index:0,kind:'reply',label:'Order Now'},{index:1,kind:'reply',label:'Product Info'},{index:2,kind:'reply',label:'Talk to Us'},{index:3,kind:'external_url',label:'Website'},{index:4,kind:'phone',label:'Call'}]};
const node=(id,kind,config={})=>({id,kind,config}),edge=(id,from,port,to)=>({id,from,port,to});
const variables={name:'Sample Name',address:'Sample Street 12',city:'Sample City',state:'Sample State',pincode:'575001',product:'pulp',quantity:1};
const sample={replyIndex:0,templateId:'1001',language:'en',windowOpen:true,consent:true,existingLead:true,variables,resumeWait:true,stop:false,orderConfirmed:true,quote:{source:'synthetic-reviewed',currency:'INR',sku:'pulp',quantity:1,unitPricePaise:74900,floorPaise:70000,shippingPaise:0,totalPaise:74900}};
const graph={schemaVersion:1,mode:'local-preview',id:'fixture-graph',name:'Synthetic order flow',template,nodes:[node('collect','collect',{field:'address'}),node('review','review_order'),node('pay','simulate_payment',{method:'razorpay_link'}),node('info','reply_text',{text:'Product {{product}} information.'}),node('team','handoff',{team:'support'}),node('end','end')],edges:[edge('e1','source','reply:0','collect'),edge('e2','source','reply:1','info'),edge('e3','source','reply:2','team'),edge('e4','collect','next','review'),edge('e5','review','next','pay'),edge('e6','pay','next','end'),edge('e7','info','next','end')]};
const val=(g=graph,r='super_admin')=>validateGraphDraft(g,r),sim=(s=sample,g=graph,r='super_admin')=>simulateGraphDraft(g,s,r),codes=r=>r.issues.map(i=>i.code);
test('deterministic Order Now address, reviewed price and synthetic payment, Product Info, Talk to Us, STOP',()=>{
 assert.deepEqual(val(),{ok:true,issues:[]});
 const o=sim();assert.equal(o.status,'completed');assert.ok(o.ok);assert.deepEqual(o.trace.map(x=>x.kind),['source','collect','review_order','simulate_payment','end']);assert.match(o.trace[3].detail,/INR 749\.00; no Razorpay link/);
 const info=sim({...sample,replyIndex:1});assert.equal(info.status,'completed');assert.deepEqual(info.trace.map(x=>x.kind),['source','reply_text','end']);assert.match(info.trace[1].detail,/Product pulp information/);
 const team=sim({...sample,replyIndex:2});assert.equal(team.status,'completed');assert.deepEqual(team.trace.map(x=>x.kind),['source','handoff']);assert.match(team.trace[1].detail,/no assignment/);
 const stop=sim({...sample,stop:true,replyIndex:3});assert.equal(stop.status,'stopped');assert.deepEqual(stop.trace.map(x=>x.kind),['stop']);assert.ok(!stop.trace.some(x=>x.kind==='simulate_payment'));
 assert.deepEqual(sim(),o);
});
test('only exact source quick-reply index; external URL/phone/title/nonmatching template/language never branch',()=>{
 for(const s of [{replyIndex:3},{replyIndex:4},{replyIndex:9},{templateId:'1002'},{language:'kn'}])assert.equal(sim({...sample,...s}).status,'held');
 assert.equal(sim({...sample,buttonLabel:'Order Now'}).status,'invalid');
 const g=structuredClone(graph);g.template.buttons[0].label='Different visible label';assert.equal(sim(sample,g).status,'completed');
 const u=structuredClone(graph);u.edges.push(edge('bad','source','reply:3','end'));assert.ok(codes(val(u)).includes('unknown_port'));
 const dup=structuredClone(graph);dup.template.buttons[1].index=0;assert.ok(codes(val(dup)).includes('template_metadata_required'));
});
test('role, bounded strict schema, missing/duplicate/unknown/cycle/orphan/terminal edges and no arbitrary config',()=>{
 for(const actor of ['manager','cashier','telecaller','marketing',null])assert.deepEqual(codes(val(graph,actor)),['role_denied']);
 assert.equal(val(graph,'owner').ok,true);
 const mutations=[
  [g=>g.edges.pop(),'missing_port'],[g=>g.edges.push(edge('extra','source','reply:0','end')),'duplicate_port'],
  [g=>g.edges.push(edge('e1','source','reply:2','end')),'duplicate_edge'],[g=>g.edges[0].to='unknown','unknown_endpoint'],
  [g=>g.nodes.push(node('orphan','end')),'orphan_node'],[g=>g.edges[5].to='collect','cycle'],
  [g=>g.edges.push(edge('bad','end','next','info')),'unknown_port'],[g=>g.nodes.push(node('collect','end')),'duplicate_node'],
  [g=>g.nodes[2].config.amountPaise=100,'invalid_node'],[g=>g.nodes[3].config.text='{{secret}}','invalid_node'],
  [g=>g.nodes[3].config.text='{{{name}}}','invalid_node'],[g=>g.nodes[3].config.text='x'.repeat(1025),'invalid_node'],
  [g=>g.nodes[3].kind='raw_api','invalid_node'],[g=>g.nodes[4].config.team='custom/' ,'invalid_node'],
  [g=>g.nodes.push(...Array.from({length:33},(_,i)=>node('x'+i,'end'))),'invalid_graph'],
  [g=>g.mode='live','invalid_graph'],[g=>g.template=null,'template_metadata_required'],
  [g=>g.edges[4].from='collect','duplicate_port']
 ];
 for(const [change,expected] of mutations){const g=structuredClone(graph);change(g);assert.ok(codes(val(g)).includes(expected),expected+': '+JSON.stringify(val(g)));assert.equal(sim(sample,g).status,'invalid');}
});
test('payment review required on every path and after collection; quote cannot be set by graph or unreviewed sample',()=>{
 const no=structuredClone(graph);no.edges[3].to='pay';no.nodes=no.nodes.filter(n=>n.id!=='review');no.edges=no.edges.filter(e=>e.from!=='review');assert.ok(codes(val(no)).includes('payment_review_required'));
 const reset=structuredClone(graph);reset.nodes.push(node('collect2','collect',{field:'pincode'}));reset.edges[4].to='collect2';reset.edges.push(edge('e8','collect2','next','pay'));assert.ok(codes(val(reset)).includes('payment_review_required'));
 for(const s of [{orderConfirmed:false},{quote:null},{quote:{...sample.quote,unitPricePaise:69900,totalPaise:69900}},{quote:{...sample.quote,totalPaise:100}},{quote:{...sample.quote,quantity:2}},{quote:{...sample.quote,sku:'other'}},{variables:{...variables,pincode:'0'}},{variables:{...variables,city:''}},{windowOpen:false}]){
  const r=sim({...sample,...s});assert.notEqual(r.status,'completed',JSON.stringify(s));assert.ok(!r.trace.some(x=>x.kind==='simulate_payment'));
 }
 assert.equal(sim({...sample,quote:{...sample.quote,source:'real-provider'}}).status,'invalid');
});
test('condition true/false/else, service and consent gate, template parameters/CRM/assignment/wait synthetic only',()=>{
 const g={...graph,template:{...template,buttons:[template.buttons[0]]},nodes:[node('decision','condition',{field:'existingLead'}),node('lead','create_crm_lead'),node('tag','add_tag',{tag:'Existing'}),node('unknown','handoff',{team:'manager'}),node('assign','assign_team',{team:'sales'}),node('wait','wait',{minutes:10}),node('tpl','send_template',{templateId:'1002',templateName:'fixture_order',language:'en',bodyVariableCount:2,parameters:[{slot:1,variable:'name'},{slot:2,variable:'product'}]}),node('end','end')],edges:[edge('a','source','reply:0','decision'),edge('b','decision','true','tag'),edge('c','decision','false','lead'),edge('d','decision','else','unknown'),edge('e','tag','next','assign'),edge('f','lead','next','assign'),edge('g','assign','next','wait'),edge('h','wait','next','tpl'),edge('i','tpl','next','end')]};
 assert.equal(val(g).ok,true);assert.deepEqual(graphNodePorts(g.nodes[0]),['true','false','else']);
 assert.deepEqual(sim(sample,g).trace.map(x=>x.kind),['source','condition','add_tag','assign_team','wait','send_template','end']);
 assert.deepEqual(sim({...sample,existingLead:false},g).trace.map(x=>x.kind),['source','condition','create_crm_lead','assign_team','wait','send_template','end']);
 assert.deepEqual(sim({...sample,existingLead:null},g).trace.map(x=>x.kind),['source','condition','handoff']);
 assert.equal(sim({...sample,resumeWait:false},g).status,'waiting');assert.equal(sim({...sample,consent:false},g).status,'held');assert.equal(sim({...sample,windowOpen:false,replyIndex:1}).status,'held');
 const bad=structuredClone(g);bad.nodes[6].config.parameters[1].slot=1;assert.ok(codes(val(bad)).includes('invalid_node'));
 const missing=structuredClone(g);missing.edges=missing.edges.filter(e=>e.port!=='else');assert.ok(codes(val(missing)).includes('missing_port'));
});

test('exact synthetic template quick-reply payload and outbound context, never interactive title/URL/foreign scope',()=>{
 const payload='wg1_'+'a'.repeat(32),binding={mode:'local-preview',templateId:'1001',language:'en',accountId:'1000',phoneNumberId:'2000',waId:'919876543210',outboundWamid:'wamid.synthetic-out',choices:[{index:0,payload},{index:1,payload:'wg1_'+'b'.repeat(32)},{index:2,payload:'wg1_'+'c'.repeat(32)}]},event={accountId:'1000',phoneNumberId:'2000',message:{type:'button',from:binding.waId,id:'wamid.synthetic-in',context:{id:binding.outboundWamid},button:{payload,text:'Different visible label'}}};
 assert.equal(matchPreviewTemplateReply(template,binding,event),0);
 for(const e of [{...event,phoneNumberId:'2001'},{...event,accountId:'1001'},{...event,message:{...event.message,from:'919900000099'}},{...event,message:{...event.message,context:{id:'wamid.foreign'}}},{...event,message:{...event.message,button:{payload:'Order Now',text:'Order Now'}}},{...event,message:{...event.message,type:'interactive',interactive:{type:'button_reply',button_reply:{id:payload,title:'Order Now'}}}}])assert.equal(matchPreviewTemplateReply(template,binding,e),null);
 assert.equal(matchPreviewTemplateReply(template,{...binding,choices:[...binding.choices,{index:3,payload:'wg1_'+'d'.repeat(32)}]},event),null);
 assert.equal(matchPreviewTemplateReply(template,{...binding,choices:[binding.choices[0],{index:1,payload},binding.choices[2]]},event),null);
});


test('signed-reply candidate is deterministic, exact index and one static reply plus optional tag/end only',()=>{
 const g=structuredClone(graph);g.nodes.find(n=>n.id==='info').config.text='Thanks for asking.';
 const direct=reviewGraphStaticReplyBranch(g,1,'owner');assert.equal(direct.status,'candidate');assert.equal(direct.plan.text,'Thanks for asking.');assert.equal(direct.plan.tag,null);assert.equal(direct.plan.executionEnabled,false);assert.equal(direct.plan.endNodeId,'end');assert.deepEqual(reviewGraphStaticReplyBranch(g,1,'super_admin'),direct);
 g.nodes.push(node('tag','add_tag',{tag:'Product enquiry'}));g.edges.find(e=>e.from==='info').to='tag';g.edges.push(edge('e8','tag','next','end'));
 const expected=reviewGraphStaticReplyBranch(g,1,'owner');assert.equal(expected.status,'candidate');assert.equal(expected.plan.tag,'Product enquiry');assert.equal(expected.plan.tagNodeId,'tag');assert.deepEqual(reviewGraphStaticReplyBranch(structuredClone(g),1,'owner'),expected);
 for(const index of [3,4,-1,9,'1',NaN])assert.deepEqual(reviewGraphStaticReplyBranch(g,index,'owner'),{status:'preview_only',reason:'unmatched_reply'});
 assert.deepEqual(reviewGraphStaticReplyBranch(g,0,'owner'),{status:'preview_only',reason:'unsupported_branch'});assert.deepEqual(reviewGraphStaticReplyBranch(g,2,'owner'),{status:'preview_only',reason:'unsupported_branch'});
 assert.deepEqual(reviewGraphStaticReplyBranch(graph,1,'owner'),{status:'preview_only',reason:'dynamic_reply'});assert.deepEqual(reviewGraphStaticReplyBranch(g,1,'cashier'),{status:'preview_only',reason:'invalid_graph'});
 const invalid=structuredClone(g);invalid.edges.push(edge('duplicate','info','next','end'));assert.deepEqual(reviewGraphStaticReplyBranch(invalid,1,'owner'),{status:'preview_only',reason:'invalid_graph'});
 const second=structuredClone(g);second.nodes.push(node('extra','reply_text',{text:'another reply'}));second.edges.find(e=>e.from==='tag').to='extra';second.edges.push(edge('e9','extra','next','end'));assert.deepEqual(reviewGraphStaticReplyBranch(second,1,'owner'),{status:'preview_only',reason:'unsupported_branch'});
});
