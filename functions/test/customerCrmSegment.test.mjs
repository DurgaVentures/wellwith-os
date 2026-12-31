import {test} from 'node:test';import assert from 'node:assert/strict';import {customerCrmSegment,customerAcquisitionSegment} from '../lib/customerLists/customerCrmSegment.js';
test('canonical Customer CRM assignment and exact legacy fallback, classification only',()=>{
 const rows=[[{},'store'],[{type:'retail'},'store'],[{acquisitionSource:'Bangalore exhibition'},'exhibition'],[{lastInvoiceNo:'EX-2026/1'},'exhibition'],[{type:'online'},'online'],[{acquisitionChannel:'Meta'},'online'],[{acquisitionSource:'WhatsApp'},'online'],[{type:'b2b'},'b2b'],[{acquisitionChannel:'Wholesale'},'b2b'],[{crmSegmentChannel:'store',acquisitionSource:'WhatsApp',type:'online'},'store'],[{crmSegmentChannel:' B2B ',acquisitionChannel:'store'},'b2b'],[{crmSegmentChannel:'invalid',acquisitionChannel:'online'},'online']];
 for(const [r,want] of rows)assert.equal(customerCrmSegment(r),want);
 assert.equal(customerAcquisitionSegment({acquisitionChannel:'store',lastInvoiceNo:'EX-123'}),'store');assert.equal(customerCrmSegment({acquisitionChannel:' ',acquisitionSource:'exhibition'}),'store'); // exact original UI mapping
});
