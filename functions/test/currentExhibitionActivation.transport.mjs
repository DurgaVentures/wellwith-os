import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-current-exhibition';
const local=process.env.CURRENT_ENABLE_LOCAL_HANDLER==='1';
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
  const {activateCurrentExhibition}=await import('../lib/exhibition/enableUpcomingExhibition.js');
  try{return {ok:true,body:{result:await activateCurrentExhibition.run({data,auth:token?{uid:token}:undefined})}};}
  catch(e){return {ok:false,body:{error:{status:String(e.code??'internal').replaceAll('-','_').toUpperCase(),message:e.message}}};}
 }
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/activateCurrentExhibition',{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};
}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code,JSON.stringify(r.body));}

try{
 const manager=await token('manager','manager'),owner=await token('owner','owner'),admin=await token('admin','super_admin'),inactive=await token('inactive','super_admin','inactive');
 const denied=[];for(const role of ['cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller'])denied.push(await token(role,role));
 const fmt=(date)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
 const today=fmt(new Date()),yesterday=fmt(new Date(Date.now()-86400000)),tomorrow=fmt(new Date(Date.now()+86400000));
 const event={eventName:'Synthetic current',venue:'Synthetic location',city:'Synthetic city',state:'Karnataka',pincode:'123456',startDate:today,endDate:today,status:'planned',dailySalesTarget:1000,warehouseId:'fixture-ex',createdAt:Timestamp.fromMillis(1000),updatedAt:new Timestamp(2,123000),createdBy:'manager',updatedBy:'manager'};
 const ref=db.doc('exhibitionEvents/current'),other=db.doc('exhibitionEvents/unrelated');
 await ref.set(event);await other.set(event);
 const d={eventId:'current',expectedStatus:'planned',expectedVersion:'2:123000',requestId:randomUUID()};
 deny(await call(d),'UNAUTHENTICATED');for(const t of [...denied,inactive])deny(await call(d,t),'PERMISSION_DENIED');
 for(const patch of [{extra:'x'},{expectedStatus:'active'},{expectedStatus:'closed'},{expectedStatus:'completed'},{expectedVersion:'created:2:123000'}])deny(await call({...d,...patch},manager),'INVALID_ARGUMENT');
 deny(await call({...d,expectedVersion:'2:123001'},manager),'FAILED_PRECONDITION');
 for(const patch of [{status:'draft'},{startDate:tomorrow,endDate:tomorrow},{startDate:yesterday,endDate:yesterday},{endDate:yesterday},{startDate:'2027-02-30'},{updatedAt:null},{updatedAt:'legacy'},{stockReconciliation:null},{stockReconciliation:{status:'completed'}},{closedAt:Timestamp.fromMillis(1000)},{closedBy:'manager'},{isPosConfig:true},{dailySalesTarget:null},{dailySalesTarget:-1},{dailySalesTarget:100000001},{eventName:''},{eventName:' '.repeat(3)},{eventName:'a'.repeat(201)},{venue:4},{venue:'a'.repeat(301)},{city:null},{city:'a'.repeat(151)}]){
  await ref.set({...event,...patch});deny(await call(d,manager),'FAILED_PRECONDITION');
 }
 for(const key of ['eventName','venue','city']){const incomplete={...event};delete incomplete[key];await ref.set(incomplete);deny(await call(d,manager),'FAILED_PRECONDITION');}
 const {updatedAt:ignored,...unversioned}=event;await ref.set(unversioned);deny(await call(d,manager),'FAILED_PRECONDITION');
 await ref.set(event);assert.equal((await db.collection('exhibitionEnableRequests').get()).size,0);
 const results=await Promise.all([call(d,owner),call(d,owner)]);assert.ok(results.every(x=>x.ok),JSON.stringify(results.map(x=>x.body)));assert.equal(results.filter(x=>x.body.result.replayed).length,1);
 const changed=(await ref.get()).data();assert.deepEqual(changed,{...event,status:'active',updatedBy:'owner',updatedAt:changed.updatedAt});
 assert.deepEqual((await other.get()).data(),event);
 deny(await call({...d,eventId:'unrelated'},owner),'ALREADY_EXISTS');
 deny(await call({...d,requestId:randomUUID()},owner),'FAILED_PRECONDITION');
 await db.doc('users/owner').update({status:'inactive'});deny(await call(d,owner),'PERMISSION_DENIED');await db.doc('users/owner').update({status:'active'});
 await ref.update({status:'closed',stockReconciliation:{status:'completed'}});assert.equal((await call(d,owner)).body.result.replayed,true);assert.equal((await ref.get()).data().status,'closed');
 for(const [status,actor,startDate,endDate] of [['draft',manager,yesterday,today],['upcoming',admin,today,tomorrow]]){
  const r=db.doc('exhibitionEvents/'+status);const original={...event,status,startDate,endDate};await r.set(original);const result=await call({...d,eventId:status,expectedStatus:status,requestId:randomUUID()},actor);assert.ok(result.ok,JSON.stringify(result.body));const actual=(await r.get()).data();assert.deepEqual(actual,{...original,status:'active',updatedBy:status==='draft'?'manager':'admin',updatedAt:actual.updatedAt});
 }
 assert.equal((await db.collection('exhibitionEnableRequests').get()).size,3);
 for(const c of ['sales','inventoryMovements','inventoryBatches','posStockBatches','expenses','cashierShifts','businessSettings'])assert.equal((await db.collection(c).get()).size,0);
 console.log((local?'PASS local handler':'PASS registered HTTP')+' current exhibition activation: allowed states, all ten roles, date boundaries, exact replay, closing protection, unchanged fields, no operational data writes');
}finally{await db.terminate();}
