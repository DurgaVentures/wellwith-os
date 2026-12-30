import assert from 'node:assert/strict';
import {test} from 'node:test';
import {REVIEWED_ORDER_TEMPLATES} from '../lib/whatsapp/reviewedOrderTemplates.js';
import {ORDER_SERVICE_TEMPLATE_SPECS,ORDER_SERVICE_DISPATCH_V2_BODY,projectOrderStageCatalogue} from '../lib/whatsapp/orderStageCatalogue.js';
const rows=ORDER_SERVICE_TEMPLATE_SPECS.map((spec,index)=>({id:String(12345+index),name:spec.name,language:'en',status:'APPROVED',category:'UTILITY',components:[{type:'BODY',text:spec.body}]}));
test('exact complete approved text catalogue projection, no guessed ID or raw component',()=>{
 const actual=projectOrderStageCatalogue({data:rows});assert.equal(actual.length,5);
 for(const [i,x] of actual.entries()){assert.equal(x.state,'matched');assert.equal(x.templateId,rows[i].id);assert.match(x.componentDigest,/^[a-f0-9]{64}$/);assert.equal(x.language,'en');assert.equal('body' in x,false);}
});
test('ambiguous incomplete altered media and unreviewed dispatch versions hold',()=>{
 assert.ok(projectOrderStageCatalogue({data:rows,paging:{next:'opaque'}}).every(x=>x.state==='catalogue_incomplete'&&!x.templateId));
 assert.equal(projectOrderStageCatalogue({data:[...rows,rows[0]]})[0].state,'review_required');
 for(const row of [{...rows[0],status:'PENDING'},{...rows[0],category:'MARKETING'},{...rows[0],id:'0'},{...rows[0],components:[{type:'BODY',text:'wrong'}]},{...rows[0],components:[...rows[0].components,{type:'HEADER',format:'IMAGE'}]}])assert.equal(projectOrderStageCatalogue({data:[row,...rows.slice(1)]})[0].state,'review_required');
 assert.equal(projectOrderStageCatalogue({data:rows.map((r,i)=>i===3?{...r,name:'wellwith_order_dispatched_v1'}:r)})[3].state,'review_required');
});

test('actual dispatch v2 exact observed text and component shape; generic creation unchanged',()=>{
 assert.equal(ORDER_SERVICE_DISPATCH_V2_BODY,'Your WELLWITH order {{1}} has been dispatched.\n\nCourier: {{2}}\nTracking number: {{3}}\n\nThank you for shopping with WELLWITH.');
 assert.equal(REVIEWED_ORDER_TEMPLATES.some(s=>s.name==='wellwith_order_dispatched_v2'),false);assert.equal(REVIEWED_ORDER_TEMPLATES.length,5);
 const d=rows[3],v=projectOrderStageCatalogue({data:rows})[3];assert.equal(v.name,'wellwith_order_dispatched_v2');assert.equal(v.state,'matched');assert.equal(v.templateId,d.id);
 for(const variant of [{...d,language:'en_US'},{...d,status:'PENDING'},{...d,category:'MARKETING'},{...d,components:[{type:'BODY',text:ORDER_SERVICE_DISPATCH_V2_BODY.replaceAll('\n\n','\n')}]},{...d,components:[{type:'BODY',text:ORDER_SERVICE_DISPATCH_V2_BODY+' '}]},...['HEADER','FOOTER','BUTTONS'].map(type=>({...d,components:[...d.components,{type}]})),{...d,components:[...d.components,...d.components]}]){
  const r=projectOrderStageCatalogue({data:rows.map((x,i)=>i===3?variant:x)})[3];assert.equal(r.state,'review_required');assert.equal(r.templateId,undefined);
 }
 assert.equal(projectOrderStageCatalogue({data:[...rows,d]})[3].state,'review_required');
 assert.equal(projectOrderStageCatalogue({data:rows.map((x,i)=>i===4?{...x,id:d.id}:x)})[3].state,'review_required');
 assert.equal(projectOrderStageCatalogue({data:[...rows,{...d,name:'wellwith_order_dispatched_v1',id:'99999'}]})[3].templateId,d.id);
});
