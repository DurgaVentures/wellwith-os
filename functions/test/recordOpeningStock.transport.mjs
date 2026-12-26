import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-opening-stock-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'opening-stock-transport'),auth=getAuth(app),db=getFirestore(app);
const uid='owner-'+randomUUID(),ref=db.doc('businessSettings/warehouseLocations');
const payload={requestId:randomUUID(),warehouse:'all',existing:[],newBatches:[],note:'Synthetic empty warehouse count',action:'preview',reviewDigest:null};
async function call(data,token){
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const response=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/recordOpeningStock',{method:'POST',headers,body:JSON.stringify({data})});
 return {ok:response.ok,body:await response.json()};
}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{
 deny(await call(payload),'UNAUTHENTICATED');deny(await call({action:'prepareApprovedReview'}),'UNAUTHENTICATED');
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 const custom=await auth.createCustomToken(uid);
 const response=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await response.json();assert.ok(response.ok&&idToken);
 await db.doc('users/'+uid).set({role:'cashier',status:'active'});
 deny(await call(payload,idToken),'PERMISSION_DENIED');deny(await call({action:'prepareApprovedReview'},idToken),'PERMISSION_DENIED');
 await db.doc('users/'+uid).update({role:'owner'});
 await ref.set({locations:Object.fromEntries(['store','online','exhibition'].map(id=>[id,{id,type:id,status:'active'}]))});
 const pre=await call(payload,idToken);assert.ok(pre.ok,JSON.stringify(pre.body));assert.equal(pre.body.result.ready,false);
 const setup={action:'prepareApprovedReview'};deny(await call({...setup,policy:'arbitrary'},idToken),'INVALID_ARGUMENT');
 assert.equal((await ref.get()).get('channelIsolationReview'),undefined);
 if(pre.body.result.setupAvailable){
  const a=await call(setup,idToken);assert.ok(a.ok,JSON.stringify(a.body));assert.equal(a.body.result.prepared,true);assert.equal(a.body.result.replayed,false);
  const again=await call(setup,idToken);assert.ok(again.ok,JSON.stringify(again.body));assert.equal(again.body.result.replayed,true);
  const data=(await ref.get()).data();assert.equal(data.channelIsolation,undefined);assert.equal(data.channelIsolationReview.reviewedBy,uid);assert.equal(data.channelIsolationReview.b2bWarehouse,'store');assert.equal(data.channelIsolationReview.quantityOfferWarehouse,'online');
  const ready=await call(payload,idToken);assert.ok(ready.ok);assert.equal(ready.body.result.ready,true);
  for(const col of ['openingStockBalances','openingStockRequests','inventoryBatches','posStockBatches','inventoryMovements','sales','purchaseInvoices','supplierPayments','journalEntries'])assert.equal((await db.collection(col).get()).size,0);
  await ref.update({'channelIsolationReview.releaseEvidence.rulesBytes':1});deny(await call(setup,idToken),'FAILED_PRECONDITION');await ref.set({locations:data.locations});
 }else deny(await call(setup,idToken),'FAILED_PRECONDITION');
 deny(await call({...payload,action:'post',reviewDigest:'0'.repeat(64)},idToken),'FAILED_PRECONDITION');
 await ref.update({channelIsolationReview:{version:1,status:'approved',routingReleaseCommit:'a'.repeat(40),returnProtectionReleaseCommit:'b'.repeat(40),rulesReleaseId:'synthetic',reviewedBy:uid,reviewedAt:Timestamp.now(),b2bWarehouse:'disabled',quantityOfferWarehouse:'disabled'}});
 await db.doc('sales/historic').set({invoiceNo:'SYNTHETIC-EX',channel:'exhibition',status:'completed',stockOverride:{type:'exhibition_overstock'},stockFulfilmentStatus:'shortage_pending',stockShortageLines:[{productId:'p',quantity:2}],items:[{productId:'p',productName:'Fixture',stockQuantity:2,stockFulfilment:{status:'shortage_pending',allocatedFromStock:0,pendingQuantity:2}}],total:100});
 deny(await call({action:'listShortages'}),'UNAUTHENTICATED');const list=await call({action:'listShortages'},idToken);assert.ok(list.ok);assert.equal(list.body.result.shortages[0].items[0].pendingQuantity,2);deny(await call(payload,idToken),'FAILED_PRECONDITION');
 const checked={...payload,acknowledgements:[{saleId:'historic',digest:list.body.result.shortages[0].digest,disposition:'delivered_before_opening',reason:'Customer received goods before opening stock'}]};
 const ready=await call(checked,idToken);assert.ok(ready.ok,JSON.stringify(ready.body));assert.equal(ready.body.result.ready,true);assert.equal(ready.body.result.recorded,false);
 deny(await call({...checked,action:'post',reviewDigest:ready.body.result.reviewDigest,acknowledgements:[{...checked.acknowledgements[0],reason:'Another valid delivery reason'}]},idToken),'FAILED_PRECONDITION');
 deny(await call({...checked,action:'post',reviewDigest:ready.body.result.reviewDigest,requestId:randomUUID()},idToken),'FAILED_PRECONDITION');
 assert.equal((await ref.get()).get('channelIsolation'),undefined);assert.equal((await db.collection('openingStockBalances').get()).size,0);
 const posted=await call({...checked,action:'post',reviewDigest:ready.body.result.reviewDigest},idToken);assert.ok(posted.ok,JSON.stringify(posted.body));assert.equal(posted.body.result.recorded,true);assert.equal((await ref.get()).get('channelIsolation.status'),'active');assert.equal((await ref.get()).get('channelIsolation.b2bWarehouse'),undefined);
 const replay=await call({...checked,action:'post',reviewDigest:ready.body.result.reviewDigest},idToken);assert.ok(replay.ok);assert.equal(replay.body.result.replayed,true);
 assert.equal((await db.collection('inventoryMovements').get()).size,0);assert.equal((await db.collection('openingStockBalances').get()).size,1);assert.equal((await db.doc('sales/historic').get()).data().stockFulfilmentStatus,'historical_fulfilled_at_opening');assert.equal((await db.doc('sales/historic').get()).data().total,100);assert.equal((await db.collection('openingStockHistoricalShortageReconciliations').get()).size,1);
 console.log('PASS registered opening stock: role denial, missing release review, read-only preview, combined confirmation, atomic gate, exact replay');
}finally{await db.terminate();}
