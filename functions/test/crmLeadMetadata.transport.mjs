import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {legacyLeadMetadataSnapshot} from '../lib/crm/legacyLeadMetadataSnapshot.js';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-crm-metadata';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
const localHandler=process.env.CRM_METADATA_LOCAL_HANDLER==='1';
if(!localHandler)assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=localHandler?initializeApp({projectId}):initializeApp({projectId},'crm-metadata-transport'),db=getFirestore(app),auth=getAuth(app);
async function token(role,uid,status='active'){
 await db.doc('users/'+uid).set({role,status,displayName:'Synthetic '+uid});
 if(localHandler)return uid;
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 const custom=await auth.createCustomToken(uid);
 const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;
}
async function call(data,token){
 if(localHandler){
  const {saveCrmLeadMetadata}=await import('../lib/crm/saveCrmLeadMetadata.js');
  try{return {ok:true,body:{result:await saveCrmLeadMetadata.run({data,auth:token?{uid:token}:undefined})}};}
  catch(e){return {ok:false,body:{error:{status:String(e.code??'internal').replaceAll('-','_').toUpperCase(),message:e.message}}};}
 }
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/saveCrmLeadMetadata',{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};
}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code,JSON.stringify(r.body));}
const ver=v=>String(v.seconds)+':'+String(v.nanoseconds);
try{
 const manager=await token('manager','synthetic-manager'),marketing=await token('marketing','synthetic-marketing'),caller=await token('telecaller','synthetic-assigned'),other=await token('telecaller','synthetic-other'),cashier=await token('cashier','synthetic-cashier'),inactive=await token('owner','synthetic-inactive','inactive');
 const original={createdAt:Timestamp.fromMillis(1000),updatedAt:new Timestamp(2,123000),createdBy:'synthetic-manager',updatedBy:'synthetic-manager',name:'Synthetic lead',mobile:'0000000001',alternateMobile:'0000000002',stage:'converted',estimatedValue:100,assignedTo:'Synthetic synthetic-assigned',assignedToUid:'synthetic-assigned',customerId:'synthetic-customer',campaignId:'campaign-one',campaignCode:'CODE',campaignName:'Campaign',source:'WhatsApp',priority:'high',followUpDate:'2026-12-25',latestInvoiceNo:'SYNTHETIC',convertedInvoiceNos:['SYNTHETIC'],callCount:5,notes:'old',address:'old',pincode:'123456'};
 const target=db.doc('leads/test-lead'),unrelated=db.doc('leads/unrelated');
 await db.doc('marketingCampaigns/campaign-one').set({campaignCode:'CODE',name:'Campaign'});
 await target.set(original);await unrelated.set(original);
 const d={requestId:randomUUID(),leadId:'test-lead',expectedVersion:ver(original.updatedAt),patch:{notes:'Synthetic edit',address:'Synthetic address',pincode:'654321',email:'synthetic@example.test',postOffice:'Synthetic PO',interest:'Synthetic interest',city:'Synthetic city',state:'Synthetic state'}};
 deny(await call(d),'UNAUTHENTICATED');
 for(const t of [inactive,other])deny(await call(d,t),'PERMISSION_DENIED');
 for(const field of ['name','mobile','alternateMobile','customerId','stage','source','priority','assignedToUid','estimatedValue','campaignId','followUpDate','convertedInvoiceNos','updatedBy'])deny(await call({...d,patch:{[field]:'forbidden'}},manager),'INVALID_ARGUMENT');
 for(const patch of [{pincode:'123'},{email:'not-email'},{notes:1},{notes:' untrimmed '},{__proto__:null},{}])deny(await call({...d,patch},manager),'INVALID_ARGUMENT');
 deny(await call({...d,expectedVersion:'2:123001'},manager),'FAILED_PRECONDITION');
 await db.doc('marketingCampaigns/campaign-one').update({name:'Changed'});
 deny(await call(d,manager),'FAILED_PRECONDITION');await db.doc('marketingCampaigns/campaign-one').update({name:'Campaign'});
 await target.update({estimatedValue:-1});deny(await call(d,manager),'FAILED_PRECONDITION');await target.update({estimatedValue:100});
 assert.deepEqual((await target.get()).data(),original);
 assert.equal((await db.collection('crmLeadMetadataRequests').get()).size,0);
 const results=await Promise.all([call(d,caller),call(d,caller)]);assert.ok(results.every(x=>x.ok),JSON.stringify(results.map(x=>x.body)));
 assert.equal(results.filter(x=>x.body.result.replayed).length,1);
 const changed=(await target.get()).data();
 const expected={...original,...d.patch,updatedAt:changed.updatedAt,updatedBy:'synthetic-assigned'};
 assert.deepEqual(changed,expected);
 assert.notEqual(ver(changed.updatedAt),d.expectedVersion);
 assert.deepEqual((await unrelated.get()).data(),original);
 deny(await call({...d,patch:{...d.patch,notes:'different'}},caller),'ALREADY_EXISTS');
 deny(await call({...d,requestId:randomUUID()},manager),'FAILED_PRECONDITION');
 await db.doc('users/synthetic-assigned').update({status:'inactive'});deny(await call(d,caller),'PERMISSION_DENIED');
 await db.doc('users/synthetic-assigned').update({status:'active'});
 await target.update({assignedToUid:'synthetic-other'});deny(await call(d,caller),'PERMISSION_DENIED');
 const second={...d,requestId:randomUUID(),expectedVersion:ver(changed.updatedAt),patch:{notes:'Management edit'}};
 const success=await call(second,marketing);assert.ok(success.ok,JSON.stringify(success.body));
 assert.equal((await target.get()).data().notes,'Management edit');
 assert.equal((await db.collection('crmLeadMetadataRequests').get()).size,2);
 const cashierPatch={...d,leadId:'unrelated',requestId:randomUUID(),patch:{notes:'Cashier operational note'}};
 const c=await call(cashierPatch,cashier);assert.ok(c.ok,JSON.stringify(c.body));
 const changedOther=(await unrelated.get()).data();assert.equal(changedOther.notes,'Cashier operational note');
 assert.equal(changedOther.assignedToUid,original.assignedToUid);assert.equal(changedOther.latestInvoiceNo,original.latestInvoiceNo);
 deny(await call({...cashierPatch,requestId:randomUUID(),patch:{assignedToUid:'synthetic-cashier'}},cashier),'INVALID_ARGUMENT');
 const legacy={...original};delete legacy.updatedAt;
 const legacyRef=db.doc('leads/legacy-lead');await legacyRef.set(legacy);
 const legacyVersion='legacy-sha256:'+createHash('sha256').update(legacyLeadMetadataSnapshot(legacy)).digest('hex');
 const ld={leadId:'legacy-lead',requestId:randomUUID(),expectedVersion:legacyVersion,patch:{notes:'Legacy note'}};
 deny(await call(ld,cashier),'PERMISSION_DENIED');deny(await call(ld,other),'PERMISSION_DENIED');deny(await call(ld,inactive),'PERMISSION_DENIED');
 deny(await call({...ld,leadId:'unrelated'},manager),'FAILED_PRECONDITION');
 await legacyRef.update({notes:'changed elsewhere'});deny(await call(ld,manager),'FAILED_PRECONDITION');
 await legacyRef.update({notes:legacy.notes});await legacyRef.update({stage:'lost',lostReason:'Synthetic lost'});deny(await call(ld,manager),'FAILED_PRECONDITION');
 await legacyRef.set(legacy);
 deny(await call({...ld,patch:{mobile:'forbidden'}},manager),'INVALID_ARGUMENT');
 const legacyResults=await Promise.all([call(ld,caller),call(ld,caller)]);assert.ok(legacyResults.every(x=>x.ok),JSON.stringify(legacyResults));
 assert.equal(legacyResults.filter(x=>x.body.result.replayed).length,1);
 const afterLegacy=(await legacyRef.get()).data();assert.deepEqual(afterLegacy,{...legacy,notes:'Legacy note',updatedAt:afterLegacy.updatedAt,updatedBy:'synthetic-assigned'});
 deny(await call({...ld,requestId:randomUUID()},manager),'FAILED_PRECONDITION');
 deny(await call({...ld,patch:{notes:'different'}},caller),'ALREADY_EXISTS');
 const legacyBad=db.doc('leads/legacy-bad');await legacyBad.set({...legacy,createdAt:'bad'});
 deny(await call({...ld,leadId:'legacy-bad',requestId:randomUUID()},manager),'FAILED_PRECONDITION');
 console.log((localHandler?'PASS local handler':'PASS registered HTTP')+' CRM lead metadata: authenticated scope, exact version and retry, revocation and reassignment, protected field preservation');
}finally{await db.terminate();}
