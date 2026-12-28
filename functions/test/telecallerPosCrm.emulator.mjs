import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {prepareTelecallerPosCrm,materializeTelecallerPosCrm,TELECALLER_POS_CRM_VERSION}=await import('../lib/pos/telecallerPosCrm.js');
initializeApp({projectId:'demo-tele-pos-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
const uid='tele',customerId='mobile_9000000001',mobile='9000000001',sequenceId='exhibition_2026_27';
await db.doc('users/'+uid).set({role:'telecaller',status:'active',name:'Synthetic telecaller'});
await db.doc('users/other').set({role:'telecaller',status:'active',name:'Other synthetic'});
await db.doc('users/manager').set({role:'manager',status:'active'});
await db.doc('users/inactive').set({role:'telecaller',status:'inactive'});
await db.doc('customers/'+customerId).set({name:'Synthetic customer',mobile,mobileNormalized:mobile,status:'active',totalOrders:0});
await db.doc('businessSettings/crmAssignment').set({enabled:true,defaultAssigneeUid:'other',defaultAssigneeName:'Other synthetic'});
await db.doc('exhibitionEvents/event').set({eventName:'Synthetic event',venue:'Synthetic venue',city:'Mangalore',startDate:'2026-12-01',endDate:'2026-12-30'});
const input=(saleId='sale-1',extra={})=>({action:'prepareTelecallerPosCrm',saleId,customerId,mobile,channel:'exhibition',...extra});
const get=async p=>(await db.doc(p).get()).data();
const sale=(n,id,extra={})=>{const at=Timestamp.now();return ({crmFollowUpMaterialization:TELECALLER_POS_CRM_VERSION,invoiceNo:'EX-2026-27/'+String(n).padStart(6,'0'),invoiceSequenceId:sequenceId,invoiceSequenceNumber:n,channel:'exhibition',transactionChannel:'exhibition',status:'completed',paymentMode:'UPI',paymentStatus:'paid',total:750,paidAmount:750,balanceDue:0,customerId,customerMobile:mobile,customerName:'Synthetic customer',createdAt:at,invoiceIssuedAt:at,createdBy:uid,items:[{productName:'Synthetic bottle',quantity:1,lineTotal:750}],exhibitionId:'event',exhibitionName:'Synthetic event',exhibitionVenue:'Synthetic venue',exhibitionCity:'Mangalore',exhibitionStartDate:'2026-12-01',exhibitionEndDate:'2026-12-30',...extra});};
async function commit(n,id){
 const s=sale(n,id),batch=db.batch();
 batch.set(db.doc('sales/'+id),s);batch.set(db.doc('invoiceSequences/'+sequenceId),{series:'exhibition',lastNumber:n,lastSaleId:id,lastInvoiceNo:s.invoiceNo});
 batch.update(db.doc('customers/'+customerId),{totalOrders:n,lastPurchaseAt:s.createdAt,lastInvoiceNo:s.invoiceNo,updatedBy:uid});
 await batch.commit();return s;
}
test('bound preparation rejects wrong roles, mismatched identity and replay payload while returning no CRM info',async()=>{
 for(const actor of ['manager','inactive'])await assert.rejects(prepareTelecallerPosCrm(db,actor,input()),{code:'permission-denied'});
 await assert.rejects(prepareTelecallerPosCrm(db,uid,input('bad',{mobile:'9000000002'})),{code:'failed-precondition'});
 const both=await Promise.all([prepareTelecallerPosCrm(db,uid,input()),prepareTelecallerPosCrm(db,uid,input())]);assert.deepEqual(both,[{prepared:true},{prepared:true}]);
 await assert.rejects(prepareTelecallerPosCrm(db,'other',input()),{code:'already-exists'});
 await assert.rejects(prepareTelecallerPosCrm(db,uid,input('sale-1',{channel:'store'})),{code:'already-exists'});
 assert.equal((await db.collection('leads').get()).size,0);
});
test('exact committed sale has one protected POS follow-up and one event conversion; replay does not alter sales or stock',async()=>{
 const s=await commit(1,'sale-1');
 const attempts=await Promise.allSettled([materializeTelecallerPosCrm(db,'sale-1'),materializeTelecallerPosCrm(db,'sale-1')]);
 // Firestore emulator can close one contended transaction before its SDK retry;
 // the production create trigger retries, so exercise that exact redelivery.
 const results=[];for(const r of attempts){if(r.status==='fulfilled')results.push(r.value);else{assert.equal(r.reason.code,3);assert.match(String(r.reason.message),/Transaction is invalid or closed/);results.push(await materializeTelecallerPosCrm(db,'sale-1'));}}
 assert.equal(results.filter(x=>x==='completed').length,1);assert.equal(results.filter(x=>x==='replayed').length,1);
 const l=await get('leads/pos_mobile_'+mobile),e=await get('leads/exh_event_'+customerId);assert.equal(l.assignedToUid,'other');assert.equal(e.assignedToUid,uid);assert.equal(e.estimatedValue,750);assert.deepEqual(e.convertedInvoiceNos,[s.invoiceNo]);assert.deepEqual(await get('sales/sale-1'),s);
 assert.equal((await db.collection('inventoryMovements').get()).size,0);assert.equal((await db.collection('whatsappInvoicePermissions').get()).size,0);
});
test('repeat sales processed out of order accumulate once without replacing original general lead or latest invoice',async()=>{
 const leadBefore=await get('leads/pos_mobile_'+mobile);
 await prepareTelecallerPosCrm(db,uid,input('sale-2'));const s2=await commit(2,'sale-2');
 await prepareTelecallerPosCrm(db,uid,input('sale-3'));const s3=await commit(3,'sale-3');
 assert.equal(await materializeTelecallerPosCrm(db,'sale-3'),'completed');assert.equal(await materializeTelecallerPosCrm(db,'sale-2'),'completed');
 assert.equal(await materializeTelecallerPosCrm(db,'sale-2'),'replayed');
 const e=await get('leads/exh_event_'+customerId);assert.equal(e.estimatedValue,2250);assert.equal(e.latestInvoiceNo,s3.invoiceNo);assert.equal(e.latestSaleId,'sale-3');assert.ok(e.convertedInvoiceNos.includes(s2.invoiceNo));assert.deepEqual(await get('leads/pos_mobile_'+mobile),leadBefore);
 assert.equal((await db.collection('leads').get()).size,2);assert.equal((await db.collection('sales').get()).size,3);
});
test('no receipt, mismatched customer/actor, wrong channel or uncommitted sale cannot create a CRM record',async()=>{
 const prior=await get('leads/exh_event_'+customerId);
 await db.doc('sales/forged').set(sale(4,'forged'));assert.equal(await materializeTelecallerPosCrm(db,'forged'),'ignored');
 await prepareTelecallerPosCrm(db,uid,input('wrong'));await db.doc('sales/wrong').set(sale(4,'wrong',{createdBy:'other'}));assert.equal(await materializeTelecallerPosCrm(db,'wrong'),'invalid');
 await prepareTelecallerPosCrm(db,uid,input('uncommitted'));await db.doc('sales/uncommitted').set(sale(5,'uncommitted'));assert.equal(await materializeTelecallerPosCrm(db,'uncommitted'),'invalid');
 assert.deepEqual(await get('leads/exh_event_'+customerId),prior);
});

test('explicit telecaller consent authorizes only the exact paid own Exhibition invoice, without provider or messages',async()=>{
 const {recordInPersonInvoicePermission}=await import('../lib/whatsapp/invoiceInPersonPermission.js');
 const now=Timestamp.now(),req={saleId:'sale-3',requestId:randomUUID(),priorRevision:0,attested:true};
 await db.doc('whatsappInvoiceConfig/intake').set({enabled:true,version:1,accountId:'fixture-account',phoneNumberId:'fixture-phone',enabledAt:Timestamp.fromMillis(now.toMillis()-86400000)});
 await assert.rejects(recordInPersonInvoicePermission(db,'other',req,now,true),/your current/);
 await assert.rejects(recordInPersonInvoicePermission(db,uid,{...req,attested:false},now,true),/explicit/);
 const r=await recordInPersonInvoicePermission(db,uid,req,now,true);assert.equal(r.recorded,true);
 const replay=await recordInPersonInvoicePermission(db,uid,req,now,true);assert.equal(replay.replayed,true);
 const proof=await get('whatsappInvoiceSalePermissions/sale-3');assert.equal(proof.actor,uid);assert.equal(proof.scope,'invoice-single');assert.equal(proof.customerId,customerId);
 assert.equal((await db.collection('whatsappInvoicePermissions').get()).size,0);assert.equal((await db.collection('whatsappInvoiceOutbox').get()).size,0);assert.equal((await db.collection('whatsappConversations').get()).size,0);
});
