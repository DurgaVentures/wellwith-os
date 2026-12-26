import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-sequence-advance';assert.equal(process.env.GCLOUD_PROJECT,projectId);assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'sequence-advance'),db=getFirestore(app),auth=getAuth(app);
async function token(uid,role){await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});await auth.setCustomUserClaims(uid,{role});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/advanceExistingInvoiceSequence',{method:'POST',headers,body:JSON.stringify({data})});return{ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code);}
try{
 const superUid='admin-'+randomUUID(),owner='owner-'+randomUUID();const a=await token(superUid,'super_admin'),o=await token(owner,'owner');
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value]));const start=Number(parts.year)-Number(Number(parts.month)<4),financialYear=start+'-'+String(start+1).slice(-2),prefix='INV-',series=prefix+financialYear+'/',sequenceId='store_'+financialYear.replace('-','_'),ref=db.doc('invoiceSequences/'+sequenceId);
 const data={requestId:randomUUID(),channel:'store',financialYear,prefix,expectedLast:10,nextNumber:20};
 deny(await call(data),'UNAUTHENTICATED');deny(await call(data,o),'PERMISSION_DENIED');deny(await call(data,a),'FAILED_PRECONDITION');
 const sale={channel:'store',invoiceNo:series+'000010',invoiceSequenceId:sequenceId,invoiceSequenceNumber:10,total:100};
 await db.doc('sales/synthetic').set(sale);await ref.set({series:'store',financialYear,lastNumber:10,lastInvoiceNo:sale.invoiceNo,lastSaleId:'synthetic'});
 const conflict=db.doc('sales/conflict');await conflict.set({...sale,invoiceNo:series+'000011',invoiceSequenceNumber:11});deny(await call(data,a),'FAILED_PRECONDITION');
 assert.equal((await ref.get()).data().lastNumber,10);await conflict.delete();
 await conflict.set({...sale,invoiceNo:'OLD-'+financialYear+'/000011',invoiceSequenceNumber:11});deny(await call(data,a),'FAILED_PRECONDITION');await conflict.delete();
 const pair=await Promise.all([call(data,a),call(data,a)]);assert.ok(pair.every(x=>x.ok),JSON.stringify(pair.map(x=>x.body)));assert.equal(pair.filter(x=>!x.body.result.replayed).length,1);assert.equal((await ref.get()).data().lastNumber,19);
 deny(await call({...data,nextNumber:21},a),'FAILED_PRECONDITION');deny(await call({...data,requestId:randomUUID(),nextNumber:21},a),'FAILED_PRECONDITION');
 const newer={...data,requestId:randomUUID(),expectedLast:19,nextNumber:25};await db.doc('businessSettings/invoice').set({storeInvoicePrefix:'NEW-'});deny(await call(newer,a),'FAILED_PRECONDITION');
 await db.doc('businessSettings/invoice').set({storeInvoicePrefix:prefix});const race=await Promise.all([call(newer,a),call({...newer,requestId:randomUUID(),nextNumber:26},a)]);assert.equal(race.filter(x=>x.ok).length,1);assert.equal(race.filter(x=>x.body.error?.status==='FAILED_PRECONDITION').length,1);
 assert.deepEqual((await db.doc('sales/synthetic').get()).data(),sale);assert.equal((await db.collection('sales').get()).size,1);assert.equal((await db.collection('invoiceSequenceAdjustmentReceipts').get()).size,2);
 console.log('PASS registered sequence advance: role denial, missing and lagging counter denial, prefix and stale rejection, exact replay, concurrent adjustment, unchanged sales');
}finally{await db.terminate();}
