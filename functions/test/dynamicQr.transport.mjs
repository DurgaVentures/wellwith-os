import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {getAuth} from 'firebase-admin/auth';
const projectId='demo-dynamic-qr-transport';assert.equal(process.env.GCLOUD_PROJECT,projectId);assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const app=initializeApp({projectId},'dynamic-qr-native'),db=getFirestore(app),auth=getAuth(app);
async function token(uid,role,status='active'){await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-pass'});await db.doc('users/'+uid).set({role,status});const custom=await auth.createCustomToken(uid);const res=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const b=await res.json();assert.ok(res.ok&&b.idToken);return b.idToken;}
async function call(fn,data,t){const headers={'Content-Type':'application/json'};if(t)headers.Authorization='Bearer '+t;const res=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+fn,{method:'POST',headers,body:JSON.stringify({data})});return{ok:res.ok,body:await res.json()};}
const owner=await token('fixture-owner','owner'),admin=await token('fixture-super','super_admin'),inactive=await token('fixture-inactive','super_admin','inactive');
const request={action:'create',name:'Fixture',destination:'https://store.wellwithkarnataka.in/?install=1',active:true,requestId:randomUUID()};
for(const [t,code] of [[undefined,'UNAUTHENTICATED'],[owner,'PERMISSION_DENIED'],[inactive,'PERMISSION_DENIED']]){const r=await call('manageQrCodes',request,t);assert.equal(r.ok,false);assert.equal(r.body.error.status,code);}
const created=await call('manageQrCodes',request,admin);assert.ok(created.ok,JSON.stringify(created.body));const {id,revision}=created.body.result;assert.equal(revision,1);
// New collections are default-denied to Firestore clients (even super admin).
const direct='http://127.0.0.1:8080/v1/projects/'+projectId+'/databases/(default)/documents/dynamicQrCodes/'+id;
for(const headers of [{},{Authorization:'Bearer '+admin},{Authorization:'Bearer '+owner}]){
 const attempt=await fetch(direct,{headers});assert.equal(attempt.status,403);
 const write=await fetch(direct,{method:'PATCH',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({fields:{active:{booleanValue:false}}})});assert.equal(write.status,403);
}
const anonymous=await call('resolveQrCode',{id});assert.ok(anonymous.ok);assert.deepEqual(anonymous.body.result,{available:true,destination:request.destination,direct:true});
const denied=await call('manageQrCodes',{action:'list',cursor:null},owner);assert.equal(denied.ok,false);
const disabled=await call('manageQrCodes',{action:'update',id,expectedRevision:1,name:request.name,destination:request.destination,active:false,requestId:randomUUID()},admin);assert.ok(disabled.ok);
const missing=await call('resolveQrCode',{id});assert.deepEqual(missing.body.result,{available:false});
assert.equal((await db.doc('dynamicQrCodes/'+id).collection('history').get()).size,2);
console.log('PASS actual registered QR transport: auth role denials, management create/disable, anonymous minimal read-only resolver.');await db.terminate();
