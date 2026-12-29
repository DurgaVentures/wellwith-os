import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-held-bill-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
const loopback=/^127\.0\.0\.1:[1-9]\d{0,4}$/;
assert.match(process.env.FIREBASE_AUTH_EMULATOR_HOST??'',loopback);assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',loopback);
const functionsEndpoint='127.0.0.1:'+(process.env.HELD_TEST_FUNCTIONS_PORT??'5001');assert.match(functionsEndpoint,loopback);
const app=initializeApp({projectId},'held-bill-transport'),db=getFirestore(app),auth=getAuth(app);
const uid='inventory-'+randomUUID(),cashier='cashier-'+randomUUID();
async function token(uid,role){await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://'+functionsEndpoint+'/'+projectId+'/asia-south1/saveHeldPosBill',{method:'POST',headers,body:JSON.stringify({data})});return{ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{
 const t=await token(uid,'cashier'),c=await token(cashier,'telecaller');const foreignUid='foreign-'+randomUUID(),foreign=await token(foreignUid,'customer');
 await db.doc('products/syn').set({status:'active',piecesPerPack:6,retailPrice:100});
 await db.doc('inventoryBatches/syn').set({productId:'syn',remainingQty:5});
 const bill={channel:'store',customerName:'Synthetic draft',customerMobile:'',customerId:'',walkInSale:false,shippingAddress:'',shippingCity:'',shippingState:'',shippingPincode:'',shippingPostOffice:'',cart:[{productId:'syn',qty:2,masterPrice:100,unitPrice:90,isFree:false,saleUnit:'pack'}]};
 const d={requestId:randomUUID(),bill};
 deny(await call(d),'UNAUTHENTICATED');deny(await call(d,c),'PERMISSION_DENIED');
 const [a,b]=await Promise.all([call(d,t),call(d,t)]);assert.ok(a.ok&&b.ok,JSON.stringify([a.body,b.body]));assert.equal(a.body.result.heldBillId,b.body.result.heldBillId);assert.equal([a,b].filter(x=>!x.body.result.replayed).length,1);
 assert.equal(a.body.result.available,true);const id=a.body.result.heldBillId;
 assert.equal((await db.collection('posHeldBills').get()).size,1);
 // Actual registered discard review, fresh role and version, concurrent
 // shared-operator attempts, immutable metadata-only replay.
 const requestReview={action:'reviewDiscard',heldBillId:id};
 deny(await call(requestReview),'UNAUTHENTICATED');deny(await call(requestReview,foreign),'PERMISSION_DENIED');
 const review=await call(requestReview,t);assert.ok(review.ok);assert.deepEqual(Object.keys(review.body.result).sort(),['heldBillId','version']);
 const first={action:'discard',...review.body.result,requestId:randomUUID()};
 const ref=db.doc('posHeldBills/'+id);await ref.update({customerName:'Synthetic amended'});deny(await call(first,t),'FAILED_PRECONDITION');
 const fresh=await call(requestReview,c);assert.ok(fresh.ok);const req={action:'discard',...fresh.body.result,requestId:randomUUID()},other={...req,requestId:randomUUID()};
 const [x,y]=await Promise.all([call(req,c),call(other,t)]);assert.equal([x,y].filter(z=>z.ok).length,1);deny(x.ok?y:x,'NOT_FOUND');
 const win=x.ok?req:other,actor=x.ok?c:t,loser=x.ok?t:c;
 const replay=await call(win,actor);assert.ok(replay.ok);assert.deepEqual(replay.body.result,{heldBillId:id,discarded:true,replayed:true});
 deny(await call(win,loser),'NOT_FOUND');deny(await call({...win,version:'a'.repeat(64)},actor),'ALREADY_EXISTS');
 const receipts=await db.collection('posHeldBillDiscardRequests').get();assert.equal(receipts.size,1);assert.deepEqual(Object.keys(receipts.docs[0].data()).sort(),['action','createdAt','digest','heldBillId','uid','version']);
 // Receipt is not readable by staff or a foreign authenticated caller via the
 // actual current rules. Only the callable can replay its metadata.
 const receiptUrl='http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/projects/'+projectId+'/databases/(default)/documents/posHeldBillDiscardRequests/'+receipts.docs[0].id;
 for(const idToken of [actor,loser,foreign]){const denied=await fetch(receiptUrl,{headers:{Authorization:'Bearer '+idToken}});assert.equal(denied.status,403,await denied.text());}

 await db.doc('users/'+(x.ok?cashier:uid)).update({status:'inactive'});deny(await call(win,actor),'PERMISSION_DENIED');await db.doc('users/'+(x.ok?cashier:uid)).update({status:'active'});
 const later=await call(d,t);assert.ok(later.ok);assert.equal(later.body.result.available,false);assert.equal(later.body.result.replayed,true);
 assert.equal((await db.collection('posHeldBills').get()).size,0);
 assert.equal((await db.doc('inventoryBatches/syn').get()).data().remainingQty,5);
 for(const name of ['sales','invoiceSequences','inventoryMovements','customers','customerReceipts','posStockBatches','offlinePosQueue','paymentReceipts','journalEntries','salesEditHistory'])assert.equal((await db.collection(name).get()).size,0);
 console.log('PASS registered held bill: active role, stale review, single winner, metadata-only replay after deliberate discard, no stock/invoice/payment changes');
}finally{await db.terminate();}
