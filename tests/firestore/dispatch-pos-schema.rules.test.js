import {after,before,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,collection,getDocFromServer,getDocsFromServer,query,where,limit,runTransaction,setDoc,serverTimestamp} from 'firebase/firestore';
import {dispatchSaveFields,dispatchSaveDisposition} from '../../src/modules/fulfilment/dispatchSaveContract.mjs';
const projectId='demo-dispatch-pos-schema';
let env;
before(async()=>{env=await initializeTestEnvironment({projectId,firestore:{rules:readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}})});
after(async()=>env?.cleanup());
const sale={id:'pos',invoiceNo:'ONL-POS-COD',channel:'online',status:'completed',paymentMode:'COD',total:1400,balanceDue:1400,items:[{productName:'Synthetic pulp',quantity:2}]};
const draft={recipientName:'Synthetic customer',recipientMobile:'9000000000',addressLine:'Fixture address',city:'Mangaluru',state:'Karnataka',pincode:'575002',postOffice:'',postOfficeType:'',postOfficeDeliveryStatus:'',postOfficeCircle:'',postOfficeRegion:'',postOfficeDivision:'',courier:'India Post',status:'pending',codAmount:1400,shippingCharge:0,notes:'',rtoReason:'',rtoStatus:'not_started',rtoTrackingNumber:'',rtoReceivedCondition:'',rtoStockDisposition:'',rtoRemarks:''};
const web={...sale,id:'web',invoiceNo:'ONL-WEB',paymentMode:'UPI',total:100,balanceDue:0};
const webDraft={...draft,postOffice:'Fixture verified post office',postOfficeType:'HO',postOfficeDeliveryStatus:'Delivery',postOfficeCircle:'Karnataka',postOfficeRegion:'Fixture region',postOfficeDivision:'Fixture division',codAmount:0};
const actor='super';
beforeEach(async()=>{await env.clearFirestore();await env.withSecurityRulesDisabled(async c=>{const db=c.firestore();for(const [uid,role] of [['super','super_admin'],['owner','owner'],['manager','manager'],['dispatch','dispatch'],['inventory','inventory_manager'],['cashier','cashier'],['telecaller','telecaller']])await setDoc(doc(db,'users',uid),{role,status:'active'});await setDoc(doc(db,'users','inactive'),{role:'super_admin',status:'disabled'});await setDoc(doc(db,'sales','pos'),sale);await setDoc(doc(db,'sales','web'),web);await setDoc(doc(db,'sales','store'),{...sale,id:'store',channel:'store'});await setDoc(doc(db,'dispatchOrders','web'),{...dispatchSaveFields(web,webDraft,'1234567890123'),createdBy:'owner',updatedBy:'owner'});});});
const postal=['postOfficeType','postOfficeDeliveryStatus','postOfficeCircle','postOfficeRegion','postOfficeDivision'];
const first=dispatchSaveFields(sale,draft,'1234567890127');
async function readAll(){let result;await env.withSecurityRulesDisabled(async c=>{const db=c.firestore();result={};for(const name of ['sales','dispatchOrders','staffWalletTransactions','customerReceipts','inventoryMovements','inventoryBatches','posStockBatches','invoiceSequences'])result[name]=(await getDocsFromServer(collection(db,name))).docs.map(x=>({id:x.id,data:x.data()}));result.history=(await getDocsFromServer(collection(db,'dispatchOrders','pos','statusHistory'))).docs.map(x=>x.data());});return result;}
async function save(uid,selected,d,article,expected=null){
 const db=env.authenticatedContext(uid).firestore(),desired=dispatchSaveFields(selected,d,article),ref=doc(db,'dispatchOrders',selected.id),saleRef=doc(db,'sales',selected.id),historyRef=doc(collection(db,'dispatchOrders',selected.id,'statusHistory'));
 const dup=await getDocsFromServer(query(collection(db,'dispatchOrders'),where('trackingNumber','==',article),limit(2)));if(dup.docs.some(x=>x.id!==selected.id))throw Error('duplicate article');
 return runTransaction(db,async tx=>{const saleSnap=await tx.get(saleRef),dispatchSnap=await tx.get(ref),current=dispatchSnap.exists()?dispatchSnap.data():null;
  if(saleSnap.data()?.status!=='completed'||saleSnap.data()?.channel!=='online')throw Error('not completed online sale');
  const disposition=dispatchSaveDisposition(expected,current,desired);if(disposition==='stale')throw Error('stale dispatch');if(disposition==='already')return 'already';
  const previous=current?.status??null,changed=!current||previous!==d.status,walletRef=d.status==='dispatched'&&previous!=='dispatched'?doc(db,'staffWalletTransactions','dispatch_'+selected.id):null,wallet=walletRef?await tx.get(walletRef):null;
  tx.set(ref,{...desired,...(!current?{createdAt:serverTimestamp(),createdBy:uid}:{}),updatedAt:serverTimestamp(),updatedBy:uid},{merge:true});
  if(changed)tx.set(historyRef,{eventType:'status',status:d.status,previousStatus:previous,actorUid:uid,actorName:'Synthetic',invoiceNo:selected.invoiceNo,courier:d.courier,trackingNumber:article,createdAt:serverTimestamp()});
  if(walletRef&&!wallet.exists()&&changed)tx.set(walletRef,{staffUid:uid,staffName:'Synthetic',type:'credit',amount:35,source:'dispatch',sourceId:selected.id,invoiceNo:selected.invoiceNo,historyEventId:historyRef.id,description:'Synthetic dispatch incentive',createdBy:uid,createdAt:serverTimestamp()});
  return 'written';
 });
}
test('old POS first-save payload is denied to super admin; all optional strings restore valid pending COD without other writes',async()=>{
 const db=env.authenticatedContext(actor).firestore(),old={...first,createdBy:actor,updatedBy:actor};for(const k of postal)delete old[k];
 await assertFails(setDoc(doc(db,'dispatchOrders','pos'),old));const before=await readAll();await assertSucceeds(save(actor,sale,draft,'1234567890127'));const after=await readAll();
 for(const k of postal)assert.equal(after.dispatchOrders.find(x=>x.id==='pos').data[k],'');assert.equal(after.dispatchOrders.find(x=>x.id==='pos').data.codAmount,1400);assert.equal(after.history.length,1);assert.equal(after.history[0].status,'pending');
 for(const name of ['sales','staffWalletTransactions','customerReceipts','inventoryMovements','inventoryBatches','posStockBatches','invoiceSequences'])assert.deepEqual(after[name],before[name]);
 assert.equal(await assertSucceeds(save(actor,sale,draft,'1234567890127')),'already');assert.equal((await readAll()).history.length,1);
});
test('existing web shipment keeps exact verified postal metadata; tracking only never invents status or financial records',async()=>{
 const db=env.authenticatedContext(actor).firestore();const expected=(await getDocFromServer(doc(db,'dispatchOrders','web'))).data();const before=await readAll();
 await assertSucceeds(save(actor,web,webDraft,'1234567890128',expected));const after=await readAll();const current=after.dispatchOrders.find(x=>x.id==='web').data;
 for(const key of postal)assert.equal(current[key],webDraft[key]);assert.equal(current.trackingNumber,'1234567890128');assert.equal(current.status,'pending');
 for(const name of ['sales','staffWalletTransactions','customerReceipts','inventoryMovements','inventoryBatches','posStockBatches','invoiceSequences'])assert.deepEqual(after[name],before[name]);
});
test('first dispatched Super Admin writes one ₹35 incentive; exact same-order retry no new history or credit',async()=>{
 const d={...draft,status:'dispatched'};assert.equal(await save(actor,sale,d,'1234567890127'),'written');const after=await readAll();assert.equal(after.history.length,1);assert.equal(after.staffWalletTransactions.length,1);assert.equal(after.staffWalletTransactions[0].data.amount,35);
 assert.equal(await save(actor,sale,d,'1234567890127'),'already');const replay=await readAll();assert.deepEqual(replay.history,after.history);assert.deepEqual(replay.staffWalletTransactions,after.staffWalletTransactions);assert.deepEqual(replay.sales,after.sales);
});
test('different-order duplicate check and stale change rejected; exact role restrictions retained',async()=>{
 await assert.rejects(save(actor,sale,draft,'1234567890123'),/duplicate article/);await save(actor,sale,draft,'1234567890127');
 await assert.rejects(save(actor,sale,{...draft,status:'packed'},'1234567890127'),/stale dispatch/);
 for(const uid of ['cashier','telecaller','inactive'])await assertFails(setDoc(doc(env.authenticatedContext(uid).firestore(),'dispatchOrders','pos'),{...first,updatedBy:uid},{merge:true}));
 await assertFails(setDoc(doc(env.authenticatedContext(actor).firestore(),'dispatchOrders','store'),{...first,saleId:'store',createdBy:actor,updatedBy:actor}));
});
test('existing permitted non-owner roles can prepare and pack, no finance changes',async()=>{
 for(const uid of ['dispatch','inventory','manager','owner']){
  await env.withSecurityRulesDisabled(async c=>{const db=c.firestore();await setDoc(doc(db,'sales',uid),{...sale,id:uid,invoiceNo:'ONL-'+uid});});
  const selected={...sale,id:uid,invoiceNo:'ONL-'+uid};const article='A'+String(['dispatch','inventory','manager','owner'].indexOf(uid)).padStart(12,'0');
  await assertSucceeds(save(uid,selected,draft,article));
  const db=env.authenticatedContext(uid).firestore(),expected=(await getDocFromServer(doc(db,'dispatchOrders',uid))).data();
  await assertSucceeds(save(uid,selected,{...draft,status:'packed'},article,expected));
 }
 assert.equal((await readAll()).staffWalletTransactions.length,0);
});
