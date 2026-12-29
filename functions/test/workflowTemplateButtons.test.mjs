import test from 'node:test';
import assert from 'node:assert/strict';
import {projectWorkflowTemplateButtons} from '../lib/whatsapp/workflowTemplateButtons.js';
test('approved catalogue projects ordered quick replies and external buttons without private target, payload or examples',()=>{
 const metadata=projectWorkflowTemplateButtons('APPROVED',[{type:'BODY',text:'Synthetic template'},{type:'BUTTONS',buttons:[{type:'QUICK_REPLY',text:'Order now',payload:'private'},{type:'URL',text:'Visit',url:'https://example.invalid/private'},{type:'QUICK_REPLY',text:'Talk to us'},{type:'PHONE_NUMBER',text:'Call',phone_number:'private'},{type:'OTP',text:'Code',example:'private'}]}]);
 assert.deepEqual(metadata,{buttonMetadataState:'available',workflowButtons:[{index:0,kind:'reply',label:'Order now'},{index:1,kind:'external_url',label:'Visit'},{index:2,kind:'reply',label:'Talk to us'},{index:3,kind:'phone',label:'Call'},{index:4,kind:'unsupported',label:'Code'}]});assert.equal(JSON.stringify(metadata).includes('private'),false);
});
test('no buttons, non-approved, malformed duplicate or unsupported shape cannot imply an actual reply',()=>{
 assert.deepEqual(projectWorkflowTemplateButtons('APPROVED',[{type:'BODY'}]),{buttonMetadataState:'none',workflowButtons:[]});
 for(const components of [null,[null],[{type:'BUTTONS',buttons:[]}],[{type:'BUTTONS',buttons:[{type:'QUICK_REPLY',text:'bad\nlabel'}]}],[{type:'BUTTONS',buttons:[{type:'QUICK_REPLY',text:'x'.repeat(121)}]}],[{type:'BUTTONS',buttons:Array(11).fill({type:'QUICK_REPLY',text:'Hi'})}],[{type:'BUTTONS',buttons:[{type:'QUICK_REPLY',text:'Hi'}]},{type:'BUTTONS',buttons:[{type:'QUICK_REPLY',text:'Other'}]}]])assert.deepEqual(projectWorkflowTemplateButtons('APPROVED',components),{buttonMetadataState:'unavailable',workflowButtons:[]});
 assert.deepEqual(projectWorkflowTemplateButtons('PENDING',[{type:'BUTTONS',buttons:[{type:'QUICK_REPLY',text:'Hi'}]}]),{buttonMetadataState:'unavailable',workflowButtons:[]});
});
