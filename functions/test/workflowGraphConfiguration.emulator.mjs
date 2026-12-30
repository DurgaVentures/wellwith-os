import assert from 'node:assert/strict';
import test from 'node:test';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {graphProofReader,manageGraphConfiguration,GRAPH_EXECUTION_ENABLED} from '../lib/whatsapp/workflowGraphConfiguration.js';
const project='demo-wa-graph-publication',host='127.0.0.1:18562';
if(process.env.GCLOUD_PROJECT!==project||process.env.FIRESTORE_EMULATOR_HOST!==host)throw Error('Isolated emulator only');
const app=initializeApp({projectId:project},'graph-publication-test'),db=getFirestore(app);
const scope={accountId:'100',phoneNumberId:'101'},owner='owner-fixture',other='second-owner',denied='cashier-fixture';
const source={id:'1001',name:'fixture_source',language:'en',status:'APPROVED',components:[{type:'BODY',text:'Choose'},{type:'BUTTONS',buttons:[{type:'QUICK_REPLY',text:'Continue'},{type:'URL',text:'Website',url:'https://example.invalid'}]}]};
const action={id:'1002',name:'fixture_reply',language:'en',status:'APPROVED',components:[{type:'BODY',text:'Hello {{1}}'}]};
const graph={schemaVersion:1,mode:'local-preview',id:'fixture-graph',name:'Fixture',template:{id:'1001',name:'fixture_source',language:'en',buttons:[{index:0,kind:'reply',label:'Continue'},{index:1,kind:'external_url',label:'Website'}]},nodes:[{id:'reply',kind:'send_template',config:{templateId:'1002',templateName:'fixture_reply',language:'en',bodyVariableCount:1,parameters:[{slot:1,variable:'name'}]}},{id:'end',kind:'end',config:{}}],edges:[{id:'e1',from:'source',port:'reply:0',to:'reply'},{id:'e2',from:'reply',port:'next',to:'end'}]};
let now=Date.now(),calls=0,changed=false;
const reader=graphProofReader(scope,'synthetic-token',async(url,options)=>{
 calls++;assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(url.hostname,'graph.facebook.com');assert.equal(url.pathname,'/v27.0/100/message_templates');
 const row=url.searchParams.get('name')===source.name?source:action;
 return new Response(JSON.stringify({data:[changed&&row===action?{...row,components:[{type:'BODY',text:'Changed {{1}}'}]}:row]}),{status:200});
});
const call=(uid,input)=>manageGraphConfiguration(db,uid,input,reader,()=>now);
const req=(action,requestId,expectedRevision,extra={})=>({action,graphId:graph.id,requestId,expectedRevision,...extra});
test('role, exact configuration, provider changes, compare-and-swap, replay, immutable versions and pause',async()=>{
 try{
  assert.equal(GRAPH_EXECUTION_ENABLED,false);
  await Promise.all([[owner,'owner'],[other,'super_admin'],[denied,'cashier']].map(([uid,role])=>db.doc('users/'+uid).set({role,status:'active'})));
  await assert.rejects(()=>call(denied,{action:'status',graphId:graph.id}),/Owner or Super Admin/);
  assert.equal(calls,0);
  const initial=await call(owner,{action:'status',graphId:graph.id});assert.equal(initial.revision,0);
  const save=req('save','save1',0,{draft:graph});const saved=await call(owner,save);assert.equal(saved.revision,1);assert.equal(saved.executionEnabled,false);assert.equal((await call(other,{action:'list'})).configurations[0].graphId,graph.id);await assert.rejects(()=>call(denied,{action:'list'}),/Owner or Super Admin/);
  assert.equal((await call(owner,save)).replayed,true);
  await assert.rejects(()=>call(owner,{...save,draft:{...graph,name:'Different'}}),/Request already used/);
  const review=await call(owner,req('review','review1',1));assert.equal(review.approvedTemplateCount,2);assert.equal(review.state,'draft');assert.equal(calls,2);
  const publish=req('publish','publish1',1,{reviewToken:review.reviewToken,confirmed:true});
  await assert.rejects(()=>call(other,publish),/Review expired/);
  changed=true;await assert.rejects(()=>call(owner,publish),/Review expired/);changed=false;
  const published=await call(owner,publish);assert.equal(published.state,'published_configuration');assert.equal(published.publicationVersion,1);assert.equal(published.executionEnabled,false);assert.equal(published.customerEnrollmentEnabled,false);
  const snapshot=(await db.doc('whatsappGraphConfigurations/'+graph.id+'/versions/1').get()).data();assert.equal(snapshot.draft.name,'Fixture');assert.equal(snapshot.executionEnabled,false);
  const before=calls;assert.equal((await call(owner,publish)).replayed,true);assert.equal(calls,before);
  await assert.rejects(()=>call(owner,req('save','save2',2,{draft:graph})),/Pause before editing/);
  const paused=await call(other,req('pause','pause1',2));assert.equal(paused.state,'paused');assert.equal(paused.epoch,2);
  assert.deepEqual((await db.doc('whatsappGraphConfigurations/'+graph.id+'/versions/1').get()).data(),snapshot);
  await assert.rejects(()=>call(owner,req('review','stale',2)),/Refresh or pause/);
  const saved2=await call(owner,req('save','save3',3,{draft:{...graph,name:'New version'}}));assert.equal(saved2.revision,4);
  const reviewed2=await call(owner,req('review','review2',4));now+=300001;
  await assert.rejects(()=>call(owner,req('publish','publish2',4,{reviewToken:reviewed2.reviewToken,confirmed:true})),/Review expired/);
  const reviewed3=await call(owner,req('review','review3',4));
  const competing=await Promise.allSettled([call(owner,req('publish','publish3',4,{reviewToken:reviewed3.reviewToken,confirmed:true})),call(owner,req('publish','publish4',4,{reviewToken:reviewed3.reviewToken,confirmed:true}))]);
  assert.equal(competing.filter(x=>x.status==='fulfilled').length,1);
  assert.equal((await db.doc('whatsappGraphConfigurations/'+graph.id+'/versions/2').get()).exists,true);
  await db.doc('users/'+owner).update({status:'inactive'});
  await assert.rejects(()=>call(owner,publish),/Owner or Super Admin/);
  for(const name of ['whatsappConversations','leads','customers','sales','whatsappGraphRuntimeHeads','whatsappGraphOutboundReservations','whatsappGraphSignedEvidence','whatsappPaymentLinkConfirmations'])assert.equal((await db.collection(name).limit(1).get()).empty,true);
 }finally{await deleteApp(app);}
});
test('provider catalogue strict metadata and bounded failures',async()=>{
 for(const result of [{data:[{...source,status:'REJECTED'}]},{data:[source,source]},{data:[source],paging:{next:'https://example.invalid'}},{data:[{...source,components:[{type:'BUTTONS',buttons:[{type:'QUICK_REPLY',text:'Wrong'}]}]}]}]){
  const r=graphProofReader(scope,'fixture-token',async()=>new Response(JSON.stringify(result),{status:200}));
  await assert.rejects(()=>r(graph),/template|Template/);
 }
 const r=graphProofReader(scope,'fixture-token',async()=>new Response('x'.repeat(192001),{status:200}));
 await assert.rejects(()=>r(graph),/Could not verify/);
});
