import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {readBiProjection,projectionKey} from '../lib/bi/biProjectionAdapter.js';
import {BI_VERSION,parseBiInput} from '../lib/bi/biContract.js';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8790');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const projectId='demo-wellwith-bi-projection',app=initializeApp({projectId}),db=getFirestore(app),auth=getAuth(app);
after(()=>db.terminate());
const now=Date.parse('2027-01-02T09:00:00+05:30'),input={report:'sales',from:'2027-01-01',to:'2027-01-01'},cfg={enabled:true,projectId,ownerUid:'owner-a'};
const future=Timestamp.fromMillis(Date.now()+3600000),past=Timestamp.fromMillis(Date.now()-1000);
const payload={version:BI_VERSION,report:'sales',period:{from:input.from,to:input.to,timeZone:'Asia/Kolkata'},state:'complete',data:{netPaise:12345},warnings:[]};
const key=projectionKey(parseBiInput(input,now)),path='analyticsOwners/owner-a/reports/'+key;
const row={ownerUid:'owner-a',report:'sales',from:input.from,to:input.to,payloadJson:JSON.stringify(payload),expiresAt:future};
await db.doc(path).set(row);
await db.doc('sales/real').set({sensitive:'not exposed'});
await db.doc('analyticsOwners/owner-b/reports/'+key).set({...row,ownerUid:'owner-b'});
async function makeReader(uid,claims,grant){
 const email=uid+'@example.test',password='fixture-password-only';await auth.createUser({uid,email,password});
 await auth.setCustomUserClaims(uid,claims);
 if(grant)await db.doc('analyticsOwners/owner-a/grants/'+uid).set(grant);
 const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});
 const b=await r.json();assert.ok(b.idToken,JSON.stringify(b));return b.idToken;
}
const active={active:true,expiresAt:future,reports:['sales']},claim={analyticsRead:true,analyticsOwnerUid:'owner-a'};
const reader=await makeReader('reader-a',claim,active),wrong=await makeReader('reader-b',{...claim,analyticsOwnerUid:'owner-b'},active),role=await makeReader('reader-role',{...claim,role:'owner'},active),scope=await makeReader('reader-scope',claim,{...active,reports:['inventory']}),expired=await makeReader('reader-expired',claim,{...active,expiresAt:past});
const rest='http://127.0.0.1:8790/v1/projects/'+projectId+'/databases/(default)/documents/';
test('isolated adapter returns only exact precomputed report and rejects primary project/disabled',async()=>{
 assert.deepEqual(await readBiProjection(cfg,reader,input,now),payload);
 await assert.rejects(readBiProjection({...cfg,projectId:'wellwithosnew'},reader,input,now),{code:'failed-precondition'});
 await assert.rejects(readBiProjection({...cfg,enabled:false},reader,input,now),{code:'failed-precondition'});
 await assert.rejects(readBiProjection(cfg,reader,{...input,path:'sales'},now),{code:'invalid-argument'});
});
test('Rules deny other owner, expired grant, operational role, out-of-scope and raw data',async()=>{
 for(const t of [wrong,role,scope,expired])await assert.rejects(readBiProjection(cfg,t,input,now),{code:'permission-denied'});
 for(const p of ['sales/real','analyticsOwners/owner-b/reports/'+key,'analyticsOwners/owner-a/grants/reader-a','analyticsOwners/owner-a/reports']){
  const r=await fetch(rest+p,{headers:{Authorization:'Bearer '+reader}});assert.equal(r.status,403,p);
 }
});
test('Rules reject all document writes; grant revocation immediate, no token refresh required',async()=>{
 for(const method of ['PATCH','DELETE']){
  const r=await fetch(rest+path,{method,headers:{Authorization:'Bearer '+reader,'Content-Type':'application/json'},...(method==='PATCH'?{body:JSON.stringify({fields:{ownerUid:{stringValue:'owner-a'}}})}:{})});assert.equal(r.status,403);
 }
 assert.equal((await db.doc(path).get()).data().payloadJson,row.payloadJson);
 await db.doc('analyticsOwners/owner-a/grants/reader-a').update({active:false});
 await assert.rejects(readBiProjection(cfg,reader,input,now),{code:'permission-denied'});
 await db.doc('analyticsOwners/owner-a/grants/reader-a').update({active:true});
});
test('projection adapter refuses poisoned PII and mismatched metadata',async()=>{
 await db.doc(path).update({payloadJson:JSON.stringify({...payload,data:{mobile:'9999999999'}})});
 await assert.rejects(readBiProjection(cfg,reader,input,now),{code:'data-loss'});
 await db.doc(path).update({payloadJson:JSON.stringify({...payload,period:{...payload.period,to:'2027-01-02'}})});
 await assert.rejects(readBiProjection(cfg,reader,input,now),{code:'data-loss'});
 await db.doc(path).update({payloadJson:row.payloadJson});
});
