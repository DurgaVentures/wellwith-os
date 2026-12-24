import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp,FieldValue} from 'firebase-admin/firestore';
const projectId='demo-expense-metadata-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'expense-metadata-transport'),db=getFirestore(app),auth=getAuth(app);
async function token(role){const uid=role+'-'+randomUUID();await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/saveExpenseMetadata',{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{
 const t=await token('accounts'),c=await token('cashier');
 const ref=db.doc('expenses/expense'),base={expenseNo:'SYN-EXP',expenseDate:'2026-12-24',businessUnit:'store',category:'Original',description:'Original synthetic',amountEntered:120,totalAmount:120,taxableAmount:100,gstRate:20,gstAmount:20,paidAmount:50,outstandingAmount:70,paymentStatus:'partial',reviewStatus:'pending_review',supplierInvoiceNo:'',paymentReference:'',updatedAt:Timestamp.fromMillis(1000)};
 await ref.set(base);await db.doc('expenseCategories/cat').set({businessUnit:'store',category:'Synthetic category',subcategories:[]});
 const d={expenseId:'expense',requestId:randomUUID(),expectedVersion:{seconds:1,nanoseconds:0},form:{date:'2026-12-24',unit:'store',categoryId:'cat',subcategory:'',exhibitionId:'',description:'Corrected synthetic',amount:120,supplierInvoiceNo:'',paymentReference:''}};
 deny(await call(d),'UNAUTHENTICATED');deny(await call(d,c),'PERMISSION_DENIED');deny(await call({...d,form:{...d.form,amount:121}},t),'FAILED_PRECONDITION');
 const [a,b]=await Promise.all([call(d,t),call(d,t)]);assert.ok(a.ok&&b.ok,JSON.stringify([a.body,b.body]));assert.equal([a,b].filter(x=>x.body.result.replayed).length,1);
 const current=(await ref.get()).data();assert.equal(current.description,d.form.description);
 for(const key of ['amountEntered','totalAmount','taxableAmount','gstRate','gstAmount','paidAmount','outstandingAmount','paymentStatus','reviewStatus'])assert.equal(current[key],base[key]);
 await ref.update({reviewStatus:'approved',updatedAt:FieldValue.serverTimestamp()});
 assert.ok((await call(d,t)).body.result.replayed);assert.equal((await ref.get()).data().reviewStatus,'approved');
 assert.equal((await db.collection('expenseMetadataEditRequests').get()).size,1);
 console.log('PASS registered expense metadata: finance role, unchanged total/tax/payment/review and exact retry');
}finally{await db.terminate();}
