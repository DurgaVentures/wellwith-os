import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-expo-predictor';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const app=initializeApp({projectId},'expo-predictor'),db=getFirestore(app),auth=getAuth(app);
async function token(uid,role,status='active'){
 await db.doc('users/'+uid).set({role,status});
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 const custom=await auth.createCustomToken(uid);
 const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;
}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/manageExhibitionPredictor',{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code,JSON.stringify(r.body));}
function good(r){assert.ok(r.ok,JSON.stringify(r.body));return r.body.result;}
const plan={rentTotalPaise:900000,rentPaidPaise:100000,transportPaise:300000,hotelPerNightPaise:100000,hotelNights:3,otherFixedPaise:0,otherDailyPaise:0,desiredProfitTotalPaise:300000,marginBasisPoints:4000};
const event={eventName:'Synthetic Expo',venue:'Fixture',city:'Fixture',startDate:'2026-01-01',endDate:'2026-01-03',status:'active',dailySalesTarget:321};
const sale={exhibitionId:'expo',channel:'exhibition',status:'completed',invoiceNo:'EX-fixture',saleDate:'2026-01-01',customerName:'Do not return this customer',customerMobile:'9999999999',total:10500,gstSnapshot:{calculation:'inclusive',taxableValue:10000,totalTax:500,cgst:250,sgst:250,igst:0,grossValue:10500},items:[{lineTotal:10500,costSnapshot:{lineCost:6000,source:'product_master_at_sale'}}],creditNoteAmount:1050};
const load={action:'load',eventId:'expo',asOf:'2026-01-02'};
const save={action:'save',eventId:'expo',eventStartDate:event.startDate,eventEndDate:event.endDate,expectedVersion:0,plan,requestId:randomUUID()};
try{
 const owners=await Promise.all([token('owner','owner'),token('admin','super_admin'),token('manager','manager')]),[owner,admin,manager]=owners;
 const denied=await Promise.all([token('cashier','cashier'),token('accounts','accounts'),token('inactive','owner','inactive'),token('customer','customer')]);
 await db.doc('exhibitionEvents/expo').set(event);await db.doc('exhibitionEvents/overlap').set(event);
 await db.doc('sales/sale').set(sale);await db.doc('sales/other').set({...sale,exhibitionId:'overlap',invoiceNo:'EX-other',creditNoteAmount:0});
 await db.doc('sales/legacy').set({...sale,exhibitionId:'',invoiceNo:'EX-legacy',creditNoteAmount:0});
 await db.doc('sales/void').set({...sale,invoiceNo:'EX-void',status:'cancelled',creditNoteAmount:0});
 await db.doc('customerCreditNotes/credit').set({saleId:'sale',invoiceNo:'EX-fixture',creditNoteNo:'CN-fixture',returnDate:'2026-01-02',totalAmount:1050,taxableAmount:1000,taxAmount:50,customerMobile:'9999999999'});
 await db.doc('expenses/rent').set({exhibitionId:'expo',businessUnit:'exhibition',expenseDate:'2025-12-28',totalAmount:1000,description:'manual paid rent'});
 await db.doc('exhibitionEvents/draft-future').set({...event,status:'draft',startDate:'2099-01-01',endDate:'2099-01-03'});
 await db.doc('exhibitionEvents/upcoming-future').set({...event,status:'upcoming',startDate:'2099-01-01',endDate:'2099-01-03'});
 await db.doc('exhibitionEvents/noncanonical').set({...event,isPosConfig:true});
 for(const eid of ['draft-future','upcoming-future']){const r=good(await call({...load,eventId:eid},manager));assert.equal(r.event.id,eid);assert.equal(r.evidence.days.length,0);}
 deny(await call({...load,eventId:'noncanonical'},owner),'FAILED_PRECONDITION');
 deny(await call({...save,eventId:'noncanonical',requestId:randomUUID()},owner),'FAILED_PRECONDITION');
 const before=await Promise.all(['exhibitionEvents/expo','exhibitionEvents/overlap','sales/sale','sales/other','sales/legacy','sales/void','customerCreditNotes/credit','expenses/rent'].map(x=>db.doc(x).get()));
 deny(await call(load),'UNAUTHENTICATED');for(const t of denied){deny(await call(load,t),'PERMISSION_DENIED');deny(await call(save,t),'PERMISSION_DENIED');}
 deny(await call({...load,eventId:'__pos_active_exhibition__'},owner),'INVALID_ARGUMENT');deny(await call({...load,asOf:'2099-01-01'},owner),'INVALID_ARGUMENT');
 deny(await call({...save,plan:{...plan,marginBasisPoints:-1}},owner),'INVALID_ARGUMENT');deny(await call({...save,plan:{...plan,extra:1}},owner),'INVALID_ARGUMENT');
 const view=good(await call(load,manager));assert.equal(view.saved,null);assert.equal(view.evidence.days[0].grossPaise,1050000);assert.equal(view.evidence.days[0].netSalesPaise,900000);assert.equal(view.evidence.days[0].savedCostPaise,null);assert.equal(view.evidence.days[1].netSalesPaise,0);assert.equal(view.evidence.linkedExpensesPaise,100000);assert.ok(!JSON.stringify(view).includes('9999999999')&&!JSON.stringify(view).includes('Do not return this customer'));
 // Legacy uncredited bill with exact Product Master identity and pack quantity.
 const legacyCostSale={...sale,invoiceNo:'EX-master-fixture',saleDate:'2026-01-02',creditNoteAmount:0,items:[{productId:'master-cost-product',quantity:2,saleUnit:'pack',stockQuantity:2,lineTotal:10500}]};
 const masterCost={purchaseCost:2500,piecesPerPack:10,internalNote:'not returned'};
 await db.doc('products/master-cost-product').set(masterCost);await db.doc('sales/master-cost-sale').set(legacyCostSale);
 const estimated=good(await call(load,manager));const day=estimated.evidence.days[1];
 assert.equal(day.savedCostPaise,null);assert.equal(day.planningCostPaise,500000);assert.equal(day.masterFallbackBills,1);assert.equal(day.masterFallbackLines,1);
 assert.equal(estimated.evidence.days[0].planningCostPaise,null);assert.ok(!JSON.stringify(estimated).includes('not returned')&&!JSON.stringify(estimated).includes('master-cost-product'));
 assert.deepEqual((await db.doc('sales/master-cost-sale').get()).data(),legacyCostSale);assert.deepEqual((await db.doc('products/master-cost-product').get()).data(),masterCost);
 // Completed invoice with pending stock, saved cost must not be treated as actual.
 const pending={...legacyCostSale,stockFulfilmentStatus:'shortage_pending',items:[{...legacyCostSale.items[0],costSnapshot:{lineCost:4400,source:'product_master_at_sale'}}]};
 await db.doc('sales/master-cost-sale').set(pending);
 const pendingDay=good(await call(load,manager)).evidence.days[1];assert.equal(pendingDay.savedCostPaise,null);assert.equal(pendingDay.planningCostPaise,500000);assert.equal(pendingDay.pairedPlanning.bills,1);assert.equal(pendingDay.masterFallbackBills,1);
 // A contradictory bill sharing that day reduces coverage, not valid bill margin.
 await db.doc('sales/malformed-sibling').set({...pending,invoiceNo:'EX-malformed-sibling',gstSnapshot:null});
 const partialDay=good(await call(load,manager)).evidence.days[1];assert.equal(partialDay.planningCostPaise,null);assert.equal(partialDay.netSalesPaise,null);assert.equal(partialDay.billCount,2);assert.equal(partialDay.pairedPlanning.bills,1);assert.equal(partialDay.pairedPlanning.costPaise,500000);
 await db.doc('sales/malformed-sibling').delete();assert.deepEqual((await db.doc('sales/master-cost-sale').get()).data(),pending);
 await db.doc('products/master-cost-product').update({purchaseCost:0});assert.equal(good(await call(load,manager)).evidence.days[1].planningCostPaise,null);
 await db.doc('sales/master-cost-sale').delete();await db.doc('products/master-cost-product').delete();
 const results=await Promise.all([call(save,owner),call(save,owner)]);assert.deepEqual(good(results[0]),good(results[1]));assert.equal(good(results[0]).version,1);
 const refs=db.collection('exhibitionPredictorPlans').doc('expo');assert.equal((await refs.collection('revisions').get()).size,1);assert.equal((await refs.collection('requests').get()).size,1);
 deny(await call({...save,plan:{...plan,rentPaidPaise:2}},owner),'ALREADY_EXISTS');
 deny(await call({...save,requestId:randomUUID()},manager),'ABORTED');
 const next={...save,expectedVersion:1,requestId:randomUUID(),plan:{...plan,rentPaidPaise:500000}};
 assert.equal(good(await call(next,manager)).version,2);const refreshed=good(await call(load,admin));assert.equal(refreshed.saved.plan.rentPaidPaise,500000);assert.equal(refreshed.saved.version,2);
 assert.equal((await refs.collection('revisions').get()).size,2);
 // No operational mutation or unrelated records, exact snapshots unchanged.
 for(const old of before)assert.deepEqual((await old.ref.get()).data(),old.data());
 assert.equal((await db.collection('journalEntries').get()).size,0);assert.equal((await db.collection('supplierPayments').get()).size,0);assert.equal((await db.collection('inventoryMovements').get()).size,0);assert.equal((await db.collection('exhibitionPredictorPlans').get()).size,1);
 for(const eventId of ['draft-future','upcoming-future']){const p={...save,eventId,eventStartDate:'2099-01-01',eventEndDate:'2099-01-03',requestId:randomUUID(),plan:{...plan,marginBasisPoints:0}};assert.equal(good(await call(p,owner)).version,1);const r=good(await call({...load,eventId},manager));assert.deepEqual(r.saved.plan,{...plan,marginBasisPoints:0});assert.equal(r.evidence.days.length,0);assert.equal((await db.doc('exhibitionEvents/'+eventId).get()).data().status,eventId.startsWith('draft')?'draft':'upcoming');}
 assert.equal((await db.collection('exhibitionPredictorPlans').get()).size,3);
 await db.doc('exhibitionEvents/expo').update({endDate:'2026-01-04'});assert.equal(good(await call(load,owner)).planPeriodMatches,false);
 deny(await call({...next,expectedVersion:2,requestId:randomUUID()},owner),'FAILED_PRECONDITION');
 await db.doc('exhibitionEvents/expo').update({status:'closed',endDate:event.endDate});
 deny(await call({...next,expectedVersion:2,requestId:randomUUID()},owner),'FAILED_PRECONDITION');
 assert.equal(good(await call(next,manager)).version,2);
 await db.doc('users/manager').update({status:'inactive'});deny(await call(load,manager),'PERMISSION_DENIED');deny(await call(next,manager),'PERMISSION_DENIED');
 console.log('PASS registered Predictor: role, exact event aggregate and credit, PII omitted, durable plan concurrent retry/version, date/closed policy, no operational or ledger writes');
}finally{await db.terminate();}
