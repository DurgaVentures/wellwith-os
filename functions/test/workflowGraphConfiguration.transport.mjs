import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const project='demo-wa-graph-publication-transport';
if(process.env.GCLOUD_PROJECT!==project||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:8080'||process.env.FIREBASE_AUTH_EMULATOR_HOST!=='127.0.0.1:9099')throw Error('Isolated registered transport only.');
const app=initializeApp({projectId:project},'graph-publication-transport'),db=getFirestore(app),auth=getAuth(app);
const graph={schemaVersion:1,mode:'local-preview',id:'transport-fixture',name:'Transport fixture',template:{id:'1001',name:'fixture_menu',language:'en',buttons:[{index:0,kind:'reply',label:'Continue'}]},nodes:[{id:'end',kind:'end',config:{}}],edges:[{id:'e1',from:'source',port:'reply:0',to:'end'}]};
async function identity(uid,role){
 await auth.createUser({uid,email:uid+'@example.test',password:'fixture-password-123'});
 await db.doc('users/'+uid).set({uid,role,status:'active'});
 const token=await auth.createCustomToken(uid),res=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,returnSecureToken:true})});
 assert.equal(res.ok,true);return (await res.json()).idToken;
}
async function invoke(token,data){
 const res=await fetch('http://127.0.0.1:5001/'+project+'/asia-south1/manageWhatsAppGraphConfigurations',{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({data})});
 return {status:res.status,body:await res.json()};
}
try{
 const owner=await identity('owner-fixture','owner'),cashier=await identity('cashier-fixture','cashier');
 const status={action:'status',graphId:graph.id},save={action:'save',graphId:graph.id,requestId:'save-one',expectedRevision:0,draft:graph};
 assert.equal((await invoke(null,status)).body.error.status,'UNAUTHENTICATED');
 assert.equal((await invoke(cashier,status)).body.error.status,'PERMISSION_DENIED');
 assert.equal((await invoke(cashier,save)).body.error.status,'PERMISSION_DENIED');
 const first=await invoke(owner,save);assert.equal(first.status,200,JSON.stringify(first.body));assert.equal(first.body.result.revision,1);assert.equal(first.body.result.executionEnabled,false);
 const replay=await invoke(owner,save);assert.equal(replay.body.result.replayed,true);
 assert.equal((await invoke(owner,{...save,requestId:'stale'})).body.error.status,'FAILED_PRECONDITION');
 assert.equal((await invoke(owner,{...save,draft:{...graph,name:'Changed'}})).body.error.status,'FAILED_PRECONDITION');
 assert.equal((await invoke(owner,status)).body.result.draft.name,graph.name);
 assert.equal((await invoke(owner,{action:'list'})).body.result.configurations.length,1);
 for(const path of ['whatsappGraphConfigurations/'+graph.id,'whatsappGraphConfigurationReviews/probe','whatsappGraphConfigurationReceipts/probe']){
  const url='http://127.0.0.1:8080/v1/projects/'+project+'/databases/(default)/documents/'+path;
  const headers={Authorization:'Bearer '+owner,'Content-Type':'application/json'};
  assert.equal((await fetch(url,{headers})).status,403);
  assert.equal((await fetch(url,{method:'PATCH',headers,body:JSON.stringify({fields:{probe:{booleanValue:true}}})})).status,403);
 }
 await db.doc('users/owner-fixture').update({status:'inactive'});
 assert.equal((await invoke(owner,save)).body.error.status,'PERMISSION_DENIED');
 for(const name of ['whatsappConversations','leads','customers','sales','whatsappGraphRuntimeHeads','whatsappGraphOutboundReservations','whatsappPaymentLinkConfirmations'])assert.equal((await db.collection(name).limit(1).get()).empty,true);
 console.log('Registered graph configuration HTTP: unauthenticated, denied role, exact save/replay/stale/list and inactive actor PASS; no provider actions.');
}finally{await deleteApp(app);}
