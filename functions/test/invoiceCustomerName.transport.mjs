import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-invoice-customer-name-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'invoice-customer-name-transport'),db=getFirestore(app),auth=getAuth(app);
async function token(role){const uid=role+'-'+randomUUID();await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/saveInvoiceCustomerName',{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};}
function ok(r){assert.ok(r.ok,JSON.stringify(r.body));return r.body.result;}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code);}
try{
 const [a,b]=await Promise.all([token('manager'),token('cashier')]);
 const saleId='fixture',invoiceNo='INV-SYNTHETIC',mobile='9000012345',customerId='mobile_'+mobile;
 const sale=db.doc('sales/'+saleId),customer=db.doc('customers/'+customerId);
 const immutable={customerId,customerName:'Historical invoice name',customerMobile:mobile,invoiceNo,status:'completed',paymentStatus:'paid',total:100};
 await sale.set(immutable);await customer.set({name:'Current synthetic CRM name',mobile:'+91'+mobile,mobileNormalized:mobile,status:'active',totalOrders:2});
 const p={action:'preview',saleId,invoiceNo};
 deny(await call(p),'UNAUTHENTICATED');deny(await call(p,b),'PERMISSION_DENIED');
 const q=ok(await call(p,a));assert.equal(q.name,'Current synthetic CRM name');assert.equal(q.mobile,mobile);
 const d={action:'save',saleId,invoiceNo,name:'Corrected fixture',version:q.version,requestId:randomUUID()};
 deny(await call({...d,mobile:'9000012346'},a),'INVALID_ARGUMENT');
 const [x,y]=await Promise.all([call(d,a),call(d,a)]);assert.equal([ok(x),ok(y)].filter(i=>i.replayed).length,1);
 assert.equal((await customer.get()).data().mobile,'+91'+mobile);assert.equal((await customer.get()).data().name,'Corrected fixture');assert.deepEqual((await sale.get()).data(),immutable);
 assert.equal((await db.collection('customerProfileEditHistory').get()).size,1);
 deny(await call({...d,requestId:randomUUID()},a),'FAILED_PRECONDITION');
 console.log('PASS native Sales Register name-only correction, role denial, exact replay and historical invoice immutable');
}finally{await db.terminate();}
