import assert from 'node:assert/strict';import {appendFileSync,readFileSync} from 'node:fs';import {defaultAddressForm,buildAddressFlowSchema} from '../lib/whatsapp/visualAddressForm.js';
if(process.env.VISUAL_OWNER_GRAPH_MOCK!=='1'||process.env.GCLOUD_PROJECT!=='demo-visual-address-transport'||!process.env.VISUAL_OWNER_TRACE)throw Error('Synthetic visual address transport only');
const real=globalThis.fetch,flow='123456789',account='1024692244044681',schema=buildAddressFlowSchema({...defaultAddressForm(),providerFlowId:flow}),cdn='https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=mock&hash=fixture';
const trace=()=>{try{return readFileSync(process.env.VISUAL_OWNER_TRACE,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);}catch{return [];}};
const add=x=>appendFileSync(process.env.VISUAL_OWNER_TRACE,JSON.stringify(x)+'\n');
globalThis.fetch=async(input,init)=>{
 const u=new URL(typeof input==='string'||input instanceof URL?input:input.url);
 if(u.hostname==='lookaside.fbsbx.com'){assert.equal(u.href,cdn);assert.equal(init?.method,'GET');assert.equal(new Headers(init?.headers).get('Authorization'),null);add({kind:'asset'});return Response.json(trace().some(x=>x.kind==='drift')?{...schema,version:'7.2'}:schema);}
 if(u.hostname!=='graph.facebook.com')return real(input,init);
 assert.equal(u.protocol,'https:');assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer synthetic-fixture');
 if(u.pathname==='/v27.0/'+account+'/flows'){assert.equal(init?.method,'GET');return Response.json({data:[{id:flow,name:'Synthetic address form',status:'PUBLISHED'}]});}
 if(u.pathname==='/v27.0/'+flow){assert.equal(init?.method,'GET');return Response.json({id:flow,status:'PUBLISHED',json_version:'7.3',whatsapp_business_account:{id:account},validation_errors:[],health_status:{can_send_message:'AVAILABLE'}});}
 if(u.pathname==='/v27.0/'+flow+'/assets'){assert.equal(init?.method,'GET');return Response.json({data:[{asset_type:'FLOW_JSON',download_url:cdn}]});}
 if(u.pathname==='/v27.0/999/messages'){assert.equal(init?.method,'POST');const wire=JSON.parse(init.body);assert.equal(wire.to,'919000000001');assert.equal(wire.type,'interactive');assert.match(wire.biz_opaque_callback_data,/^ww-visual-v1:[a-f0-9]{64}$/);const count=trace().filter(x=>x.kind==='message').length,wamid='wamid.syntheticVisualAddress'+(count+1);add({kind:'message',wire,wamid});return Response.json({contacts:[{wa_id:wire.to}],messages:[{id:wamid}]});}
 throw Error('Unexpected blocked provider path '+u.pathname);
};
