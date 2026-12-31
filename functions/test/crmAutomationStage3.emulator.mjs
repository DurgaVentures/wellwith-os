import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
initializeApp({projectId:'demo-crm-stage3-'+randomUUID().slice(0,8)});const db=getFirestore();after(()=>db.terminate());
const {readCrmCallingQueue}=await import('../lib/crm/readCrmCallingQueue.js');
const {reassignOneStale,flagOneOverdue,manageMyCrmAlerts}=await import('../lib/crm/crmTelecallingWorkers.js');
const {processCrmDeliveredOrder,syncCrmReorderAssignment,manageCrmReorderFollowUps}=await import('../lib/crm/crmReorderFollowUps.js');
const {CRM_AUTOMATION_SETTINGS,CRM_INDEX_REVISION}=await import('../lib/crm/crmAutomationConfig.js');
const {runtimePath,processIncomingCrmLead}=await import('../lib/whatsapp/crmLeadWorkflow.js');
const {followUpAnchor}=await import('../lib/crm/crmTelecallingSchema.js');
const {indiaAttendanceClock}=await import('../lib/hr/attendanceSites.js');
const ts=n=>Timestamp.fromMillis(n),now=Date.now(),day=new Date(now+19800000).toISOString().slice(0,10),yesterday=new Date(now+19800000-86400000).toISOString().slice(0,10);
const set=(p,d)=>db.doc(p).set(d),h=x=>createHash('sha256').update(x).digest('hex');
const lead=(id,extra={})=>set('leads/'+id,{leadNo:id,name:'Synthetic '+id,mobile:'9000072000',stage:'new',assignedToUid:'caller-a',source:'Store',createdAt:ts(now-10000),...extra});
const caller=(action,input,uid='caller-a')=>action.run({auth:{uid,token:{role:uid==='owner'?'owner':'telecaller'}},data:input});
await Promise.all(['caller-a','caller-b','caller-c','wrong'].map(id=>set('users/'+id,{role:'telecaller',status:'active',displayName:id})));
await set('users/owner',{role:'owner',status:'active',displayName:'Owner'});
await set('users/inactive',{role:'telecaller',status:'inactive'});
test('indexed legacy and precise queues dedupe, exact role, bounded continuation and terminal exclusion',async()=>{
 const past=followUpAnchor(yesterday),n=new Date(now+19800000-60000).toISOString(),precise=followUpAnchor(n.slice(0,10),n.slice(11,16));
 await Promise.all([lead('legacy',{followUpDate:yesterday}),lead('precise',{followUpDate:precise.followUpDate,followUpPrecision:'minute',nextFollowUpAt:ts(precise.queueAtMs)}),lead('date-precision',{followUpDate:yesterday,followUpPrecision:'date',nextFollowUpAt:ts(past.queueAtMs)}),lead('terminal',{stage:'converted',followUpDate:yesterday}),lead('other',{assignedToUid:'caller-b',followUpDate:yesterday}),lead('PS-pseudo',{followUpDate:yesterday})]);
 for(let i=0;i<31;i++)await lead('new-'+String(i).padStart(2,'0'),{createdAt:ts(now-5000+i),followUpDate:''});
 let p=await readCrmCallingQueue(db,'caller-a','telecaller','overdue',null,now);
 assert.deepEqual(new Set(p.rows.map(x=>x.id)),new Set(['legacy','precise','date-precision']));assert.equal(p.rows.length,3);
 let a=await readCrmCallingQueue(db,'caller-a','telecaller','new',null,now),ids=a.rows.map(x=>x.id);assert.equal(ids.length,25);assert.ok(a.nextCursor);
 let b=await readCrmCallingQueue(db,'caller-a','telecaller','new',a.nextCursor,now);assert.equal(new Set([...ids,...b.rows.map(x=>x.id)]).size,31);assert.equal(b.complete,true);
 await assert.rejects(readCrmCallingQueue(db,'caller-a','manager','new',null,now),{code:'permission-denied'});await assert.rejects(readCrmCallingQueue(db,'inactive','telecaller','new',null,now),{code:'permission-denied'});
 await assert.rejects(readCrmCallingQueue(db,'caller-a','telecaller','new',a.nextCursor,now+16*60000),{code:'failed-precondition'});
 const management=await readCrmCallingQueue(db,'owner','owner','overdue',null,now);assert.ok(management.rows.some(x=>x.id==='other'));
});
const config={indexRevision:CRM_INDEX_REVISION,verifiedIndexesAt:ts(now-7200000),roundRobinWorkloadEnabled:true,roundRobinWorkloadEnabledAt:ts(now-7200000),staleReassignmentEnabled:true,overdueAlertsEnabled:true,reorderFollowUpsEnabled:true,staleEnabledAt:ts(now-7200000),overdueEnabledAt:ts(now-7200000),reorderEnabledAt:ts(now-7200000),staleSlaMinutes:30,reorderDays:28,reorderEligibleProductIds:['product-a']};
test('overdue creates one staff alert, role denial, stale dismissal; no fake call',async()=>{
 const n=new Date(now+19800000-60000).toISOString(),due=followUpAnchor(n.slice(0,10),n.slice(11,16));await lead('due',{stage:'follow_up',followUpDate:due.followUpDate,followUpPrecision:'minute',nextFollowUpAt:ts(due.queueAtMs),followUpAlertDueAt:ts(due.alertDueAtMs)});
 assert.equal(await flagOneOverdue(db,'due',now),'off_or_changed');await set(CRM_AUTOMATION_SETTINGS,config);
 const both=await Promise.all([flagOneOverdue(db,'due',now),flagOneOverdue(db,'due',now)]);assert.equal(both.filter(x=>x==='created').length,1);
 const a=await caller(manageMyCrmAlerts,{action:'list'});assert.equal(a.rows.length,1);assert.equal(a.rows[0].leadId,'due');
 await assert.rejects(caller(manageMyCrmAlerts,{action:'ack',alertId:a.rows[0].id},'wrong'),{code:'permission-denied'});
 assert.equal((await caller(manageMyCrmAlerts,{action:'ack',alertId:a.rows[0].id})).acknowledged,true);assert.equal((await caller(manageMyCrmAlerts,{action:'ack',alertId:a.rows[0].id})).replayed,true);
 assert.equal((await db.doc('leads/due').collection('activities').get()).size,0);
});
test('stale reassign uses same present RR, least open load, actual response guard and hard cap',async()=>{
 const current=indiaAttendanceClock().date,suffix=current.replaceAll('-','');
 for(const id of ['caller-a','caller-b','caller-c']){await set('staffAttendanceProfiles/'+id,{status:'active',employeeId:id,gpsRequired:false});await set('staffShiftSessions/'+id+'_'+suffix,{date:current,staffUid:id,employeeId:id,status:'checked_in',checkInAt:ts(Date.now()-1000)});}
 const draftId=randomUUID();await set('whatsappWorkflowDrafts/'+draftId,{status:'draft',revision:1,definition:{trigger:{kind:'message_received',match:'',template:''},requireConsent:false,steps:[{kind:'create_crm_lead',value:'default',language:''}]}});
 await set(runtimePath,{enabled:true,enabledBy:'owner',enabledAt:ts(now-7200000),version:1,draftId,draftRevision:1,routingMode:'present_round_robin',routingCursorDay:current,routingCursorUid:'caller-a'});
 // Existing caller-b has one open record; caller-c has none. Lowest open load wins.
 const convo=h('synthetic-stale'),wa='919000072000';await set('whatsappConversations/'+convo,{waId:wa,phoneNumberId:'synthetic'});
 const base={source:'WhatsApp',whatsappConversationId:convo,assignmentSource:'round_robin',automaticAssignedToUid:'caller-a',automaticAssignmentHistoryId:'initial-proof',lastAssignmentHistoryId:'initial-proof',stage:'new',assignedAt:ts(Date.now()-31*60000),staleReviewAt:ts(Date.now()-60000),reassignCount:0};
 await lead('stale',base);const at=Date.now();assert.equal(await reassignOneStale(db,'stale',at),'reassigned');let x=(await db.doc('leads/stale').get()).data();assert.equal(x.assignedToUid,'caller-c');assert.equal(x.reassignCount,1);assert.equal((await db.doc(runtimePath).get()).get('routingCursorUid'),'caller-c');assert.equal((await db.doc('leads/stale').collection('assignmentHistory').get()).size,1);
 assert.equal(await reassignOneStale(db,'stale',at),'off_or_changed');
 // The SLA toggle alone uses existing cyclic RR even when the next caller has more open records.
 await db.doc(CRM_AUTOMATION_SETTINGS).update({roundRobinWorkloadEnabled:false,roundRobinWorkloadEnabledAt:null});await db.doc(runtimePath).update({routingCursorUid:'caller-a'});
 await lead('extra-b',{assignedToUid:'caller-b'});await lead('extra-b2',{assignedToUid:'caller-b'});
 await lead('stale-cyclic',base);assert.equal(await reassignOneStale(db,'stale-cyclic',Date.now()),'reassigned');assert.equal((await db.doc('leads/stale-cyclic').get()).get('assignedToUid'),'caller-b');
 await db.doc(CRM_AUTOMATION_SETTINGS).update({roundRobinWorkloadEnabled:true,roundRobinWorkloadEnabledAt:ts(now-7200000)});

 await lead('cap',{...base,reassignCount:3});assert.equal(await reassignOneStale(db,'cap',Date.now()),'escalated');assert.equal((await db.doc('leads/cap').get()).get('assignedToUid'),'caller-a');
 await set('whatsappConversations/'+convo+'/messages/human',{direction:'outbound',phoneNumberId:'synthetic',waId:wa,senderUid:'caller-a',status:'sent',createdAt:Timestamp.now()});
 await lead('human-worked',base);assert.equal(await reassignOneStale(db,'human-worked',Date.now()),'staff_replied');assert.equal((await db.doc('leads/human-worked').get()).get('assignedToUid'),'caller-a');
 const unknown=h('unknown');await set('whatsappConversations/'+unknown,{waId:wa,phoneNumberId:'synthetic'});await set('whatsappConversations/'+unknown+'/messages/template',{direction:'outbound',phoneNumberId:'synthetic',waId:wa,status:'sent',createdAt:Timestamp.now()});await lead('unknown-outbound',{...base,whatsappConversationId:unknown});assert.equal(await reassignOneStale(db,'unknown-outbound',Date.now()),'outbound_review');
 await lead('manual-changed',{...base,lastAssignmentHistoryId:'manual-proof'});assert.equal(await reassignOneStale(db,'manual-changed',Date.now()),'worked_or_ineligible');
 await lead('already-called',{...base,lastCallAt:Timestamp.now()});assert.equal(await reassignOneStale(db,'already-called',Date.now()),'worked_or_ineligible');
 // Two real existing incoming-workflow transactions, with the independent policy OFF/ON.
 async function inbound(mobile){const waId='91'+mobile,provider='synthetic',wamid=randomUUID(),conversationId=h(provider+':'+waId),messageId=h(provider+':'+wamid);await set('whatsappConversations/'+conversationId,{waId,phoneNumberId:provider,customerName:'Synthetic inbound'});await set('whatsappConversations/'+conversationId+'/messages/'+messageId,{direction:'inbound',type:'text',phoneNumberId:provider,waId,wamid,createdAt:Timestamp.now()});assert.equal((await processIncomingCrmLead(db,conversationId,messageId,provider)).result,'created_assigned');return (await db.collection('leads').where('mobile','==',mobile).get()).docs[0].data();}
 await db.doc(CRM_AUTOMATION_SETTINGS).update({roundRobinWorkloadEnabled:false,roundRobinWorkloadEnabledAt:null});await db.doc(runtimePath).update({routingCursorUid:'caller-a'});const cyclic=await inbound('9000072001');assert.equal(cyclic.assignedToUid,'caller-b');
 await db.doc(CRM_AUTOMATION_SETTINGS).update({roundRobinWorkloadEnabled:true,roundRobinWorkloadEnabledAt:ts(now-7200000)});await db.doc(runtimePath).update({routingCursorUid:'caller-a'});const balanced=await inbound('9000072002');assert.equal(balanced.assignedToUid,'caller-c');assert.equal(balanced.automaticAssignedToUid,'caller-c');

});
test('exact delivered revision creates one reorder, current assignment/role, stale metadata, close and no historic catchup',async()=>{
 await db.doc(CRM_AUTOMATION_SETTINGS).update({reorderEnabledAt:ts(now-31*86400000)});
 const delivery=ts(now-29*86400000),product={productId:'product-a',sku:'PA',quantity:2},order={status:'delivered',crmDeliveryRevisionAt:delivery,customerId:'buyer',customerMobile:'9000072000',saleId:'sale-a',payment:{provider:'razorpay',status:'captured',paymentId:'payment-a'},items:[product]},convo=h('buyer');
 await set('customers/buyer',{name:'Synthetic Buyer',mobile:'9000072000',status:'active'});await lead('buyer-lead',{customerId:'buyer',whatsappConversationId:convo});await set('whatsappConversations/'+convo,{waId:'919000072000',phoneNumberId:'synthetic'});
 await set('products/product-a',{status:'active',sku:'PA'});await set('sales/sale-a',{source:'customer_store_order',sourceOrderId:'order-a',status:'completed',channel:'online',paymentStatus:'paid',customerId:'buyer',sourcePaymentId:'payment-a',items:[product]});await set('customerStoreOrders/order-a',order);
 const result=await Promise.all([processCrmDeliveredOrder(db,'order-a',{status:'dispatched'},order,delivery),processCrmDeliveredOrder(db,'order-a',{status:'dispatched'},order,delivery)]);
 assert.equal(result.filter(x=>x==='created').length,1);const taskId=h(JSON.stringify(['crm-reorder-product-v2','order-a','product-a'])),task=db.doc('crmReorderFollowUps/'+taskId);assert.equal((await db.doc('crmReorderFollowUps/order-a').get()).get('kind'),'product_delivery_receipt');assert.equal((await task.get()).get('dueAt').toMillis(),delivery.toMillis()+28*86400000);assert.equal((await task.get()).get('assignedToUid'),'caller-a');assert.deepEqual((await task.get()).get('eligibleProducts'),[product]);assert.equal(await processCrmDeliveredOrder(db,'order-a',order,{...order,staffNote:'changed'},Timestamp.now()),'ignored');
 await assert.rejects(caller(manageCrmReorderFollowUps,{action:'open',taskId:taskId},'wrong'),{code:'failed-precondition'});
 const opened=await caller(manageCrmReorderFollowUps,{action:'open',taskId:taskId});assert.equal(opened.conversationId,convo);assert.deepEqual(opened.products,[product]);
 await db.doc('leads/buyer-lead').update({assignedToUid:'caller-b'});await syncCrmReorderAssignment(db,'buyer-lead');assert.equal((await task.get()).get('assignedToUid'),'caller-b');
 await assert.rejects(caller(manageCrmReorderFollowUps,{action:'open',taskId:taskId}),{code:'failed-precondition'});
 await db.doc('customerStoreOrders/order-a').update({status:'returned',crmDeliveryRevisionAt:null});assert.equal(await processCrmDeliveredOrder(db,'order-a',order,{...order,status:'returned',crmDeliveryRevisionAt:null},Timestamp.now()),'closed_or_unchanged');assert.equal((await task.get()).get('state'),'cancelled');
 assert.equal(await processCrmDeliveredOrder(db,'order-a',{status:'dispatched'},order,delivery),'existing');
 assert.equal((await db.collection('customerReorderOrders').get()).size,0);assert.equal((await db.collection('sales').get()).size,1);
});

