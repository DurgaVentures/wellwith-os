import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mp4Envelope,workflowVideoDigest,uploadReviewedWorkflowVideo} from '../lib/whatsapp/visualWorkflowVideoAsset.js';
const scope={accountId:'1024692244044681',phoneNumberId:'123456789'};
const make=()=>{const b=Buffer.alloc(28);b.writeUInt32BE(20);b.write('ftyp',4);b.write('isom',8);b.write('mp42',16);b.writeUInt32BE(8,20);b.write('mdat',24);return b};
const bytes=make(),h=v=>createHash('sha256').update(v).digest('hex');
const binding={schema:1,scope,id:'asset',recordRevision:'0'.repeat(64),generation:'12345',sha256:h(bytes),mimeType:'video/mp4',size:bytes.length,name:'sample.mp4'};
test('MP4 envelope is bounded and cannot be replaced by arbitrary or malformed bytes',()=>{
 assert.equal(mp4Envelope(bytes),true);
 for(const b of [Buffer.alloc(28),bytes.subarray(0,12),(()=>{const x=make();x.writeUInt32BE(9000);return x})(),(()=>{const x=make();x.write('junk',8);x.write('junk',16);return x})()])assert.equal(mp4Envelope(b),false);
});
test('binding digest includes generation, byte digest, asset revision and exact account/line',()=>{
 for(const b of [{...binding,generation:'12346'},{...binding,recordRevision:'1'.repeat(64)},{...binding,sha256:'1'.repeat(64)},{...binding,scope:{...scope,phoneNumberId:'123456788'}}])assert.notEqual(workflowVideoDigest(binding),workflowVideoDigest(b));
 for(const b of [{...binding,size:16777217},{...binding,generation:'090'},{...binding,url:'https://example.com'},{...binding,mimeType:'video/3gpp'}])assert.throws(()=>workflowVideoDigest(b));
});
test('one bounded media upload only, no messages or recipient and no real network',async()=>{
 let calls=0;
 const r=await uploadReviewedWorkflowVideo(scope,binding,bytes,'fake-token',async(url,init)=>{
  calls++;assert.equal(url,'https://graph.facebook.com/v27.0/123456789/media');assert.equal(init.method,'POST');assert.equal(init.redirect,'error');assert.ok(init.signal instanceof AbortSignal);assert.deepEqual([...init.body.keys()],['messaging_product','type','file']);
  assert.equal(init.body.get('type'),'video/mp4');assert.equal(init.body.get('file').name,'sample.mp4');assert.deepEqual(Buffer.from(await init.body.get('file').arrayBuffer()),bytes);
  return new Response(JSON.stringify({id:'987654321'}),{status:200});
 });assert.equal(calls,1);assert.deepEqual(r,{id:'987654321',bindingDigest:workflowVideoDigest(binding)});
});
test('wrong line, changed bytes, type, name, oversize and added URL fail before the provider',async()=>{
 let n=0;const post=async()=>{n++;throw Error('unexpected')};
 const changed=make();changed[27]=1;
 for(const args of [[{...scope,phoneNumberId:'123'},binding,bytes],[scope,binding,changed],[scope,{...binding,mimeType:'video/3gpp'},bytes],[scope,{...binding,name:'../bad'},bytes],[scope,{...binding,size:16777217},bytes],[scope,{...binding,url:'https://example.com'},bytes]])await assert.rejects(uploadReviewedWorkflowVideo(...args,'fake',post));
 assert.equal(n,0);
});
test('reject malformed, oversized, error and nonnumeric upload responses without retry or message',async()=>{
 const responses=[new Response('{}',{status:400}),new Response('{}'),new Response('{"id":"evil"}'),new Response('{"id":123}'),new Response('{"id":"123","url":"https://example.com"}'),new Response('x'.repeat(65537))];
 for(const response of responses){let n=0;await assert.rejects(uploadReviewedWorkflowVideo(scope,binding,bytes,'fake',async(url)=>{n++;assert.ok(url.endsWith('/media'));return response}));assert.equal(n,1)}
});
