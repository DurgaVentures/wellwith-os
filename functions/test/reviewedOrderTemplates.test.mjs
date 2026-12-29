import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewedTemplateProvider, runReviewedTemplateSubmission } from '../src/whatsapp/reviewedOrderTemplateOrchestration.ts';
import { REVIEWED_ORDER_TEMPLATES, buildTemplatePayload, assertReviewedTemplateNameAvailable } from '../src/whatsapp/reviewedOrderTemplates.ts';
const input=spec=>({name:spec.name,category:'UTILITY',language:'en',body:spec.body,reviewedOrderTemplate:true});
test('exact five requested stages, no confirmed or media variant',()=>{
 assert.deepEqual(REVIEWED_ORDER_TEMPLATES.map(s=>s.label),['Payment received','Ready to pack','Packed','Dispatched','Delivered']);
 assert.equal(REVIEWED_ORDER_TEMPLATES[1].body,'Your WELLWITH order {{1}} is ready for packing.');
 assert.ok(REVIEWED_ORDER_TEMPLATES[0].body.includes('We are checking stock and will notify you when it is ready to pack.'));
 for(const spec of REVIEWED_ORDER_TEMPLATES) {
   const p=buildTemplatePayload(input(spec));
   assert.equal(p.parameter_format,'POSITIONAL'); assert.equal(p.components.length,1);
   const slots=[...spec.body.matchAll(/\{\{(\d+)\}\}/g)].map(m=>Number(m[1]));
   assert.deepEqual(slots,spec.examples.map((_,i)=>i+1));
   assert.deepEqual(p.components[0].example.body_text,[[...spec.examples]]);
 }
});
test('reserved names require exact acknowledgement and content',()=>{
 for(const spec of REVIEWED_ORDER_TEMPLATES) {
  for(const change of [{reviewedOrderTemplate:false},{reviewedOrderTemplate:undefined},{body:spec.body+'x'},{category:'MARKETING'},{language:'hi'}]) assert.throws(()=>buildTemplatePayload({...input(spec),...change}));
 }
});
test('manual template payload unchanged and preset spoof rejected',()=>{
 const manual={name:'manual_template',category:'MARKETING',language:'en',body:'Hello'};
 assert.deepEqual(buildTemplatePayload(manual),{name:manual.name,category:manual.category,language:manual.language,components:[{type:'BODY',text:'Hello'}]});
 assert.throws(()=>buildTemplatePayload({...manual,reviewedOrderTemplate:true}));
});
test('duplicate and unknown list response fail closed, including paging',()=>{
 const n=REVIEWED_ORDER_TEMPLATES[0].name;
 for(const result of [null,{}, {data:[null]}, {data:[{id:1}]},{data:[],paging:{next:'cursor'}},{data:[{name:n,status:'PENDING'}]},{data:[{name:n,status:'REJECTED'}]}]) assert.throws(()=>assertReviewedTemplateNameAvailable(result,n));
 assert.doesNotThrow(()=>assertReviewedTemplateNameAvailable({data:[]},n));
 assert.doesNotThrow(()=>assertReviewedTemplateNameAvailable({data:[{name:'other'}]},n));
});

test('actual provider orchestration: exact endpoint, synthetic body, preflight before claim and one POST',async()=>{
 const spec=REVIEWED_ORDER_TEMPLATES[0],payload=buildTemplatePayload(input(spec)),events=[];
 const provider=reviewedTemplateProvider({token:'fake',wabaId:'42',name:spec.name,payload},async (url,options)=>{
  const u=new URL(url);assert.equal(u.origin,'https://graph.facebook.com');assert.equal(u.pathname,'/v27.0/42/message_templates');
  assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer fake');assert.equal(u.searchParams.has('access_token'),false);
  if(options.method==='POST'){events.push('post');assert.deepEqual(JSON.parse(options.body),payload);return Response.json({id:'123'});}
  events.push('catalogue');assert.equal(u.searchParams.get('name'),spec.name);return Response.json({data:[]});
 });
 const result=await runReviewedTemplateSubmission({catalogue:provider.catalogue,assertAvailable:r=>assertReviewedTemplateNameAvailable(r,spec.name),claim:async()=>{events.push('claim');return 'receipt';},submit:provider.submit,recordOutcome:async (receipt,id)=>{assert.equal(receipt,'receipt');assert.equal(id,'123');events.push('outcome');}});
 assert.deepEqual(result,{id:'123'});assert.deepEqual(events,['catalogue','claim','post','outcome']);
});
test('actual orchestration: duplicate/failed list and denied role never POST; unknown POST survives retry and concurrent entry',async()=>{
 const spec=REVIEWED_ORDER_TEMPLATES[0],payload=buildTemplatePayload(input(spec));
 let rows=[],status=200,claimed=false,deny=false,post=0,outcomes=[];
 const provider=reviewedTemplateProvider({token:'fake',wabaId:'42',name:spec.name,payload},async(url,options)=>{
  if(options.method==='POST'){post++;throw Error('mock lost response');}
  return Response.json({data:rows},{status});
 });
 const call=()=>runReviewedTemplateSubmission({catalogue:provider.catalogue,assertAvailable:r=>assertReviewedTemplateNameAvailable(r,spec.name),claim:async()=>{if(deny)throw Error('role denied');if(claimed)throw Error('already attempted');claimed=true;return 'receipt';},submit:provider.submit,recordOutcome:async (_,id)=>{outcomes.push(id);}});
 rows=[{name:spec.name}];await assert.rejects(call,/already exists/);assert.equal(claimed,false);
 rows=[];status=503;await assert.rejects(call,/Could not verify/);assert.equal(claimed,false);
 status=200;deny=true;await assert.rejects(call,/role denied/);assert.equal(claimed,false);assert.equal(post,0);
 deny=false;const pair=await Promise.allSettled([call(),call()]);
 assert.equal(pair.filter(r=>r.status==='fulfilled').length,1);assert.equal(post,1);assert.deepEqual(outcomes,[null]);
 await assert.rejects(call,/already attempted/);assert.equal(post,1);
});
