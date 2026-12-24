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
