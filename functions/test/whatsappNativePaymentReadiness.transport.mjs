import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-wa-native-payment';
assert.equal(process.env.GCLOUD_PROJECT,projectId);assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'native-readiness-http'),db=getFirestore(app),auth=getAuth(app);
async function login(role,status='active'){
 const uid=role+'-'+randomUUID();await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-pass'});await db.doc('users/'+uid).set({role,status});
 const token=await auth.createCustomToken(uid);
 const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,returnSecureToken:true})});
 const {idToken}=await r.json();assert.ok(r.ok&&idToken);return {uid,idToken};
}
async function call(data,token,fn='checkWhatsAppPaymentConfiguration'){
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+fn,{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};
}
function ok(r){assert.ok(r.ok,JSON.stringify(r.body));return r.body.result;}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code);}
try{
 const owner=await login('owner'),root=await login('super_admin'),manager=await login('manager'),inactive=await login('owner','inactive'),cashier=await login('cashier');
 const payload={action:'nativeReadiness'};
 deny(await call(payload),'UNAUTHENTICATED');for(const u of [manager,inactive,cashier])deny(await call(payload,u.idToken),'PERMISSION_DENIED');
 deny(await call({...payload,configurationName:'other'},owner.idToken),'INVALID_ARGUMENT');
 for(const u of [owner,root]){
  const result=ok(await call(payload,u.idToken));assert.deepEqual(result.nativeConfiguration,{configurationName:'wellwith_razorpay',lineVerified:true,state:'active'});
  assert.deepEqual(result.nativeTemplate,{name:'wellwith_order_payment_v1',state:'approved',sendProtocolVerified:false});
  assert.equal(result.collectionEnabled,false);assert.equal(result.webhookDeliveryVerified,false);assert.equal(result.apiReachable,undefined);assert.doesNotMatch(JSON.stringify(result),/private-fixture|999000111|synthetic-native-meta|synthetic-key/);
 }
 await db.doc('users/'+owner.uid).update({role:'manager'});deny(await call(payload,owner.idToken),'PERMISSION_DENIED');
 const payment={to:'919999999999',name:'wellwith_order_payment_v1',language:'en'};
 const blocked=await call(payment,cashier.idToken,'sendApprovedWhatsAppTemplate');deny(blocked,'FAILED_PRECONDITION');assert.match(blocked.body.error.message,/Payment sending is not enabled/);
 for(const collection of ['customerStoreOrders','customerReorderOrders','sales','whatsappConversations','razorpayWebhookEvents'])assert.equal((await db.collection(collection).get()).size,0);
 console.log('Registered native readiness exact owner/super_admin, role revocation, reserved payment template denied, zero order/message writes PASS');
}finally{await db.terminate();}
