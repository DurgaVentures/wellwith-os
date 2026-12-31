import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-crm-stage3-transport';assert.equal(process.env.GCLOUD_PROJECT,projectId);assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const app=initializeApp({projectId},'crm-stage3'),db=getFirestore(app),auth=getAuth(app);
async function token(uid,role,active=true){await auth.createUser({uid});await auth.setCustomUserClaims(uid,{role});await db.doc('users/'+uid).set({role,status:active?'active':'inactive'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function rpc(fn,data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+fn,{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};}
const ok=r=>{assert.ok(r.ok,JSON.stringify(r.body));return r.body.result;},deny=(r,code)=>{assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);};
try{
 const [owner,caller,other,inactive]=await Promise.all([token('owner','owner'),token('caller','telecaller'),token('other','telecaller'),token('inactive','owner',false)]);
 const now=Date.now();await db.doc('products/eligible').set({name:'Synthetic eligible product',sku:'P1',status:'active',reorderDays:28,reorderDaysUpdatedAt:Timestamp.fromMillis(now-1000)});await db.doc('leads/fixture').set({leadNo:'LD-01',name:'Synthetic',mobile:'9000070000',stage:'new',assignedToUid:'caller',followUpDate:'',createdAt:Timestamp.fromMillis(now-1000)});
 deny(await rpc('manageCrmAutomation',{action:'status'},caller),'PERMISSION_DENIED');deny(await rpc('manageCrmAutomation',{action:'status'},inactive),'PERMISSION_DENIED');
 const initial=ok(await rpc('manageCrmAutomation',{action:'status'},owner));assert.equal(initial.ready,false);assert.equal(initial.roundRobinWorkloadEnabled,false);assert.equal(initial.staleEnabled,false);assert.equal(initial.overdueEnabled,false);assert.equal(initial.reorderEnabled,false);assert.deepEqual(initial.featureAvailability,{roundRobinWorkload:true,reorder:true,stale:false,overdue:false});assert.match(initial.schedulerHold,/deployment not verified/);assert.equal(initial.productReorderPolicy,'product_master');assert.equal(initial.products[0].reorderDays,28);
 const request={action:'save',requestId:randomUUID(),expectedVersion:0,roundRobinWorkloadEnabled:true,staleEnabled:false,overdueEnabled:false,reorderEnabled:false,staleSlaMinutes:30,reorderDays:28,eligibleProductIds:[]};
 const results=await Promise.all([rpc('manageCrmAutomation',request,owner),rpc('manageCrmAutomation',request,owner)]);assert.equal(results.map(ok).filter(x=>x.replayed).length,1);
 const workload=ok(await rpc('manageCrmAutomation',{action:'status'},owner));assert.equal(workload.ready,true);assert.equal(workload.roundRobinWorkloadEnabled,true);assert.equal(workload.staleEnabled,false);assert.equal(workload.overdueEnabled,false);assert.equal(workload.reorderEnabled,false);
 deny(await rpc('manageCrmAutomation',{...request,reorderDays:29},owner),'ALREADY_EXISTS');
 const heldSnapshot=(await db.doc('crmAutomationRuntime/settings').get()).data();deny(await rpc('manageCrmAutomation',{...request,requestId:randomUUID(),expectedVersion:1,eligibleProductIds:['eligible']},owner),'FAILED_PRECONDITION');
 deny(await rpc('manageCrmAutomation',{...request,requestId:randomUUID(),expectedVersion:1,staleEnabled:true},owner),'FAILED_PRECONDITION');
 deny(await rpc('manageCrmAutomation',{...request,requestId:randomUUID(),expectedVersion:1,overdueEnabled:true},owner),'FAILED_PRECONDITION');
 assert.deepEqual((await db.doc('crmAutomationRuntime/settings').get()).data(),heldSnapshot);
 const reorder=ok(await rpc('manageCrmAutomation',{...request,requestId:randomUUID(),expectedVersion:1,roundRobinWorkloadEnabled:false,reorderEnabled:true},owner));assert.equal(reorder.saved,true);
 const current=ok(await rpc('manageCrmAutomation',{action:'status'},owner));assert.equal(current.roundRobinWorkloadEnabled,false);assert.equal(current.staleEnabled,false);assert.equal(current.overdueEnabled,false);assert.equal(current.reorderEnabled,true);
 const off=ok(await rpc('manageCrmAutomation',{...request,requestId:randomUUID(),expectedVersion:2,roundRobinWorkloadEnabled:false,reorderEnabled:false},owner));assert.equal(off.saved,true);assert.equal(ok(await rpc('manageCrmAutomation',{action:'status'},owner)).reorderEnabled,false);
 const queue=ok(await rpc('readCrmCallingQueuePage',{tier:'new'},caller));assert.equal(queue.rows.length,1);assert.equal(queue.rows[0].id,'fixture');assert.equal(ok(await rpc('readCrmCallingQueuePage',{tier:'new'},other)).rows.length,0);
 deny(await rpc('readCrmCallingQueuePage',{tier:'new'}),'UNAUTHENTICATED');deny(await rpc('readCrmCallingQueuePage',{tier:'new'},inactive),'PERMISSION_DENIED');
 assert.deepEqual(ok(await rpc('manageMyCrmAlerts',{action:'list'},caller)).rows,[]);assert.deepEqual(ok(await rpc('manageCrmReorderFollowUps',{action:'list'},caller)).rows,[]);deny(await rpc('manageCrmReorderFollowUps',{action:'list'},inactive),'PERMISSION_DENIED');
 // No real order, contact, stock or provider send is made by any registered route.
 for(const path of ['sales','customerStoreOrders','customerReorderOrders','crmReorderFollowUps','crmStaffAlerts','whatsappConversations'])assert.equal((await db.collection(path).get()).size,0);
 console.log('PASS registered Stage 3 authenticated owner configuration exact replay, assigned indexed queue, staff alerts and reorder list; no customer/financial/provider actions');
}finally{await db.terminate();}
