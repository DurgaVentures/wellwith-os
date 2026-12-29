import assert from 'node:assert/strict';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const project='demo-wa-link-readiness-http';
assert.equal(process.env.GCLOUD_PROJECT,project);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18895');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:18896');
const app=initializeApp({projectId:project},'readiness-http'),db=getFirestore(app),auth=getAuth(app);
async function login(uid,role,status='active'){const email=uid+'@example.invalid',password='FixtureOnly!123';await auth.createUser({uid,email,password});await db.doc('users/'+uid).set({role,status});const r=await fetch('http://127.0.0.1:18896/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});const d=await r.json();assert.ok(r.ok&&d.idToken);return d.idToken;}
async function call(data,token){const r=await fetch('http://127.0.0.1:18897/'+project+'/asia-south1/manageWhatsAppPaymentLinkReadiness',{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};}
const deny=(r,code)=>{assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code);};
try{const owner=await login('fixture-owner','super_admin'),cashier=await login('fixture-cashier','cashier'),inactive=await login('fixture-inactive','owner','inactive');
deny(await call({action:'review'}),'UNAUTHENTICATED');assert.deepEqual((await call({action:'status'},owner)).body.result,{state:'not_staged',version:0,collectionEnabled:false});for(const who of [cashier,inactive])deny(await call({action:'review'},who),'PERMISSION_DENIED');deny(await call({action:'review',key:'arbitrary'},owner),'INVALID_ARGUMENT');deny(await call({action:'review'},owner),'FAILED_PRECONDITION');deny(await call({action:'commit',confirmed:true,expectedVersion:0,reviewToken:'a'.repeat(64)},owner),'FAILED_PRECONDITION');assert.equal((await db.collection('whatsappPaymentLinkRuntime').get()).size,0);assert.equal((await db.collection('whatsappPaymentLinkReadinessReceipts').get()).size,0);const root='http://127.0.0.1:18895/v1/projects/'+project+'/databases/(default)/documents/';for(const p of ['whatsappPaymentLinkRuntime/providerProof','whatsappPaymentLinkReadinessReceipts/fixture'])assert.equal((await fetch(root+p,{headers:{Authorization:'Bearer '+owner}})).status,403);console.log('Registered readiness role, private default-deny, no provider/records PASS');}finally{await db.terminate();}
