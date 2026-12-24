import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-cashier-own-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'cashier-own-transport'),db=getFirestore(app),auth=getAuth(app);
const uid='inventory-'+randomUUID(),cashier='cashier-'+randomUUID();
async function token(uid,role){await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(name,data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+name,{method:'POST',headers,body:JSON.stringify({data})});return{ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{
 const t=await token(uid,'cashier'),c=await token(cashier,'accounts');
 const d={openingCash:100.12,requestId:randomUUID()};
 deny(await call('openCashierShift',d),'UNAUTHENTICATED');
 deny(await call('openCashierShift',{...d,openingCash:0.001},t),'INVALID_ARGUMENT');
 const [a,b]=await Promise.all([call('openCashierShift',d,t),call('openCashierShift',d,t)]);assert.ok(a.ok&&b.ok,JSON.stringify([a.body,b.body]));assert.equal(a.body.result.shiftId,b.body.result.shiftId);
 const shiftId=a.body.result.shiftId;deny(await call('openCashierShift',{...d,requestId:randomUUID()},c),'FAILED_PRECONDITION');
 const petty={shiftId,amount:12.34,category:'Other',description:'Synthetic purpose',requestId:randomUUID()};
 deny(await call('recordCashierPettyCash',petty,c),'PERMISSION_DENIED');
 const [p,q]=await Promise.all([call('recordCashierPettyCash',petty,t),call('recordCashierPettyCash',petty,t)]);assert.ok(p.ok&&q.ok,JSON.stringify([p.body,q.body]));assert.equal(p.body.result.id,q.body.result.id);
 const exp=db.doc('expenses/'+p.body.result.id);assert.equal((await exp.get()).data().totalAmount,12.34);
 const cls={shiftId,closingCash:87.78,reason:'Synthetic close',requestId:randomUUID()};
 deny(await call('closeCashierShift',cls,c),'PERMISSION_DENIED');
 const [x,y]=await Promise.all([call('closeCashierShift',cls,t),call('closeCashierShift',cls,t)]);assert.ok(x.ok&&y.ok,JSON.stringify([x.body,y.body]));assert.equal([x,y].filter(v=>!v.body.result.replayed).length,1);
 const shift=db.doc('cashierShifts/'+shiftId);
 assert.equal((await shift.get()).data().status,'pending_review');assert.equal((await shift.get()).data().closeRequestId,undefined);
 assert.equal((await db.doc('cashierShifts/active-control').get()).data().status,'closed');
 await shift.update({closingCash:90,status:'reviewed'});await exp.update({totalAmount:13,description:'Synthetic adjustment'});
 assert.ok((await call('closeCashierShift',cls,t)).body.result.replayed);assert.ok((await call('recordCashierPettyCash',petty,t)).body.result.replayed);
 assert.equal((await shift.get()).data().closingCash,90);assert.equal((await exp.get()).data().totalAmount,13);
 assert.equal((await db.collection('expenses').get()).size,1);assert.equal((await db.collection('sales').get()).size,0);
 console.log('PASS registered cashier own drawer: one opening, one petty expense, one closure, no manager override, exact replay after correction');
}finally{await db.terminate();}
