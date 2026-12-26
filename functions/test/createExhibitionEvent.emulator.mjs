import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {createExhibitionEvent}=await import('../lib/exhibition/createExhibitionEvent.js');
initializeApp({projectId:'demo-exhibition-create-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['manager','manager','active'],['owner','owner','active'],['cashier','cashier','active'],['inactive','manager','inactive']])await db.doc('users/'+uid).set({role,status});
const event={eventName:'Synthetic exhibition',venue:'Synthetic venue',city:'Demo',state:'Karnataka',pincode:'575002',startDate:'2026-12-24',endDate:'2026-12-26'};
const run=(data,uid='manager')=>createExhibitionEvent.run({data,auth:uid?{uid}:undefined});
const input=(extra={})=>({action:'create',requestId:randomUUID(),event,...extra});
test('role and input denial, no event writes',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const uid of ['cashier','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 for(const e of [{...event,venue:''},{...event,startDate:'2026-02-30'},{...event,endDate:'2026-12-23'},{...event,pincode:'abc'}])await assert.rejects(run(input({event:e})),{code:'invalid-argument'});
 assert.equal((await db.collection('exhibitionEvents').get()).size,0);
});
test('concurrent create replay creates one event, server audit only',async()=>{
 const d=input(),rs=await Promise.all([run(d),run(d)]);
 assert.equal(rs[0].id,rs[1].id);assert.equal(rs.filter(r=>!r.replayed).length,1);
 const data=(await db.doc('exhibitionEvents/'+rs[0].id).get()).data();
 assert.equal(data.createdBy,'manager');assert.equal(data.status,'active');assert.equal(data.eventName,event.eventName);
 assert.equal(data.stockReconciliation,undefined);assert.equal(data.dailySalesTarget,undefined);
 await assert.rejects(run({...d,event:{...event,eventName:'Changed'}}),{code:'already-exists'});
});
test('POS import canonical duplicate and stale rejection, no POS writes',async()=>{
 const active={enabled:true,name:event.eventName,...Object.fromEntries(Object.entries(event).filter(([k])=>k!=='eventName'))};
 const pos=db.doc('businessSettings/invoice');await pos.set({activeExhibition:active});
 const d=input({action:'import'}),result=await run(d,'owner');assert.equal(result.created,false);
 await assert.rejects(run({...d,event:{...event,eventName:'Changed'}},'owner'),{code:'failed-precondition'});
 assert.deepEqual((await pos.get()).data().activeExhibition,active);
 assert.equal((await db.collection('exhibitionEvents').get()).size,1);
 assert.equal((await db.collection('sales').get()).size,0);
});
test('new POS import creates one metadata record and replays',async()=>{
 const second={...event,eventName:'New POS event',startDate:'2026-12-27',endDate:'2026-12-28'};
 const active={enabled:true,name:second.eventName,...Object.fromEntries(Object.entries(second).filter(([k])=>k!=='eventName'))};await db.doc('businessSettings/invoice').set({activeExhibition:active});
 const d=input({action:'import',event:second});
 const result=await run(d); assert.equal(result.created,true);assert.equal((await run(d)).id,result.id);
 assert.equal((await db.doc('exhibitionEvents/'+result.id).get()).data().migratedFrom,'businessSettings/invoice.activeExhibition');
});
test('legacy POS configuration without state uses the same Karnataka default as the existing UI',async()=>{
 const third={...event,eventName:'State default',startDate:'2026-12-29',endDate:'2026-12-30'};
 const {state,eventName,...rest}=third;
 await db.doc('businessSettings/invoice').set({activeExhibition:{enabled:true,name:eventName,...rest}});
 const d=input({action:'import',event:third});const r=await run(d);
 assert.equal((await db.doc('exhibitionEvents/'+r.id).get()).data().state,'Karnataka');
});
test('different staff and request IDs cannot create the same normalized event, including closed records',async()=>{
 const second={...event,eventName:'Shared concurrent event',startDate:'2027-01-03',endDate:'2027-01-05'};
 const [a,b]=await Promise.all([run(input({event:second}),'owner'),run(input({event:{...second,eventName:' SHARED CONCURRENT EVENT '}}),'manager')]);
 assert.equal(a.id,b.id);assert.equal([a,b].filter(x=>x.created).length,1);
 await db.doc('exhibitionEvents/'+a.id).update({status:'closed'});
 const closed=await run(input({event:second}),'owner');assert.equal(closed.id,a.id);assert.equal(closed.created,false);
 assert.equal((await db.doc('exhibitionEvents/'+a.id).get()).data().status,'closed');
 const different=await run(input({event:{...second,endDate:'2027-01-06'}}));assert.equal(different.created,true);assert.notEqual(different.id,a.id);
});
test('ordinary create cannot bypass import of exact unmatched legacy configuration; old unindexed duplicate is preserved',async()=>{
 const unindexed={...event,eventName:'Existing old event',startDate:'2027-01-08',endDate:'2027-01-09',status:'closed'};
 await db.doc('exhibitionEvents/preexisting').set(unindexed);
 const {status,...fields}=unindexed;
 const old=await run(input({event:fields}));assert.equal(old.id,'preexisting');assert.equal(old.created,false);
 assert.deepEqual((await db.doc('exhibitionEvents/preexisting').get()).data(),unindexed);
 const legacy={...event,eventName:'Unmatched legacy',startDate:'2027-01-10',endDate:'2027-01-11'};
 const {eventName,...rest}=legacy;
 const active={enabled:true,name:eventName,...rest};
 await db.doc('businessSettings/invoice').set({activeExhibition:active});
 await assert.rejects(run(input({event:legacy})),{code:'failed-precondition'});
 const imported=await run(input({action:'import',event:legacy}));assert.equal(imported.created,true);
 assert.equal((await run(input({event:legacy}))).id,imported.id);
 assert.deepEqual((await db.doc('businessSettings/invoice').get()).data().activeExhibition,active);
});
test('deployment includes createExhibitionEvent',async()=>{
 const {readFile}=await import('node:fs/promises');
 const deploy=await readFile(new URL('../../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 assert.match(deploy,/functions:createExhibitionEvent(?:,|\s)/);
});
