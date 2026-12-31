import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviewVisualRuntime,VISUAL_RUNTIME_LIMITS,readVisualRuntimeManifest,VISUAL_VIDEO_RUNTIME_CAPABILITY,VISUAL_RUNTIME_CAPABILITY} from '../lib/whatsapp/automationWorkflowPublication.js';
const n=(id,type,kind,config={})=>({id,type,position:{x:0,y:0},data:{kind,config}});
const e=(source,sourceHandle,target,id=source+sourceHandle.replace(':','_'))=>({id,source,sourceHandle,target,targetHandle:'in'});
const trigger=n('start','trigger','whatsapp.inbound',{match:'any',value:''});
const end=n('end','action','end');
const buttons=(id)=>n(id,'action','whatsapp.interactive',{body:'Choose an option',productId:'',header:{kind:'none',mediaId:''},buttons:[{id:'again',title:'More info'},{id:'stop',title:'Finish'}]});
const graph=(nodes,edges)=>({schemaVersion:1,name:'Synthetic review',nodes,edges});
const safe=()=>graph([trigger,buttons('a'),buttons('b'),end],[e('start','next','a'),e('a','button:again','b'),e('a','button:stop','end'),e('b','button:again','a'),e('b','button:stop','end')]);
test('fresh interactive reply loop passes, execution remains OFF and caps are fixed',()=>{
 const r=reviewVisualRuntime(safe());assert.deepEqual(r.issues,[]);assert.equal(r.executionEnabled,false);assert.equal(VISUAL_RUNTIME_LIMITS.hopsPerSignedEvent,8);assert.equal(VISUAL_RUNTIME_LIMITS.hopsPerSession,32);assert.equal(VISUAL_RUNTIME_LIMITS.sessionAgeSeconds,86400);
});
test('automatic cycle reachable beyond a reply is denied',()=>{
 const c=n('c','condition','compare',{field:'conversation.windowOpen',op:'eq',value:true});
 const g=graph([trigger,buttons('a'),c,end],[e('start','next','a'),e('a','button:again','c'),e('a','button:stop','end'),e('c','true','c'),e('c','false','end'),e('c','unknown','end')]);
 assert.match(reviewVisualRuntime(g).issues.join(' '),/Automatic cycle/);
});
test('multiple outbound actions in one event denied',()=>{
 const r=n('text','action','whatsapp.reply_text',{body:'Hello'});
 const g=graph([trigger,r,buttons('a'),end],[e('start','next','text'),e('text','next','a'),e('a','button:again','end'),e('a','button:stop','end')]);
 assert.match(reviewVisualRuntime(g).issues.join(' '),/More than one outbound/);
});
test('too many automatic condition hops denied',()=>{
 const nodes=[trigger,...Array.from({length:8},(_,i)=>n('c'+i,'condition','compare',{field:'conversation.windowOpen',op:'eq',value:true})),end];
 const edges=[e('start','next','c0'),...Array.from({length:8},(_,i)=>[e('c'+i,'true',i===7?'end':'c'+(i+1)),e('c'+i,'false','end'),e('c'+i,'unknown','end')]).flat()];
 assert.match(reviewVisualRuntime(graph(nodes,edges)).issues.join(' '),/hop limit/);
});
test('media/catalog/dynamic and unsupported action excluded',()=>{
 const g=safe();g.nodes[1].data.config.header={kind:'image',mediaId:'saved-image'};assert.match(reviewVisualRuntime(g).issues.join(' '),/literal text/);
 const h=safe();h.nodes[1].data.config.body='Hello {{customer.name}}';assert.match(reviewVisualRuntime(h).issues.join(' '),/literal text/);
 const k=safe();k.nodes[1].data.config.productId='product';assert.match(reviewVisualRuntime(k).issues.join(' '),/literal text/);
 const p=n('pay','action','razorpay.send_existing_order_link',{orderRef:'event.orderId'});assert.match(reviewVisualRuntime(graph([trigger,p,end],[e('start','next','pay'),e('pay','next','end')])).issues.join(' '),/authoring-only/);
});
test('unconnected or duplicate ports denied',()=>{
 const g=safe();g.edges.pop();assert.match(reviewVisualRuntime(g).issues.join(' '),/Connect/);
 const h=safe();h.edges.push(e('a','button:again','end','extra'));assert.match(reviewVisualRuntime(h).issues.join(' '),/duplicate/);
});

test('rich text-only buttons accepted; list and dynamic fields held',()=>{
 const g=safe();for(const node of g.nodes.filter(x=>x.data.kind==='whatsapp.interactive')){const c=node.data.config;node.data.config={format:'buttons',body:c.body,footer:'',productId:'',header:{kind:'none',text:'',mediaId:''},buttons:c.buttons,listButton:'',sections:[]};}
 assert.deepEqual(reviewVisualRuntime(g).issues,[]);g.nodes[1].data.config.footer='Footer';assert.match(reviewVisualRuntime(g).issues.join(' '),/literal text/);
});

test('v1 manifest remains graph-only; v2 permits exact saved MP4 headers with no other capabilities',()=>{
 const scope={accountId:'1024692244044681',phoneNumberId:'1234'};
 const old=safe(),v1=readVisualRuntimeManifest(old,VISUAL_RUNTIME_CAPABILITY,undefined,scope);assert.ok(v1);assert.deepEqual(v1.videoAssets,[]);assert.equal(readVisualRuntimeManifest(old,VISUAL_RUNTIME_CAPABILITY,[],scope),null);
 const g=safe();g.nodes[1].data.config.header={kind:'video',mediaId:'saved-video'};
 assert.match(reviewVisualRuntime(g).issues.join(' '),/literal text/);
 assert.deepEqual(reviewVisualRuntime(g,VISUAL_VIDEO_RUNTIME_CAPABILITY).issues,[]);
 const binding={schema:1,scope,id:'saved-video',recordRevision:'0'.repeat(64),generation:'12345',sha256:'1'.repeat(64),mimeType:'video/mp4',size:28,name:'sample.mp4'};
 const assets=[{nodeId:'a',binding}],m=readVisualRuntimeManifest(g,VISUAL_VIDEO_RUNTIME_CAPABILITY,assets,scope);assert.ok(m);assert.equal(m.videoAssets.length,1);assert.notEqual(m.runtimeDigest,v1.runtimeDigest);
 for(const a of [undefined,[],[...assets,...assets],[{nodeId:'b',binding}],[{nodeId:'a',binding:{...binding,id:'other'}}],[{nodeId:'a',binding:{...binding,scope:{...scope,phoneNumberId:'999'}}}],[{nodeId:'a',binding:{...binding,url:'https://example.com'}}]])assert.equal(readVisualRuntimeManifest(g,VISUAL_VIDEO_RUNTIME_CAPABILITY,a,scope),null);
 const changed=readVisualRuntimeManifest(g,VISUAL_VIDEO_RUNTIME_CAPABILITY,[{nodeId:'a',binding:{...binding,generation:'12346'}}],scope);assert.notEqual(changed.runtimeDigest,m.runtimeDigest);
 g.nodes[2].data.config.header={kind:'image',mediaId:'other'};assert.match(reviewVisualRuntime(g,VISUAL_VIDEO_RUNTIME_CAPABILITY).issues.join(' '),/literal text/);
 g.nodes[2].data.config.header={kind:'none',mediaId:''};g.nodes[1].data.config.body='Hello {{customer.name}}';assert.match(reviewVisualRuntime(g,VISUAL_VIDEO_RUNTIME_CAPABILITY).issues.join(' '),/literal text/);
});
