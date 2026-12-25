import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {INVOICE_TEMPLATE} from '../lib/whatsapp/invoiceTemplateSubmission.js';
const projectId='demo-wa-invoice-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'wa-invoice-transport'),db=getFirestore(app),auth=getAuth(app);const uid='cashier-'+randomUUID(),owner='owner-'+randomUUID(),other='other-'+randomUUID();
async function token(uid,role){await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(action,input,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/manageWhatsAppInvoiceDelivery',{method:'POST',headers,body:JSON.stringify({data:{action,input}})});return{ok:r.ok,body:await r.json()};}
function ok(r){assert.ok(r.ok,JSON.stringify(r.body));return r.body.result;}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code);}
try{
 const [t,m,o]=await Promise.all([token(uid,'cashier'),token(owner,'owner'),token(other,'cashier')]);
 assert.equal(ok(await call('configuration',null,m)).enabled,false);
 deny(await call('invoiceDeliveryStatus',{invoiceNo:'INV-DEMO'}),'UNAUTHENTICATED');
 deny(await call('invoiceDeliveryStatus',{invoiceNo:'INV-DEMO'},t),'PERMISSION_DENIED');
 assert.deepEqual(ok(await call('invoiceDeliveryStatus',{invoiceNo:'INV-DEMO'},m)),{state:'not_available',reason:'invoice-not-found'});
 deny(await call('configuration',null,t),'PERMISSION_DENIED');
 deny(await call('listInvoiceTemplates',null,t),'PERMISSION_DENIED');
 deny(await call('invoiceTemplateStatus',null,t),'PERMISSION_DENIED');
 deny(await call('submitInvoiceTemplate',{confirmed:true,expectedBody:INVOICE_TEMPLATE.body},t),'PERMISSION_DENIED');
 deny(await call('submitInvoiceTemplate',{confirmed:false,expectedBody:INVOICE_TEMPLATE.body},m),'INVALID_ARGUMENT');
 deny(await call('submitInvoiceTemplate',{confirmed:true},m),'INVALID_ARGUMENT');
 deny(await call('submitInvoiceTemplate',{confirmed:true,expectedBody:'Your WELLWITH invoice {{1}} is attached.'},m),'INVALID_ARGUMENT');
 deny(await call('submitInvoiceTemplate',{confirmed:true}),'UNAUTHENTICATED');
 deny(await call('permissionStatus',{customerId:null}),'UNAUTHENTICATED');
 const n='9000011234',phone='123456789',customerId='fixture',saleId='fixture';
 await db.doc('customers/'+customerId).set({status:'active',name:'Fixture',mobile:n,mobileNormalized:n});
 await db.doc('sales/'+saleId).set({createdBy:uid,status:'completed',channel:'store',invoiceNo:'INV-DEMO',createdAt:Timestamp.now(),customerId,customerMobile:n});
 assert.equal(ok(await call('permissionStatus',{customerId},t)).available,false);
 assert.deepEqual(ok(await call('invoiceDeliveryStatus',{invoiceNo:'INV-DEMO'},m)),{state:'not_queued',reason:'delivery-disabled'});
 // Only intake is enabled in synthetic emulator. Never configure delivery,
 // never access Meta or any real credentials.
 const register={saleId,invoiceNo:'INV-DEMO',customerId,mobile:n};
 deny(await call('queueSalesRegisterInvoice',register),'UNAUTHENTICATED');
 deny(await call('queueSalesRegisterInvoice',register,o),'PERMISSION_DENIED');
 deny(await call('queueSalesRegisterInvoice',{...register,to:'different'},m),'FAILED_PRECONDITION');
 assert.equal(ok(await call('queueSalesRegisterInvoice',{...register,mobile:'9000011236'},m)).reason,'invoice-changed');
 assert.equal(ok(await call('queueSalesRegisterInvoice',register,t)).reason,'delivery-disabled');
 const repeat={...register,requestId:randomUUID()};
 deny(await call('queueSalesRegisterResend',repeat),'UNAUTHENTICATED');
 deny(await call('queueSalesRegisterResend',repeat,o),'PERMISSION_DENIED');
 assert.equal(ok(await call('queueSalesRegisterResend',repeat,m)).reason,'original-not-sent');
 await db.doc('whatsappInvoiceConfig/intake').set({enabled:true,version:1,enabledAt:Timestamp.fromMillis(Date.now()-20000),phoneNumberId:phone,accountId:'123456790'});
 assert.equal(ok(await call('permissionStatus',{customerId},t)).state,'unrecorded');
 const req={saleId,requestId:randomUUID(),priorRevision:0,attested:true};
 deny(await call('recordInPersonPermission',req,o),'FAILED_PRECONDITION');
 const [a,b]=await Promise.all([call('recordInPersonPermission',req,t),call('recordInPersonPermission',req,t)]);assert.equal([ok(a),ok(b)].filter(x=>x.replayed).length,1);
 assert.equal(ok(await call('permissionStatus',{customerId},t)).state,'recorded');
 await db.doc('whatsappInvoiceStops/'+createHash('sha256').update(phone+':91'+n).digest('hex')).set({kind:'withdrawal'});
 assert.equal(ok(await call('permissionStatus',{customerId},t)).state,'opted_out');
 assert.equal((await db.collection('whatsappInvoiceOutbox').get()).size,0);assert.equal((await db.collection('whatsappInvoicePermissions').get()).size,1);
 assert.equal((await db.collection('whatsappInvoicePermissionReceipts').get()).size,1);
 const singleCustomer='single-transport-fixture',singleSale='single-transport-sale',mobile='9000011235',issued=Timestamp.now();
 await db.doc('customers/'+singleCustomer).set({status:'active',name:'Single invoice fixture',mobile,mobileNormalized:mobile});
 await db.doc('sales/'+singleSale).set({createdBy:uid,status:'completed',channel:'store',invoiceNo:'INV-ONCE',invoiceIssuedAt:issued,createdAt:issued,customerId:singleCustomer,customerMobile:mobile,paymentStatus:'paid',paidAmount:100,total:100,balanceDue:0});
 const oneReq={saleId:singleSale,requestId:randomUUID(),priorRevision:0,attested:true};
 deny(await call('recordInPersonInvoiceOnce',oneReq),'UNAUTHENTICATED');
 deny(await call('recordInPersonInvoiceOnce',oneReq,o),'FAILED_PRECONDITION');
 deny(await call('recordInPersonInvoiceOnce',{...oneReq,attested:false},t),'FAILED_PRECONDITION');
 assert.equal(ok(await call('recordInPersonInvoiceOnce',oneReq,t)).recorded,true);
 assert.equal(ok(await call('recordInPersonInvoiceOnce',oneReq,t)).replayed,true);
 assert.equal(ok(await call('permissionStatus',{customerId:singleCustomer},t)).state,'unrecorded');
 assert.equal((await db.doc('whatsappInvoiceSalePermissions/'+singleSale).get()).data().scope,'invoice-single');
 assert.equal((await db.doc('whatsappInvoicePermissions/'+singleCustomer).get()).exists,false);
 assert.equal((await db.collection('whatsappInvoiceOutbox').get()).size,0);
 console.log('PASS authenticated invoice consent transport: owner config scope, current own-bill explicit yes, exact replay, STOP, disabled delivery creates no outbox; single-invoice permission does not grant future bills');
}finally{await db.terminate();}
