import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-product-master-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'product-master-transport'),db=getFirestore(app),auth=getAuth(app);
const uid='inventory-'+randomUUID(),cashier='cashier-'+randomUUID();
async function token(uid,role){await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/saveProductMaster',{method:'POST',headers,body:JSON.stringify({data})});return{ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{const t=await token(uid,'inventory_manager'),c=await token(cashier,'cashier');
 const product={sku:'SYN-1',name:'Synthetic product',category:'Synthetic care',subcategory:'',hsnCode:'',barcode:'',description:'',imageUrl:'',unit:'pcs',gstRate:5,retailPrice:100,b2bPrice:80,onlinePrice:90,minimumOnlinePrice:75,piecesPerPack:0,piecePrice:0,purchaseCost:40,reorderLevel:2,isFeatured:false,batchTracking:true,expiryTracking:false,healthConcernTags:['general-nutrition']};
 const d={productId:null,expectedVersion:null,requestId:randomUUID(),product};
 deny(await call(d),'UNAUTHENTICATED');deny(await call(d,c),'PERMISSION_DENIED');deny(await call({...d,product:{...product,stock:1}},t),'INVALID_ARGUMENT');
 const a=await call(d,t);assert.ok(a.ok,JSON.stringify(a.body));const b=await call(d,t);assert.ok(b.ok);assert.equal(b.body.result.id,a.body.result.id);assert.equal(b.body.result.replayed,true);
 deny(await call({...d,requestId:randomUUID(),product:{...product,sku:'syn-1'}},t),'ALREADY_EXISTS');
 const ref=db.doc('products/'+a.body.result.id);
 await ref.update({status:'inactive',legacyStock:7,updatedAt:new Timestamp(10,1000)});
 const edit={productId:ref.id,expectedVersion:'10:1000',requestId:randomUUID(),product:{...product,onlinePrice:95}};
 deny(await call({...edit,expectedVersion:'10:2000'},t),'FAILED_PRECONDITION');
 const editResult=await call(edit,t);assert.ok(editResult.ok,JSON.stringify(editResult.body));const updated=(await ref.get()).data();
 assert.equal(updated.status,'inactive');assert.equal(updated.legacyStock,7);assert.equal(updated.onlinePrice,95);
 const version=p=>p.updatedAt.seconds+':'+p.updatedAt.nanoseconds;
 const cadence={...edit,expectedVersion:version(updated),requestId:randomUUID(),product:{...product,mrp:null,reorderDays:28}};
 deny(await call({...cadence,product:{...cadence.product,reorderDays:0}},t),'INVALID_ARGUMENT');deny(await call({...cadence,product:{...cadence.product,reorderDays:366}},t),'INVALID_ARGUMENT');deny(await call({...cadence,product:{...cadence.product,reorderDays:1.5}},t),'INVALID_ARGUMENT');deny(await call(cadence,c),'PERMISSION_DENIED');
 assert.ok((await call(cadence,t)).ok);const configured=(await ref.get()).data();assert.equal(configured.reorderDays,28);assert.ok(configured.reorderDaysUpdatedAt instanceof Timestamp);assert.equal((await call(cadence,t)).body.result.replayed,true);
 const old={...edit,expectedVersion:version(configured),requestId:randomUUID()};assert.ok((await call(old,t)).ok);const retained=(await ref.get()).data();assert.equal(retained.reorderDays,28);assert.ok(retained.reorderDaysUpdatedAt.isEqual(configured.reorderDaysUpdatedAt));
 const clear={...edit,expectedVersion:version(retained),requestId:randomUUID(),product:{...product,reorderDays:null}};assert.ok((await call(clear,t)).ok);assert.equal((await ref.get()).get('reorderDays'),null);
 assert.equal((await db.collection('products').get()).size,1);assert.equal((await db.collection('productCategories').get()).size,1);
 for(const name of ['inventoryBatches','posStockBatches','sales','purchaseInvoices'])assert.equal((await db.collection(name).get()).size,0);
 console.log('PASS registered product master: existing roles, exact version/replay, unique SKU, preserved status/stock fields');
}finally{await db.terminate();}
