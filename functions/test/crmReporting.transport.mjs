import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-crm-stage4-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const app=initializeApp({projectId},'crm-stage4'),db=getFirestore(app),auth=getAuth(app);
async function token(uid,role,active=true){await auth.createUser({uid});await auth.setCustomUserClaims(uid,{role});await db.doc('users/'+uid).set({role,status:active?'active':'inactive'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function rpc(fn,data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+fn,{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};}
const ok=r=>{assert.ok(r.ok,JSON.stringify(r.body));return r.body.result;},deny=(r,code)=>{assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);};
try{
 const [owner,caller,other,inactive]=await Promise.all([token('owner','owner'),token('caller','telecaller'),token('other','telecaller'),token('inactive','owner',false)]);
 const when=Timestamp.fromMillis(Date.now()-30000),day=new Date(when.toMillis()+19800000).toISOString().slice(0,10);
 const opts={activityDay:day,cohortStart:day,cohortEnd:day,assigneeUid:'',includeCohort:true,includeMeta:false,sourceFilter:'all'};
 const common={name:'Synthetic',source:'WhatsApp',stage:'new',assignedToUid:'caller',createdAt:when,callCount:0};
 await Promise.all([db.doc('leads/fresh').set({...common,leadNo:'LD-01'}),db.doc('leads/ordered').set({...common,leadNo:'LD-02',customerId:'fixture-customer',whatsappConversationId:'synthetic-conversation'}),db.doc('leads/purchase').set({...common,leadNo:'POS-01',source:'POS Exhibition'}),db.doc('leads/archived/activities/old').set({type:'call',outcome:'answered',createdAt:when,createdBy:'caller'})]);
 await db.doc('customerReorderOrders/wa_035d1508-becd-4917-bbc6-57e71a903118').set({source:'whatsapp_staff',channel:'customer_reorder_store',leadId:'ordered',customerId:'fixture-customer',conversationId:'synthetic-conversation',status:'accepted',reviewedAt:when,reviewedBy:'owner'});
 deny(await rpc('readCrmReporting',opts),'UNAUTHENTICATED');deny(await rpc('readCrmReporting',opts,inactive),'PERMISSION_DENIED');deny(await rpc('readCrmReporting',opts,caller),'PERMISSION_DENIED');
 const result=ok(await rpc('readCrmReporting',opts,owner));assert.equal(result.cohort.total,2);assert.equal(result.cohort.won,1);assert.equal(result.cohort.wonRatio,.5);assert.equal(result.cohort.completedInvoices,0);assert.equal(result.cohort.confirmedRequests,1);assert.equal(result.callCount,0);assert.equal(result.excludedArchivedOrNonWhatsAppActivityCount,1);
 const batch={action:'leadStatuses',leadIds:['fresh','ordered','purchase','archived']};
 assert.deepEqual(ok(await rpc('readCrmReporting',batch,caller)).rows.map(x=>[x.id,x.status]),[['fresh','fresh'],['ordered','won']]);
 assert.deepEqual(ok(await rpc('readCrmReporting',batch,other)).rows,[]);
 deny(await rpc('readCrmReporting',batch,inactive),'PERMISSION_DENIED');
 deny(await rpc('readCrmReporting',{...batch,leadIds:Array.from({length:26},(_,i)=>'lead'+i)},owner),'INVALID_ARGUMENT');
 const mine=ok(await rpc('readCrmReporting',{...opts,includeCohort:false},caller));assert.equal(mine.cohort,null);assert.equal(mine.callCount,0);
 assert.equal((await db.collection('crmLeadDispositions').get()).size,0);
 const action={leadId:'fresh',expectedStage:'new',expectedVersion:0,value:'cold',reason:'Synthetic explicit request',requestId:randomUUID()};
 deny(await rpc('setCrmLeadDisposition',action,other),'PERMISSION_DENIED');
 assert.equal(ok(await rpc('setCrmLeadDisposition',action,caller)).replayed,false);assert.equal(ok(await rpc('setCrmLeadDisposition',action,caller)).replayed,true);
 assert.equal(ok(await rpc('readCrmReporting',opts,owner)).cohort.distributions.find(x=>x.status==='cold').count,1);
 assert.equal((await db.collection('crmLeadDispositionReceipts').get()).size,1);
 assert.equal((await db.collection('sales').get()).size,0);
 console.log('PASS exact registered owner and assigned telecaller CRM report, unique Won, archived children excluded, no provider or financial actions');
}finally{await db.terminate();}
