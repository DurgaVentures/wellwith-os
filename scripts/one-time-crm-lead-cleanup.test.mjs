import test from 'node:test';
import assert from 'node:assert/strict';
import {classify,whatsappEvidence,archiveOne} from './one-time-crm-lead-cleanup.mjs';
const testDoc=source=>({data:()=>({source})});
test('approved counts and retained WhatsApp snapshot',()=>{
 const docs=Object.entries({'Exhibition':286,'POS Store':31,'POS Exhibition':368,'WhatsApp':58}).flatMap(([source,n])=>Array.from({length:n},()=>testDoc(source)));
 const result=classify(docs);assert.equal(result.valid,true);assert.equal(result.candidates.length,685);assert.equal(result.keep.length,58);
 assert.equal(classify([...docs,testDoc('WhatsApp')]).valid,true);
 assert.equal(classify([...docs,testDoc('Other')]).valid,false);
 assert.equal(classify([...docs,testDoc('POS Store')]).valid,false);
});
test('WhatsApp evidence markers are protected',()=>{
 assert.equal(whatsappEvidence({whatsappConversationId:'test'}),true);
 assert.equal(whatsappEvidence({createdByAutomation:'whatsapp_crm_lead'}),true);
 assert.equal(whatsappEvidence({source:'POS Store'}),false);
});
function fixture({source='POS Store',linked=false,run=false,changed=false,marker=false}={}){
 const writes=[];const original={id:'test',ref:{path:'leads/test'},updateTime:{}};
 const data={source,customerId:'synthetic',...(marker?{whatsappConversationId:'synthetic'}:{})};
 const tx={get:async ref=>ref.path==='leads/test'?{exists:true,updateTime:{isEqual:()=>!changed},data:()=>data}:{empty:ref.name==='whatsappWorkflowLeadLinks'?!linked:!run},create:(ref,value)=>writes.push(['create',ref,value]),delete:ref=>writes.push(['delete',ref])};
 const db={runTransaction:fn=>fn(tx),collection:name=>({where:()=>({limit:()=>({name})})})};
 const archive={collection:()=>({doc:id=>({id})})};
 return {db,archive,original,writes,data};
}
test('archive and remove only exact lead, never modify customer or history',async()=>{
 const f=fixture();assert.equal(await archiveOne(f.db,f.archive,f.original,()=>123),'archived');
 assert.deepEqual(f.writes.map(w=>w[0]),['create','delete']);assert.equal(f.writes[0][2].data,f.data);assert.equal(f.writes[1][1].path,'leads/test');
});
test('linked or changed records produce no writes',async()=>{
 for(const options of [{source:'WhatsApp'},{linked:true},{run:true},{marker:true},{changed:true}]){
  const f=fixture(options);assert.notEqual(await archiveOne(f.db,f.archive,f.original,()=>123),'archived');assert.deepEqual(f.writes,[]);
 }
});
