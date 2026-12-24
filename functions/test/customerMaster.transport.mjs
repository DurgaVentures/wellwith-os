import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-customer-master-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'customer-master-transport'),db=getFirestore(app),auth=getAuth(app);
const uid='inventory-'+randomUUID(),cashier='cashier-'+randomUUID();
async function token(uid,role){await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/saveCustomerMaster',{method:'POST',headers,body:JSON.stringify({data})});return{ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{
 const t=await token(uid,'manager'),c=await token(cashier,'cashier');
 const profile={name:'Synthetic account',mobile:'0000000001',type:'retail',email:'',gstin:'',billingAddress:'',shippingAddress:'',city:'',state:'Karnataka',stateCode:'29',pincode:'',notes:''};
 const d={action:'create',requestId:randomUUID(),profile};
 deny(await call(d),'UNAUTHENTICATED');deny(await call(d,c),'PERMISSION_DENIED');
 await db.doc('customers/legacy').set({...profile,mobile:'+91 00000 00002',status:'active'});
 deny(await call({...d,requestId:randomUUID(),profile:{...profile,mobile:'0000000002'}},t),'ALREADY_EXISTS');
 const [a,b]=await Promise.all([call(d,t),call(d,t)]);assert.ok(a.ok&&b.ok,JSON.stringify([a.body,b.body]));assert.equal(a.body.result.customerId,'mobile_0000000001');assert.equal([a,b].filter(x=>!x.body.result.replayed).length,1);
 const ref=db.doc('customers/mobile_0000000001');await ref.update({totalOrders:3,acquisitionChannel:'store',storeAccess:'synthetic'});
 const edit={action:'edit',customerId:ref.id,requestId:randomUUID(),before:profile,profile:{...profile,name:'Synthetic updated'}};
 deny(await call({...edit,profile:{...edit.profile,mobile:'0000000003'}},t),'FAILED_PRECONDITION');
 const [x,y]=await Promise.all([call(edit,t),call(edit,t)]);assert.ok(x.ok&&y.ok,JSON.stringify([x.body,y.body]));assert.equal([x,y].filter(v=>!v.body.result.replayed).length,1);
 const updated=(await ref.get()).data();assert.equal(updated.name,edit.profile.name);assert.equal(updated.mobileNormalized,'0000000001');assert.equal(updated.totalOrders,3);assert.equal(updated.storeAccess,'synthetic');
 assert.equal((await db.collection('customerStoreCredentials').get()).size,0);assert.equal((await db.collection('sales').get()).size,0);
 console.log('PASS registered Customer Master: canonical create, same-identity edit, legacy duplicate denial, role and exact replay, no credential changes');
}finally{await db.terminate();}
