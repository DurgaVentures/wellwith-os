import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-manual-issue-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'manual-issue-transport'),db=getFirestore(app),auth=getAuth(app);
async function token(role){const uid=role+'-'+randomUUID();await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/issueManualStock',{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{
 const t=await token('manager'),i=await token('inventory_manager'),c=await token('cashier');
 await db.doc('products/product').set({name:'Synthetic product',sku:'SYN',status:'active'});
 for(const [id,remainingQty,expiryDate] of [['first',1.5,'2027-01-01'],['second',4,'2027-06-01'],['expired',9,'2026-01-01']]){
  const v={productId:'product',productName:'Synthetic product',sku:'SYN',batchNo:id,remainingQty,expiryDate,receivedDate:'2026-01-01',status:'active',warehouseType:'store',warehouseId:'store'};
  await db.doc('inventoryBatches/'+id).set(v);await db.doc('posStockBatches/'+id).set(v);
 }
 const d={productId:'product',quantity:3,movementDate:'2026-12-24',channel:'store',referenceNo:'SYN',note:'Synthetic issue',requestId:randomUUID()};
 deny(await call(d),'UNAUTHENTICATED');deny(await call(d,i),'PERMISSION_DENIED');deny(await call(d,c),'PERMISSION_DENIED');deny(await call({...d,quantity:6},t),'FAILED_PRECONDITION');
 const [a,b]=await Promise.all([call(d,t),call(d,t)]);assert.ok(a.ok&&b.ok,JSON.stringify([a.body,b.body]));assert.equal([a,b].filter(x=>x.body.result.replayed).length,1);
 for(const collection of ['inventoryBatches','posStockBatches']){assert.equal((await db.doc(collection+'/first').get()).data().remainingQty,0);assert.equal((await db.doc(collection+'/second').get()).data().remainingQty,2.5);assert.equal((await db.doc(collection+'/expired').get()).data().remainingQty,9);}
 deny(await call({...d,quantity:2},t),'ALREADY_EXISTS');assert.equal((await db.collection('inventoryMovements').get()).size,2);
 assert.equal((await db.collection('manualStockIssueRequests').get()).size,1);assert.equal((await db.collection('sales').get()).size,0);
 console.log('PASS registered manual stock issue: existing management role, FEFO fractional mirror, exact replay and no sale records');
}finally{await db.terminate();}
