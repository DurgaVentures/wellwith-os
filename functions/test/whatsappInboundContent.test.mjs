import { test } from 'node:test';
import assert from 'node:assert/strict';
import { messageContent,messagePreview } from '../lib/whatsapp/messageContent.js';
import { unavailableMessage,displayReceivedMessage } from '../../src/modules/whatsapp/messageDisplay.ts';
test('provider unsupported event retains diagnostic numeric codes, never fabricates content',()=>{
 const content=messageContent({type:'unsupported',errors:[{code:131051,title:'synthetic private raw detail'},{code:131051},{code:'bad'}],text:{body:'not an actual supported text event'}});
 assert.deepEqual(content,{type:'unsupported',unavailable:true,providerCodes:[131051]});
 assert.equal(messagePreview(content),'Message unavailable');
 assert.equal(unavailableMessage({type:'unsupported',content}),true);
 assert.equal(displayReceivedMessage({type:'unsupported',content}),'Message content unavailable');
 assert.equal(unavailableMessage({type:'unsupported',content:{type:'unsupported'}}),true);
 assert.equal(displayReceivedMessage({type:'unsupported',content:{type:'unsupported'}}),'Message content unavailable');
 assert.equal(unavailableMessage({type:'text',content:{text:'unsupported message'}}),false);
 assert.equal(displayReceivedMessage({type:'text',content:{text:'unsupported message'}}),'unsupported message');
});
test('supported text, button, interactive reply and media fields are unchanged',()=>{
 const examples=[
  [{type:'text',text:{body:'Hello'}},{type:'text',text:'Hello'}],
  [{type:'button',button:{text:'Reorder',payload:'reorder'}},{type:'button',text:'Reorder',payload:'reorder'}],
  [{type:'interactive',interactive:{button_reply:{id:'reorder',title:'Reorder'}}},{type:'interactive',text:'Reorder',replyId:'reorder'}],
  [{type:'image',image:{id:'media',mime_type:'image/jpeg',caption:'photo'}},{type:'image',mediaId:'media',mimeType:'image/jpeg',caption:'photo',fileName:''}]
 ];
 for(const [input,expected] of examples)assert.deepEqual(messageContent(input),expected);
});
test('reaction and existing shared-location records have readable content without a provider call',()=>{
 const c=messageContent({type:'reaction',reaction:{emoji:'👍',message_id:'wamid.synthetic'}});
 assert.deepEqual(c,{type:'reaction',emoji:'👍',reactionMessageId:'wamid.synthetic'});
 assert.equal(messagePreview(c),'Reaction: 👍');
 assert.equal(displayReceivedMessage({type:'reaction',content:c}),'Reaction: 👍');
 assert.equal(displayReceivedMessage({type:'location',content:{latitude:12.85,longitude:74.85,name:'Synthetic place'}}),'Shared location: Synthetic place · 12.850000, 74.850000');
 assert.equal(displayReceivedMessage({type:'location',content:{latitude:NaN,longitude:Infinity}}),'Location message');
 assert.equal(displayReceivedMessage({type:'unknown',content:{type:'unknown'}}),'Message content unavailable');
});

