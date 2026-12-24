import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-cash-handover-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'cash-handover-transport'),db=getFirestore(app),auth=getAuth(app);
async function token(role){const uid=role+'-'+randomUUID();await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/initializeCashHandoverBaseline',{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{
 const t=await token('accounts'),m=await token('manager'),c=await token('cashier');
 const shifts=db.collection('cashierShifts'),control=shifts.doc('active-control'),latest=shifts.doc('latest');
 const reviewed={status:'reviewed',closingCash:100.25,openingCash:50,openedAt:Timestamp.fromMillis(2000)};
 await control.set({status:'closed',activeShiftId:null,lastClosedShiftId:null});await latest.set(reviewed);
 const d={shiftId:'latest',requestId:randomUUID(),expectedClosingCash:100.25};
 deny(await call(d),'UNAUTHENTICATED');deny(await call(d,m),'PERMISSION_DENIED');deny(await call(d,c),'PERMISSION_DENIED');
 deny(await call({...d,expectedClosingCash:99},t),'FAILED_PRECONDITION');
 const old=shifts.doc('old');await old.set({...reviewed,status:'pending_review',openedAt:Timestamp.fromMillis(1000)});
 deny(await call(d,t),'FAILED_PRECONDITION');await old.update({status:'reviewed'});
 const [a,b]=await Promise.all([call(d,t),call(d,t)]);assert.ok(a.ok&&b.ok,JSON.stringify([a.body,b.body]));assert.equal([a,b].filter(x=>x.body.result.replayed).length,1);
 assert.equal((await control.get()).data().lastClosedShiftId,'latest');assert.deepEqual((await latest.get()).data(),reviewed);
 assert.equal((await call({...d,requestId:randomUUID()},t)).body.result.initialized,false);
 await control.update({lastClosedShiftId:'old'});assert.ok((await call(d,t)).body.result.replayed);assert.equal((await control.get()).data().lastClosedShiftId,'old');
 assert.equal((await db.collection('cashHandoverBaselineRequests').get()).size,1);
 for(const name of ['sales','journalEntries','customerReceipts','expenses'])assert.equal((await db.collection(name).get()).size,0);
 console.log('PASS registered handover baseline: verified finance role, latest reconciled shift, pointer only, safe retry');
}finally{await db.terminate();}
