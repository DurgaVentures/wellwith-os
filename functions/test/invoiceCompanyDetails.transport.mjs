import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-invoice-company-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'invoice-company-transport'),db=getFirestore(app),auth=getAuth(app);
const uid='inventory-'+randomUUID(),cashier='cashier-'+randomUUID();
async function token(uid,role){await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/saveInvoiceCompanyDetails',{method:'POST',headers,body:JSON.stringify({data})});return{ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{
 const t=await token(uid,'owner'),c=await token(cashier,'accounts');
 const ref=db.doc('businessSettings/invoice');
 await ref.set({legalName:'Synthetic original',gstin:'29ABCDE1234F1Z5',address:'Synthetic original address',phone:'',stateCode:'29',stateName:'Karnataka',updatedAt:new Timestamp(10,123000),printerBaudRate:9600,sequenceSettings:{keep:true}});
 const initial=(await ref.get()).data().updatedAt;const version=String(initial.seconds)+':'+String(initial.nanoseconds);assert.equal(version,'10:123000');
 const d={legalName:'Synthetic changed',gstin:'29ABCDE1234F1Z5',address:'Synthetic address',phone:'',stateCode:'29',stateName:'Karnataka',expectedVersion:version,requestId:randomUUID()};
 deny(await call(d),'UNAUTHENTICATED');deny(await call(d,c),'PERMISSION_DENIED');deny(await call({...d,expectedVersion:String(initial.seconds)+':'+String(initial.nanoseconds+1)},t),'FAILED_PRECONDITION');
 deny(await call({...d,printerBaudRate:1},t),'INVALID_ARGUMENT');
 const [a,b]=await Promise.all([call(d,t),call(d,t)]);assert.ok(a.ok&&b.ok,JSON.stringify([a.body,b.body]));assert.equal([a,b].filter(x=>x.body.result.replayed).length,1);
 const current=(await ref.get()).data();assert.deepEqual(current.sequenceSettings,{keep:true});assert.equal(current.printerBaudRate,9600);assert.equal(current.legalName,d.legalName);
 const v=current.updatedAt;const newer={...d,expectedVersion:String(v.seconds)+':'+String(v.nanoseconds),requestId:randomUUID(),legalName:'Newer synthetic identity'};
 assert.ok((await call(newer,t)).ok);
 assert.ok((await call(d,t)).body.result.replayed);assert.equal((await ref.get()).data().legalName,newer.legalName);
 deny(await call({...d,requestId:randomUUID()},t),'FAILED_PRECONDITION');
 assert.equal((await db.collection('sales').get()).size,0);
 console.log('PASS registered GST invoice company settings: existing owner role, precise version, replay, unchanged unrelated settings');
}finally{await db.terminate();}
