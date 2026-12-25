import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-crm-auto-sequential';
const local=process.env.CRM_AUTO_LOCAL_HANDLER==='1';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
if(!local)assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const app=local?initializeApp({projectId}):initializeApp({projectId},'crm-auto-sequential'),db=getFirestore(app),auth=getAuth(app);
async function token(uid,role,status='active'){
 await db.doc('users/'+uid).set({role,status,displayName:'Synthetic '+uid});
 if(local)return uid;
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 const custom=await auth.createCustomToken(uid);
 const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;
}
async function call(data,token){
 if(local){
  const {assignUnassignedCrmLead}=await import('../lib/crm/assignUnassignedCrmLead.js');
  try{return {ok:true,body:{result:await assignUnassignedCrmLead.run({data,auth:token?{uid:token}:undefined})}};}
  catch(e){return {ok:false,body:{error:{status:String(e.code??'internal').replaceAll('-','_').toUpperCase(),message:e.message}}};}
 }
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/assignUnassignedCrmLead',{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};
}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code,JSON.stringify(r.body));}
try{
 const manager=await token('manager','manager'),marketing=await token('marketing','marketing'),caller=await token('caller','telecaller'),cashier=await token('cashier','cashier'),inactive=await token('inactive','owner','inactive');
 await token('staff1','telecaller');await token('staff2','telecaller');await token('inactive-staff','telecaller','inactive');
 const lead={createdAt:Timestamp.fromMillis(1000),createdBy:'manager',name:'Synthetic lead',mobile:'0000000001',stage:'new',estimatedValue:100,assignedToUid:'',assignedTo:'',priority:'high',source:'WhatsApp',customerId:'synthetic-customer',campaignId:'campaign',campaignCode:'CODE',campaignName:'Synthetic campaign',notes:'Synthetic notes',followUpDate:'2099-01-01'};
 await db.doc('marketingCampaigns/campaign').set({campaignCode:'CODE',name:'Synthetic campaign'});
 const refs=Object.fromEntries(['one','already','converted','lost','bad','untouched','race'].map(id=>[id,db.doc('leads/'+id)]));
 await refs.one.set(lead);await refs.already.set({...lead,assignedToUid:'staff2',assignedTo:'Synthetic staff2'});await refs.converted.set({...lead,stage:'converted'});await refs.lost.set({...lead,stage:'lost',lostReason:'price'});await refs.bad.set({...lead,campaignCode:'WRONG'});await refs.untouched.set(lead);await refs.race.set(lead);
 const d={leadId:'one',assigneeUid:'staff1',requestId:randomUUID()};
 deny(await call(d),'UNAUTHENTICATED');for(const t of [caller,cashier,inactive])deny(await call(d,t),'PERMISSION_DENIED');
 deny(await call({...d,extra:true},manager),'INVALID_ARGUMENT');
 deny(await call({...d,assigneeUid:'inactive-staff'},manager),'FAILED_PRECONDITION');
 deny(await call({...d,leadId:'bad'},manager),'FAILED_PRECONDITION');
 assert.deepEqual((await refs.one.get()).data(),lead);
 for(const id of ['already','converted','lost','missing']){
  const data={...d,leadId:id,requestId:randomUUID()};
  const r=await call(data,manager);assert.ok(r.ok);assert.deepEqual(r.body.result,{assigned:false,replayed:false});
  if(id==='already')await refs.already.update({assignedToUid:'',assignedTo:''});
  if(id==='missing')await db.doc('leads/missing').set(lead);
  const replay=await call(data,manager);assert.deepEqual(replay.body.result,{assigned:false,replayed:true});
  assert.equal((await db.doc('leads/'+id).collection('assignmentHistory').get()).size,0);
 }
 const results=await Promise.all([call(d,marketing),call(d,marketing)]);assert.ok(results.every(x=>x.ok),JSON.stringify(results.map(x=>x.body)));assert.equal(results.filter(x=>x.body.result.replayed).length,1);
 const updated=(await refs.one.get()).data(),history=await refs.one.collection('assignmentHistory').get();assert.equal(history.size,1);
 assert.deepEqual(updated,{...lead,assignedToUid:'staff1',assignedTo:'Synthetic staff1',lastAssignmentHistoryId:history.docs[0].id,updatedBy:'marketing',updatedAt:updated.updatedAt});
 assert.equal(history.docs[0].data().reason,'Automatic workload-balanced distribution from unassigned queue');
 assert.equal(history.docs[0].data().previousAssignedToUid,'');
 deny(await call({...d,assigneeUid:'staff2'},marketing),'ALREADY_EXISTS');
 const race=await Promise.all([call({...d,leadId:'race',requestId:randomUUID()},manager),call({...d,leadId:'race',assigneeUid:'staff2',requestId:randomUUID()},manager)]);
 assert.ok(race.every(x=>x.ok));assert.equal(race.filter(x=>x.body.result.assigned).length,1);assert.equal((await refs.race.collection('assignmentHistory').get()).size,1);
 await db.doc('users/marketing').update({status:'inactive'});deny(await call(d,marketing),'PERMISSION_DENIED');
 assert.deepEqual((await refs.untouched.get()).data(),lead);
 console.log((local?'PASS local handler':'PASS registered HTTP')+' sequential unassigned CRM item: skip replay, atomic race, roles, preserved fields');
}finally{await db.terminate();}