test('product cadence snapshots, mixed order, legacy fallback, receipt invisibility and correction',async()=>{
 const delivery=ts(now-29*86400000),orderId='order-mixed';
 const items=[{productId:'product-a',sku:'PA',quantity:2},{productId:'fast',sku:'FAST',quantity:1},{productId:'slow',sku:'SLOW',quantity:3},{productId:'clear',sku:'CLEAR',quantity:1},{productId:'missing',sku:'MISSING',quantity:1},{productId:'late',sku:'LATE',quantity:1}];
 await Promise.all([set('products/fast',{status:'active',reorderDays:7,reorderDaysUpdatedAt:ts(delivery.toMillis()-1000)}),set('products/slow',{status:'active',reorderDays:60,reorderDaysUpdatedAt:ts(delivery.toMillis()-1000)}),set('products/clear',{status:'active',reorderDays:null,reorderDaysUpdatedAt:ts(delivery.toMillis()-1000)}),set('products/missing',{status:'active'}),set('products/late',{status:'active',reorderDays:2,reorderDaysUpdatedAt:ts(delivery.toMillis()+1000)})]);
 await db.doc(CRM_AUTOMATION_SETTINGS).update({reorderEligibleProductIds:['product-a','clear']});
 const order={status:'delivered',crmDeliveryRevisionAt:delivery,customerId:'buyer',customerMobile:'9000072000',saleId:'sale-mixed',payment:{provider:'razorpay',status:'captured',paymentId:'payment-mixed'},items};
 await set('sales/sale-mixed',{source:'customer_store_order',sourceOrderId:orderId,status:'completed',channel:'online',paymentStatus:'paid',customerId:'buyer',sourcePaymentId:'payment-mixed',items});
 await set('customerStoreOrders/'+orderId,order);
 assert.equal(await processCrmDeliveredOrder(db,orderId,{status:'dispatched'},order,delivery),'created');
 const rows=(await db.collection('crmReorderFollowUps').where('sourceOrderId','==',orderId).get()).docs;
 assert.equal(rows.length,4);const tasks=rows.filter(r=>r.get('state')==='open');assert.deepEqual(tasks.map(r=>r.get('reorderDays')).sort((a,b)=>a-b),[7,28,60]);assert.equal(tasks.every(r=>r.get('eligibleProducts').length===1&&r.get('dueAt').toMillis()===delivery.toMillis()+r.get('reorderDays')*86400000),true);
 const receipt=db.doc('crmReorderFollowUps/'+orderId);assert.equal((await receipt.get()).get('state'),'processed');assert.equal((await receipt.get()).get('dueAt'),undefined);
 const visible=await caller(manageCrmReorderFollowUps,{action:'list'},'caller-b');assert.equal(visible.rows.filter(r=>tasks.some(t=>t.id===r.id)).length,2);assert.equal(visible.rows.some(r=>r.id===orderId),false);
 await assert.rejects(caller(manageCrmReorderFollowUps,{action:'open',taskId:orderId},'owner'),{code:'failed-precondition'});await assert.rejects(caller(manageCrmReorderFollowUps,{action:'complete',taskId:orderId},'owner'),{code:'not-found'});
 const fast=tasks.find(r=>r.get('reorderDays')===7);assert.equal((await caller(manageCrmReorderFollowUps,{action:'complete',taskId:fast.id},'caller-b')).completed,true);
 await db.doc('products/missing').update({reorderDays:1,reorderDaysUpdatedAt:ts(now)});assert.equal(await processCrmDeliveredOrder(db,orderId,{status:'dispatched'},order,delivery),'existing');assert.equal((await db.collection('crmReorderFollowUps').where('sourceOrderId','==',orderId).get()).size,4);
 const corrected=ts(now);await db.doc('customerStoreOrders/'+orderId).update({crmDeliveryRevisionAt:corrected});assert.equal(await processCrmDeliveredOrder(db,orderId,{status:'dispatched'},{...order,crmDeliveryRevisionAt:corrected},corrected),'existing');
 assert.equal((await fast.ref.get()).get('state'),'completed');for(const t of tasks.filter(x=>x.id!==fast.id))assert.equal((await t.ref.get()).get('state'),'cancelled');
 assert.equal((await receipt.get()).get('state'),'processed');
});
test('legacy aggregated reminder remains intact and empty delivery receipt prevents new tasks on retry',async()=>{
 const delivery=ts(now-29*86400000),item={productId:'clear',sku:'CLEAR',quantity:1};
 const mk=async id=>{const order={status:'delivered',crmDeliveryRevisionAt:delivery,customerId:'buyer',customerMobile:'9000072000',saleId:'sale-'+id,payment:{provider:'razorpay',status:'captured',paymentId:'pay-'+id},items:[item]};await set('sales/sale-'+id,{source:'customer_store_order',sourceOrderId:id,status:'completed',channel:'online',paymentStatus:'paid',customerId:'buyer',sourcePaymentId:'pay-'+id,items:[item]});await set('customerStoreOrders/'+id,order);return order;};
 const legacy=await mk('legacy-order'),legacyRef=db.doc('crmReorderFollowUps/legacy-order'),prior={sourceOrderId:'legacy-order',sourceDeliveryRevision:delivery,state:'completed',eligibleProducts:[item],dueAt:delivery};await legacyRef.set(prior);
 assert.equal(await processCrmDeliveredOrder(db,'legacy-order',{status:'dispatched'},legacy,delivery),'existing');assert.deepEqual((await legacyRef.get()).data(),prior);
 const empty=await mk('empty-order');assert.equal(await processCrmDeliveredOrder(db,'empty-order',{status:'dispatched'},empty,delivery),'ineligible_or_changed');
 await db.doc('products/clear').update({reorderDays:15,reorderDaysUpdatedAt:ts(delivery.toMillis()-1)});assert.equal(await processCrmDeliveredOrder(db,'empty-order',{status:'dispatched'},empty,delivery),'existing');
 assert.equal((await db.collection('crmReorderFollowUps').where('sourceOrderId','==','empty-order').get()).size,1);
});

