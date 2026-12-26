import assert from 'node:assert/strict';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-pos-exhibition-conversion';
assert.equal(process.env.GCLOUD_PROJECT,projectId);assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'exhibition-conversion-test'),db=getFirestore(app),auth=getAuth(app);
async function token(uid,role,status='active'){
 await db.doc('users/'+uid).set({role,status,displayName:'Synthetic '+uid});
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 const custom=await auth.createCustomToken(uid);
 const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;
}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/reconcilePosExhibitionConversion',{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code,JSON.stringify(r.body));}
try{
 const uid='synthetic-manager',manager=await token(uid,'manager'),other=await token('synthetic-other','manager'),cashier=await token('synthetic-cashier','cashier'),inactive=await token('synthetic-inactive','owner','inactive');
 const customer={name:'Synthetic customer',mobile:'+91 0000000001',mobileNormalized:'0000000001'},customerRef=db.doc('customers/customer-one');
 await customerRef.set(customer);
 const sale={createdBy:uid,createdAt:Timestamp.now(),status:'completed',channel:'exhibition',transactionChannel:'exhibition',acquisitionSource:'exhibition',invoiceNo:'EX-2026-27/000001',customerId:'customer-one',customerName:'Synthetic customer',customerMobile:'+91 0000000001',customerAlternateMobile:'',exhibitionId:'event-one',exhibitionName:'Synthetic Event',exhibitionVenue:'Synthetic Venue',exhibitionCity:'Synthetic City',exhibitionStartDate:'2026-12-25',items:[{productName:'Synthetic item'}],subtotal:150,total:150};
 const s1=db.doc('sales/sale-one'),s2=db.doc('sales/sale-two'),lead=db.doc('leads/exh_event-one_customer-one'),stock=db.doc('inventoryBatches/synthetic-stock');
 await s1.set(sale);await stock.set({remainingQty:9});
 deny(await call({saleId:'sale-one'}),'UNAUTHENTICATED');
 for(const t of [other,cashier,inactive])deny(await call({saleId:'sale-one'},t),'PERMISSION_DENIED');
 deny(await call({saleId:'sale-one',estimatedValue:200},manager),'INVALID_ARGUMENT');
 const dup=db.doc('sales/duplicate');await dup.set(sale);deny(await call({saleId:'sale-one'},manager),'FAILED_PRECONDITION');await dup.delete();
 await s1.update({status:'cancelled'});deny(await call({saleId:'sale-one'},manager),'FAILED_PRECONDITION');await s1.set(sale);
 await customerRef.update({mobile:'0000000002'});deny(await call({saleId:'sale-one'},manager),'FAILED_PRECONDITION');await customerRef.set(customer);
 for(const collection of ['salesReturns','customerCreditNotes','salesEditHistory']){
  const history=db.doc(collection+'/linked-adjustment');await history.set({saleId:'sale-one'});
  deny(await call({saleId:'sale-one'},manager),'FAILED_PRECONDITION');
  assert.equal((await lead.get()).exists,false);assert.equal((await db.collection('posExhibitionConversionRequests').get()).size,0);
  assert.deepEqual((await history.get()).data(),{saleId:'sale-one'});await history.delete();
 }
 assert.equal((await lead.get()).exists,false);
 const first=await Promise.all([call({saleId:'sale-one'},manager),call({saleId:'sale-one'},manager)]);assert.ok(first.every(x=>x.ok),JSON.stringify(first));
 assert.equal(first.filter(x=>x.body.result.replayed).length,1);
 const l1=(await lead.get()).data();assert.equal(l1.estimatedValue,150);assert.equal(l1.stage,'converted');assert.equal(l1.assignedToUid,uid);assert.deepEqual(l1.convertedInvoiceNos,[sale.invoiceNo]);
 const second={...sale,createdAt:Timestamp.fromMillis(sale.createdAt.toMillis()+1),invoiceNo:'EX-2026-27/000002',subtotal:80,total:80};await s2.set(second);
 assert.ok((await call({saleId:'sale-two'},manager)).ok);const l2=(await lead.get()).data();assert.equal(l2.estimatedValue,230);assert.deepEqual(l2.convertedInvoiceNos,[sale.invoiceNo,second.invoiceNo]);assert.equal(l2.latestSaleId,'sale-two');
 assert.ok((await call({saleId:'sale-one'},manager)).body.result.replayed);assert.deepEqual((await lead.get()).data(),l2);
 const s3=db.doc('sales/sale-three');await s3.set({...sale,invoiceNo:'EX-2026-27/000003',lastEditHistoryId:'synthetic-edit'});deny(await call({saleId:'sale-three'},manager),'FAILED_PRECONDITION');
 const stale=db.doc('sales/stale'),staleData={...sale,createdAt:Timestamp.fromMillis(sale.createdAt.toMillis()-1000),invoiceNo:'EX-2026-27/000004'};
 await stale.set(staleData);deny(await call({saleId:'stale'},manager),'FAILED_PRECONDITION');assert.deepEqual((await stale.get()).data(),staleData);assert.deepEqual((await lead.get()).data(),l2);
 const legacy=db.doc('sales/legacy-counted'),legacyData={...sale,createdAt:Timestamp.fromMillis(sale.createdAt.toMillis()+2),invoiceNo:'EX-2026-27/000005'};
 await legacy.set(legacyData);
 // Simulate the prior client transaction having already counted the invoice.
 await lead.update({estimatedValue:380,latestInvoiceNo:legacyData.invoiceNo,latestSaleId:'legacy-counted',convertedInvoiceNos:[...l2.convertedInvoiceNos,legacyData.invoiceNo]});
 const counted=(await lead.get()).data();assert.ok((await call({saleId:'legacy-counted'},manager)).ok);assert.deepEqual((await lead.get()).data(),counted);assert.deepEqual((await legacy.get()).data(),legacyData);
 await db.doc('users/'+uid).update({status:'inactive'});deny(await call({saleId:'sale-two'},manager),'PERMISSION_DENIED');
 assert.deepEqual((await s1.get()).data(),sale);assert.deepEqual((await s2.get()).data(),second);assert.deepEqual((await customerRef.get()).data(),customer);assert.equal((await stock.get()).data().remainingQty,9);
 assert.equal((await db.collection('posExhibitionConversionRequests').get()).size,3);
 assert.equal((await db.collection('leads').get()).size,1);
 console.log('PASS registered HTTP exhibition conversion: derived completed sale, repeat sales and exact replay, narrow manager role, linked adjustments, late invoices and pre-counted legacy recovery, unchanged stock/customer/sales');
}finally{await db.terminate();}
