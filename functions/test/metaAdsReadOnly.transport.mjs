import assert from 'node:assert/strict';
import express from 'express';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const project='demo-meta-ads-readonly';
assert.equal(process.env.GCLOUD_PROJECT,project);assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:18994');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18995');
const secret='synthetic-readonly-token-transport';process.env.META_ADS_READ_TOKEN=secret;
const nativeFetch=fetch,providerCalls=[];let accountMismatch=false,scopeMismatch=false,employeeScope=false;
globalThis.fetch=async(url,o)=>{const u=new URL(url instanceof Request?url.url:url);if(u.hostname==='127.0.0.1'||u.hostname==='localhost')return nativeFetch(url,o);assert.equal(u.origin,'https://graph.facebook.com');assert.equal(o.method,'GET');assert.equal(o.headers.Authorization,'Bearer '+secret);assert.ok(!u.href.includes(secret));providerCalls.push(u.pathname);
 if(u.pathname.endsWith('/me/permissions'))return Response.json({data:[{permission:'ads_read',status:'granted'},{permission:'public_profile',status:'granted'},...(employeeScope?['business_management','whatsapp_business_management','whatsapp_business_messaging'].map(permission=>({permission,status:'granted'})):[]),...(scopeMismatch?[{permission:'ads_management',status:'granted'}]:[])]});
 if(u.pathname.endsWith('/act_948979444888034'))return Response.json({id:'act_948979444888034',account_id:'948979444888034',currency:accountMismatch?'USD':'INR',timezone_name:'Asia/Kolkata'});
 if(u.pathname.endsWith('/campaigns'))return Response.json({data:[{id:'123',account_id:'948979444888034',name:'Synthetic campaign',effective_status:'ACTIVE'}]});
 if(u.pathname.endsWith('/adsets'))return Response.json({data:[{id:'124',account_id:'948979444888034',campaign_id:'123',daily_budget:'20000'}]});
 if(u.pathname.endsWith('/ads'))return Response.json({data:[{id:'125',account_id:'948979444888034',campaign_id:'123',adset_id:'124',effective_status:'PAUSED'}]});
 assert.ok(u.pathname.endsWith('/act_948979444888034/insights'));return Response.json({data:[{account_id:'948979444888034',account_currency:'INR',date_start:'2026-01-01',date_stop:'2026-01-01',spend:'12.345678',impressions:'100',clicks:'2'}]});
};
const registered=await import('../lib/index.js');assert.equal(typeof registered.readMetaAdsInsights,'function');
const app=initializeApp({projectId:project},'meta-transport'),db=getFirestore(app),auth=getAuth(app);
const server=express();server.use(express.json());server.post('/readMetaAdsInsights',registered.readMetaAdsInsights);const listener=server.listen(18996,'127.0.0.1');
async function login(uid,claims,profile){const email=uid+'@example.invalid',password='FixtureOnly!123';await auth.createUser({uid,email,password});await auth.setCustomUserClaims(uid,claims);if(profile)await db.doc('users/'+uid).set(profile);const r=await nativeFetch('http://127.0.0.1:18994/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});const d=await r.json();assert.ok(r.ok&&d.idToken);return d.idToken;}
const input={start:'2026-01-01',end:'2026-01-01',level:'account'};
async function call(token,data=input){const r=await nativeFetch('http://127.0.0.1:18996/readMetaAdsInsights',{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({data})});return{ok:r.ok,body:await r.json()};}
const deny=(r,code)=>{assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code);assert.ok(!JSON.stringify(r.body).includes(secret));};const ok=r=>{assert.ok(r.ok,JSON.stringify(r.body));return r.body.result;};
try{const owner=await login('fixture-owner',{role:'owner'},{role:'owner',status:'active'}),admin=await login('fixture-admin',{role:'super_admin'},{role:'super_admin',status:'active'}),marketing=await login('fixture-marketing',{role:'marketing'},{role:'marketing',status:'active'}),stale=await login('fixture-stale',{role:'owner'},{role:'manager',status:'active'}),inactive=await login('fixture-inactive',{role:'super_admin'},{role:'super_admin',status:'inactive'}),customer=await login('customer_fixture',{wellwithCustomer:true,customerId:'fixture'});
 deny(await call(null),'UNAUTHENTICATED');for(const x of [marketing,stale,inactive,customer])deny(await call(x),'PERMISSION_DENIED');deny(await call(owner,{...input,accountId:'other'}),'INVALID_ARGUMENT');assert.equal(providerCalls.length,0);
 const before=(await db.collection('users').get()).docs.map(x=>[x.id,x.data()]);
 for(const x of [owner,admin]){employeeScope=x===admin;const got=ok(await call(x));assert.equal(got.source,'meta_ads_read_only');assert.equal(got.accountId,'948979444888034');assert.equal(JSON.parse(got.accountRaw).data[0].spend,'12.345678');assert.ok(!JSON.stringify(got).includes(secret));}
 assert.equal(providerCalls.length,6);
 scopeMismatch=true;deny(await call(owner),'FAILED_PRECONDITION');assert.equal(providerCalls.length,7);scopeMismatch=false;accountMismatch=true;deny(await call(owner),'FAILED_PRECONDITION');assert.equal(providerCalls.length,9);accountMismatch=false;
 deny(await call(marketing,{action:'catalogue'}),'PERMISSION_DENIED');deny(await call(owner,{action:'catalogue',fields:'other'}),'INVALID_ARGUMENT');assert.equal(providerCalls.length,9);
 const cat=ok(await call(owner,{action:'catalogue'}));assert.equal(cat.source,'meta_ads_catalogue_read_only');assert.equal(cat.rows.length,3);assert.equal(cat.rows[1].daily_budget,'20000');assert.equal(providerCalls.length,14);assert.ok(!JSON.stringify(cat).includes(secret));
 assert.deepEqual((await db.collection('users').get()).docs.map(x=>[x.id,x.data()]),before);assert.deepEqual((await db.listCollections()).map(x=>x.id),['users']);
 console.log('PASS registered callable HTTP, actual Auth/Firestore, owner/super_admin only, credentials/foreign scope denied, exact account, no application writes, synthetic provider only');
}finally{await new Promise(resolve=>listener.close(resolve));await db.terminate();await deleteApp(app);globalThis.fetch=nativeFetch;delete process.env.META_ADS_READ_TOKEN;}
