import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^(127\.0\.0\.1|localhost):\d+$/);
const {activateExhibitionEvent}=await import('../lib/exhibition/activateExhibitionEvent.js');
initializeApp({projectId:'demo-exhibition-activate-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['manager','manager','active'],['owner','owner','active'],['admin','super_admin','active'],['cashier','cashier','active'],['inactive','manager','inactive']])await db.doc('users/'+uid).set({role,status});
const ref=id=>db.doc('exhibitionEvents/'+id);
const config={eventName:'Synthetic exhibition',venue:'Synthetic hall',city:'Synthetic city',startDate:'2099-01-01',endDate:'2099-01-03',status:'closed',dailySalesTarget:4500,updatedAt:Timestamp.fromMillis(1000),unowned:'preserve'};
const make=async(id,extra={})=>{await ref(id).set({...config,...extra});const s=(await ref(id).get()).data();return {eventId:id,requestId:randomUUID(),expected:{eventName:s.eventName,startDate:s.startDate,endDate:s.endDate,status:s.status,version:{seconds:s.updatedAt.seconds,nanoseconds:s.updatedAt.nanoseconds}}};};
const run=(data,uid='manager')=>activateExhibitionEvent.run({data,auth:uid?{uid}:undefined});
test('active management only, explicit schema and event selection',async()=>{
 const d=await make('denied');
 await assert.rejects(run(d,''),{code:'unauthenticated'});
 for(const u of ['cashier','inactive'])await assert.rejects(run(d,u),{code:'permission-denied'});
 await assert.rejects(run({...d,stock:99}),{code:'invalid-argument'});
 await assert.rejects(run({...d,eventId:'__legacy_pos_exhibition__'}),{code:'invalid-argument'});
 assert.equal((await ref('denied').get()).data().status,'closed');
});
test('enable upcoming event, receipt exact replay, preserve business configuration and stock',async()=>{
 const d=await make('ok');const settings=db.doc('businessSettings/invoice'),stock=db.doc('products/p');
 await settings.set({activeExhibition:{enabled:true,name:'Different'}});
 await stock.set({stockQuantity:12});
 const result=await Promise.all([run(d),run(d)]);
 assert.equal(result.filter(x=>!x.replayed).length,1);
 const s=(await ref('ok').get()).data();assert.equal(s.status,'active');assert.equal(s.dailySalesTarget,4500);assert.equal(s.unowned,'preserve');
 await ref('ok').update({dailySalesTarget:5000});const before=(await ref('ok').get()).data();await run(d);
 assert.deepEqual((await ref('ok').get()).data(),before);
 await assert.rejects(run({...d,requestId:randomUUID()}),{code:'failed-precondition'});
 await assert.rejects(run({...d,eventId:'denied'}),{code:'already-exists'});
 assert.equal((await stock.get()).data().stockQuantity,12);assert.equal((await settings.get()).data().activeExhibition.name,'Different');
 for(const u of ['owner','admin'])await run(await make(u),u);
});
test('past, formally closed/reconciled and stale event fail closed',async()=>{
 for(const [id,extra] of [['past',{startDate:'2000-01-01',endDate:'2000-01-03'}],['reconciled',{stockReconciliation:{status:'completed'}}],['closed',{closedAt:Timestamp.now()}],['partial',{city:''}]]){
  const d=await make(id,extra);await assert.rejects(run(d),{code:'failed-precondition'});assert.equal((await ref(id).get()).data().status,'closed');
 }
 const stale=await make('stale');await ref('stale').update({updatedAt:Timestamp.fromMillis(3000)});await assert.rejects(run(stale),{code:'failed-precondition'});
});
