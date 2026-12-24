import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^(127\.0\.0\.1|localhost):\d+$/);
const {manageStaffProfileTransaction}=await import('../lib/administration/manageStaffProfiles.js');
initializeApp({projectId:'demo-staff-admin-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
const staff=(uid,role='cashier',status='active')=>({uid,displayName:'Synthetic '+uid,email:uid+'@example.test',phone:'',department:'Operations',role,status});
for(const [uid,role,status] of [['admin','super_admin','active'],['root2','super_admin','active'],['manager','manager','active'],['inactive','super_admin','inactive'],['staff','cashier','active']])await db.doc('users/'+uid).set(staff(uid,role,status));
const identities=new Map(['admin','root2','manager','inactive','staff','newstaff','disabled','race'].map(uid=>[uid,{uid,email:uid+'@example.test',disabled:uid==='disabled'}]));
const lookup=async uid=>{if(!identities.has(uid))throw Error('missing account');return identities.get(uid);};
const info=uid=>{const {uid:_,...d}=staff(uid);return d;};
const current=async uid=>{const d=(await db.doc('users/'+uid).get()).data();const {displayName,email,phone,department,role,status}=d;return {displayName,email,phone,department,role,status,lastAdminAuditId:d.lastAdminAuditId??''};};
const link=uid=>({operation:'link',targetUid:uid,details:info(uid),expected:null,requestId:randomUUID()});
const edit=async(uid,patch={})=>{const snapshot=await current(uid);const {lastAdminAuditId:_,...d}=snapshot;return {operation:'edit',targetUid:uid,details:{...d,...patch},expected:snapshot,requestId:randomUUID()};};
const run=(d,uid='admin',resolve=lookup)=>manageStaffProfileTransaction(db,resolve,uid,d);

test('only active super admin, root and self protected; reject arbitrary fields and elevation',async()=>{
 const d=link("newstaff");
 await assert.rejects(manageStaffProfileTransaction(db,lookup,undefined,d),{code:'unauthenticated'});
 for(const uid of ['manager','inactive','missing'])await assert.rejects(run(d,uid),{code:'permission-denied'});
 await assert.rejects(run({...d,details:{...d.details,role:'super_admin'}}),{code:'invalid-argument'});
 await assert.rejects(run({...d,details:{...d.details,createdBy:'attacker'}}),{code:'invalid-argument'});
 await assert.rejects(run({...d,targetUid:'admin',details:{...d.details,email:'admin@example.test'}}),{code:'permission-denied'});
 await assert.rejects(run({...d,targetUid:'root2',details:{...d.details,email:'root2@example.test'}}),{code:'permission-denied'});
});
test('Auth target must exist and match email; disabled active denied',async()=>{
 await assert.rejects(run(link('missing')), {code:'failed-precondition'});
 await assert.rejects(run(link('disabled')), {code:'failed-precondition'});
 const d=link('newstaff');await assert.rejects(run({...d,details:{...d.details,email:'wrong@example.test'}}),{code:'failed-precondition'});
 assert.equal((await db.doc('users/newstaff').get()).exists,false);
});
test('link one existing Auth UID with atomic audit, exact replay and mismatched retry denial',async()=>{
 const d=link('newstaff');const result=await Promise.all([run(d),run(d)]);assert.equal(result.filter(v=>!v.replayed).length,1);
 const p=(await db.doc('users/newstaff').get()).data();assert.equal(p.role,'cashier');assert.equal(p.createdBy,'admin');
 const a=(await db.doc('auditLogs/'+p.lastAdminAuditId).get()).data();assert.equal(a.action,'profile_created');assert.equal(a.entityId,'newstaff');assert.equal(a.actorUid,'admin');
 await assert.rejects(run({...d,details:{...d.details,role:'owner'}}),{code:'already-exists'});
 await assert.rejects(run(link('newstaff')),{code:'already-exists'});
});
test('edit uses exact review, immutable audit, protects stale concurrent change and never touches Auth claims',async()=>{
 const d=await edit('staff',{role:'marketing'}),other=await edit('staff',{status:'inactive'});
 const result=await run(d);assert.equal(result.replayed,false);const old=(await db.doc('users/staff').get()).data();assert.equal(old.role,'marketing');assert.equal(old.status,'active');
 const audit=(await db.doc('auditLogs/'+old.lastAdminAuditId).get()).data();assert.equal(audit.action,'role_changed');
 await assert.rejects(run(other),{code:'failed-precondition'});
 const noop=await edit('staff');assert.equal((await run(noop)).unchanged,true);assert.deepEqual((await db.doc('users/staff').get()).data(),old);
 const later=await edit('staff',{status:'inactive'});await run(later);
 const latest=(await db.doc('users/staff').get()).data();assert.equal(latest.status,'inactive');assert.equal(latest.role,'marketing');
 assert.equal((await run(d)).replayed,true);assert.deepEqual((await db.doc('users/staff').get()).data(),latest);
 assert.deepEqual((await db.doc('auditLogs/'+old.lastAdminAuditId).get()).data(),audit);
});
test('two independent link requests cannot overwrite and callable fails if actor revoked',async()=>{
 const rs=await Promise.allSettled([run(link('race')),run(link('race'))]);assert.equal(rs.filter(x=>x.status==='fulfilled').length,1);
 await db.doc('users/admin').update({status:'inactive'});
 await assert.rejects(run(await edit('staff',{displayName:'Revoked actor attempt'})),{code:'permission-denied'});
});
