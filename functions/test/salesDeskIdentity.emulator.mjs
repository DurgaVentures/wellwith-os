import {test,after} from 'node:test';import assert from 'node:assert/strict';import {createHash,randomUUID} from 'node:crypto';import {initializeApp} from 'firebase-admin/app';import {getFirestore} from 'firebase-admin/firestore';import {readSalesDeskIdentity,saveSalesDeskIdentity,createSalesDeskLead} from '../lib/whatsapp/salesDeskIdentity.js';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18511');
const db=getFirestore(initializeApp({projectId:'demo-wa-salesdesk'},'identity'));after(()=>db.terminate());
const number='9000012345',waId='91'+number,phoneNumberId='identity-fixture',conversationId=createHash('sha256').update(phoneNumberId+':'+waId).digest('hex');
const empty={name:'Synthetic customer',address:'',pincode:'',city:'',state:'',alternateMobile:''};
const details={...empty,address:'Synthetic road 12',pincode:'575002',city:'Mangaluru',state:'Karnataka',alternateMobile:'9000012346'};
const lead=db.doc('leads/identity-test'),customer=db.doc('customers/identity-test');
test('existing assigned lead, no customer yet, save incremental details with exact replay and immutable CRM fields',async()=>{
 await Promise.all([
  db.doc('users/identity-caller').set({role:'telecaller',status:'active'}),
  db.doc('users/identity-other').set({role:'telecaller',status:'active'}),
  db.doc('users/identity-marketing').set({role:'marketing',status:'active'}),
  db.doc('users/identity-inactive').set({role:'owner',status:'inactive'}),
  db.doc('whatsappConversations/'+conversationId).set({waId,phoneNumberId}),
  lead.set({...empty,mobile:number,assignedToUid:'identity-caller',stage:'converted',source:'WhatsApp',customerId:''})
 ]);
 const ctx=await readSalesDeskIdentity(db,'identity-caller',conversationId);
 assert.equal(ctx.primaryMobile,number);assert.equal(ctx.orderReady,false);assert.deepEqual(ctx.details,empty);
 for(const [uid,regex] of [['identity-other',/assigned/],['identity-marketing',/denied/],['identity-inactive',/denied/]])await assert.rejects(readSalesDeskIdentity(db,uid,conversationId),regex);
 const req={conversationId,version:ctx.version,requestId:randomUUID(),details};
 const saved=await Promise.all([saveSalesDeskIdentity(db,'identity-caller',req),saveSalesDeskIdentity(db,'identity-caller',req)]);
 assert.equal(saved.filter(x=>x.replayed).length,1);
 const d=(await lead.get()).data();for(const [k,v] of Object.entries(details))assert.equal(d[k],v);
 assert.equal(d.mobile,number);assert.equal(d.stage,'converted');assert.equal(d.assignedToUid,'identity-caller');assert.equal(d.customerId,'');
 assert.equal((await db.collection('whatsappSalesDeskProfileReceipts').where('leadId','==','identity-test').get()).size,1);
 await assert.rejects(saveSalesDeskIdentity(db,'identity-caller',{...req,details:{...details,address:'Other road'}}),/already used/);
 await assert.rejects(saveSalesDeskIdentity(db,'identity-caller',{...req,requestId:randomUUID()}),/CRM changed/);
 await assert.rejects(saveSalesDeskIdentity(db,'identity-caller',{...req,requestId:randomUUID(),mobile:'9000000000'}),/Invalid/);
 await assert.rejects(saveSalesDeskIdentity(db,'identity-other',req),/assigned/);
 assert.equal((await customer.get()).exists,false);
});
test('verified canonical customer, ambiguous/inactive/generic identities, alternate conflicts and duplicate link are blocked',async()=>{
 await customer.set({mobile:number,mobileNormalized:number,name:'Synthetic customer',status:'active'});
 await lead.update({customerId:'identity-test'});
 const ctx=await readSalesDeskIdentity(db,'identity-caller',conversationId);assert.equal(ctx.orderReady,true);
 const req={conversationId,version:ctx.version,requestId:randomUUID(),details};
 const alt=db.doc('customers/identity-alt');
 await alt.set({mobile:details.alternateMobile,mobileNormalized:details.alternateMobile,name:'Other fixture',status:'active'});
 await assert.rejects(saveSalesDeskIdentity(db,'identity-caller',req),/already linked/);await alt.delete();
 const duplicate=db.doc('customers/identity-duplicate');
 await duplicate.set({alternateMobile:'+91'+number,name:'Other fixture',status:'active'});await assert.rejects(readSalesDeskIdentity(db,'identity-caller',conversationId),/Multiple customer/);await duplicate.delete();
 await customer.update({name:'Cash'});await assert.rejects(readSalesDeskIdentity(db,'identity-caller',conversationId),/identity/);
 await customer.update({name:'Synthetic customer',status:'inactive'});await assert.rejects(readSalesDeskIdentity(db,'identity-caller',conversationId),/identity/);
 await customer.update({status:'active'});
 const link=db.doc('whatsappWorkflowLeadLinks/'+createHash('sha256').update(number).digest('hex'));
 await link.set({leadId:'other-lead'});await assert.rejects(readSalesDeskIdentity(db,'identity-caller',conversationId),/link/);await link.delete();
 const otherLead=db.doc('leads/identity-other-linked');await otherLead.set({mobile:'9000012347',customerId:'identity-test'});await assert.rejects(readSalesDeskIdentity(db,'identity-caller',conversationId),/link/);await otherLead.delete();
 const before=(await customer.get()).data();assert.equal(before.mobile,number);assert.equal(before.name,'Synthetic customer');
 for(const c of ['sales','customerStoreOrders','customerReorderOrders','payments','inventoryMovements'])assert.equal((await db.collection(c).where('customerId','==','identity-test').get()).size,0);
});


