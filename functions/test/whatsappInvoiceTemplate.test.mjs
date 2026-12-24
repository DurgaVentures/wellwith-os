import {test} from 'node:test';
import assert from 'node:assert/strict';
import {simulateInvoiceTemplate} from '../lib/whatsapp/invoiceTemplateSimulation.js';

const reviewed={accountId:'123',templateId:'456',name:'invoice_pdf',language:'en_IN',body:'Your invoice {{1}} is attached.'};
const template={id:'456',name:reviewed.name,language:reviewed.language,category:'UTILITY',status:'APPROVED',
  components:[{type:'HEADER',format:'DOCUMENT'},{type:'BODY',text:reviewed.body}]};
const catalog={accountId:'123',complete:true,templates:[template]};
const envelope=Buffer.from('%PDF-1.7\nfixture\n%%EOF\n');
test('simulation emits only a disabled field mapping',()=>{
  const result=simulateInvoiceTemplate(reviewed,catalog,envelope);
  assert.deepEqual(result,{simulation:true,sendEnabled:false,eligible:true,
    plan:{header:'DOCUMENT',mime:'application/pdf',bodySlot1:'saved invoiceNo',language:'en_IN'}});
});
test('hold on ambiguous approval, component drift, extra parameters, wrong account or non-PDF',()=>{
  const changed=patch=>({...catalog,templates:[{...template,...patch}]});
  for(const value of [{...catalog,complete:false},{...catalog,accountId:'321'},
    {...catalog,templates:[template,template]},changed({category:'MARKETING'}),changed({status:'PAUSED'}),
    changed({id:'789'}),changed({language:'kn'}),changed({name:'different'}),changed({parameter_format:'NAMED'}),
    changed({components:[{type:'HEADER',format:'IMAGE'},template.components[1]]}),
    changed({components:[template.components[0],{type:'BODY',text:'Pay {{1}} to {{2}}'}]}),
    changed({components:[...template.components,{type:'BUTTONS'}]})]){
    assert.equal(simulateInvoiceTemplate(reviewed,value,envelope).eligible,false);
  }
  assert.equal(simulateInvoiceTemplate(reviewed,catalog,Buffer.from('test')).eligible,false);
  assert.equal(simulateInvoiceTemplate({...reviewed,body:'{{1}} {{2}}'},catalog,envelope).eligible,false);
});
