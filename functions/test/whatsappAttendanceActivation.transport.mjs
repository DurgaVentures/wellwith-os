import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-wa-present-activation';
assert.equal(process.env.GCLOUD_PROJECT,projectId);assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'present-owner-transport'),db=getFirestore(app),auth=getAuth(app),runtime=db.doc('whatsappWorkflowRuntime/crmLead');
const draftId=randomUUID(),definition={name:'Synthetic incoming CRM recipe',trigger:{kind:'message_received',match:'',template:''},requireConsent:false,steps:[{kind:'create_crm_lead',value:'default',language:''}]};
const hash=s=>createHash('sha256').update(s).digest('hex');
async function login(role,status='active'){
 const uid=role+'-'+randomUUID();await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-pass'});await db.doc('users/'+uid).set({role,status});
 const token=await auth.createCustomToken(uid);
 const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,returnSecureToken:true})});
 const {idToken}=await r.json();assert.ok(r.ok&&idToken);return {uid,idToken};
}
async function call(data,token,fn='manageWhatsAppCrmLeadWorkflow'){
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+fn,{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};
}
function ok(r){assert.ok(r.ok,JSON.stringify(r.body));return r.body.result;}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code);}
try{
 const [owner,peer,manager,caller,inactive]=await Promise.all([login('owner'),login('owner'),login('manager'),login('telecaller'),login('owner','inactive')]);
 const t=owner.idToken;
 ok(await call({action:'save',id:draftId,revision:0,definition},t,'manageWhatsAppWorkflowDrafts'));
 const enable={action:'enable',draftId,draftRevision:1,expectedVersion:0,requestId:randomUUID()};
 deny(await call(enable),'UNAUTHENTICATED');deny(await call(enable,manager.idToken),'PERMISSION_DENIED');
 assert.equal(ok(await call(enable,t)).routingMode,undefined);const before=(await runtime.get()).data();assert.equal(before.enabled,true);
 // Existing default-deny rules must keep runtime and receipts inaccessible even to Owner clients.
 const runtimeUrl='http://127.0.0.1:8080/v1/projects/'+projectId+'/databases/(default)/documents/whatsappWorkflowRuntime/crmLead';
 const clientHeaders={Authorization:'Bearer '+t,'Content-Type':'application/json'};
 assert.equal((await fetch(runtimeUrl,{headers:clientHeaders})).status,403);
 assert.equal((await fetch(runtimeUrl,{method:'PATCH',headers:clientHeaders,body:JSON.stringify({fields:{enabled:{booleanValue:false}}})})).status,403);
 const on={action:'setRoutingMode',routingMode:'present_round_robin',expectedVersion:1,requestId:randomUUID()};
 for(const u of [manager,caller,inactive])deny(await call(on,u.idToken),'PERMISSION_DENIED');
 deny(await call({...on,force:true},t),'INVALID_ARGUMENT');
 const result=ok(await call(on,t));assert.equal(result.applied.routingMode,'present_round_robin');assert.equal(result.version,2);
 const replay=ok(await call(on,t));assert.equal(replay.replayed,true);assert.deepEqual(result.applied,replay.applied);
 const receipt=(await db.collection('whatsappWorkflowActivationReceipts').doc(hash(owner.uid+':'+on.requestId)).get()).data();
 assert.equal(receipt.before.routingMode,'legacy_default');assert.equal(receipt.after.routingMode,'present_round_robin');assert.equal(receipt.actorUid,owner.uid);
 const active=(await runtime.get()).data();for(const k of ['enabled','draftId','draftRevision','enabledBy','enabledAt'])assert.deepEqual(active[k],before[k]);
 await db.doc('users/'+owner.uid).update({status:'inactive'});deny(await call({...on,expectedVersion:2,requestId:randomUUID(),routingMode:'legacy_default'},t),'PERMISSION_DENIED');
 const stale={...on,expectedVersion:2,requestId:randomUUID(),routingMode:'legacy_default'};
 const staleBefore=(await runtime.get()).data();
 const staleResult=await call(stale,peer.idToken);deny(staleResult,'FAILED_PRECONDITION');assert.match(staleResult.body.error.message,/Active workflow owner needs review/);
 assert.deepEqual((await runtime.get()).data(),staleBefore);
 assert.equal((await db.collection('whatsappWorkflowActivationReceipts').doc(hash(peer.uid+':'+stale.requestId)).get()).exists,false);
 await db.doc('users/'+owner.uid).update({status:'active'});
 const off={action:'setRoutingMode',routingMode:'legacy_default',expectedVersion:2,requestId:randomUUID()};
 const stop={action:'disable',expectedVersion:2,requestId:randomUUID()};
 const race=await Promise.all([call(off,t),call(stop,t)]);assert.equal(race.filter(r=>r.ok).length,1);deny(race.find(r=>!r.ok),'ABORTED');
 const state=(await runtime.get()).data();assert.equal(state.version,3);
 const saved=ok(await call({action:'status'},t));assert.equal(saved.version,3);assert.equal(saved.enabled,state.enabled);
 for(const coll of ['leads','customers','whatsappConversations','whatsappWorkflowRuns','staffShiftSessions','staffLunchSessions','sales'])assert.equal((await db.collection(coll).get()).size,0);
 console.log('Owner-only registered mode activation, audit, replay, role change, stale-race, no lead/attendance/message data PASS');
}finally{await db.terminate();}
