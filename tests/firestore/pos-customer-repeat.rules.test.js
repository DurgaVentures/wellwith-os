import { before, after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, updateDoc, runTransaction, serverTimestamp, Timestamp, deleteField } from 'firebase/firestore';

const projectId = process.env.POS_RULE_PROJECT || 'wellwith-os-rules-test';
const host = '127.0.0.1';
const port = Number(process.env.POS_RULE_PORT || 8080);
let env;
const customerRef='repeat_customer', uid='cashier_fixture', other='other_cashier';
const sequenceId='store_2026_27';
const oldTime=Timestamp.fromDate(new Date('2026-12-25T00:00:00.000Z'));
const oldInvoice='INV-2026-27/000001', newInvoice='INV-2026-27/000002';
before(async()=>{
  env=await initializeTestEnvironment({projectId,firestore:{host,port,rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8')}});
});
after(async()=>await env?.cleanup());
beforeEach(async()=>{
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore();
    for(const id of [uid,other])await setDoc(doc(db,'users',id),{role:'cashier',status:'active'});
    await setDoc(doc(db,'users','inactive_cashier'),{role:'cashier',status:'inactive'});
    await setDoc(doc(db,'customers',customerRef),{name:'Synthetic Existing Customer',mobile:'9999999999',mobileNormalized:'9999999999',type:'retail',status:'active',acquisitionChannel:'store',shippingAddress:'Protected fixture address',lastPurchaseAt:oldTime,lastPurchaseChannel:'store',lastInvoiceNo:oldInvoice,totalOrders:1,updatedAt:oldTime,updatedBy:uid});
    await setDoc(doc(db,'invoiceSequences',sequenceId),{series:'store',financialYear:'2026-27',lastNumber:1,lastInvoiceNo:oldInvoice,lastSaleId:'old_sale',createdBy:uid,updatedBy:uid});
    await setDoc(doc(db,'products','widget'),{name:'Synthetic Widget',status:'active'});
    await setDoc(doc(db,'posStockBatches','fixture'),{productId:'widget',remainingQty:10,status:'active',batchNo:'TEST'});
    await setDoc(doc(db,'inventoryBatches','fixture'),{productId:'widget',remainingQty:10,status:'active',batchNo:'TEST'});
  });
});
function purchase(actor,overrides={}){
 return {lastPurchaseAt:serverTimestamp(),lastPurchaseChannel:'store',lastInvoiceNo:newInvoice,totalOrders:2,updatedAt:serverTimestamp(),updatedBy:actor,...overrides};
}
function sale(db,actor,overrides={},newCustomer=false){
 return runTransaction(db,async tx=>{
  const customer=doc(db,'customers',customerRef),seq=doc(db,'invoiceSequences',sequenceId),projection=doc(db,'posStockBatches','fixture');
  const cs=await tx.get(customer);const sq=await tx.get(seq);const stock=await tx.get(projection);
  if(newCustomer)assert.equal(cs.exists(),false);else assert.equal(cs.data().totalOrders,1);assert.equal(sq.data().lastNumber,1);assert.equal(stock.data().remainingQty,10);
  if(newCustomer)tx.set(customer,{name:'Synthetic New Customer',mobile:'9999999999',mobileNormalized:'9999999999',type:'retail',status:'active',acquisitionChannel:'store',createdAt:serverTimestamp(),createdBy:actor,...purchase(actor,{totalOrders:1,...overrides})});
  else tx.update(customer,purchase(actor,overrides));
  tx.update(seq,{lastNumber:2,lastInvoiceNo:newInvoice,lastSaleId:'new_sale',updatedBy:actor,updatedAt:serverTimestamp()});
  tx.set(doc(db,'sales','new_sale'),{invoiceSequenceId:sequenceId,invoiceSequenceNumber:2,invoiceNo:newInvoice,channel:'store',transactionChannel:'store',status:'completed',customerId:customerRef,createdBy:actor,total:100,paymentMode:'UPI',paymentStatus:'paid'});
  tx.set(doc(db,'inventoryMovements','movement'),{type:'sales_out',batchId:'fixture',productId:'widget',quantity:1,referenceNo:newInvoice,createdBy:actor});
  tx.update(doc(db,'inventoryBatches','fixture'),{remainingQty:9,status:'active',lastMovementId:'movement',lastSaleId:'new_sale',updatedAt:serverTimestamp(),updatedBy:actor});
  tx.update(projection,{remainingQty:9,status:'active',lastMovementId:'movement',lastSaleId:'new_sale',updatedAt:serverTimestamp()});
 });
}
describe('repeat cashier named checkout',()=>{
 it('keeps unchanged channel/actor, updates only scoped purchase history with one atomic invoice and stock movement',async()=>{
  const db=env.authenticatedContext(uid).firestore();
  if(process.env.POS_BASELINE==='1'){
   await assertFails(sale(db,uid));
   await env.withSecurityRulesDisabled(async ctx=>{
    const d=ctx.firestore();
    assert.equal((await getDoc(doc(d,'customers',customerRef))).data().totalOrders,1);
    assert.equal((await getDoc(doc(d,'invoiceSequences',sequenceId))).data().lastNumber,1);
    assert.equal((await getDoc(doc(d,'inventoryBatches','fixture'))).data().remainingQty,10);
    assert.equal((await getDoc(doc(d,'sales','new_sale'))).exists(),false);
   });
   return;
  }
  await assertSucceeds(sale(db,uid));
  await env.withSecurityRulesDisabled(async ctx=>{
   const d=ctx.firestore();
   const c=(await getDoc(doc(d,'customers',customerRef))).data();
   assert.equal(c.totalOrders,2);assert.equal(c.lastInvoiceNo,newInvoice);assert.equal(c.lastPurchaseChannel,'store');
   assert.equal(c.mobile,'9999999999');assert.equal(c.shippingAddress,'Protected fixture address');
   assert.equal((await getDoc(doc(d,'invoiceSequences',sequenceId))).data().lastNumber,2);
   assert.equal((await getDoc(doc(d,'inventoryBatches','fixture'))).data().remainingQty,9);
   assert.equal((await getDoc(doc(d,'posStockBatches','fixture'))).data().remainingQty,9);
   assert.equal((await getDoc(doc(d,'sales','new_sale'))).data().createdBy,uid);
  });
 });
 it('permits a different active cashier on the same channel without modifying identity',async()=>{
  const db=env.authenticatedContext(other).firestore();
  if(process.env.POS_BASELINE==='1')await assertFails(sale(db,other));
  else await assertSucceeds(sale(db,other));
 });
 it('permits a different valid channel from the same cashier, when purchase fields are correct',async()=>{
  const db=env.authenticatedContext(uid).firestore();
  const mutation=updateDoc(doc(db,'customers',customerRef),purchase(uid,{lastPurchaseChannel:'exhibition'}));
  if(process.env.POS_BASELINE==='1')await assertFails(mutation);
  else await assertSucceeds(mutation);
 });
 it('keeps a first named checkout eligible when prior purchase history has not been recorded',async()=>{
  await env.withSecurityRulesDisabled(async ctx=>{
   await updateDoc(doc(ctx.firestore(),'customers',customerRef),{lastPurchaseAt:deleteField(),lastPurchaseChannel:deleteField(),lastInvoiceNo:deleteField(),updatedAt:deleteField(),updatedBy:deleteField()});
  });
  await assertSucceeds(sale(env.authenticatedContext(uid).firestore(),uid));
 });
 it('keeps a new named customer sale eligible',async()=>{
  const {deleteDoc}=await import('firebase/firestore');
  await env.withSecurityRulesDisabled(async ctx=>await deleteDoc(doc(ctx.firestore(),'customers',customerRef)));
  await assertSucceeds(sale(env.authenticatedContext(uid).firestore(),uid,{},true));
 });
 it('keeps both changed channel and cashier eligibility',async()=>{
  const db=env.authenticatedContext(other).firestore();
  await assertSucceeds(updateDoc(doc(db,'customers',customerRef),purchase(other,{lastPurchaseChannel:'exhibition'})));
 });
 it('denies protected identity edits, count skipping, forged actor, invalid channel, missing new invoice/time and inactive role',async()=>{
  const db=env.authenticatedContext(uid).firestore(),ref=doc(db,'customers',customerRef);
  for(const overrides of [{name:'changed identity'},{shippingAddress:'changed address'},{mobile:'9888888888'},{totalOrders:3},{totalOrders:1},{updatedBy:other},{lastPurchaseChannel:'unknown'},{lastInvoiceNo:oldInvoice},{lastPurchaseAt:oldTime},{updatedAt:oldTime},{lastPurchaseChannel:deleteField()},{updatedBy:deleteField()},{lastPurchaseAt:deleteField()},{lastInvoiceNo:deleteField()},{totalOrders:deleteField()},{updatedAt:deleteField()}]){
   await assertFails(updateDoc(ref,purchase(uid,overrides)));
  }
  await assertFails(updateDoc(doc(env.authenticatedContext('inactive_cashier').firestore(),'customers',customerRef),purchase('inactive_cashier')));
 });
});
