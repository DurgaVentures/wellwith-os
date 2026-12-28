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
 const t=await token(uid,'manager'),c=await token(cashier,'cashier'),tele=await token('tele-'+randomUUID(),'telecaller');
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
 // Quick save is a separate least-privilege action. Exercise actual Auth + HTTP
 // transport for cashiers while the full Customer Master create remains denied.
 const q={action:'posQuickSave',channel:'store',name:'POS Synthetic',mobile:'+91 90000 00001'};
 deny(await call(q),'UNAUTHENTICATED');
 deny(await call({...q,profile:{name:'injected'}},c),'INVALID_ARGUMENT');
 const [q1,q2]=await Promise.all([call(q,c),call({...q,mobile:'09000000001'},t)]);
 assert.ok(q1.ok&&q2.ok,JSON.stringify([q1.body,q2.body]));
 assert.equal(q1.body.result.customerId,'mobile_9000000001');
 assert.equal(q2.body.result.customerId,'mobile_9000000001');
 assert.equal([q1,q2].filter(v=>v.body.result.created).length,1);
 const saved=db.doc('customers/mobile_9000000001'),savedBefore=(await saved.get()).data();
 assert.equal(savedBefore.totalOrders,0);assert.equal(savedBefore.lastPurchaseChannel,'');assert.equal(savedBefore.mobileNormalized,'9000000001');
 const again=await call({...q,name:'Attempted edit',channel:'exhibition'},c);assert.ok(again.ok);assert.equal(again.body.result.created,false);assert.deepEqual((await saved.get()).data(),savedBefore);
 await db.doc('customers/old-format-pos').set({name:'Previous customer',mobile:'+91 90000 00002',status:'active',totalOrders:6});
 const legacy=await call({...q,mobile:'9000000002'},c);assert.ok(legacy.ok);assert.equal(legacy.body.result.customerId,'old-format-pos');assert.equal(legacy.body.result.created,false);
 await db.doc('customers/duplicate-pos').set({name:'Duplicate',mobile:'9000000002',status:'active'});
 deny(await call({...q,mobile:'9000000002'},c),'FAILED_PRECONDITION');
 await db.doc('users/'+cashier).update({status:'inactive'});
 deny(await call({...q,mobile:'9000000003'},c),'PERMISSION_DENIED');
 const txSave=await call({...q,channel:'exhibition',mobile:'9000000004'},tele);assert.ok(txSave.ok,JSON.stringify(txSave.body));
 const stSave=await call({...q,channel:'store',mobile:'9000000005'},tele);assert.ok(stSave.ok,JSON.stringify(stSave.body));
 deny(await call({...q,channel:'b2b',mobile:'9000000006'},tele),'PERMISSION_DENIED');
 const prep={action:'prepareTelecallerPosCrm',channel:'exhibition',customerId:txSave.body.result.customerId,mobile:'9000000004',saleId:'synthetic-telecaller-sale'};
 deny(await call(prep),'UNAUTHENTICATED');deny(await call(prep,t),'PERMISSION_DENIED');
 const prepResult=await call(prep,tele);assert.ok(prepResult.ok,JSON.stringify(prepResult.body));assert.deepEqual(prepResult.body.result,{prepared:true});
 const repeatPrep=await call(prep,tele);assert.ok(repeatPrep.ok);assert.deepEqual(repeatPrep.body.result,{prepared:true});
 deny(await call({...prep,channel:'store'},tele),'ALREADY_EXISTS');
 deny(await call({...prep,saleId:'spoofed',mobile:'9000000005'},tele),'FAILED_PRECONDITION');
 assert.equal((await db.collection('leads').get()).size,0);
 console.log('PASS telecaller authenticated Store/Exhibition quick save and bound CRM preparation; unauthorized/changed identity denied');
 console.log('PASS POS quick save on actual authenticated HTTP: cashier, concurrent normalized retry, existing legacy, duplicate, revoked staff, no sale or CRM lead');
 assert.equal((await db.collection('customerStoreCredentials').get()).size,0);assert.equal((await db.collection('sales').get()).size,0);
 console.log('PASS registered Customer Master: canonical create, same-identity edit, legacy duplicate denial, role and exact replay, no credential changes');
}finally{await db.terminate();}
