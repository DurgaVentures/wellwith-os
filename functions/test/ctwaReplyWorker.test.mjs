import assert from 'node:assert/strict';
import {test} from 'node:test';
import {sendCtwaServiceReply} from '../lib/whatsapp/ctwaReplyWorker.js';
import {servicePayload} from '../lib/whatsapp/ctwaPrepaidConversationPlan.js';
const to='919000000001',line='1234',token='synthetic-only',payload=servicePayload(to,'Synthetic reviewed welcome',['ww_order_now','ww_talk_team']);
const response=(waId=to,id='wamid.synthetic_abc')=>Response.json({messaging_product:'whatsapp',contacts:[{wa_id:waId}],messages:[{id}]});
test('reviewed recipient, exact ordinary payload, one bounded provider acceptance and no redirects',async()=>{
 let calls=0;const f=async(url,opts)=>{calls++;assert.equal(url,'https://graph.facebook.com/v27.0/1234/messages');assert.equal(opts.method,'POST');assert.equal(opts.redirect,'error');assert.equal(opts.headers.Authorization,'Bearer synthetic-only');assert.deepEqual(JSON.parse(opts.body),payload);return response();};
 assert.equal(await sendCtwaServiceReply(line,payload,token,f),'wamid.synthetic_abc');assert.equal(calls,1);
});
test('foreign or missing recipient, multiple IDs or malformed WAMID are uncertain',async()=>{
 for(const res of [response('919000000002'),Response.json({messages:[{id:'wamid.synthetic'}]}),Response.json({contacts:[{wa_id:to},{wa_id:to}],messages:[{id:'wamid.synthetic'}]}),Response.json({contacts:[{wa_id:to}],messages:[{id:'wamid.a'},{id:'wamid.b'}]}),response(to,'wamid.bad /')])await assert.rejects(sendCtwaServiceReply(line,payload,token,async()=>res),/Provider acceptance unverified/);
});
test('oversized, non-JSON, redirect/status and fetch rejection do not permit retry acceptance',async()=>{
 for(const res of [new Response('x'.repeat(65537)),new Response('not-json'),new Response('',{status:302}),new Response('',{status:503})])await assert.rejects(sendCtwaServiceReply(line,payload,token,async()=>res),/Provider acceptance unverified/);
 await assert.rejects(sendCtwaServiceReply(line,payload,token,async()=>{throw Error('redirect denied')}),/redirect denied/);
});
test('CTA URL, foreign payload type, wrong button or invalid recipient rejected before network',async()=>{
 let calls=0;const f=async()=>{calls++;return response();};
 for(const p of [{...payload,to:'invalid'},{...payload,type:'template'},{...payload,interactive:{type:'cta_url'}},{...payload,interactive:{...payload.interactive,action:{buttons:[{type:'reply',reply:{id:'ww_test_order',title:'Order Now'}}]}}}])await assert.rejects(sendCtwaServiceReply(line,p,token,f),/Provider acceptance unverified/);
 assert.equal(calls,0);
});
test('generic-only custom labels remain bounded and exact; protected CTWA transport still rejects them',async()=>{
 const {sendGenericWelcomeReply}=await import('../lib/whatsapp/ctwaReplyWorker.js');
 const {greetingPayload}=await import('../lib/whatsapp/greetingModel.js');
 const custom=greetingPayload(to,{body:'Synthetic custom welcome',buttons:[{id:'ww_order_now',title:'Buy here'},{id:'ww_talk_team',title:'Call me'}]});
 let calls=0;const f=async(url,opts)=>{calls++;assert.equal(url,'https://graph.facebook.com/v27.0/1234/messages');assert.deepEqual(JSON.parse(opts.body),custom);return response();};
 assert.equal(await sendGenericWelcomeReply(line,custom,token,f),'wamid.synthetic_abc');
 await assert.rejects(sendCtwaServiceReply(line,custom,token,f),/Provider acceptance unverified/);
 for(const broken of [{...custom,type:'template'},{...custom,to:'invalid'},{...custom,interactive:{...custom.interactive,action:{buttons:[{type:'reply',reply:{id:'ww_confirm_order',title:'Pay'}}]}}},{...custom,interactive:{...custom.interactive,action:{buttons:[{type:'reply',reply:{id:'ww_order_now',title:'X'.repeat(21)}}]}}}])await assert.rejects(sendGenericWelcomeReply(line,broken,token,f),/Provider acceptance unverified/);
 assert.equal(calls,1);
});
