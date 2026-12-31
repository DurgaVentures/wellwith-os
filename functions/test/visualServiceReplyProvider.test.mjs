import {test} from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {sendCtwaServiceReply} from '../lib/whatsapp/ctwaReplyWorker.js';
import {servicePayload} from '../lib/whatsapp/ctwaPrepaidConversationPlan.js';
import {sendVisualReviewedServiceReply,VISUAL_CALLBACK_PREFIX} from '../lib/whatsapp/visualServiceReplyProvider.js';
import {buildVisualServicePayload} from '../lib/whatsapp/visualSignedReplyAdapter.js';
const line='1234',to='919000000000',token='synthetic-only',hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex'),wamid='wamid.synthetic-provider';
function ok(){return new Response(JSON.stringify({contacts:[{wa_id:to}],messages:[{id:wamid}]}));}
function mockExact(expected,result=ok()){let count=0;return {fetcher:async(url,opts)=>{count++;assert.equal(url,'https://graph.facebook.com/v27.0/1234/messages');assert.equal(opts.method,'POST');assert.equal(opts.headers.Authorization,'Bearer '+token);assert.equal(opts.headers['Content-Type'],'application/json');assert.equal(opts.redirect,'error');assert.ok(opts.signal instanceof AbortSignal);assert.equal(opts.body,JSON.stringify(expected));return result;},calls:()=>count};}
test('legacy text and CTWA interactive body byte-identical, existing allowlist still rejects visual IDs',async()=>{
 for(const ids of [[],['ww_order_now','ww_product_info']]){
  const payload=servicePayload(to,'ನಮಸ್ಕಾರ!',ids),m=mockExact(payload);assert.equal(await sendCtwaServiceReply(line,payload,token,m.fetcher),wamid);assert.equal(m.calls(),1);
 }
 const visual=buildVisualServicePayload(to,'Hello',[{id:'a',title:'Again'}],()=> 'a'.repeat(32)).payload;let calls=0;await assert.rejects(sendCtwaServiceReply(line,visual,token,async()=>{calls++;return ok();}));assert.equal(calls,0);
});
function sealed(){
 const step={hops:2,outbound:{action:'buttons',nodeId:'reply',body:'Choose',buttons:[{id:'again',title:'Again'}]},terminal:null,awaitingReply:true},built=buildVisualServicePayload(to,step.outbound.body,step.outbound.buttons,()=> 'b'.repeat(32)),attemptId='c'.repeat(64),wirePayload={...built.payload,biz_opaque_callback_data:VISUAL_CALLBACK_PREFIX+attemptId};
 return {jobId:'a'.repeat(64),attemptId,scope:{accountId:'1024692244044681',phoneNumberId:line},waId:to,conversationId:'d'.repeat(64),workflowId:'workflow',version:1,epoch:1,runId:'e'.repeat(64),nodeId:'reply',eventAtMs:1700000000000,controlRevision:0,payload:built.payload,choices:built.choices,step,payloadDigest:hash([built.payload,built.choices,step]),wirePayload,sendPayloadDigest:hash(wirePayload)};
}
test('visual transport uses exact sealed callback + opaque buttons; no arbitrary body, callback, line, recipient or digest',async()=>{
 const a=sealed(),m=mockExact(a.wirePayload);assert.equal(await sendVisualReviewedServiceReply(line,a,token,m.fetcher),wamid);assert.equal(m.calls(),1);
 for(const mutate of [x=>x.payloadDigest='0'.repeat(64),x=>x.sendPayloadDigest='0'.repeat(64),x=>x.wirePayload.biz_opaque_callback_data='unsafe',x=>x.payload.interactive.body.text='other',x=>x.waId='919111111111',x=>x.attemptId='0'.repeat(64)]){
  const x=structuredClone(a);mutate(x);let calls=0;await assert.rejects(sendVisualReviewedServiceReply(line,x,token,async()=>{calls++;return ok();}));assert.equal(calls,0);
 }
 await assert.rejects(sendVisualReviewedServiceReply('9999',a,token,async()=>{throw Error('unexpected call');}),/seal/);
});
test('shared transport accepts only 1 verified recipient and WAMID, bounded JSON, no retries',async()=>{
 for(const response of [new Response('bad',{status:503}),new Response('x'.repeat(65537)),new Response('{'),new Response(JSON.stringify({contacts:[{wa_id:'919111111111'}],messages:[{id:wamid}]})),new Response(JSON.stringify({contacts:[{wa_id:to}],messages:[{id:wamid},{id:'wamid.other'}]})),new Response(JSON.stringify({contacts:[{wa_id:to}],messages:[{id:'unverified'}]}))]){
  const a=sealed(),m=mockExact(a.wirePayload,response);await assert.rejects(sendVisualReviewedServiceReply(line,a,token,m.fetcher),/Provider acceptance unverified/);assert.equal(m.calls(),1);
 }
});

test('historical MP4 helper closure includes the exact subsequent private media uploader after #736',async()=>{
 const {readFileSync,readdirSync}=await import('node:fs'),{resolve,dirname,relative}=await import('node:path'),{fileURLToPath}=await import('node:url');
 const root=fileURLToPath(new URL('../src/',import.meta.url)),all=[];
 const walk=dir=>{for(const entry of readdirSync(dir,{withFileTypes:true})){const p=resolve(dir,entry.name);if(entry.isDirectory())walk(p);else if(entry.name.endsWith('.ts'))all.push(p);}};walk(root);
 const map=new Map(all.map(p=>[p,readFileSync(p,'utf8')]));
 const changed=new Set(['whatsapp/automationWorkflowDrafts.ts','whatsapp/automationWorkflowPublication.ts','whatsapp/linearKeywordReplyWorker.ts','whatsapp/visualRuntimeControl.ts','whatsapp/visualRuntimeRelease.ts','whatsapp/visualServiceReplyProvider.ts','whatsapp/visualSignedSegmentPlan.ts','whatsapp/visualSignedWorkflowRuntime.ts','whatsapp/visualWorkflowVideoAsset.ts','whatsapp/whatsappServiceTransport.ts'].map(p=>resolve(root,p)));
 let grew=true;while(grew){grew=false;for(const [p,s] of map){if(changed.has(p)||relative(root,p)==='index.ts')continue;for(const m of s.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.[^'"]+)['"]/g)){const dest=resolve(dirname(p),m[1].replace(/\.js$/,'.ts'));if(changed.has(dest)){changed.add(p);grew=true;break;}}}}
 const registered=[...changed].flatMap(p=>[...(map.get(p)??'').matchAll(/export\s+const\s+(\w+)\s*=\s*on(?:Call|Request|DocumentCreated|DocumentUpdated|DocumentWritten)\s*\(/g)].map(m=>m[1])).sort();
 assert.match(map.get(resolve(root,'whatsapp/whatsappImageUpload.ts')), /import \{mp4Envelope\} from '\.\/visualWorkflowVideoAsset\.js'/);assert.deepEqual(registered,["acceptPaidOnlineOrder","createCustomerCheckoutOrder","dispatchQueuedCtwaReply","dispatchQueuedLinearKeywordReply","dispatchQueuedPrivateGraphReply","manageAutomationWorkflowDrafts","manageOnlineOrders","manageWhatsAppMedia","manageWhatsAppPrivateGraphPilot","razorpayCustomerWebhook","verifyCustomerCheckoutPayment","whatsappWebhook"]);
});
