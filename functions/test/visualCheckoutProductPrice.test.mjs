import {test} from 'node:test';import assert from 'node:assert/strict';
import {validProductBody,renderPinnedProductBody,parseProductPricePin,sameProductPricePin} from '../lib/whatsapp/visualCheckoutProductPrice.js';
const pin={schema:1,productId:'p',sku:'sku',name:'Sample Product',productRevision:'a'.repeat(64),mrpPaise:84900,standardOnlinePaise:75000,floorPaise:70000};
test('typed standard product placeholders only, actual price never silently discounted',()=>{
 assert.equal(renderPinnedProductBody('{{product.name}} MRP {{product.mrp}} Online {{product.reviewedPrepaidPrice}}',pin),'Sample Product MRP ₹849 Online ₹750');
 for(const bad of ['{{customer.name}}','{{product.cost}}','{{product.mrp}} {{customer.mobile}}','{{product.unknown}}','{{product.name'])assert.equal(renderPinnedProductBody(bad,pin),null);
 assert.equal(validProductBody('{{product.mrp}}',''),false);
 for(const bad of [{...pin,standardOnlinePaise:69900},{...pin,standardOnlinePaise:85000},{...pin,name:'{{customer.name}}'},{...pin,productRevision:'x'},{...pin,mrpPaise:0}])assert.equal(parseProductPricePin(bad,'p'),null);
 assert.equal(sameProductPricePin(pin,{...pin,productRevision:'b'.repeat(64)}),false);assert.equal(sameProductPricePin(pin,{...pin,standardOnlinePaise:74900}),false);
});