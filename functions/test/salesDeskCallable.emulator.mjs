import {test,after} from 'node:test';import assert from 'node:assert/strict';import {randomUUID,createHash} from 'node:crypto';import {initializeApp} from 'firebase-admin/app';import {getFirestore,Timestamp} from 'firebase-admin/firestore';import {recordCrmLeadCall} from '../lib/crm/recordCrmLeadCall.js';import {manageWhatsAppSalesDesk} from '../lib/whatsapp/salesDeskCallable.js';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18511');
const db=getFirestore(initializeApp({projectId:'demo-wa-salesdesk'}));after(()=>db.terminate());
const n='9000071111',waId='91'+n,phoneNumberId='fixture-wa-salesdesk',conversationId=createHash('sha256').update(phoneNumberId+':'+waId).digest('hex');
const details={name:'S Fixture Bhat',address:'Synthetic street number 1',city:'Mangaluru',state:'Karnataka',pincode:'575002',alternateMobile:''};
const lead=db.doc('leads/salesdesk-callable-lead'),customer=db.doc('customers/salesdesk-callable-customer'),product=db.doc('products/salesdesk-callable-product');
const run=(uid,action,input)=>manageWhatsAppSalesDesk.run({auth:uid?{uid,token:{}}:undefined,data:{action,input}});
test('native Sales Desk exact existing role scope, saved CRM fields, real quote and retry/reorder',async()=>{
 await Promise.all([
  db.doc('users/salesdesk-caller').set({status:'active',role:'telecaller'}),
  db.doc('users/salesdesk-other').set({status:'active',role:'telecaller'}),
  db.doc('users/salesdesk-manager').set({status:'active',role:'manager'}),
  db.doc('users/salesdesk-marketing').set({status:'active',role:'marketing'}),
  db.doc('users/salesdesk-inactive').set({status:'inactive',role:'owner'}),
  db.doc('whatsappConversations/'+conversationId).set({waId,phoneNumberId,customerName:'Fixture WhatsApp Nickname'}),
  lead.set({...details,mobile:n,assignedToUid:'salesdesk-caller',stage:'new',customerId:'',followUpDate:'',estimatedValue:0,createdBy:'salesdesk-caller',createdAt:Timestamp.fromMillis(1)}),
  product.set({name:'Demo product',sku:'DEMO',status:'active',onlinePrice:600,minimumOnlinePrice:550,costPrice:100,gstRate:5})
 ]);
 const uid='salesdesk-caller';
 for(const a of [undefined,'salesdesk-other','salesdesk-marketing','salesdesk-inactive'])await assert.rejects(run(a,'profile',{conversationId}),/Sign in|denied|assigned/);
 const before=await run(uid,'profile',{conversationId});assert.equal(before.orderReady,false);assert.equal(before.primaryMobile,n);
 await assert.rejects(run(uid,'catalogue',{conversationId}),/identity needs review/);
 const edit={conversationId,version:before.version,details:{...details,name:'R Fixture Bhat',alternateMobile:'9000071112',address:'Synthetic saved address number 2'},requestId:randomUUID()};
 assert.equal((await run(uid,'saveProfile',edit)).saved,true);
 assert.equal((await run(uid,'saveProfile',edit)).replayed,true);
 assert.equal((await lead.get()).data().mobile,n);assert.equal((await lead.get()).data().stage,'new');const savedLead=(await lead.get()).data();assert.equal(savedLead.alternateMobile,'9000071112');assert.equal(savedLead.address,'Synthetic saved address number 2');
 const now=Date.now();const call=await recordCrmLeadCall.run({auth:{uid,token:{role:'telecaller'}},data:{leadId:lead.id,requestId:randomUUID(),expectedStage:'new',expectedFollowUpDate:'',expectedAssignedToUid:uid,expectedFollowUpAtMs:null,expectedFollowUpPrecision:null,nextFollowUpDate:'2099-01-03',nextFollowUpTime:'11:30',outcome:'answered',notes:'Synthetic cross-screen call',timing:{phoneDialed:'+919000071112',startedAtMs:now-10000,endedAtMs:now,measuredDurationSeconds:10,durationSeconds:10,durationSource:'manual_timer',connectedReported:true}}});assert.equal(call.saved,true);assert.equal((await lead.collection('activities').doc(call.id).get()).get('phoneDialed'),'+919000071112');assert.equal((await lead.get()).get('address'),savedLead.address);
 await customer.set({status:'active',name:'Original CRM customer',mobile:n,mobileNormalized:n});
 await lead.update({customerId:customer.id});
 const profile=await run(uid,'profile',{conversationId});assert.equal(profile.orderReady,true);assert.equal(profile.details.name,'R Fixture Bhat');assert.equal(profile.details.alternateMobile,'9000071112');assert.equal(profile.details.address,'Synthetic saved address number 2');
 const catalog=await run(uid,'catalogue',{conversationId});assert.deepEqual(catalog.products.find(x=>x.id===product.id),{id:product.id,name:'Demo product',sku:'DEMO'});
 const req={conversationId,requestId:randomUUID(),details:profile.details,payment:'prepaid',items:[{productId:product.id,quantity:1}]};
 await assert.rejects(run(uid,'previewOrder',{...req,payment:'cod'}),/COD requires/);
 const preview=await run(uid,'previewOrder',req);assert.equal(preview.total,600);
 assert.equal((await db.collection('customerReorderOrders').where('customerId','==',customer.id).get()).size,0);
 const confirm={...req,quoteHash:preview.quoteHash};
 const [one,two]=await Promise.all([run(uid,'confirmOrder',confirm),run(uid,'confirmOrder',confirm)]);
 assert.equal(one.orderId,two.orderId);
 const recovered=await run(uid,'recoverOrder',{conversationId,requestId:req.requestId});assert.equal(recovered.orderId,one.orderId);assert.equal(recovered.found,true);
 assert.deepEqual(await run(uid,'recoverOrder',{conversationId,requestId:randomUUID()}),{found:false});
 await assert.rejects(run('salesdesk-other','recoverOrder',{conversationId,requestId:req.requestId}),/denied/);
 await assert.rejects(run(uid,'recoverOrder',{conversationId:'f'.repeat(64),requestId:req.requestId}),/denied/);assert.equal([one,two].filter(x=>x.replayed).length,1);
 const next={...req,requestId:randomUUID()};const p2=await run(uid,'previewOrder',next);
 const again=await run(uid,'confirmOrder',{...next,quoteHash:p2.quoteHash});assert.notEqual(one.orderId,again.orderId);
 const res=(await db.collection('customerReorderOrders').where('customerId','==',customer.id).get()).docs;
 assert.equal(res.length,2);for(const d of res){assert.equal(d.data().status,'pending_review');assert.equal(d.data().source,'whatsapp_staff');assert.equal(d.data().payment,undefined);}
 assert.equal((await db.collection('sales').where('customerId','==',customer.id).get()).size,0);
 assert.equal((await db.collection('customerStoreOrders').where('customerId','==',customer.id).get()).size,0);
 await assert.rejects(run('salesdesk-other','confirmOrder',confirm),/already used/);
});
