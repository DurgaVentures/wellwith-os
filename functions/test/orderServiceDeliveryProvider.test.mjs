import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {exactOrderServicePayload,readExactOrderServiceProvider,postReviewedOrderServiceDelivery} from '../lib/whatsapp/orderServiceDeliveryProvider.js';
import {ORDER_SERVICE_TEMPLATE_SPECS,orderLifecycleComponentDigest} from '../lib/whatsapp/orderStageCatalogue.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from '../lib/whatsapp/templateSync.js';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const phone='12345',recipient='919000001234',spec=ORDER_SERVICE_TEMPLATE_SPECS[0],templateId='123456',values=['synthetic-order','749.00','Synthetic Pulp × 1'],x={stage:'confirmation',templateId,name:spec.name,language:'en',componentDigest:orderLifecycleComponentDigest(templateId,spec.name,'en','UTILITY',spec.body),parameterDigest:hash(values),values,key:'a'.repeat(64),recipient,phoneNumberId:phone};
const rows=ORDER_SERVICE_TEMPLATE_SPECS.map((s,i)=>({id:String(123456+i),name:s.name,language:'en',status:'APPROVED',category:'UTILITY',components:[{type:'BODY',text:s.body}]}));
test('current exact bounded provider GET binds configured WABA and verified recipient business line',async()=>{
 const calls=[];const fake=async(u,o)=>{calls.push([String(u),o]);const url=new URL(String(u));assert.equal(url.origin,'https://graph.facebook.com');assert.ok(url.pathname.startsWith('/v27.0/'+WHATSAPP_BUSINESS_ACCOUNT_ID+'/'));assert.equal(o.redirect,'error');assert.equal(o.method,undefined);return Response.json(url.pathname.endsWith('/phone_numbers')?{data:[{id:phone,display_phone_number:'+91 9000001234'}]}:{data:rows});};
 const r=await readExactOrderServiceProvider('fixture',phone,fake);assert.equal(r.contactMobile,recipient);assert.equal(r.rows.filter(s=>s.state==='matched').length,5);assert.equal(calls.length,2);
 await assert.rejects(()=>readExactOrderServiceProvider('fixture','99999',fake));
 await assert.rejects(()=>readExactOrderServiceProvider('fixture',phone,async()=>Response.json({data:[],paging:{next:'https://evil.invalid'}})));
});
test('strict template payload and exact response, guard before POST; foreign contacts, oversize and uncertain are not accepted',async()=>{
 assert.equal(exactOrderServicePayload({...x,values:['wrong']}),null);assert.equal(exactOrderServicePayload({...x,templateId:'different'}),null);
 let calls=0;const post=async()=>{calls++;return Response.json({contacts:[{wa_id:recipient}],messages:[{id:'wamid.example'}]})};
 assert.equal((await postReviewedOrderServiceDelivery('fixture',x,async()=>false,post)).state,'held');assert.equal(calls,0);
 assert.equal((await postReviewedOrderServiceDelivery('fixture',x,async()=>true,post)).state,'accepted');assert.equal(calls,1);
 const invalid=[async()=>Response.json({contacts:[{wa_id:'919000001235'}],messages:[{id:'wamid.example'}]}),async()=>new Response('x'.repeat(65537)),async()=>{throw Error('redirect or timeout')}];
 for(const mock of invalid)assert.equal((await postReviewedOrderServiceDelivery('fixture',x,async()=>true,mock)).state,'unknown');
 assert.equal((await postReviewedOrderServiceDelivery('fixture',x,async()=>true,async()=>Response.json({error:{code:100}},{status:400}))).state,'rejected');
});

test('exact static declared notice approved only, zero parameters and no private templates',async()=>{
 const {DECLARED_ORDER_NOTICE_SPECS,projectDeclaredOrderNoticeCatalogue}=await import('../lib/whatsapp/orderStageCatalogue.js');
 const mockRows=DECLARED_ORDER_NOTICE_SPECS.map((s,i)=>({id:String(453210+i),name:s.name,status:'APPROVED',category:'UTILITY',language:'en',components:[{type:'BODY',text:s.body}]}));
 const noticeRows=projectDeclaredOrderNoticeCatalogue({data:mockRows});assert.equal(noticeRows.filter(x=>x.state==='matched').length,5);
 assert.equal(projectDeclaredOrderNoticeCatalogue({data:mockRows.map(x=>({...x,status:'PENDING'}))}).filter(x=>x.state==='matched').length,0);
 assert.equal(projectDeclaredOrderNoticeCatalogue({data:[...mockRows.slice(0,1),{...mockRows[1],components:[{type:'BODY',text:'Different'}]},...mockRows.slice(2)]})[1].state,'review_required');
 const n=noticeRows[0],y={...x,variant:'declared_notice',name:n.name,templateId:n.templateId,componentDigest:n.componentDigest,values:[],parameterDigest:hash([])};
 const body=exactOrderServicePayload(y);assert.equal(body.template.components,undefined);assert.equal(body.template.name,n.name);assert.ok(!JSON.stringify(body.template).includes('synthetic-order'));
 assert.equal(exactOrderServicePayload({...y,values:['private-id'],parameterDigest:hash(['private-id'])}),null);assert.equal(exactOrderServicePayload({...y,name:x.name,componentDigest:x.componentDigest}),null);
});
