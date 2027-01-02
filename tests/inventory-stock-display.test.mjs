import test from 'node:test';
import assert from 'node:assert/strict';
import {formatStockQuantity,stockQuantityLabel,validPiecesPerPack,groupStockBatches} from '../src/modules/inventory/inventoryStockDisplay.mjs';
test('format stock displays floating artifacts cleanly without hiding a positive balance',()=>{
 assert.equal(formatStockQuantity(379.79999999),'379.8');
 assert.equal(formatStockQuantity(0.26666684),'0.267');
 assert.equal(formatStockQuantity(0.00000017),'<0.001');
 assert.equal(formatStockQuantity(Number.NaN),'—');
 assert.equal(stockQuantityLabel(4.26666684,'pcs',30),'4 full packs + 8 pieces');
 assert.equal(stockQuantityLabel(0.26666684,'pcs',30),'8 pieces');
 assert.equal(stockQuantityLabel(0.93333333,'pcs',15),'14 pieces');
 assert.equal(stockQuantityLabel(1,'pcs',30),'1 full pack');
 assert.equal(stockQuantityLabel(0,'pcs',30),'0 packs');
 assert.equal(stockQuantityLabel(.25,'pcs',30),'0.25 pack eq.');
 assert.equal(stockQuantityLabel(379.79999999,'bottles',null),'379.8 bottles');
 assert.equal(validPiecesPerPack(30,10),30);assert.equal(validPiecesPerPack(15,1),15);
 for(const [p,c] of [[30,0],[1,20],[30.5,20],['30',20],[30,'10']])assert.equal(validPiecesPerPack(p,c),null);
});
test('group only exact product/SKU identities, preserve raw decimal and batch references, separate expired and unrecognized lots',()=>{
 const master=[{id:'p30',sku:'G30',name:'Gummies',unit:'pcs',piecesPerPack:30},{id:'ao',sku:'AO',name:'AO shots',unit:'pcs',piecesPerPack:15}];
 const batch={productId:'p30',productName:'Gummies legacy',sku:'G30',batchNo:'WW-010',expiryDate:'2099-01-01',remainingQty:0.26666684,status:'available'};
 const rows=[{...batch,id:'a'},{...batch,id:'b',batchNo:'B',remainingQty:4,status:'near expiry'},{...batch,id:'expired',batchNo:'EX',status:'expired',remainingQty:3},{...batch,id:'wrong',sku:'OLD',remainingQty:1},{...batch,id:'unknown',productId:'',remainingQty:1},{...batch,id:'unknown2',productId:'',remainingQty:2},{...batch,id:'c',productId:'ao',sku:'AO',productName:'AO',remainingQty:0.93333333}];
 const before=structuredClone(rows);const groups=groupStockBatches(rows,master,b=>b.status);assert.equal(groups.length,5);
 const g=groups.find(g=>g.id==='p30'&&g.sku==='G30');assert.equal(g.quantity,4+0.26666684);assert.equal(g.expiredCount,1);assert.equal(g.nearExpiryCount,1);assert.equal(g.status,'near expiry');assert.equal(g.divisor,30);assert.equal(g.rows.find(b=>b.id==='a').remainingQty,0.26666684);
 const wrong=groups.find(g=>g.sku==='OLD');assert.equal(wrong.divisor,null);assert.equal(wrong.quantity,1);assert.equal(groups.find(g=>g.id==='ao').quantity,0.93333333);
 assert.deepEqual(rows,before);assert.equal(groupStockBatches([rows[2]],master,b=>b.status)[0].quantity,0);
});
