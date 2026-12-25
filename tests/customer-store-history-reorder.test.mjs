import assert from 'node:assert/strict';
import {test} from 'node:test';
import {historicalReorderProductId as hint} from '../functions/src/customerStore/historyReorder.ts';
const products=new Set(['p1','p2']);
const sale={status:'completed',channel:'exhibition',paymentStatus:'paid',total:700,paidAmount:700};
const item={productId:'p1',name:'Fixture pulp',quantity:2,unitPrice:350};
test('exact catalogue id only, no guessing by label or old price',()=>{
 assert.equal(hint(sale,item,products),'p1');
 assert.equal(hint(sale,{...item,productId:'',id:'p2'},products),'p2');
 assert.equal(hint(sale,{...item,productId:'gone',id:'p2'},products),null);
 assert.equal(hint(sale,{...item,id:'p2'},products),null);
 assert.equal(hint(sale,{name:'Fixture pulp',quantity:2,unitPrice:350},products),null);
 assert.equal(hint(sale,item,new Set()),null);
});
test('settlement, channel, cancelled and free-item boundary',()=>{
 for(const changed of [{...sale,status:'cancelled'},{...sale,channel:'b2b'},{...sale,paymentStatus:'pending',paidAmount:0},{...sale,paymentStatus:'pending',paidAmount:699}])assert.equal(hint(changed,item,products),null);
 for(const changed of [{...item,isFree:true},{...item,lineType:'free_item'},{...item,quantity:0},{...item,quantity:1.5},{...item,unitPrice:0,lineTotal:0}])assert.equal(hint(sale,changed,products),null);
 assert.equal(hint({...sale,paymentStatus:'pending'},item,products),'p1');
 assert.equal(hint(sale,{...item,unitPrice:0,lineTotal:700},products),'p1');
});
