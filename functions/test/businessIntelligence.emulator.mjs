import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8788');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9098');
initializeApp({projectId:'demo-wellwith-bi'});
const db=getFirestore(),auth=getAuth();after(()=>db.terminate());
const {readBusinessIntelligenceCore,readBusinessIntelligenceCandidate}=await import('../lib/bi/readBusinessIntelligence.js');
const now=Date.parse('2027-01-02T08:00:00+05:30'),stamp=Timestamp.fromDate(new Date('2027-01-01T06:00:00Z')),hash=s=>createHash('sha256').update(s).digest('hex');
const identity={uid:'fixture-owner',role:'owner',analyticsRead:true},grant={enabled:true,ownerUids:[identity.uid,'fixture-super','inactive','cashier']};
const input=(report,extra={})=>({report,from:'2027-01-01',to:'2027-01-01',...extra});
const call=(report,extra={},actor=identity,g=grant)=>readBusinessIntelligenceCore(db,actor,g,input(report,extra),now);
const tax=(gross,tax)=>({calculation:'inclusive',taxableValue:gross-tax,totalTax:tax,cgst:tax/2,sgst:tax/2,igst:0,grossValue:gross});
const line=(id,n,gross,t,stockQuantity=1)=>({productId:id,productName:n,sku:id,quantity:1,stockQuantity,saleUnit:'pack',lineTotal:gross,unitPrice:gross,gstRate:t===0?0:5,gstSnapshot:tax(gross,t),costSnapshot:{source:'product_master_at_sale',lineCost:999,unitCost:999}});
const sale=(id,channel,total,t,extra={})=>({invoiceNo:id,saleDate:'2027-01-01',status:'completed',channel,total,paidAmount:total,balanceDue:0,creditNoteAmount:0,paymentMode:'Cash',paymentStatus:'paid',gstSnapshot:tax(total,t),items:[line('pulp','Pulp',total,t)],customerName:'PRIVATE_NAME_SENTINEL',customerMobile:'9999900000',customerAddress:'PRIVATE_ADDRESS_SENTINEL',customerId:'customer-1',createdAt:stamp,...extra});
const campaignId='a'.repeat(64),waId='919999900000',phoneLine='1001',wamid='fixture-message',conversationId=hash(phoneLine+':'+waId),messageId=hash(phoneLine+':'+wamid),runId=hash(conversationId+':'+messageId);
const docs={
 'users/fixture-owner':{role:'owner',status:'active',phone:'PRIVATE_NAME_SENTINEL'},
 'users/fixture-super':{role:'super_admin',status:'active'},
 'users/inactive':{role:'owner',status:'inactive'},
 'users/cashier':{role:'cashier',status:'active'},
 'customers/customer-1':{name:'PRIVATE_NAME_SENTINEL',mobile:'9999900000',pinHash:'PIN_HASH_SENTINEL',status:'active'},
 'customers/customer-2':{name:'PRIVATE_NAME_SENTINEL',status:'active'},
 'sales/a':sale('INV-A','store',105,5,{source:'crm',sourceLeadId:'lead-a',sourceLeadNo:'LD-1',sourceLeadAssignedToUid:'fixture-staff',sourceLeadAttributionCapturedAt:stamp,paymentMode:'Split',paymentBreakdown:[{method:'Cash',amount:50,reference:'PAYMENT_REF_SENTINEL'},{method:'UPI',amount:55}]}),
 'sales/b':sale('EX-B','exhibition',200,0,{exhibitionId:'event-a',customerId:'customer-2'}),
 'sales/c':sale('ONL-C','online',100,0,{sourceOrderId:'online-order',paymentMode:'COD',paymentStatus:'partial',paidAmount:50,balanceDue:50}),
 'sales/void':sale('VOID','store',900,0,{status:'cancelled'}),
 'sales/dec':sale('DEC','store',999,0,{saleDate:'2026-12-31'}),
 'sales/future':sale('FUTE','store',999,0,{saleDate:'2027-01-02'}),
 'customerReceipts/r':{receiptDate:'2027-01-01',receiptNo:'R1',saleId:'c',invoiceNo:'ONL-C',customerId:'customer-1',amount:50,paymentMode:'Cash',referenceNo:'PAYMENT_REF_SENTINEL',createdAt:stamp},
 'inventoryBatches/store-lot':{productId:'pulp',status:'active',warehouseId:'store',remainingQty:2,unitCost:40,expiryDate:'2027-12-31'},
 'inventoryBatches/expo-lot':{productId:'pulp',status:'active',warehouseId:'exhibition',exhibitionId:'event-a',remainingQty:3,unitCost:80,expiryDate:'2027-12-31'},
 'inventoryBatches/online-lot':{productId:'pulp',status:'active',warehouseId:'online',remainingQty:1,unitCost:25,expiryDate:'2027-12-31'},
 'inventoryBatches/expired-lot':{productId:'pulp',status:'expired',warehouseId:'store',remainingQty:10,unitCost:40,expiryDate:'2026-12-31'},
 'posStockBatches/store-lot':{productId:'pulp',status:'active',warehouseId:'store',remainingQty:2,expiryDate:'2027-12-31'},
 'posStockBatches/expo-lot':{productId:'pulp',status:'active',warehouseId:'exhibition',exhibitionId:'event-a',remainingQty:3,expiryDate:'2027-12-31'},
 'posStockBatches/online-lot':{productId:'pulp',status:'active',warehouseId:'online',remainingQty:1,expiryDate:'2027-12-31'},
 'posStockBatches/expired-lot':{productId:'pulp',status:'expired',warehouseId:'store',remainingQty:10,expiryDate:'2026-12-31'},
 'products/pulp':{name:'Pulp',sku:'pulp',purchaseCost:999},
 'inventoryMovements/m1':{type:'sales_out',movementDate:'2027-01-01',sourceType:'pos_sale',sourceId:'a',referenceNo:'INV-A',batchId:'store-lot',productId:'pulp',quantity:1,unitCost:40,createdAt:stamp},
 'inventoryMovements/m2':{type:'sales_out',movementDate:'2027-01-01',sourceType:'pos_sale',sourceId:'b',referenceNo:'EX-B',batchId:'expo-lot',productId:'pulp',quantity:1,unitCost:80,createdAt:stamp},
 'inventoryMovements/m3':{type:'sales_out',movementDate:'2027-01-01',sourceType:'pos_sale',sourceId:'c',referenceNo:'ONL-C',batchId:'online-lot',productId:'pulp',quantity:1,unitCost:25,createdAt:stamp},
 'expenses/e':{expenseDate:'2027-01-01',businessUnit:'exhibition',exhibitionId:'event-a',category:'Rent',totalAmount:10,paidAmount:10,outstandingAmount:0,paymentMode:'Cash',reviewStatus:'approved',expenseNature:'operating'},
 'exhibitionEvents/event-a':{eventName:'Fixture venue',city:'Fixture city',startDate:'2027-01-01',endDate:'2027-01-02',status:'active',dailySalesTarget:250},
 'customerStoreOrders/online-order':{status:'accepted',payment:{provider:'razorpay',status:'captured',verifiedAt:stamp,paymentId:'PAYMENT_REF_SENTINEL'},saleId:'c',invoiceNo:'ONL-C',total:100,customerName:'PRIVATE_NAME_SENTINEL',createdAt:stamp},
 'dispatchOrders/c':{saleId:'c',status:'returned',rtoStatus:'received',rtoStockDisposition:'',createdAt:stamp,trackingNumber:'FIXTURE_TRACKING_SENTINEL'},
 'cashierShifts/shift':{openingCash:50,status:'reviewed',openedAt:stamp,closingReconciliation:{variances:{cashPaise:100,upiPaise:0,cardPaise:0},bankSettlementVerified:false}},
 ['whatsappBroadcastCampaigns/'+campaignId]:{templateName:'fixture',count:3,createdAt:stamp.toMillis(),state:'approved'},
 ['whatsappBroadcastCampaigns/'+campaignId+'/recipients/one']:{state:'delivered',mobile:'9999900000'},
 ['whatsappBroadcastCampaigns/'+campaignId+'/recipients/two']:{state:'read',mobile:'9999900000'},
 ['whatsappBroadcastCampaigns/'+campaignId+'/recipients/three']:{state:'failed',mobile:'9999900000'},
 'leads/lead-a':{source:'WhatsApp',leadNo:'LD-1',stage:'new',callCount:1,customerId:'customer-1',createdByAutomation:'whatsapp_crm_lead',whatsappConversationId:conversationId,createdAt:stamp,name:'PRIVATE_NAME_SENTINEL'},
 'leads/lead-a/activities/activity-a':{type:'call',provider:'manual',timingVersion:1,leadId:'lead-a',staffId:'fixture-staff',createdBy:'fixture-staff',createdAt:stamp,startedAt:stamp,outcome:'answered',connectedReported:true,talkDurationSeconds:40,notes:'PRIVATE_NAME_SENTINEL'},
 ['whatsappWorkflowRuns/'+runId]:{result:'created_assigned',leadId:'lead-a',conversationId,messageId},
 ['whatsappConversations/'+conversationId+'/messages/'+messageId]:{direction:'inbound',adInquiryEvidenceId:messageId,phoneNumberId:phoneLine,waId,wamid,messageAt:stamp,body:'PRIVATE_NAME_SENTINEL'},
 ['whatsappAdInboundEvidence/'+messageId]:{schemaVersion:1,source:'signed_whatsapp_webhook',messageId,conversationId,phoneNumberId:phoneLine,waIdHash:hash(waId),firstEverInbound:true,adReferralMatched:true,kind:'new',adId:'123456789',clickHash:'b'.repeat(64),accountId:'948979444888034',eventAtMs:stamp.toMillis()},
};
for(const [path,data] of Object.entries(docs))await db.doc(path).set(data);
const assertPrivate=r=>{const s=JSON.stringify(r);for(const x of ['PRIVATE_NAME_SENTINEL','PRIVATE_ADDRESS_SENTINEL','PIN_HASH_SENTINEL','PAYMENT_REF_SENTINEL','FIXTURE_TRACKING_SENTINEL','9999900000'])assert.ok(!s.includes(x),'raw sensitive fixture escaped report');};
test('owner/Super Admin explicit scope only; malformed input, future and December accounting rejected',async()=>{
 const yes=await call('sales');assert.equal(yes.data.completedRecordCount,3);assertPrivate(yes);
 await assert.rejects(call('sales',{},null),{code:'unauthenticated'});
 for(const actor of [{uid:'cashier',role:'cashier',analyticsRead:true},{uid:'inactive',role:'owner',analyticsRead:true},{...identity,analyticsRead:false},{...identity,role:'super_admin'},{uid:'unknown',role:'owner',analyticsRead:true}])await assert.rejects(call('sales',{},actor),{code:'permission-denied'});
 await assert.rejects(call('sales',{},identity,{...grant,enabled:false}),{code:'permission-denied'});
 await assert.rejects(call('sales',{},identity,{...grant,ownerUids:[]}),{code:'permission-denied'});
 assert.equal((await call('sales',{}, {uid:'fixture-super',role:'super_admin',analyticsRead:true})).data.completedRecordCount,3);
 for(const x of [{collection:'customerStoreCredentials'},{role:'owner'},{from:'2026-10-01'},{to:'2027-03-01'},{from:'2027-02-30'}])await assert.rejects(call('sales',x),{code:'invalid-argument'});
 await assert.rejects(call('accounting',{from:'2026-12-01',to:'2026-12-31'}),{code:'invalid-argument'});
});
test('sales/accounting/overview exact recorded GST and batch costs, split and cancelled handling',async()=>{
 const s=await call('sales');assert.equal(s.data.grossBilled.amountPaise,40500);assert.equal(s.data.cancelledRecordCount,1);
 assert.deepEqual(s.data.channels.map(x=>x.channel).sort(),['exhibition','online','store']);assert.equal(s.data.recordedPaid.amountPaise,35500);assertPrivate(s);
 assert.equal(s.data.recordedDue.amountPaise,5000);
 assert.deepEqual(s.data.byDate,[{date:'2027-01-01',grossPaise:40500,records:3,unknownAmounts:0}]);
 assert.equal(s.data.channels.reduce((n,x)=>n+x.grossPaise,0),s.data.grossBilled.amountPaise);
 assert.equal(s.data.recordedPaid.amountPaise+s.data.recordedDue.amountPaise,s.data.billedAfterRecordedCredits.amountPaise);
 const multi=await call('sales',{to:'2027-01-02'});assert.equal(multi.data.grossBilled.amountPaise,140400);
 assert.deepEqual(multi.data.byDate,[{date:'2027-01-01',grossPaise:40500,records:3,unknownAmounts:0},{date:'2027-01-02',grossPaise:99900,records:1,unknownAmounts:0}]);
 assert.equal(multi.data.byDate.reduce((n,x)=>n+x.grossPaise,0),multi.data.grossBilled.amountPaise);
 assert.equal(multi.data.channels.reduce((n,x)=>n+x.grossPaise,0),multi.data.grossBilled.amountPaise);
 assert.equal(multi.data.recordedPaid.amountPaise,135400);assert.equal(multi.data.recordedDue.amountPaise,5000);
 assert.equal(multi.data.recordedPaid.amountPaise+multi.data.recordedDue.amountPaise,multi.data.billedAfterRecordedCredits.amountPaise);

 const a=await call('accounting');assert.equal(a.state,'provisional');assert.equal(a.data.netRevenuePaise,40000);assert.equal(a.data.bookedCogsPaise,14500);assert.equal(a.data.bookedGrossProfitPaise,25500);assert.equal(a.data.provisionalRecordedProfitPaise,24500);assert.equal(a.data.verifiedNetProfitPaise,null);assert.equal(a.data.goods.supplierPaidCostAllocation,null);assertPrivate(a);
 const o=await call('overview');assert.equal(o.data.sales.grossBilled.amountPaise,40500);assert.equal(o.data.expenses.recordedCost.amountPaise,1000);assertPrivate(o);
});
test('current inventory ignores duplicate POS projection and expiry; exact customer/exhibition IDs',async()=>{
 const r=await call('inventory',{from:'2027-01-02',to:'2027-01-02'});assert.equal(r.data.locations.reduce((n,x)=>n+x.availableUnits,0),6);assert.equal(r.data.expiredUnits,10);assert.equal(r.data.projectionMismatchCount,0);
 const e=await call('exhibition',{eventId:'event-a'});assert.equal(e.data.events[0].grossBilled.amountPaise,20000);assert.equal(e.data.events[0].recordedExpenses.amountPaise,1000);assert.equal(e.data.events[0].eventRecordedBatchCogsPaise,8000);assert.equal(e.data.events[0].provisionalEventContributionPaise,11000);
 const c=await call('customer',{customerId:'customer-1'});assert.equal(c.data.completedRecordCount,2);assert.equal(c.data.grossBilled.amountPaise,20500);assertPrivate(c);for(const x of [r,e])assertPrivate(x);
});
test('campaign state, dispatch RTO, cash receipt and captured payment remain distinct; no PII',async()=>{
 const w=await call('whatsapp',{campaignId});assert.equal(w.data.campaigns[0].counts.delivered,1);assert.equal(w.data.campaigns[0].counts.read,1);assert.equal(w.data.campaigns[0].counts.failed,1);
 const o=await call('orders');assert.equal(o.data.paidCapturedOrders,1);assert.equal(o.data.invoiceLinkedWithinPeriod,1);assert.equal(o.data.rtoStages.received,1);assert.equal(o.data.rtoMissingDisposition,1);
 const p=await call('payments');assert.equal(p.data.bankSettledPaise,null);assert.equal(p.data.receiptAmountRecorded.amountPaise,5000);assert.equal(p.data.razorpayCapturedValue.amountPaise,10000);assert.equal(p.data.directRecordedPartsPaise.UPI,5500);assert.equal(p.data.drawerReconciliation.varianceReview,1);for(const x of [w,o,p])assertPrivate(x);
});
test('exact signed CRM ad evidence, linked sale, manual call; spend not guessed',async()=>{
 const c=await call('crm');assert.equal(c.data.leadCohortCount,1);assert.equal(c.data.verifiedAds[0].adId,'123456789');assert.equal(c.data.verifiedAds[0].grossBilledPaise,10500);assert.equal(c.data.callers.callCount,1);assert.equal(c.data.callers.byDayHour[0].manualReportedConnected,1);assert.equal(c.data.callers.byDayHour[0].providerVerifiedConnected,0);assert.equal(c.data.verifiedAds[0].grossRoas,null);assertPrivate(c);
 const m=await call('metaAttribution');assert.equal(m.data.verifiedAds[0].adId,'123456789');assert.equal(m.data.verifiedAds[0].spendPaise,null);assertPrivate(m);
});
test('real candidate handler: default off, owner Auth token + claim + grant, invalid token denied',async()=>{
 delete process.env.WELLWITH_BI_READ_ENABLED;delete process.env.WELLWITH_BI_OWNER_UIDS;
 const run=token=>readBusinessIntelligenceCandidate({data:input('sales'),auth:{uid:identity.uid},rawRequest:{headers:{authorization:'Bearer '+token}}});
 await assert.rejects(run('bogus'),{code:'failed-precondition'});
 await auth.createUser({uid:identity.uid,email:'owner@demo.invalid',password:'fixture-pass-123'});
 await auth.setCustomUserClaims(identity.uid,{role:'owner',wellwithAnalyticsRead:true});
 const reply=await fetch('http://127.0.0.1:9098/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'owner@demo.invalid',password:'fixture-pass-123',returnSecureToken:true})});assert.equal(reply.status,200);const {idToken}=await reply.json();
 process.env.WELLWITH_BI_READ_ENABLED='true';process.env.WELLWITH_BI_OWNER_UIDS=identity.uid;
 await assert.rejects(run('bogus'),{code:'unauthenticated'});const r=await run(idToken);assert.equal(r.data.completedRecordCount,3);assertPrivate(r);
 await auth.updateUser(identity.uid,{disabled:true});await assert.rejects(run(idToken),{code:'unauthenticated'});
 delete process.env.WELLWITH_BI_READ_ENABLED;delete process.env.WELLWITH_BI_OWNER_UIDS;
});
test('all generated report families fit the isolated sanitized projection adapter contract',async()=>{
 const {verifyBiProjectionPayload}=await import('../lib/bi/biProjectionAdapter.js');
 const {parseBiInput}=await import('../lib/bi/biContract.js');
 for(const report of ['overview','sales','accounting','inventory','expenses','customer','crm','whatsapp','orders','exhibition','payments','metaAttribution']){
  const extra=report==='customer'?{customerId:'customer-1'}:{};
  const result=await call(report,extra);assertPrivate(result);
  assert.deepEqual(verifyBiProjectionPayload(JSON.parse(JSON.stringify(result)),parseBiInput(input(report,extra),now)),JSON.parse(JSON.stringify(result)),report);
  assert.ok(Object.values(result.sourceCounts).reduce((a,b)=>a+b,0)<=9000);assert.ok(result.queriesChargedUpperBound<=500);
 }
});
test('bounded coverage returns no partial totals and never modifies source documents',async()=>{
 const before=(await db.doc('sales/a').get()).updateTime;
 for(let start=0;start<1501;start+=400){const batch=db.batch();for(let n=start;n<Math.min(start+400,1501);n++)batch.set(db.doc('sales/oversize-'+n),sale('OVER-'+n,'store',1,0,{saleDate:'2027-01-02'}));await batch.commit();}
 const r=await call('sales',{from:'2027-01-02',to:'2027-01-02'});assert.equal(r.state,'unavailable');assert.equal(r.data,null);
 assert.ok((await db.doc('sales/a').get()).updateTime.isEqual(before));assert.equal((await db.collection('sales').get()).size,1507);
});
