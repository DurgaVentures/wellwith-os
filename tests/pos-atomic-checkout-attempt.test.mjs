import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkoutFingerprint, checkoutStorageKey, currencyPaise, finishCheckoutAttempt, pendingCheckoutStatusRequest, prepareCheckoutAttempt, eligibleStoreCashIntent, hasForeignPendingCheckout, clearDefinitivelyRejectedCheckout } from '../src/modules/pos/atomicCheckoutAttempt.ts';
function fixture(){const m=new Map();return {get length(){return m.size},key:i=>[...m.keys()][i]??null,getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k),map:m}}
const intent={offline:false,channel:'store',eventId:null,saleDate:'2026-12-23',paymentMode:'Cash',paymentConfirmed:true,lines:[{productId:'test-product',quantity:1,saleUnit:'pack',expectedPaise:12345,finalPaise:12000}]};
test('stable idempotency ID across lost response and page reload; only fingerprint is persisted',async()=>{
 const storage=fixture(), key=checkoutStorageKey('cashier1');
 const first=await prepareCheckoutAttempt(storage,key,intent);
 const retry=await prepareCheckoutAttempt(storage,key,intent);
 assert.equal(first.requestId,retry.requestId);
 assert.deepEqual(pendingCheckoutStatusRequest(storage,key),{statusRequestId:first.requestId});
 assert.deepEqual(Object.keys(JSON.parse(storage.getItem(key))).sort(),['fingerprint','requestId','version']);
 assert.doesNotMatch(storage.getItem(key),/test-product|12000|12345/);
});
test('changed bill and unverified receipt cannot discard pending transaction',async()=>{
 const storage=fixture(), key=checkoutStorageKey('cashier1'), first=await prepareCheckoutAttempt(storage,key,intent);
 await assert.rejects(prepareCheckoutAttempt(storage,key,{...intent,lines:[{...intent.lines[0],quantity:2}]}),/different checkout/);
 assert.throws(()=>finishCheckoutAttempt(storage,key,first.requestId,{}),/not confirmed/);
 assert.throws(()=>finishCheckoutAttempt(storage,key,'wrong',{saleId:'abc',invoiceNo:'INV-1'}),/does not match/);
 assert.equal(pendingCheckoutStatusRequest(storage,key).statusRequestId,first.requestId);
 finishCheckoutAttempt(storage,key,first.requestId,{saleId:'abc',invoiceNo:'INV-1'});
 assert.equal(pendingCheckoutStatusRequest(storage,key),null);
 assert.notEqual((await prepareCheckoutAttempt(storage,key,intent)).requestId,first.requestId);
});
test('canonical intent does not depend on object property order',async()=>{
 const reverse={...Object.fromEntries(Object.entries(intent).reverse()),lines:[Object.fromEntries(Object.entries(intent.lines[0]).reverse())]};
 assert.equal(await checkoutFingerprint(intent),await checkoutFingerprint(reverse));
 assert.notEqual(await checkoutFingerprint(intent),await checkoutFingerprint({...intent,paymentMode:'UPI'}));
});
test('operator scope, invalid storage, and exact cents',async()=>{
 const storage=fixture(), key=checkoutStorageKey('cashier1');
 await prepareCheckoutAttempt(storage,key,intent);
 assert.equal(pendingCheckoutStatusRequest(storage,checkoutStorageKey('cashier2')),null);
 storage.setItem(key,'invalid JSON');
 await assert.rejects(prepareCheckoutAttempt(storage,key,intent),/reconciliation/);
 assert.equal(currencyPaise(11.01),1101);
 assert.throws(()=>currencyPaise(-1));
 assert.throws(()=>currencyPaise(Infinity));
});

test('production eligibility excludes all unverified workflows and price overrides',()=>{
 const base={...intent,lines:[{...intent.lines[0],finalPaise:intent.lines[0].expectedPaise}]};
 assert.equal(eligibleStoreCashIntent(base,intent.saleDate),true);
 for(const patch of [{offline:true},{eventId:'e'},{channel:'exhibition'},{channel:'online'},{channel:'b2b'},{paymentMode:'UPI'},{paymentConfirmed:false},{saleDate:'2025-01-01'},{customer:{id:'c',mobile:'9000000000'}},{leadId:'l'},{saleDateReason:'backdate'},{lines:[{...base.lines[0],saleUnit:'piece'}]},{lines:[{...base.lines[0],isFree:true,finalPaise:0}]},{lines:intent.lines},{lines:[]}])
  assert.equal(eligibleStoreCashIntent({...base,...patch},intent.saleDate),false,JSON.stringify(patch));
});
test('another operator pending marker blocks new checkout on shared device', async()=>{
 const storage=fixture();const key=checkoutStorageKey('cashier1');
 await prepareCheckoutAttempt(storage,key,intent);
 assert.equal(hasForeignPendingCheckout(storage,'cashier2'),true);
 assert.equal(hasForeignPendingCheckout(storage,'cashier1'),false);
 const pending=pendingCheckoutStatusRequest(storage,key);
 assert.throws(()=>clearDefinitivelyRejectedCheckout(storage,key,'wrong'),/marker changed/);
 clearDefinitivelyRejectedCheckout(storage,key,pending.statusRequestId);
 assert.equal(hasForeignPendingCheckout(storage,'cashier2'),false);
});
