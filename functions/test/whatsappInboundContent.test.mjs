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
