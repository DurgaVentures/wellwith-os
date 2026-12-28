import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';
test('customer worker shows only current binding, uses same-origin order link and preserves staff alerts',async()=>{
 const handlers={},shown=[];let binding='current';
 const self={registration:{scope:'https://store.wellwithkarnataka.in/',showNotification:async(title,options)=>shown.push({title,options})},location:{origin:'https://store.wellwithkarnataka.in'},addEventListener:(name,fn)=>handlers[name]=fn};
 vm.runInNewContext(readFileSync(new URL('../public/sw.js',import.meta.url),'utf8'),{self,URL,caches:{open:async()=>({match:async()=>binding?{json:async()=>({bindingId:binding})}:null})}});
 async function push(data){let work;handlers.push({data:{json:()=>({data})},waitUntil:p=>work=p});await work;}
 await push({type:'store_order_update',bindingId:'other',recordId:'order1',body:'Packed'});
 assert.equal(shown.length,0);
 await push({type:'store_order_update',bindingId:'current',recordId:'order1',body:'Packed',url:'https://evil.test'});
 assert.equal(shown.length,1);assert.equal(shown[0].title,'WELLWITH Store');assert.equal(shown[0].options.icon,'https://store.wellwithkarnataka.in/icons/wellwith-store-192-v1.png');assert.equal(shown[0].options.badge,'https://store.wellwithkarnataka.in/icons/wellwith-store-badge-96-v1.png');
 const u=new URL(shown[0].options.data.url);assert.equal(u.origin,self.location.origin);assert.equal(u.searchParams.get('storeView'),'orders');assert.equal(u.searchParams.get('recordId'),'order1');
 await push({type:'store_push_test',bindingId:'other',body:'Test'});assert.equal(shown.length,1);
 await push({type:'store_push_test',bindingId:'current',body:'Test'});assert.equal(shown.length,2);assert.equal(new URL(shown[1].options.data.url).searchParams.has('storeView'),false);
 await push({type:'store_push_campaign',bindingId:'other',title:'Offer',body:'Fixture'});assert.equal(shown.length,2);
 await push({type:'store_push_campaign',bindingId:'current',title:'Offer',body:'Fixture',recordId:'campaign',url:'https://evil.test'});assert.equal(shown.length,3);assert.equal(shown[2].title,'Offer');assert.equal(new URL(shown[2].options.data.url).origin,self.location.origin);assert.equal(new URL(shown[2].options.data.url).searchParams.has('recordId'),false);
 binding='';await push({type:'store_support_reply',bindingId:'current',recordId:'ticket1',body:'New reply'});assert.equal(shown.length,3);
 await push({type:'whatsapp_message',title:'New WhatsApp message',body:'Fixture',conversationId:'fixture'});assert.equal(shown.length,4);assert.equal(shown[3].options.icon,'/icons/wellwith-icon.svg');assert.equal(shown[3].options.badge,'/icons/wellwith-icon.svg');
});

test('staff online-order worker requires separate device binding, emits generic same-origin App Orders link',async()=>{
 const handlers={},shown=[];let binding='staff-binding';const self={registration:{scope:'https://app.wellwithkarnataka.in/',showNotification:async(title,options)=>shown.push({title,options})},location:{origin:'https://app.wellwithkarnataka.in'},addEventListener:(name,fn)=>handlers[name]=fn};
 vm.runInNewContext(readFileSync(new URL('../public/sw.js',import.meta.url),'utf8'),{self,URL,caches:{open:async key=>({match:async()=>key==='wellwith-staff-order-push-v1'&&binding?{json:async()=>({bindingId:binding})}:null})}});
 async function push(data){let work;handlers.push({data:{json:()=>({data})},waitUntil:p=>work=p});await work;}
 await push({type:'staff_online_order_paid',bindingId:'wrong',alertId:'a'.repeat(64)});assert.equal(shown.length,0);
 await push({type:'staff_online_order_paid',bindingId:binding,alertId:'a'.repeat(64),url:'https://evil.test',body:'Customer PII',recordId:'private-order'});assert.equal(shown.length,1);assert.equal(shown[0].title,'WELLWITH OS');assert.equal(shown[0].options.body,'New paid online order. Open App Orders to review.');assert.equal(shown[0].options.icon,'https://app.wellwithkarnataka.in/icons/wellwith-icon.svg');assert.equal(shown[0].options.badge,'https://app.wellwithkarnataka.in/icons/wellwith-icon.svg');assert.equal(shown[0].options.tag,'staff-paid-'+'a'.repeat(64));const u=new URL(shown[0].options.data.url);assert.equal(u.origin,self.location.origin);assert.equal(u.search,'?appOrders=1');
 binding='';await push({type:'staff_online_order_paid',bindingId:'staff-binding',alertId:'a'.repeat(64)});assert.equal(shown.length,1);
});
