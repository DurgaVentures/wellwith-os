import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-category-delete-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'category-delete-transport'),db=getFirestore(app),auth=getAuth(app);
async function token(role){const uid=role+'-'+randomUUID();await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/deleteUnusedProductCategory',{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};}
function ok(r){assert.ok(r.ok,JSON.stringify(r.body));return r.body.result;}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code);}
try{
 const [a,b]=await Promise.all([token('inventory_manager'),token('cashier')]);
 const ref=db.doc('productCategories/fixture');await ref.set({name:'Synthetic category'});
 const p={action:'preview',categoryId:'fixture',expectedName:'Synthetic category'};
 deny(await call(p),'UNAUTHENTICATED');deny(await call(p,b),'PERMISSION_DENIED');
 const q=ok(await call(p,a));assert.equal(q.unused,true);
 const d={action:'delete',categoryId:q.categoryId,expectedName:q.name,version:q.version,requestId:randomUUID(),confirmed:true};
 deny(await call({...d,confirmed:false},a),'INVALID_ARGUMENT');
 const product=db.doc('products/fixture');await product.set({category:' SYNTHETIC CATEGORY ',status:'inactive'});deny(await call(d,a),'FAILED_PRECONDITION');assert.equal((await ref.get()).exists,true);
 await product.delete();const [x,y]=await Promise.all([call(d,a),call(d,a)]);assert.equal([ok(x),ok(y)].filter(i=>i.replayed).length,1);
 assert.equal((await ref.get()).exists,false);await ref.set({name:'Synthetic category',recreated:true});assert.equal(ok(await call(d,a)).replayed,true);assert.equal((await ref.get()).data().recreated,true);
 console.log('PASS native unused-category delete: existing actor scope, exact review, assigned block and lost-response retry does not delete recreated record');
}finally{await db.terminate();}