test('rostered cashier and owner receive exact paid-delivered reorder task; current canonical lead/chat transfer syncs task',async()=>{
 await set('users/task-cashier',{role:'cashier',status:'active',displayName:'Task Cashier'});
 const customerId='task-buyer',leadId='task-lead',orderId='task-order',saleId='task-sale',paymentId='task-payment',mobile='9000082111',waId='91'+mobile,line='1234567890',cid=h(line+':'+waId),delivery=ts(now-15*86400000),product={productId:'task-product',sku:'TP',quantity:1};
 await db.doc(CRM_AUTOMATION_SETTINGS).set({reorderEnabledAt:ts(now-40*86400000),reorderFollowUpsEnabled:true,indexRevision:CRM_INDEX_REVISION,verifiedIndexesAt:ts(now),callerRoster:[{uid:'task-cashier',available:true,allowExhibition:false},{uid:'owner',available:true,allowExhibition:false}]},{merge:true});
 await set('products/task-product',{status:'active',sku:'TP',reorderDays:7,reorderDaysUpdatedAt:ts(now-30*86400000)});
 await set('customers/'+customerId,{name:'Synthetic Task Buyer',mobile,mobileNormalized:mobile,status:'active'});
 await lead(leadId,{source:'WhatsApp',mobile,customerId,assignedToUid:'task-cashier',whatsappConversationId:cid});
 await set('whatsappConversations/'+cid,{phoneNumberId:line,waId,assignedToUid:'task-cashier'});
 await set('whatsappWorkflowLeadLinks/'+h(mobile),{leadId});
 const order={status:'delivered',crmDeliveryRevisionAt:delivery,customerId,customerMobile:mobile,saleId,payment:{provider:'razorpay',status:'captured',paymentId},items:[product]};
 await set('sales/'+saleId,{source:'customer_store_order',sourceOrderId:orderId,status:'completed',channel:'online',paymentStatus:'paid',customerId,sourcePaymentId:paymentId,items:[product]});await set('customerStoreOrders/'+orderId,order);
 assert.equal(await processCrmDeliveredOrder(db,orderId,{status:'dispatched'},order,delivery),'created');
 const taskId=h(JSON.stringify(['crm-reorder-product-v2',orderId,product.productId])),task=db.doc('crmReorderFollowUps/'+taskId),call=(uid,role,data)=>manageCrmReorderFollowUps.run({auth:{uid,token:{role}},data});
 assert.equal((await task.get()).get('assignedToUid'),'task-cashier');
 assert.equal((await call('task-cashier','cashier',{action:'open',taskId})).conversationId,cid);
 assert.ok((await call('task-cashier','cashier',{action:'list'})).rows.some(x=>x.id===taskId));
 await assert.rejects(call('caller-a','telecaller',{action:'open',taskId}),{code:'failed-precondition'});
 // Exact canonical transfer fixture changes lead and chat together, never payment.
 await db.runTransaction(async tx=>{const l=db.doc('leads/'+leadId),c=db.doc('whatsappConversations/'+cid);await Promise.all([tx.get(l),tx.get(c)]);tx.update(l,{assignedToUid:'owner'});tx.update(c,{assignedToUid:'owner'});});
 assert.equal((await call('task-cashier','cashier',{action:'list'})).rows.some(x=>x.id===taskId),false,'stale task cannot expose prior assignee');
 await syncCrmReorderAssignment(db,leadId);assert.equal((await task.get()).get('assignedToUid'),'owner');assert.equal((await call('owner','owner',{action:'open',taskId})).conversationId,cid);
 await assert.rejects(call('task-cashier','cashier',{action:'open',taskId}),{code:'failed-precondition'});
 assert.equal((await db.doc('customerStoreOrders/'+orderId).get()).get('payment.status'),'captured');
});
