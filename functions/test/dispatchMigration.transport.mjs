import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-dispatch-migration';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const localHandler=process.env.DISPATCH_MIGRATION_LOCAL_HANDLER==='1';
if(!localHandler)assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const app=localHandler?initializeApp({projectId}):initializeApp({projectId},'dispatch-migration-transport');
const db=getFirestore(app),auth=getAuth(app);
async function token(role,uid,status='active'){
 await db.doc('users/'+uid).set({role,status,displayName:'Synthetic '+uid});
 if(localHandler)return uid;
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 const custom=await auth.createCustomToken(uid);
 const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;
}
async function call(data,token){
 if(localHandler){
  const {saveDispatchRecord}=await import('../lib/fulfilment/saveDispatchRecord.js');
  try{return {ok:true,body:{result:await saveDispatchRecord.run({data,auth:token?{uid:token}:undefined})}};}
  catch(e){return {ok:false,body:{error:{status:String(e.code??'internal').replaceAll('-','_').toUpperCase(),message:e.message}}};}
 }
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/saveDispatchRecord',{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};
}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code,JSON.stringify(r.body));}
const details={recipientName:'Synthetic recipient',recipientMobile:'0000000000',addressLine:'Synthetic address',city:'Synthetic city',state:'Karnataka',pincode:'123456',postOffice:'Synthetic PO',courier:'India Post',trackingNumber:'SYNTHETIC',status:'pending',codAmount:0,shippingCharge:30,notes:'Synthetic note',rtoReason:'',rtoStatus:'not_started',rtoTrackingNumber:'',rtoReceivedCondition:'',rtoStockDisposition:'',rtoRemarks:''};
const sale={invoiceNo:'ONL-SYNTHETIC',channel:'online',status:'completed',items:[{productName:'Synthetic item'}],total:200,customerMobile:'0000000000'};
const saleId='synthetic-sale',r=db.doc('dispatchOrders/'+saleId),s=db.doc('sales/'+saleId),wallet=db.doc('staffWalletTransactions/dispatch_'+saleId);
const version=async()=>{const stamp=(await r.get()).data().updatedAt;return stamp.seconds+':'+stamp.nanoseconds};
function req(expectedVersion=null,patch={},id=saleId){return {saleId:id,requestId:randomUUID(),expectedVersion,details:{...details,...patch}};}
async function good(data,t){const ret=await call(data,t);assert.equal(ret.ok,true,JSON.stringify(ret));return ret.body.result;}
try{
 const dispatch=await token('dispatch','synthetic-dispatch'),manager=await token('manager','synthetic-manager'),owner=await token('owner','synthetic-owner'),tele=await token('telecaller','synthetic-tele'),inactive=await token('dispatch','synthetic-inactive','inactive');
 await s.set(sale);await db.doc('sales/other-channel').set({...sale,channel:'store'});await db.doc('businessSettings/crmAssignment').set({enabled:true,defaultAssigneeUid:'synthetic-tele',defaultAssigneeName:'Synthetic telecaller'});
 const initial=req();
 deny(await call(initial),'UNAUTHENTICATED');for(const t of [tele,inactive])deny(await call(initial,t),'PERMISSION_DENIED');
 deny(await call(req(null,{},'other-channel'),dispatch),'FAILED_PRECONDITION');
 for(const patch of [{invoiceNo:'forged'},{pincode:'123'},{shippingCharge:-1},{codAmount:Infinity},{status:'invalid'},{courier:''},{rtoStatus:'received'},{status:'returned'}])deny(await call(req(null,patch),dispatch),'INVALID_ARGUMENT');
 const first=await Promise.all([good(initial,dispatch),good(initial,dispatch)]);assert.equal(first.filter(x=>x.replayed).length,1);
 assert.equal((await r.collection('statusHistory').get()).size,1);assert.equal((await r.get()).data().invoiceNo,sale.invoiceNo);assert.equal((await wallet.get()).exists,false);
 deny(await call({...initial,details:{...details,notes:'changed'}},dispatch),'ALREADY_EXISTS');
 deny(await call(req(null),dispatch),'FAILED_PRECONDITION');
 const pendingVersion=await version();
 const next=req(pendingVersion,{status:'dispatched'}),race=await Promise.all([call(next,dispatch),call(req(pendingVersion,{status:'dispatched'}),manager)]);
 assert.equal(race.filter(x=>x.ok).length,1);deny(race.find(x=>!x.ok),'FAILED_PRECONDITION');
 const w=(await wallet.get()).data();assert.equal(w.amount,35);assert.equal(w.type,'credit');assert.equal(w.sourceId,saleId);assert.equal((await r.collection('statusHistory').get()).size,2);
 const event=(await r.collection('statusHistory').doc(w.historyEventId).get()).data();assert.equal(event.status,'dispatched');assert.equal(event.actorUid,w.staffUid);
 const same=await good(req(await version(),{status:'dispatched',notes:'corrected'}),owner);assert.equal(same.incentiveCredited,false);assert.equal(same.historyId,null);assert.deepEqual((await wallet.get()).data(),w);
 await good(req(await version(),{status:'delivered'}),manager);
 const followup=(await s.get()).data().crmFollowUp;assert.equal(followup.assignedToUid,'synthetic-tele');assert.equal(followup.productSummary,'Synthetic item');assert.equal(followup.status,'pending');assert.equal(followup.saleTotal,200);
 await good(req(await version(),{status:'delivered',notes:'second edit'}),owner);assert.deepEqual((await s.get()).data().crmFollowUp,followup);
 await good(req(await version(),{status:'returned',rtoReason:'customer_refused',rtoStatus:'received',rtoReceivedCondition:'sealed_intact',rtoStockDisposition:'restock_after_check'}),dispatch);
 assert.equal((await r.get()).data().rtoStatus,'received');assert.ok((await r.get()).data().rtoUpdatedAt);assert.deepEqual((await wallet.get()).data(),w);
 await good(req(await version(),{status:'dispatched',rtoReason:'customer_refused',rtoStatus:'received',rtoReceivedCondition:'sealed_intact',rtoStockDisposition:'restock_after_check'}),dispatch);
 assert.deepEqual((await wallet.get()).data(),w);assert.deepEqual((await s.get()).data().crmFollowUp,followup);assert.equal((await db.collection('staffWalletTransactions').get()).size,1);
 assert.equal((await db.collection('stockMovements').get()).size,0);assert.equal((await db.collection('salesReturns').get()).size,0);
 console.log('Dispatch migration: role, canonical sale, validation, version conflict, one incentive, receipt replay, first delivery follow-up and RTO metadata passed');
}finally{await db.terminate();}
