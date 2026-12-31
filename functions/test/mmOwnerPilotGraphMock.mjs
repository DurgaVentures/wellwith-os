/** Native Functions emulator only. All Meta traffic intercepted; no external request. */
import assert from 'node:assert/strict';import {appendFileSync} from 'node:fs';
if(process.env.MM_PILOT_GRAPH_MOCK!=='1'||process.env.GCLOUD_PROJECT!=='demo-mm-pilot-transport'||!process.env.MM_MOCK_TRACE)throw Error('Synthetic Meta mock only');
const real=globalThis.fetch;
globalThis.fetch=async(input,init)=>{
 const u=new URL(typeof input==='string'||input instanceof URL?input:input.url);
 if(u.hostname!=='graph.facebook.com')return real(input,init);
 assert.equal(u.protocol,'https:');assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer synthetic-fixture');
 const method=init?.method??'GET',path=u.pathname;appendFileSync(process.env.MM_MOCK_TRACE,JSON.stringify({method,path})+'\n');
 if(method==='GET'&&path==='/v27.0/1024692244044681/message_templates')return Response.json({data:[{id:'1001',name:'fixture_mm_test',language:'en',category:'MARKETING',status:'APPROVED',parameter_format:'POSITIONAL',components:[{type:'BODY',text:'Synthetic owner test only.'}]}]});
 if(method==='GET'&&path==='/v27.0/1024692244044681')return Response.json({id:'1024692244044681',marketing_messages_onboarding_status:'ONBOARDED'});
 if(method==='GET'&&path==='/v27.0/1024692244044681/phone_numbers')return Response.json({data:[{id:'999'}]});
 if(method==='POST'&&path==='/v27.0/999/marketing_messages'){
  const body=JSON.parse(init.body);assert.equal(body.to,'919000000001');assert.equal(body.product_policy,'STRICT');assert.equal(body.template.name,'fixture_mm_test');assert.match(body.biz_opaque_callback_data,/^ww-mm-owner:[a-f0-9]{64}$/);
  appendFileSync(process.env.MM_MOCK_TRACE,JSON.stringify({attempt:body.biz_opaque_callback_data})+'\n');
  throw Error('Synthetic ambiguous provider acceptance; no actual provider traffic');
 }
 throw Error('Blocked unexpected Meta test request '+method+' '+path);
};
