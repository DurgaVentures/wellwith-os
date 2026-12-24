import {test,after} from 'node:test';import assert from 'node:assert/strict';import {createHash,randomUUID} from 'node:crypto';import {initializeApp} from 'firebase-admin/app';import {getFirestore} from 'firebase-admin/firestore';import {stageAssistedOrderDraft,previewAssistedOrder} from '../lib/whatsapp/assistedOrderDraft.js';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18511');
const db=getFirestore(initializeApp({projectId:'demo-wa-salesdesk'}));after(()=>db.terminate());
const number='9000000001',waId='91'+number,phoneNumberId='fixture',conversationId=createHash('sha256').update(phoneNumberId+':'+waId).digest('hex');
const details={name:'Fixture customer',address:'Synthetic road 12',pincode:'575002',city:'Mangaluru',state:'Karnataka',alternateMobile:''};
const request=()=>({conversationId,requestId:randomUUID(),payment:'prepaid',details,items:[{productId:'p',quantity:2}]});
const quote=async(tx,customerId,items,payment)=>({lines:items.map(x=>({...x,sku:'TEST',name:'Fixture product',unitPricePaise:payment==='cod'?9000:8000,gstRate:5,hsn:'1234'})),shippingPaise:3000,codFeePaise:payment==='cod'?288:0});
test('same order intent deduplicates concurrent retry; same customer genuine reorder new ID',async()=>{
 await db.doc('users/caller').set({role:'telecaller',status:'active'});
 await db.doc('users/other').set({role:'telecaller',status:'active'});
 await db.doc('whatsappConversations/'+conversationId).set({waId,phoneNumberId});
 await db.doc('customers/c').set({status:'active',mobile:number,mobileNormalized:number,name:details.name});
 await db.doc('leads/l').set({...details,mobile:number,customerId:'c',assignedToUid:'caller'});
 const a0=request();const preview=await previewAssistedOrder(db,'caller',a0,quote);assert.equal(preview.total,190);const a={...a0,quoteHash:preview.quoteHash};
 const runs=await Promise.all([stageAssistedOrderDraft(db,'caller',a,quote),stageAssistedOrderDraft(db,'caller',a,quote)]);
 assert.equal(runs[0].orderId,runs[1].orderId);assert.equal(runs.filter(x=>x.replayed).length,1);
 assert.equal((await db.collection('customerReorderOrders').get()).size,1);
 const n=request();const preview2=await previewAssistedOrder(db,'caller',n,quote);const next=await stageAssistedOrderDraft(db,'caller',{...n,quoteHash:preview2.quoteHash},quote);
 assert.notEqual(next.orderId,runs[0].orderId);
 assert.equal((await db.collection('customerReorderOrders').get()).size,2);
 await assert.rejects(stageAssistedOrderDraft(db,'caller',{...a,items:[{productId:'p',quantity:3}]},quote),/already used/);
 await assert.rejects(stageAssistedOrderDraft(db,'other',a,quote),/already used/);
 await assert.rejects(stageAssistedOrderDraft(db,'other',{...request(),quoteHash:'0'.repeat(64)},quote),/assigned/);
 const rec=(await db.collection('customerReorderOrders').doc(next.orderId).get()).data();
 assert.equal(rec.status,'pending_review');assert.equal(rec.total,190);assert.equal(rec.source,'whatsapp_staff');assert.equal(rec.payment,undefined);
 assert.equal(next.orderId.includes(number),false);
});
test('ambiguous identity, stale CRM address, wrong quote and inactive roles fail closed',async()=>{
 await db.doc('customers/duplicate').set({mobile:'+91'+number,status:'active'});
 await assert.rejects(stageAssistedOrderDraft(db,'caller',{...request(),quoteHash:'0'.repeat(64)},quote),/Multiple customer records/);
 await db.doc('customers/duplicate').delete();
 await assert.rejects(stageAssistedOrderDraft(db,'caller',{...request(),quoteHash:'0'.repeat(64),details:{...details,address:'Different address line'}},quote),/Save the current/);
 await db.doc('users/inactive').set({role:'owner',status:'inactive'});
 await assert.rejects(stageAssistedOrderDraft(db,'inactive',{...request(),quoteHash:'0'.repeat(64)},quote),/denied/);
 await assert.rejects(stageAssistedOrderDraft(db,'caller',{...request(),quoteHash:'0'.repeat(64)},async()=>({lines:[],shippingPaise:0,codFeePaise:0})),/quote/);
 assert.equal((await db.collection('customerReorderOrders').get()).size,2);
 for(const c of ['sales','customerStoreOrders','payments','inventoryMovements'])assert.equal((await db.collection(c).get()).size,0);
});

test('quote preview makes no order; changed price cannot silently confirm',async()=>{
 const n=request(),p=await previewAssistedOrder(db,'caller',n,quote);
 const changed=async(...args)=>{const q=await quote(...args);return {...q,shippingPaise:q.shippingPaise+100};};
 await assert.rejects(stageAssistedOrderDraft(db,'caller',{...n,quoteHash:p.quoteHash},changed),/Quote changed/);
 assert.equal((await db.collection('customerReorderOrders').get()).size,2);
 const newPreview=await previewAssistedOrder(db,'caller',n,changed);
 assert.notEqual(newPreview.quoteHash,p.quoteHash);assert.equal(newPreview.total,191);
 const out=await stageAssistedOrderDraft(db,'caller',{...n,quoteHash:newPreview.quoteHash},changed);
 assert.equal(out.total,191);assert.equal((await db.collection('customerReorderOrders').get()).size,3);
});

