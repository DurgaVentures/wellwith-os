import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
const projectId='demo-wa-crm-context';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'wa-crm-context-transport'),db=getFirestore(app),auth=getAuth(app);
const phone='synthetic-context-phone',mobile='9000012400',waId='91'+mobile,hash=s=>createHash('sha256').update(s).digest('hex'),conversationId=hash(phone+':'+waId),leadId='context-transport-lead';
const lead=db.doc('leads/'+leadId),conv=db.doc('whatsappConversations/'+conversationId),link=db.doc('whatsappWorkflowLeadLinks/'+hash(mobile));
async function login(role,status='active'){
 const uid='fixture-'+role+'-'+randomUUID();
 await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});
 await db.doc('users/'+uid).set({role,status});
 const custom=await auth.createCustomToken(uid,{role});
 const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await r.json();assert.ok(r.ok&&idToken);return {uid,idToken};
}
async function call(data,token,fn='getWhatsAppCrmLeadContext'){
 const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
 const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+fn,{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};
}
function ok(r){assert.ok(r.ok,JSON.stringify(r.body));return r.body.result;}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code);}
try{
 const roles=['owner','super_admin','manager','marketing','cashier','telecaller','accounts','hr','dispatch','inventory_manager'];
 const users=Object.fromEntries(await Promise.all(roles.map(async r=>[r,await login(r)])));
 const other=await login('telecaller'),inactive=await login('owner','inactive'),payload={conversationId};
 await Promise.all([conv.set({waId,phoneNumberId:phone,status:'resolved'}),lead.set({name:'Synthetic private name',mobile,customerId:'',assignedToUid:users.telecaller.uid,stage:'follow_up',source:'WhatsApp',leadNo:'LD-CTX',callCount:1,lastCallActivityId:'busy-proof',lastCallOutcome:'busy',whatsappConversationId:conversationId,notes:'Private fixture notes'}),link.set({leadId}),lead.collection('activities').doc('busy-proof').set({type:'call',createdAt:new Date(),outcome:'busy',createdBy:users.telecaller.uid})]);
 const expected={lead:{leadId,stage:'follow_up',lastCallOutcome:'busy'}};
 deny(await call(payload),'UNAUTHENTICATED');
 for(const role of roles.slice(0,6))assert.deepEqual(ok(await call(payload,users[role].idToken)),role==='cashier'?expected:{lead:{...expected.lead,verifiedStatus:'busy'}});
 for(const user of [...roles.slice(6).map(r=>users[r]),other,inactive])assert.deepEqual(ok(await call(payload,user.idToken)),{lead:null});
 for(const role of ['marketing','cashier'])deny(await call({action:'profile',input:payload},users[role].idToken,'manageWhatsAppSalesDesk'),'PERMISSION_DENIED');
 const t=users.owner.idToken;
 for(const forged of [{...payload,uid:users.owner.uid},{...payload,phoneNumberId:phone},{...payload,leadId},{conversationId:'../invalid'}])deny(await call(forged,t),'INVALID_ARGUMENT');
 const before=(await lead.get()).data(),beforeConv=(await conv.get()).data(),beforeLink=(await link.get()).data();
 assert.deepEqual(ok(await call(payload,t)),{lead:{...expected.lead,verifiedStatus:'busy'}});
 assert.deepEqual((await lead.get()).data(),before);assert.deepEqual((await conv.get()).data(),beforeConv);assert.deepEqual((await link.get()).data(),beforeLink);
 const wrongPhone='different-phone',wrongId=hash(wrongPhone+':'+waId);
 await db.doc('whatsappConversations/'+wrongId).set({waId,phoneNumberId:wrongPhone});
 assert.deepEqual(ok(await call({conversationId:wrongId},t)),{lead:null});
 await lead.update({assignedToUid:other.uid});assert.deepEqual(ok(await call(payload,users.telecaller.idToken)),{lead:null});assert.deepEqual(ok(await call(payload,other.idToken)),{lead:{...expected.lead,verifiedStatus:'busy'}});
 await lead.update({stage:'converted',lastCallOutcome:'interested'});
 assert.deepEqual(ok(await call(payload,t)),{lead:{leadId,stage:'converted',lastCallOutcome:'interested',verifiedStatus:'unknown'}});
 await link.set({leadId:'conflict'});assert.deepEqual(ok(await call(payload,t)),{lead:null});
 console.log('Authenticated registered callable: all six entitled roles, scoped/denied/inactive, unauthenticated/forged arguments, provider binding, conflict, reassigned access, no extra fields/writes PASS');
}finally{await db.terminate();}
