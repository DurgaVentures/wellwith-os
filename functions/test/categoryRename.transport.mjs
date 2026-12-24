import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-category-rename-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'category-rename-transport'),db=getFirestore(app),auth=getAuth(app);
const uid='inventory-'+randomUUID(),cashier='cashier-'+randomUUID();
async function token(uid,role){await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/renameProductCategory',{method:'POST',headers,body:JSON.stringify({data})});return{ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{
 const t=await token(uid,'inventory_manager'),c=await token(cashier,'cashier');
 await db.doc('productCategories/previous').set({name:'Previous',normalizedName:'previous',metadata:'preserve'});
 await db.doc('products/syn-a').set({category:'Previous',sku:'SYN-A',onlinePrice:75,stock:9,status:'inactive'});
 await db.doc('products/syn-b').set({category:' previous ',sku:'SYN-B',retailPrice:125,stock:3,status:'active'});
 const d={categoryId:'previous',stored:true,expectedName:'Previous',expectedProductIds:['syn-a','syn-b'],name:'Updated category',requestId:randomUUID()};
 deny(await call(d),'UNAUTHENTICATED');deny(await call(d,c),'PERMISSION_DENIED');
 deny(await call({...d,expectedProductIds:['syn-a']},t),'FAILED_PRECONDITION');
 const [a,b]=await Promise.all([call(d,t),call(d,t)]);assert.ok(a.ok&&b.ok,JSON.stringify([a.body,b.body]));
 assert.equal(a.body.result.id,'previous');assert.equal(b.body.result.id,'previous');assert.equal([a,b].filter(x=>x.body.result.replayed).length,1);
 deny(await call({...d,name:'Different'},t),'ALREADY_EXISTS');
 const cat=(await db.doc('productCategories/previous').get()).data();assert.equal(cat.name,'Updated category');assert.equal(cat.metadata,'preserve');
 assert.equal((await db.collection('productCategories').get()).size,1);
 const p=(await db.doc('products/syn-a').get()).data();assert.equal(p.category,'Updated category');assert.equal(p.onlinePrice,75);assert.equal(p.stock,9);assert.equal(p.status,'inactive');
 assert.equal((await db.doc('products/syn-b').get()).data().category,'Updated category');
 for(const name of ['inventoryBatches','posStockBatches','sales','purchaseInvoices'])assert.equal((await db.collection(name).get()).size,0);
 console.log('PASS registered category rename: existing roles, stale set denial, stable ID, exact replay, preserved price and stock');
}finally{await db.terminate();}
