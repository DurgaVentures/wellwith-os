import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-upcoming-exhibition';
const local=process.env.UPCOMING_ENABLE_LOCAL_HANDLER==='1';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
if(!local)assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const app=local?initializeApp({projectId}):initializeApp({projectId},'upcoming-exhibition'),db=getFirestore(app),auth=getAuth(app);
async function token(uid,role,status='active'){
 await db.doc('users/'+uid).set({role,status,displayName:'Synthetic '+uid});
 if(local)return uid;
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 const custom=await auth.createCustomToken(uid);
 const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;
}
async function call(data,token){
 if(local){
  const {enableUpcomingExhibition}=await import('../lib/exhibition/enableUpcomingExhibition.js');
  try{return {ok:true,body:{result:await enableUpcomingExhibition.run({data,auth:token?{uid:token}:undefined})}};}
  catch(e){return {ok:false,body:{error:{status:String(e.code??'internal').replaceAll('-','_').toUpperCase(),message:e.message}}};}
 }
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/enableUpcomingExhibition',{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};
}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code,JSON.stringify(r.body));}
try{
 const manager=await token('manager','manager'),owner=await token('owner','owner'),cashier=await token('cashier','cashier'),inactive=await token('inactive','super_admin','inactive'),marketing=await token('marketing','marketing');
 const event={eventName:'Synthetic upcoming',venue:'Synthetic location',city:'Synthetic city',state:'Karnataka',pincode:'123456',startDate:'2099-01-01',endDate:'2099-01-02',status:'closed',dailySalesTarget:1000,createdAt:Timestamp.fromMillis(1000),updatedAt:new Timestamp(2,123000),createdBy:'manager',updatedBy:'manager'};
 const ref=db.doc('exhibitionEvents/upcoming'),other=db.doc('exhibitionEvents/unrelated');
 await ref.set(event);await other.set(event);
 const d={eventId:'upcoming',expectedStatus:'closed',expectedVersion:'2:123000',requestId:randomUUID()};
 deny(await call(d),'UNAUTHENTICATED');for(const t of [cashier,inactive,marketing])deny(await call(d,t),'PERMISSION_DENIED');
 deny(await call({...d,extra:'x'},manager),'INVALID_ARGUMENT');deny(await call({...d,expectedStatus:'active'},manager),'INVALID_ARGUMENT');
 deny(await call({...d,expectedVersion:'2:123001'},manager),'FAILED_PRECONDITION');
 for(const patch of [{status:'draft'},{startDate:'2000-01-01',endDate:'2000-01-02'},{endDate:'2098-12-31'},{stockReconciliation:{status:'completed'}},{closedAt:Timestamp.fromMillis(1000)},{closedBy:'manager'},{isPosConfig:true},{dailySalesTarget:null},{dailySalesTarget:-1}]){
  await ref.set({...event,...patch});deny(await call(d,manager),'FAILED_PRECONDITION');
 }
 await ref.set(event);
 assert.equal((await db.collection('exhibitionEnableRequests').get()).size,0);
 const results=await Promise.all([call(d,owner),call(d,owner)]);assert.ok(results.every(x=>x.ok),JSON.stringify(results.map(x=>x.body)));assert.equal(results.filter(x=>x.body.result.replayed).length,1);
 const changed=(await ref.get()).data();
 assert.deepEqual(changed,{...event,status:'active',updatedBy:'owner',updatedAt:changed.updatedAt});
 assert.deepEqual((await other.get()).data(),event);
 deny(await call({...d,eventId:'unrelated'},owner),'ALREADY_EXISTS');
 deny(await call({...d,requestId:randomUUID()},owner),'FAILED_PRECONDITION');
 await db.doc('users/owner').update({status:'inactive'});deny(await call(d,owner),'PERMISSION_DENIED');
 await db.doc('users/owner').update({status:'active'});
 await ref.update({status:'closed',stockReconciliation:{status:'completed'}});
 assert.equal((await call(d,owner)).body.result.replayed,true);assert.equal((await ref.get()).data().status,'closed');
 assert.equal((await db.collection('exhibitionEnableRequests').get()).size,1);
 const {updatedAt:ignored,...legacyBase}=event;const legacy={...legacyBase,status:'planned',createdAt:new Timestamp(1,5000)};
 const legacyRef=db.doc('exhibitionEvents/legacy-future');await legacyRef.set(legacy);
 const legacyRequest={eventId:legacyRef.id,expectedStatus:'planned',expectedVersion:'created:1:5000',requestId:randomUUID()};
 deny(await call(legacyRequest,cashier),'PERMISSION_DENIED');
 deny(await call({...legacyRequest,expectedVersion:'1:5000'},manager),'FAILED_PRECONDITION');
 for(const patch of [{updatedAt:null},{updatedAt:new Timestamp(2,1)},{closedAt:Timestamp.now()},{stockReconciliation:{status:'completed'}},{createdAt:new Timestamp(1,6000)}]){await legacyRef.set({...legacy,...patch});deny(await call(legacyRequest,manager),'FAILED_PRECONDITION');}
 await legacyRef.set({...legacy,status:'closed'});deny(await call({...legacyRequest,expectedStatus:'closed'},manager),'FAILED_PRECONDITION');
 await legacyRef.set(legacy);const enabled=await call(legacyRequest,manager);assert.ok(enabled.ok,JSON.stringify(enabled.body));assert.equal((await legacyRef.get()).data().status,'active');assert.equal((await call(legacyRequest,manager)).body.result.replayed,true);
 assert.equal((await db.collection('exhibitionEnableRequests').get()).size,2);
 assert.equal((await db.collection('sales').get()).size,0);assert.equal((await db.collection('inventoryMovements').get()).size,0);
 console.log((local?'PASS local handler':'PASS registered HTTP')+' upcoming enable: future only, exact replay, role and closing protection, no stock/sales mutation');
}finally{await db.terminate();}
