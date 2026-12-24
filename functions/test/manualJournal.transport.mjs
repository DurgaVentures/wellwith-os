import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-manual-journal-transport';assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'journal-transport'),auth=getAuth(app),db=getFirestore(app);
const uid='accounts-'+randomUUID(),manager='manager-'+randomUUID();
async function token(uid,role){await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/recordJournalEntry',{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{const t=await token(uid,'accounts'),m=await token(manager,'manager');const input={requestId:randomUUID(),entryDate:'2026-12-24',reference:'SYN',description:'Synthetic balanced journal',lines:[{accountCode:'6000',debit:10.12,credit:0,memo:'Synthetic expense'},{accountCode:'1000',debit:0,credit:10.12,memo:'Synthetic cash'}]};
 deny(await call(input),'UNAUTHENTICATED');deny(await call(input,m),'PERMISSION_DENIED');deny(await call({...input,lines:[{...input.lines[0],debit:10.13},input.lines[1]]},t),'INVALID_ARGUMENT');
 const a=await call(input,t);assert.ok(a.ok,JSON.stringify(a.body));const b=await call(input,t);assert.ok(b.ok);assert.equal(b.body.result.entryNo,a.body.result.entryNo);assert.equal(b.body.result.replayed,true);
 deny(await call({...input,description:'Changed'},t),'ALREADY_EXISTS');
 const e=(await db.collection('journalEntries').get()).docs;assert.equal(e.length,1);assert.equal(e[0].data().totalDebit,10.12);assert.equal(e[0].data().totalCredit,10.12);assert.equal(e[0].data().lines[0].accountName,'Rent Expense');
 for(const c of ['cashierShifts','sales','inventoryMovements','supplierPayments','customerReceipts'])assert.equal((await db.collection(c).get()).size,0);
 await db.doc('users/'+uid).update({status:'inactive'});deny(await call(input,t),'PERMISSION_DENIED');
 console.log('PASS registered manual journal: active Books role, exact paise and replay, canonical account chart, no operational writes');
}finally{await db.terminate();}
