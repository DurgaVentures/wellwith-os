import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-held-bill-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'held-bill-transport'),db=getFirestore(app),auth=getAuth(app);
const uid='inventory-'+randomUUID(),cashier='cashier-'+randomUUID();
async function token(uid,role){await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/saveHeldPosBill',{method:'POST',headers,body:JSON.stringify({data})});return{ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{
 const t=await token(uid,'cashier'),c=await token(cashier,'telecaller');
 await db.doc('products/syn').set({status:'active',piecesPerPack:6,retailPrice:100});
 await db.doc('inventoryBatches/syn').set({productId:'syn',remainingQty:5});
 const bill={channel:'store',customerName:'Synthetic draft',customerMobile:'',customerId:'',walkInSale:false,shippingAddress:'',shippingCity:'',shippingState:'',shippingPincode:'',shippingPostOffice:'',cart:[{productId:'syn',qty:2,masterPrice:100,unitPrice:90,isFree:false,saleUnit:'pack'}]};
 const d={requestId:randomUUID(),bill};
 deny(await call(d),'UNAUTHENTICATED');deny(await call(d,c),'PERMISSION_DENIED');
 const [a,b]=await Promise.all([call(d,t),call(d,t)]);assert.ok(a.ok&&b.ok,JSON.stringify([a.body,b.body]));assert.equal(a.body.result.heldBillId,b.body.result.heldBillId);assert.equal([a,b].filter(x=>!x.body.result.replayed).length,1);
 assert.equal(a.body.result.available,true);const id=a.body.result.heldBillId;
 assert.equal((await db.collection('posHeldBills').get()).size,1);
 // Synthetic emulator-only consumption; no held record recreated by delayed retry.
 await db.doc('posHeldBills/'+id).delete();
 const later=await call(d,t);assert.ok(later.ok);assert.equal(later.body.result.available,false);assert.equal(later.body.result.replayed,true);
 assert.equal((await db.collection('posHeldBills').get()).size,0);
 assert.equal((await db.doc('inventoryBatches/syn').get()).data().remainingQty,5);
 for(const name of ['sales','invoiceSequences','inventoryMovements'])assert.equal((await db.collection(name).get()).size,0);
 console.log('PASS registered held bill: role, exact draft replay after consumption, no stock/invoice changes');
}finally{await db.terminate();}
