import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-supplier-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'supplier-transport');
const auth=getAuth(app), db=getFirestore(app);
const form={name:'Synthetic Supplier',contactPerson:'',mobile:'9999999999',whatsappNumber:'',email:'',gstin:'',type:'distributor',address:'',city:'Mangalore',state:'Karnataka',stateCode:'29',pincode:'',paymentTermsDays:30,openingBalance:0,openingBalanceDate:'',notes:''};
async function call(data,idToken){
 const headers={'Content-Type':'application/json'};if(idToken) headers.Authorization='Bearer '+idToken;
 return fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/saveSupplierRecord',{method:'POST',headers,body:JSON.stringify({data})});
}
async function denied(r,status){const body=await r.json();assert.equal(r.ok,false);assert.equal(body.error?.status,status);}
const uid='acct-'+randomUUID();
const createPayload={supplierId:'',form,before:null,requestId:randomUUID()};
let server;
if(process.env.SUPPLIER_HTTP==='1'){
 initializeApp({projectId});
 const {default:express}=await import('express');
 const {saveSupplierRecord}=await import('../lib/suppliers/saveSupplierRecord.js');
 const api=express();api.use(express.json());api.post('/'+projectId+'/asia-south1/saveSupplierRecord',saveSupplierRecord);
 await new Promise((resolve,reject)=>{server=api.listen(5001,'127.0.0.1',resolve);server.once('error',reject);});
}
try{
 await denied(await call(createPayload),'UNAUTHENTICATED');
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 const custom=await auth.createCustomToken(uid);
 const response=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await response.json();assert.ok(response.ok&&idToken);
 await denied(await call(createPayload,idToken),'PERMISSION_DENIED');
 await db.doc('users/'+uid).set({uid,role:'accounts',status:'active'});
 const create=await call(createPayload,idToken), result=await create.json();assert.ok(create.ok,JSON.stringify(result));
 const id=result.result.supplierId;assert.ok(id);
 const supplier=(await db.doc('suppliers/'+id).get()).data();assert.equal(supplier.createdBy,uid);assert.equal(supplier.mobileNormalized,'9999999999');
 const replay=await call(createPayload,idToken);const replayBody=await replay.json();assert.ok(replay.ok);assert.equal(replayBody.result.supplierId,id);assert.equal(replayBody.result.replayed,true);
 await denied(await call({...createPayload,requestId:randomUUID()},idToken),'ALREADY_EXISTS');
 const before=Object.fromEntries(Object.keys(form).map(k=>[k,supplier[k]]));
 const editPayload={supplierId:id,form:{...form,name:'Synthetic Updated'},before,requestId:randomUUID()};
 const edit=await call(editPayload,idToken);assert.ok(edit.ok,JSON.stringify(await edit.json()));
 assert.equal((await db.doc('suppliers/'+id).get()).get('name'),'Synthetic Updated');assert.equal((await db.collection('suppliers').get()).size,1);
 await db.doc('users/'+uid).update({status:'inactive'});
 await denied(await call(editPayload,idToken),'PERMISSION_DENIED');
 console.log('PASS registered supplier callable: Auth, role, create, duplicate denial, edit and deactivation');
} finally { server?.close(); await db.terminate(); }
