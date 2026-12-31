import assert from 'node:assert/strict';import {appendFileSync,readFileSync} from 'node:fs';
if(process.env.VISUAL_OWNER_GRAPH_MOCK!=='1'||process.env.GCLOUD_PROJECT!=='demo-visual-owner-transport'||!process.env.VISUAL_OWNER_TRACE)throw Error('Synthetic visual owner transport only');
const real=globalThis.fetch;
globalThis.fetch=async(input,init)=>{
 const u=new URL(typeof input==='string'||input instanceof URL?input:input.url);
 if(u.hostname!=='graph.facebook.com')return real(input,init);
 assert.equal(u.protocol,'https:');assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer synthetic-fixture');assert.equal(init?.method,'POST');
 if(u.pathname==='/v27.0/999/media'){assert.equal(init.body.get('messaging_product'),'whatsapp');assert.equal(init.body.get('type'),'video/mp4');const f=init.body.get('file');assert.equal(f.size,28);assert.equal(f.type,'video/mp4');appendFileSync(process.env.VISUAL_OWNER_TRACE,JSON.stringify({kind:'media'})+'\n');return Response.json({id:'1234567'});}
 if(u.pathname==='/v27.0/999/messages'){const wire=JSON.parse(init.body);assert.equal(wire.to,'919000000001');assert.equal(wire.type,'interactive');assert.match(wire.biz_opaque_callback_data,/^ww-visual-v1:[a-f0-9]{64}$/);let count=0;try{count=readFileSync(process.env.VISUAL_OWNER_TRACE,'utf8').split('\n').filter(Boolean).map(JSON.parse).filter(x=>x.kind==='message').length;}catch{}
 const wamid='wamid.syntheticVisualOwner'+(count+1);appendFileSync(process.env.VISUAL_OWNER_TRACE,JSON.stringify({kind:'message',wire,wamid})+'\n');return Response.json({contacts:[{wa_id:wire.to}],messages:[{id:wamid}]});}
 throw Error('Unexpected blocked provider path '+u.pathname);
};
