import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-staff-admin-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
initializeApp({projectId});const db=getFirestore(),auth=getAuth();after(()=>db.terminate());
const suffix=randomUUID().slice(0,8),root='root-'+suffix,target='worker-'+suffix;
const password='synthetic-test-only-12345',email=uid=>uid+'@example.test';
const details=(uid,role='cashier',status='active')=>({displayName:'Synthetic '+uid,email:email(uid),phone:'',department:'Test',role,status});
const endpoint='http://127.0.0.1:5001/'+projectId+'/asia-south1/manageStaffProfiles';
async function signIn(uid){
 const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:email(uid),password,returnSecureToken:true})});
 const d=await r.json();assert.equal(r.ok,true);assert.ok(d.idToken);return d.idToken;
}
async function call(data,idToken){
 const headers={'Content-Type':'application/json'};if(idToken)headers.Authorization='Bearer '+idToken;
 return fetch(endpoint,{method:'POST',headers,body:JSON.stringify({data})});
}
async function denied(response,status){const d=await response.json();assert.equal(response.ok,false);assert.equal(d.error?.status,status);}
async function saved(response){const d=await response.json();assert.equal(response.ok,true,JSON.stringify(d.error??{}));assert.equal(d.result?.saved,true);return d.result;}
async function claim(uid,expected){
 let actual;for(let i=0;i<100;i++){actual=(await auth.getUser(uid)).customClaims?.role;if(actual===expected)return;await new Promise(r=>setTimeout(r,250));}
 assert.equal(actual,expected,'Emulated claim trigger did not converge');
}
async function edit(patch){const p=(await db.doc('users/'+target).get()).data();const expected={displayName:p.displayName,email:p.email,phone:p.phone,department:p.department,role:p.role,status:p.status,lastAdminAuditId:p.lastAdminAuditId};const {lastAdminAuditId:_,...old}=expected;return {operation:'edit',targetUid:target,details:{...old,...patch},expected,requestId:randomUUID()};}
test('registered callable transport: active root only, exact replay, Auth UID linkage, role convergence and root protection',async()=>{
 const link={operation:'link',targetUid:target,details:details(target),expected:null,requestId:randomUUID()};
 await denied(await call(link),'UNAUTHENTICATED');
 await auth.createUser({uid:root,email:email(root),password});await auth.createUser({uid:target,email:email(target),password});
 const targetToken=await signIn(target);await denied(await call(link,targetToken),'PERMISSION_DENIED');
 await db.doc('users/'+root).set({uid:root,...details(root,'super_admin')});await claim(root,'super_admin');
 const rootToken=await signIn(root);const first=await saved(await call(link,rootToken));assert.equal(first.replayed,false);await claim(target,'cashier');
 const replay=await saved(await call(link,rootToken));assert.equal(replay.replayed,true);assert.equal(replay.auditId,first.auditId);
 await denied(await call({...link,targetUid:root,details:details(root)},rootToken),'PERMISSION_DENIED');
 await denied(await call({...link,details:{...link.details,role:'super_admin'}},rootToken),'INVALID_ARGUMENT');
 await denied(await call(await edit({role:'marketing'}),targetToken),'PERMISSION_DENIED');
 await saved(await call(await edit({role:'marketing'}),rootToken));await claim(target,'marketing');
 await saved(await call(await edit({status:'inactive'}),rootToken));await claim(target,undefined);
 await saved(await call(await edit({status:'active',role:'telecaller'}),rootToken));await claim(target,'telecaller');
 const p=(await db.doc('users/'+target).get()).data();assert.equal(p.role,'telecaller');assert.equal(p.status,'active');
 const audit=(await db.doc('auditLogs/'+p.lastAdminAuditId).get()).data();assert.equal(audit.action,'role_changed');assert.equal(audit.actorUid,root);
 await db.doc('users/'+root).update({status:'inactive'});await denied(await call(await edit({displayName:'Revoked actor attempt'}),rootToken),'PERMISSION_DENIED');
});

test('registered own-number read/save: own profile only, CAS, duplicate and Authentication protections',async()=>{
 const own='own-'+suffix,other='own-other-'+suffix;
 const firstPhone='+919811110001',secondPhone='+919811110002',duplicate='+919811110003',linkedPhone='+919811110004';
 await auth.createUser({uid:own,email:email(own),password});
 await auth.createUser({uid:other,email:email(other),password,phoneNumber:linkedPhone});
 await db.doc('users/'+own).set({uid:own,...details(own,'super_admin'),protected:true});
 await db.doc('users/'+other).set({uid:other,...details(other,'cashier'),mobile:duplicate.replace('+91','')});
 await claim(own,'super_admin');await claim(other,'cashier');
 const token=await signIn(own),otherToken=await signIn(other);
 const read=async()=>{const r=await call({operation:'own_phone_read'},token);const d=await r.json();assert.equal(r.ok,true,JSON.stringify(d.error??{}));return d.result;};
 const change=(phone,expectedRevision,requestId=randomUUID())=>({operation:'own_phone_save',phone,expectedRevision,requestId});
 await denied(await call({operation:'own_phone_read'}),'UNAUTHENTICATED');
 await denied(await call({operation:'own_phone_read'},otherToken),'PERMISSION_DENIED');
 await denied(await call({operation:'own_phone_read',targetUid:other},token),'INVALID_ARGUMENT');
 let prior=await read();assert.equal(prior.phone,'');assert.match(prior.revision,/^[a-f0-9]{64}$/);
 await denied(await call(change(duplicate,prior.revision),token),'FAILED_PRECONDITION');
 await denied(await call(change(linkedPhone,prior.revision),token),'FAILED_PRECONDITION');
 await denied(await call({...change(firstPhone,prior.revision),role:'cashier'},token),'INVALID_ARGUMENT');
 assert.equal((await db.doc('users/'+own).get()).data().phone,'');
 const request=change(firstPhone.replace('+91',''),prior.revision);
 assert.equal((await saved(await call(request,token))).replayed,false);
 assert.equal((await saved(await call(request,token))).replayed,true);
 await denied(await call(change(secondPhone,prior.revision),token),'FAILED_PRECONDITION');
 const updated=(await db.doc('users/'+own).get()).data();
 assert.equal(updated.phone,firstPhone);assert.equal(updated.role,'super_admin');assert.equal(updated.status,'active');assert.equal(updated.protected,true);assert.equal((await auth.getUser(own)).phoneNumber,undefined);
 const audit=(await db.doc('auditLogs/'+updated.lastAdminAuditId).get()).data();
 assert.equal(audit.action,'own_phone_updated');assert.match(audit.summary,/••••0001/);assert.doesNotMatch(JSON.stringify(audit),/9811110001/);
 await db.doc('users/'+own).update({mobile:firstPhone.replace('+91','')});
 prior=await read();assert.equal(prior.hasAlias,true);
 await saved(await call(change(secondPhone,prior.revision),token));
 const aligned=(await db.doc('users/'+own).get()).data();assert.equal(aligned.phone,secondPhone);assert.equal(aligned.mobile,secondPhone);
 await db.doc('users/'+own).update({mobile:duplicate});
 await denied(await call({operation:'own_phone_read'},token),'FAILED_PRECONDITION');
 await db.doc('users/'+own).update({mobile:secondPhone});
 prior=await read();await auth.updateUser(own,{phoneNumber:secondPhone});
 await denied(await call(change(firstPhone,prior.revision),token),'FAILED_PRECONDITION');
 await db.doc('users/'+own).update({status:'inactive'});
 await denied(await call({operation:'own_phone_read'},token),'PERMISSION_DENIED');
});
