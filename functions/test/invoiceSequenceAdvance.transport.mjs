import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
import {invoiceFinancialYearAt,advanceExistingInvoiceSequence} from '../lib/pos/advanceExistingInvoiceSequence.js';
import {storeCashCheckout} from '../lib/pos/storeCashCheckout.js';
const projectId='demo-sequence-advance',local=process.env.SEQ_REVIEW_LOCAL==='1';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
if(!local)assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const app=local?initializeApp({projectId}):initializeApp({projectId},'sequence-advance'),db=getFirestore(app),auth=getAuth(app);
async function token(uid,role,profileRole=role,status='active'){
 await db.doc('users/'+uid).set({uid,role:profileRole,status});
 if(local)return {uid,token:{role}};
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 await auth.setCustomUserClaims(uid,{role});
 const custom=await auth.createCustomToken(uid),r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;
}
async function call(data,token,checkout=false){
 if(local){
  try{return {ok:true,body:{result:await (checkout?storeCashCheckout:advanceExistingInvoiceSequence).run({data,auth:token})}};}
  catch(e){return{ok:false,body:{error:{status:String(e.code??'internal').replaceAll('-','_').toUpperCase(),message:e.message}}};}
 }
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+(checkout?'storeCashCheckout':'advanceExistingInvoiceSequence'),{method:'POST',headers,body:JSON.stringify({data})});
 return {ok:r.ok,body:await r.json()};
}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code,JSON.stringify(r.body));}
function pass(r){assert.ok(r.ok,JSON.stringify(r.body));return r.body.result;}
const prefixes={store:'INV-',online:'ONL-',b2b:'B2B-',exhibition:'EX-'};
const financialYear=invoiceFinancialYearAt();
const key=channel=>channel+'_'+financialYear.replace('-','_');
const counter=channel=>db.doc('invoiceSequences/'+key(channel));
const request=(channel,expectedLast,nextNumber)=>({requestId:randomUUID(),channel,financialYear,prefix:prefixes[channel],expectedLast,nextNumber});
const sale=(channel,n)=>({channel,invoiceNo:prefixes[channel]+financialYear+'/'+String(n).padStart(6,'0'),invoiceSequenceId:key(channel),invoiceSequenceNumber:n,status:'cancelled',total:100});
const collections=['sales','inventoryBatches','posStockBatches','inventoryMovements','journalEntries','customers','expenses','cashierShifts','staffWalletTransactions','customerCreditNotes'];
async function evidence(){return Object.fromEntries(await Promise.all(collections.map(async c=>[c,(await db.collection(c).get()).docs.map(d=>[d.id,d.data()])])));}
try{
 assert.equal(invoiceFinancialYearAt(new Date('2026-03-31T18:29:59.999Z')),'2025-26');
 assert.equal(invoiceFinancialYearAt(new Date('2026-03-31T18:30:00.000Z')),'2026-27');
 const superUid='admin-'+randomUUID(),admin=await token(superUid,'super_admin'),owner=await token('owner-'+randomUUID(),'owner'),cashier=await token('cashier-'+randomUUID(),'cashier');
 const mismatched=await token('bad-'+randomUUID(),'super_admin','owner'),inactive=await token('inactive-'+randomUUID(),'super_admin','super_admin','inactive');
 const initial=request('store',10,20);
 deny(await call(initial),'UNAUTHENTICATED');for(const t of [owner,cashier,mismatched,inactive])deny(await call(initial,t),'PERMISSION_DENIED');
 for(const d of [{...initial,extra:true},{...initial,nextNumber:10},{...initial,nextNumber:1000000},{...initial,expectedLast:-1},{...initial,channel:'crm_leads_permanent'}])deny(await call(d,admin),'INVALID_ARGUMENT');
 deny(await call(initial,admin),'FAILED_PRECONDITION');
 const zero=counter('b2b');await zero.set({series:'b2b',financialYear,lastNumber:0,lastInvoiceNo:'',lastSaleId:''});
 let before=await evidence(),z=pass(await call(request('b2b',0,1),admin));assert.equal(z.replayed,false);assert.equal((await zero.get()).get('lastNumber'),0);
 assert.deepEqual(await evidence(),before);
 const zeroForward=request('b2b',0,4);assert.equal(pass(await call(zeroForward,admin)).nextNumber,4);
 assert.equal((await zero.get()).get('lastNumber'),3);assert.equal((await zero.get()).get('lastInvoiceNo'),'');
 assert.equal(pass(await call(zeroForward,admin)).replayed,true);
 deny(await call(request('b2b',3,5),admin),'FAILED_PRECONDITION'); // no prior sale yet: existing legacy/repair path is deliberately not inferred
 assert.deepEqual(await evidence(),before);
 for(const channel of Object.keys(prefixes)){
  const prior=sale(channel,10),ref=db.doc('sales/prior-'+channel);
  await ref.set(prior);await counter(channel).set({series:channel,financialYear,lastNumber:10,lastInvoiceNo:prior.invoiceNo,lastSaleId:ref.id});
 }
 const fixture=await evidence(),conflict=db.doc('sales/collision');await conflict.set({invoiceNo:prefixes.store+financialYear+'/000015'});
 deny(await call(initial,admin),'FAILED_PRECONDITION');await conflict.delete();
 await conflict.set({invoiceNo:'OLD-'+financialYear+'/000011',invoiceSequenceId:key('store'),invoiceSequenceNumber:11});
 deny(await call(initial,admin),'FAILED_PRECONDITION');await conflict.delete();
 await db.doc('sales/prior-store').update({invoiceSequenceNumber:9});deny(await call(initial,admin),'FAILED_PRECONDITION');await db.doc('sales/prior-store').set(sale('store',10));
 await counter('store').update({lastSaleId:'missing'});deny(await call(initial,admin),'FAILED_PRECONDITION');await counter('store').update({lastSaleId:'prior-store'});
 await db.doc('businessSettings/invoice').set({onlineInvoicePrefix:'inv-'});deny(await call(initial,admin),'FAILED_PRECONDITION');
 await db.doc('businessSettings/invoice').set({storeInvoicePrefix:'NEW-'});deny(await call(initial,admin),'FAILED_PRECONDITION');
 await db.doc('businessSettings/invoice').set({b2bInvoicePrefix:'b2b-'});
 deny(await call({...initial,financialYear:'2000-01'},admin),'FAILED_PRECONDITION');
 for(const channel of Object.keys(prefixes)){
  const d=request(channel,10,20);
  const results=await Promise.all([call(d,admin),call({...d,requestId:d.requestId.toUpperCase()},admin)]);
  assert.equal(results.map(pass).filter(r=>!r.replayed).length,1);
  const state=(await counter(channel).get()).data();assert.equal(state.lastNumber,19);assert.equal(state.lastInvoiceNo,sale(channel,10).invoiceNo);assert.equal(state.lastSaleId,'prior-'+channel);
  assert.equal(state.lastManualAdjustmentFrom,11);assert.equal(state.lastManualAdjustmentTo,20);
  deny(await call({...d,nextNumber:21},admin),'FAILED_PRECONDITION');
  deny(await call({...d,requestId:randomUUID()},admin),'FAILED_PRECONDITION');
  const unchanged=pass(await call(request(channel,19,20),admin));assert.equal(unchanged.replayed,false);assert.deepEqual((await counter(channel).get()).data(),state);
 }
 assert.deepEqual(await evidence(),fixture);
 // Counter owner/claim changes also block exact receipt recovery.
 const roleRequest=request('online',19,22);pass(await call(roleRequest,admin));
 await db.doc('users/'+superUid).update({role:'owner'});deny(await call(roleRequest,admin),'PERMISSION_DENIED');await db.doc('users/'+superUid).update({role:'super_admin'});
 assert.equal(pass(await call(roleRequest,admin)).replayed,true);
 const race1=request('online',21,25),race2=request('online',21,26);
 const rr=await Promise.all([call(race1,admin),call(race2,admin)]);assert.equal(rr.filter(r=>r.ok).length,1);assert.equal(rr.filter(r=>r.body.error?.status==='FAILED_PRECONDITION').length,1);
 assert.deepEqual(await evidence(),fixture);
 // Use the actual registered production checkout, not a simulated counter increment.
 await db.doc('products/transport-widget').set({name:'Synthetic widget',sku:'POS-TEST',retailPrice:118,gstRate:18,purchaseCost:30,status:'active'});
 for(const path of ['inventoryBatches','posStockBatches'])await db.doc(path+'/transport-fixture').set({productId:'transport-widget',remainingQty:5,status:'active'});
 const order={requestId:randomUUID(),channel:'store',eventId:null,offline:false,saleDate:new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}),paymentMode:'Cash',paymentConfirmed:true,lines:[{productId:'transport-widget',quantity:1,saleUnit:'pack',expectedPaise:11800}]};
 const adjustment=request('store',19,30),[a,b]=await Promise.all([call(adjustment,admin),call(order,cashier,true)]);
 const checkout=pass(b),expected=a.ok?30:20;
 if(a.ok){assert.equal(pass(a).nextNumber,30);assert.equal(pass(await call(adjustment,admin)).replayed,true);}else deny(a,'FAILED_PRECONDITION');
 assert.equal(checkout.invoiceNo,sale('store',expected).invoiceNo);
 assert.equal((await counter('store').get()).get('lastNumber'),expected);
 assert.equal((await counter('store').get()).get('lastSaleId'),checkout.saleId);
 assert.equal((await db.doc('inventoryBatches/transport-fixture').get()).get('remainingQty'),4);
 assert.equal((await db.doc('posStockBatches/transport-fixture').get()).get('remainingQty'),4);
 assert.equal((await db.collection('sales').get()).size,5);
 const after=await evidence();deny(await call({...adjustment,requestId:randomUUID()},admin),'FAILED_PRECONDITION');assert.deepEqual(await evidence(),after);
 assert.deepEqual(pass(await call(order,cashier,true)),checkout);
 assert.equal((await db.collection('sales').get()).size,5);
 console.log('PASS sequence advance: all four channels, exact receipt/case replay, zero/no-op, malformed/missing/role/prefix/FY/pointer/collision denial, same-counter manual race and actual Store checkout race, unchanged unrelated evidence');
}finally{await db.terminate();}
