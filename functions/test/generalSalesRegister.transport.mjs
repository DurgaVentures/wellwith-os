import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-feature-access-foundation';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'sales-general-transport'),db=getFirestore(app),auth=getAuth(app);
const roles=['super_admin','owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller'];
const day='2025-03-23',data={date:day,page:0};
const list={action:'list',from:'',to:'',page:0,channel:'all',payment:'all',status:'all',term:''},summary={action:'summary',from:day,to:day};
async function token(role,status='active'){
 const uid='general-sales-'+randomUUID();
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 await db.doc('users/'+uid).set({role,status});
 const custom=await auth.createCustomToken(uid,{role});
 const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await r.json();assert.ok(r.ok&&idToken);return {uid,idToken};
}
async function call(input,token,name='readGeneralSalesRegister'){
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+name,{method:'POST',headers,body:JSON.stringify({data:input})});return {ok:r.ok,body:await r.json()};
}
try{
 const batch=db.batch();
 for(let i=0;i<51;i++)batch.set(db.doc('sales/general-sales-fixture-'+String(i).padStart(3,'0')),{invoiceNo:'INV-2025-26/'+String(i+1).padStart(6,'0'),saleDate:day,createdAt:new Date('2025-03-23T00:00:00Z'),status:'completed',channel:'store',paymentMode:'Cash',total:10.01,paidAmount:10.01,balanceDue:0,customerName:'FORBIDDEN-PII',customerMobile:'9876543210',customerId:'FORBIDDEN-CUSTOMER',items:[{unitCost:4.01,quantity:2,productName:'FORBIDDEN-PRODUCT'}],paymentTerminal:{transactionReference:'FORBIDDEN-PAYMENT'},createdBy:'FORBIDDEN-USER'});
 batch.set(db.doc('sales/general-sales-other-date'),{invoiceNo:'INV-111',saleDate:'2025-03-24',createdAt:new Date('2025-03-24T00:00:00Z'),status:'completed',total:99999});await batch.commit();
 const unauthed=await call(data);assert.equal(unauthed.ok,false);assert.equal(unauthed.body.error?.status,'UNAUTHENTICATED');
 const tokens={};
 for(const role of roles){
  const t=tokens[role]=await token(role),r=await call(data,t.idToken);assert.ok(r.ok,role+': '+JSON.stringify(r.body));
  assert.equal(r.body.result.rows.length,50);assert.equal(r.body.result.nextPage,1);
  assert.deepEqual(r.body.result.totals,{grossPaise:50050,count:50,unknown:0});
  for(const row of r.body.result.rows)assert.deepEqual(Object.keys(row).sort(),['channel','date','invoiceNo','paymentMode','status','totalPaise']);
  assert.doesNotMatch(JSON.stringify(r.body),/FORBIDDEN|9876543210|general-sales-fixture/);
  const l=await call({...list,from:day,to:day},t.idToken);assert.ok(l.ok,role+': '+JSON.stringify(l.body));
  assert.equal(l.body.result.rows.length,50);assert.equal(l.body.result.nextPage,1);assert.equal(l.body.result.rows[0].units,2);assert.equal(l.body.result.examined,50);
  for(const row of l.body.result.rows)assert.deepEqual(Object.keys(row).sort(),['channel','date','invoiceNo','paymentMode','status','totalPaise','units']);
  assert.doesNotMatch(JSON.stringify(l.body),/FORBIDDEN|9876543210|general-sales-fixture/);
  const sums=await call(summary,t.idToken);assert.ok(sums.ok,role+': '+JSON.stringify(sums.body));
  assert.equal(sums.body.result.complete,true);assert.equal(sums.body.result.summaryByChannel.all.todayGross,51051);assert.equal(sums.body.result.summaryByChannel.store.cash,51051);assert.equal(sums.body.result.summaryByChannel.online.todayGross,0);
  }
 const admin=tokens.super_admin.idToken, target=tokens.hr.uid;
 async function change(key,value){
  const view=await call({operation:'read',kind:'user',target},admin,'manageStaffFeaturePolicies');assert.ok(view.ok,JSON.stringify(view.body));
  const result=await call({operation:'save',kind:'user',target,role:'hr',key,value,expectedRevision:view.body.result.revision,requestId:randomUUID()},admin,'manageStaffFeaturePolicies');assert.ok(result.ok,JSON.stringify(result.body));return result.body.result;
 }
 await change('sales.general_totals',false);
 const rowsOnly=await call(data,tokens.hr.idToken);assert.ok(rowsOnly.ok);assert.equal(rowsOnly.body.result.rows.length,50);assert.equal(Object.hasOwn(rowsOnly.body.result,'totals'),false);
 const noSummary=await call(summary,tokens.hr.idToken);assert.equal(noSummary.ok,false);assert.equal(noSummary.body.error?.status,'PERMISSION_DENIED');
 await change('sales.general',false);
 await change('sales.general_totals',true);
 const blocked=await call(data,tokens.hr.idToken);assert.equal(blocked.ok,false);assert.equal(blocked.body.error?.status,'PERMISSION_DENIED');
 await change('sales.general',null);await change('sales.general_totals',null);
 const t=tokens.hr.idToken;
 const recent=await call(list,t);assert.ok(recent.ok);assert.equal(recent.body.result.rows[0].invoiceNo,'INV-111');
 const match=await call({...list,from:day,to:day,channel:'store',payment:'Cash',status:'completed',term:'inv-2025-26'},t);assert.ok(match.ok);assert.equal(match.body.result.rows.length,50);
 const privateSearch=await call({...list,from:day,to:day,term:'FORBIDDEN-PII'},t);assert.ok(privateSearch.ok);assert.equal(privateSearch.body.result.rows.length,0);assert.equal(privateSearch.body.result.nextPage,1);
 const filtered=await call({...list,from:day,to:day,payment:'UPI'},t);assert.ok(filtered.ok);assert.equal(filtered.body.result.rows.length,0);
 const capped=await call({...list,from:'2023-01-01',to:'2025-01-01'},t);assert.equal(capped.ok,false);assert.equal(capped.body.error?.status,'INVALID_ARGUMENT');
 const oneSide=await call({...list,from:day},t);assert.ok(oneSide.ok);assert.equal(oneSide.body.result.scopeLimited,true);assert.equal(oneSide.body.result.scopeFrom,day);assert.equal(oneSide.body.result.scopeTo,'2026-03-23');
  const last=await call({...data,page:1},t);assert.ok(last.ok);assert.equal(last.body.result.rows.length,1);assert.equal(last.body.result.nextPage,null);assert.equal(last.body.result.capped,false);assert.equal(last.body.result.totals.grossPaise,1001);
 const bad=await call({...data,includeCosts:true},t);assert.equal(bad.ok,false);assert.equal(bad.body.error?.status,'INVALID_ARGUMENT');
 // Existing raw invoice protection remains; safe HR projection adds no raw rule grants.
 const raw=await fetch('http://127.0.0.1:8080/v1/projects/'+projectId+'/databases/(default)/documents/sales/general-sales-fixture-000',{headers:{Authorization:'Bearer '+t}});assert.equal(raw.status,403);
 const inactive=await token('cashier','inactive'),denied=await call(data,inactive.idToken);assert.equal(denied.ok,false);assert.equal(denied.body.error?.status,'PERMISSION_DENIED');
 await db.doc('users/'+tokens.hr.uid).update({status:'inactive'});const revoked=await call(data,t);assert.equal(revoked.ok,false);assert.equal(revoked.body.error?.status,'PERMISSION_DENIED');
 assert.equal((await db.collection('sales').where('saleDate','==',day).get()).size,51);
 console.log('General register: 10 active roles, date/filters/list/summary, exact tender totals, isolated projection, privacy search, pagination, raw HR denial, invalid input, inactive, dependency denial, totals override and revocation passed.');
} finally {await db.terminate();await deleteApp(app);}