async function inbound(conversationId,waId){const wamid='wamid.synthetic-'+conversationId;await db.doc('whatsappConversations/'+conversationId+'/messages/'+createHash('sha256').update(phoneNumberId+':'+wamid).digest('hex')).set({direction:'inbound',waId,phoneNumberId,wamid});}
test('missing lead shows editable empty profile, explicit creation uses one canonical sequence and replay',async()=>{
 const n='9000012350',wa='91'+n,cid=createHash('sha256').update(phoneNumberId+':'+wa).digest('hex');
 await db.doc('whatsappConversations/'+cid).set({waId:wa,phoneNumberId});
 const outboundOnly={conversationId:cid,requestId:randomUUID(),details:{...details,alternateMobile:''}};
 await assert.rejects(createSalesDeskLead(db,'identity-caller',outboundOnly),/verified incoming WhatsApp message/);
 await inbound(cid,wa);
 const before=await readSalesDeskIdentity(db,'identity-caller',cid);
 assert.equal(before.missingLead,true);assert.equal(before.primaryMobile,n);assert.equal(before.orderReady,false);assert.equal(before.details.name,'');
 const request={conversationId:cid,requestId:randomUUID(),details:{...details,alternateMobile:''}};
 await assert.rejects(createSalesDeskLead(db,'identity-marketing',request),/denied/);
 const result=await Promise.all([createSalesDeskLead(db,'identity-caller',request),createSalesDeskLead(db,'identity-caller',request)]);
 assert.equal(result.filter(r=>r.replayed).length,1);
 const found=await db.collection('leads').where('mobile','==',n).get();assert.equal(found.size,1);
 assert.equal(found.docs[0].data().assignedToUid,'identity-caller');assert.equal(found.docs[0].data().address,details.address);
 assert.equal(found.docs[0].data().customerId,'');
 const after=await readSalesDeskIdentity(db,'identity-caller',cid);assert.equal(after.leadId,found.docs[0].id);
 await assert.rejects(createSalesDeskLead(db,'identity-caller',{...request,requestId:randomUUID()}),/now exists/);
 await assert.rejects(createSalesDeskLead(db,'identity-caller',{...request,details:{...request.details,name:'Changed'}}),/already used/);
 await assert.rejects(readSalesDeskIdentity(db,'identity-other',cid),/assigned/);
 const dupe=db.doc('leads/identity-duplicate-new');await dupe.set({mobile:n,assignedToUid:'identity-caller'});
 await assert.rejects(readSalesDeskIdentity(db,'identity-caller',cid),/Multiple CRM leads/);
 await assert.rejects(createSalesDeskLead(db,'identity-caller',{...request,requestId:randomUUID()}),/Multiple CRM leads/);
});

test('distinct request IDs and normalized phone aliases race to exactly one CRM lead',async()=>{
 const n='9000012351',wa='91'+n,cid=createHash('sha256').update(phoneNumberId+':'+wa).digest('hex'),alias=createHash('sha256').update(phoneNumberId+':'+n).digest('hex');
 await Promise.all([db.doc('whatsappConversations/'+cid).set({waId:wa,phoneNumberId}),db.doc('whatsappConversations/'+alias).set({waId:n,phoneNumberId})]);
 await Promise.all([inbound(cid,wa),inbound(alias,n)]);
 const requests=[{conversationId:cid,requestId:randomUUID(),details:empty},{conversationId:alias,requestId:randomUUID(),details:empty}];
 const results=await Promise.allSettled([createSalesDeskLead(db,'identity-caller',requests[0]),createSalesDeskLead(db,'identity-other',requests[1])]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.match(results.find(r=>r.status==='rejected').reason.message,/now exists|linked/);
 const found=await db.collection('leads').where('mobile','==',n).get();assert.equal(found.size,1);
 const lock=await db.doc('whatsappWorkflowLeadLinks/'+createHash('sha256').update(n).digest('hex')).get();assert.equal(lock.get('leadId'),found.docs[0].id);
 assert.equal((await db.collection('whatsappSalesDeskProfileReceipts').where('leadId','==',found.docs[0].id).get()).size,1);
});