import {createHash} from 'node:crypto';
import {receivedAttachment,preferredCustomerName} from '../../src/modules/whatsapp/messageDisplay.ts';
import {getBoundInboundMedia,retrieveInboundMedia,safeMediaUrl} from '../lib/whatsapp/inboundMedia.js';
test('registered name only when verified caller provides it; fallback to profile and number, no empty media bubbles',()=>{
 assert.equal(preferredCustomerName('919000000001','919000000001','Verified fixture'),'Verified fixture');
 assert.equal(preferredCustomerName('WhatsApp alias','919000000001',''),'WhatsApp alias');
 assert.equal(preferredCustomerName('  ','919000000001'),'919000000001');
 for(const type of ['image','video','audio','document','sticker']){
   const content=messageContent({type,[type]:{id:'123',caption:'',filename:'fixture.pdf'}});
   const msg={type,direction:'inbound',content};
   assert.ok(receivedAttachment(msg)?.available);
   assert.ok(displayReceivedMessage(msg).trim());
   assert.equal(receivedAttachment({...msg,direction:'outbound'}),null);
 }
 assert.equal(receivedAttachment({type:'image',direction:'inbound',content:{}}).available,false);
});
const hash=s=>createHash('sha256').update(s).digest('hex');
const phone='987654321',wa='919000000001',wamid='wamid.fixture',cid=hash(phone+':'+wa),mid=hash(phone+':'+wamid);
const message={phoneNumberId:phone,waId:wa,wamid,direction:'inbound',type:'document',content:{type:'document',mediaId:'123',mimeType:'application/pdf',fileName:'../fixture.pdf'}};
const fakeDb=(conversation={phoneNumberId:phone,waId:wa},item=message)=>({doc:path=>({get:async()=>({data:()=>path==='whatsappConversations/'+cid?conversation:undefined}),collection:()=>({doc:id=>({get:async()=>({data:()=>id===mid?item:undefined})})})})});
test('incoming media is bound to real stored message, sender, configured phone, and direction',async()=>{
 const stored=await getBoundInboundMedia(fakeDb(),cid,mid,phone);
 assert.equal(stored.mediaId,'123');
 for(const [db,c,m,p] of [[fakeDb(),cid,mid,'888'],[fakeDb(),cid,'f'.repeat(64),phone],[fakeDb(),cid,'../x',phone],[fakeDb(), 'f'.repeat(64),mid,phone],[fakeDb(undefined,{...message,direction:'outbound'}),cid,mid,phone],[fakeDb(undefined,{...message,waId:'919000000002'}),cid,mid,phone],[fakeDb(undefined,{...message,content:{...message.content,mediaId:'https://evil.test'}}),cid,mid,phone]]){
  await assert.rejects(getBoundInboundMedia(db,c,m,p),error=>['not-found','invalid-argument'].includes(error.code));
 }
});
test('authorized provider retrieval validates exact metadata and never follows non-Meta or redirected URLs',async()=>{
 const stored=await getBoundInboundMedia(fakeDb(),cid,mid,phone),bytes=Buffer.from('%PDF-synthetic');
 const info={id:'123',url:'https://lookaside.fbsbx.com/whatsapp_business/attachments/?fixture=1',mime_type:'application/pdf',file_size:bytes.length,sha256:hash(bytes)};
 let calls=[];
 const mock=async(url,opts)=>{calls.push({url:String(url),authorization:opts.headers.Authorization,redirect:opts.redirect});return calls.length===1?Response.json(info):new Response(bytes,{headers:{'content-type':'application/pdf'}});};
 const result=await retrieveInboundMedia(stored,phone,'fake-token',mock);
 assert.deepEqual(Buffer.from(result.base64,'base64'),bytes);
 assert.equal(result.mimeType,'application/pdf');
 assert.equal(result.fileName,'_fixture.pdf');
 assert.equal(calls.length,2);
 assert.ok(calls.every(c=>c.redirect==='error'&&c.authorization==='Bearer fake-token'));
 assert.match(calls[0].url,/^https:\/\/graph\.facebook\.com\/v27\.0\/123\?phone_number_id=987654321$/);
 for(const url of ['http://lookaside.fbsbx.com/x','https://lookaside.fbsbx.com.evil.test/x','https://evil.test/x','https://user:pass@lookaside.fbsbx.com/x','https://lookaside.fbsbx.com:444/x'])
  assert.throws(()=>safeMediaUrl(url),/unexpected download address/);
 for(const patch of [{id:'124'},{url:'https://evil.test/'},{mime_type:'text/html'},{file_size:21*1024*1024}]){
  let requests=0;await assert.rejects(retrieveInboundMedia(stored,phone,'fake-token',async()=>{requests++;return Response.json({...info,...patch});}));assert.equal(requests,1);
 }
 let requests=0;await assert.rejects(retrieveInboundMedia(stored,phone,'fake-token',async()=>{requests++;return requests===1?Response.json(info):new Response(bytes.subarray(0,2),{headers:{'content-type':'application/pdf'}});}),/Incomplete attachment/);
 await assert.rejects(retrieveInboundMedia(stored,phone,'fake-token',async()=>new Response('',{status:404})),/no longer available/);
});
