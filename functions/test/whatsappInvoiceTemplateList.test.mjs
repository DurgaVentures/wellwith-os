import {test} from 'node:test';import assert from 'node:assert/strict';import {listEligibleInvoiceTemplates} from '../lib/whatsapp/invoiceProvider.js';import {WHATSAPP_BUSINESS_ACCOUNT_ID} from '../lib/whatsapp/templateSync.js';
test('owner-facing list exposes only approved exact utility document templates, complete catalog only, never sends',async()=>{
 const ok={id:'12345',name:'invoice_pdf',language:'en',category:'UTILITY',status:'APPROVED',components:[{type:'HEADER',format:'DOCUMENT'},{type:'BODY',text:'Your invoice {{1}} is attached.'}]};
 let calls=0;const read=async(url,opts)=>{calls++;assert.equal(new URL(url).pathname,'/v27.0/'+WHATSAPP_BUSINESS_ACCOUNT_ID+'/message_templates');assert.equal(opts.method,undefined);assert.equal(opts.redirect,'error');
 return new Response(JSON.stringify({data:[ok,{...ok,id:'222',name:'bad',status:'REJECTED'},{...ok,id:'333',name:'text',components:[{type:'BODY',text:'Invoice {{1}}'}]},{...ok,id:'444',name:'duplicate'},{...ok,id:'555',name:'duplicate'}]}));};
 assert.deepEqual(await listEligibleInvoiceTemplates('synthetic-only',read),[{templateId:'12345',name:'invoice_pdf',language:'en',body:'Your invoice {{1}} is attached.'}]);assert.equal(calls,1);
 await assert.rejects(listEligibleInvoiceTemplates('synthetic-only',async()=>new Response(JSON.stringify({data:[ok],paging:{next:'not-followed'}}))),/incomplete/);
});
