import {after,before,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing';
import {doc,collection,getDoc,getDocs,setDoc,runTransaction,serverTimestamp,Timestamp} from 'firebase/firestore';
let env;
const projectId=process.env.POS_RULE_PROJECT||'wellwith-os-rules-test',port=Number(process.env.POS_RULE_PORT||8080),uid='telecaller-fixture',other='telecaller-other';
const customerId='mobile_9000000001',number='9000000001',eventId='synthetic-event';
const roleClaim={role:'telecaller'},marker='telecaller_server_v1';
const locations=Object.fromEntries(['store','exhibition','online'].map(id=>[id,{id,type:id,status:'active'}]));
before(async()=>{env=await initializeTestEnvironment({projectId,firestore:{host:'127.0.0.1',port,rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8')}});});
after(async()=>await env?.cleanup());
beforeEach(async()=>{
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
  const db=ctx.firestore();
  for(const a of [uid,other])await setDoc(doc(db,'users',a),{role:'telecaller',status:'active'});
  await setDoc(doc(db,'users','cashier'),{role:'cashier',status:'active'});
  await setDoc(doc(db,'users','inactive'),{role:'telecaller',status:'inactive'});
  await setDoc(doc(db,'businessSettings','warehouseLocations'),{channelIsolation:{version:1,status:'active',b2bWarehouse:'store'},locations});
  await setDoc(doc(db,'businessSettings','crmAssignment'),{enabled:false});
  await setDoc(doc(db,'customers',customerId),{name:'Synthetic',mobile:number,mobileNormalized:number,status:'active',type:'retail',totalOrders:0});
  await setDoc(doc(db,'leads','pos_mobile_'+number),{name:'Do not expose',mobile:number,source:'POS Exhibition',stage:'follow_up',assignedToUid:other});
  for(const channel of ['exhibition','store']){
   const b={productId:'p',batchNo:'SYN',remainingQty:10,warehouseId:channel,warehouseType:channel,status:'active',...(channel==='exhibition'?{exhibitionId:eventId}:{})};
   await setDoc(doc(db,'posStockBatches',channel),b);await setDoc(doc(db,'inventoryBatches',channel),{...b,quantityReceived:10});
   await setDoc(doc(db,'invoiceSequences',channel+'_2026_27'),{series:channel,financialYear:'2026-27',lastNumber:0,lastInvoiceNo:'',lastSaleId:'',createdBy:'cashier',updatedBy:'cashier'});
  }
 });
});
async function receipt(saleId,channel,overrides={}){
 await env.withSecurityRulesDisabled(ctx=>setDoc(doc(ctx.firestore(),'telecallerPosCrmRequests',saleId),{version:marker,actor:uid,saleId,customerId,mobile:number,channel,createdAt:Timestamp.now(),...overrides}));
}
async function complete(db,saleId,channel,mode='UPI',options={}){
 const seq=doc(db,'invoiceSequences',channel+'_2026_27'),customer=doc(db,'customers',customerId),stock=doc(db,'posStockBatches',channel),batch=doc(db,'inventoryBatches',channel),sale=doc(db,'sales',saleId),movement=doc(db,'inventoryMovements','move-'+saleId);
 const actor=options.actor||uid;
 return runTransaction(db,async tx=>{
  const [counter,c,b]=await Promise.all([tx.get(seq),tx.get(customer),tx.get(stock)]);const next=counter.data().lastNumber+1,invoiceNo=(channel==='exhibition'?'EX-':'INV-')+'2026-27/'+String(next).padStart(6,'0'),remaining=b.data().remainingQty-1;
  if(!options.omitCustomer){const p={lastPurchaseAt:serverTimestamp(),lastPurchaseChannel:channel,lastInvoiceNo:invoiceNo,totalOrders:(c.data()?.totalOrders??0)+1,updatedAt:serverTimestamp(),updatedBy:actor};if(c.exists())tx.update(customer,p);else tx.set(customer,{name:'Synthetic',mobile:number,mobileNormalized:number,status:'active',type:'retail',createdAt:serverTimestamp(),createdBy:actor,...p});}
  if(!options.omitSequence)tx.update(seq,{lastNumber:next,lastInvoiceNo:invoiceNo,lastSaleId:saleId,updatedAt:serverTimestamp(),updatedBy:actor});
  tx.set(sale,{invoiceNo,invoiceSequenceId:seq.id,invoiceSequenceNumber:next,channel,transactionChannel:channel,status:'completed',paymentMode:mode,paymentStatus:'paid',paidAmount:750,balanceDue:0,total:750,customerId,customerName:'Synthetic',customerMobile:number,createdAt:serverTimestamp(),invoiceIssuedAt:serverTimestamp(),createdBy:actor,...(channel==='exhibition'?{exhibitionId:eventId,crmFollowUp:{sourceChannel:'exhibition',status:'pending',assignedToUid:actor,createdBy:actor}}:{}),crmFollowUpMaterialization:marker,...options.sale});
  if(!options.omitStock){tx.set(movement,{type:'sales_out',batchId:channel,productId:'p',quantity:1,referenceNo:invoiceNo,createdBy:actor,sourceType:'sale',sourceId:saleId,channel});tx.update(batch,{remainingQty:remaining,status:'active',lastMovementId:movement.id,lastSaleId:saleId,updatedAt:serverTimestamp(),updatedBy:actor});tx.update(stock,{remainingQty:remaining,status:'active',lastMovementId:movement.id,lastSaleId:saleId,updatedAt:serverTimestamp()});}
 });
}
test('assigned-only CRM and server-only receipts remain private, but exact telecaller Store/Exhibition named sales commit once',async()=>{
 const db=env.authenticatedContext(uid,roleClaim).firestore();
 await assertFails(getDoc(doc(db,'leads','pos_mobile_'+number)));await assertFails(getDoc(doc(db,'leads','pos_mobile_9000000002')));await assertFails(getDocs(collection(db,'leads')));
 await receipt('ex1','exhibition');await assertFails(getDoc(doc(db,'telecallerPosCrmRequests','ex1')));await assertFails(setDoc(doc(db,'telecallerPosCrmRequests','forged'),{actor:uid}));
 await assertSucceeds(complete(db,'ex1','exhibition','UPI'));
 await receipt('st1','store');await assertSucceeds(complete(db,'st1','store','Cash'));
 await receipt('ex2','exhibition');await assertSucceeds(complete(db,'ex2','exhibition','Cash'));
 await env.withSecurityRulesDisabled(async ctx=>{const d=ctx.firestore();assert.equal((await getDoc(doc(d,'customers',customerId))).data().totalOrders,3);assert.equal((await getDoc(doc(d,'inventoryBatches','exhibition'))).data().remainingQty,8);assert.equal((await getDoc(doc(d,'inventoryBatches','store'))).data().remainingQty,9);assert.equal((await getDocs(collection(d,'sales'))).size,3);assert.equal((await getDocs(collection(d,'inventoryMovements'))).size,3);assert.equal((await getDoc(doc(d,'leads','pos_mobile_'+number))).data().assignedToUid,other);});
});
test('new customer named sale with canonical identity and same-transaction purchase evidence',async()=>{
 await env.withSecurityRulesDisabled(async ctx=>{const {deleteDoc}=await import('firebase/firestore');await deleteDoc(doc(ctx.firestore(),'customers',customerId));});
 await receipt('new','exhibition');await assertSucceeds(complete(env.authenticatedContext(uid).firestore(),'new','exhibition'));
});
test('marker cannot be forged with another receipt, wrong actor/customer/number/channel, stale receipt or absent atomic evidence',async()=>{
 const db=env.authenticatedContext(uid,roleClaim).firestore();
 await assertFails(complete(db,'missing','exhibition','UPI',{omitStock:true}));
 await receipt('wrong','store');await assertFails(complete(db,'wrong','exhibition','UPI',{omitStock:true}));
 await receipt('wrong-actor','exhibition',{actor:other});await assertFails(complete(db,'wrong-actor','exhibition','UPI',{omitStock:true}));
 await receipt('stale','exhibition',{createdAt:Timestamp.fromMillis(Date.now()-3600000)});await assertFails(complete(db,'stale','exhibition','UPI',{omitStock:true}));
 await receipt('non-atomic','exhibition');await assertFails(complete(db,'non-atomic','exhibition','UPI',{omitCustomer:true,omitStock:true}));
 await receipt('no-counter','exhibition');await assertFails(complete(db,'no-counter','exhibition','UPI',{omitSequence:true,omitStock:true}));
 await receipt('wrong-phone','exhibition');await assertFails(complete(db,'wrong-phone','exhibition','UPI',{sale:{customerMobile:'9000000002'},omitStock:true}));
 await receipt('cashier','exhibition',{actor:'cashier'});await assertFails(complete(env.authenticatedContext('cashier').firestore(),'cashier','exhibition','UPI',{actor:'cashier',omitStock:true}));
 await env.withSecurityRulesDisabled(async ctx=>{const d=ctx.firestore();assert.equal((await getDocs(collection(d,'sales'))).size,0);assert.equal((await getDoc(doc(d,'customers',customerId))).data().totalOrders,0);});
});
