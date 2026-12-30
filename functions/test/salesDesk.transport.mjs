import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
const projectId='demo-wa-salesdesk-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'salesdesk-transport'),db=getFirestore(app),auth=getAuth(app);
const uid='caller-'+randomUUID(),other='other-'+randomUUID(),manager='manager-'+randomUUID();
const n='9000071234',waId='91'+n,phoneNumberId='synthetic-phone',conversationId=createHash('sha256').update(phoneNumberId+':'+waId).digest('hex');
const details={name:'Synthetic CRM name',address:'Synthetic street number 10',city:'Mangaluru',state:'Karnataka',pincode:'575002',alternateMobile:''};
async function mintToken(uid){const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
const staleTokens={};async function token(uid,role){await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});staleTokens[uid]=await mintToken(uid);await auth.setCustomUserClaims(uid,{role});const claimed=await mintToken(uid);assert.equal((await auth.verifyIdToken(claimed)).role,role);assert.equal((await auth.verifyIdToken(staleTokens[uid])).role,undefined);return claimed;}
async function call(action,input,token,fn='manageWhatsAppSalesDesk'){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const data=fn==='manageWhatsAppSalesDesk'?{action,input}:fn==='recordCrmLeadCall'?input:{action,...input};const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/'+fn,{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code);}
function ok(r){assert.ok(r.ok,JSON.stringify(r.body));return r.body.result;}
async function inbound(conversationId,waId){const wamid='wamid.synthetic-'+conversationId;await db.doc('whatsappConversations/'+conversationId+'/messages/'+createHash('sha256').update(phoneNumberId+':'+wamid).digest('hex')).set({direction:'inbound',waId,phoneNumberId,wamid});}
try{
 const [t,o,m]=await Promise.all([token(uid,'telecaller'),token(other,'telecaller'),token(manager,'manager')]);
 await Promise.all([
  db.doc('whatsappConversations/'+conversationId).set({waId,phoneNumberId,customerName:'Synthetic WhatsApp nickname'}),
  db.doc('leads/fixture').set({...details,mobile:n,assignedToUid:uid,stage:'new',customerId:'fixture',followUpDate:'',estimatedValue:0,createdBy:uid,createdAt:Timestamp.fromMillis(1)}),
  db.doc('customers/fixture').set({status:'active',name:'Original saved customer',mobile:n,mobileNormalized:n}),
  db.doc('products/fixture').set({status:'active',name:'Synthetic product',sku:'DEMO',onlinePrice:600,minimumOnlinePrice:550,gstRate:5,costPrice:100})
 ]);
 deny(await call('profile',{conversationId}),'UNAUTHENTICATED');deny(await call('profile',{conversationId},o),'PERMISSION_DENIED');
 const profile=ok(await call('profile',{conversationId},t));assert.equal(profile.primaryMobile,n);assert.equal(profile.orderReady,true);
 const d={conversationId,version:profile.version,requestId:randomUUID(),details:{...details,name:'Synthetic new CRM name',alternateMobile:'9000071237',address:'Synthetic saved street number 20'}};
 const [saveA,saveB]=await Promise.all([call('saveProfile',d,t),call('saveProfile',d,t)]);assert.equal([ok(saveA),ok(saveB)].filter(x=>x.replayed).length,1);
 const now=Date.now(), activity={leadId:'fixture',requestId:randomUUID(),expectedStage:'new',expectedFollowUpDate:'',expectedAssignedToUid:uid,expectedFollowUpAtMs:null,expectedFollowUpPrecision:null,nextFollowUpDate:'2099-01-03',nextFollowUpTime:'11:30',outcome:'answered',notes:'Synthetic registered cross-screen call',timing:{phoneDialed:'+919000071237',startedAtMs:now-10000,endedAtMs:now,measuredDurationSeconds:10,durationSeconds:10,durationSource:'manual_timer',connectedReported:true}};
 deny(await call('',activity,o,'recordCrmLeadCall'),'PERMISSION_DENIED');deny(await call('',activity,staleTokens[uid],'recordCrmLeadCall'),'PERMISSION_DENIED');
 const [callA,callB]=await Promise.all([call('',activity,t,'recordCrmLeadCall'),call('',activity,t,'recordCrmLeadCall')]);const savedCall=ok(callA),replayedCall=ok(callB);assert.equal(savedCall.id,replayedCall.id);assert.equal([savedCall,replayedCall].filter(x=>x.replayed).length,1);
 const history=await db.doc('leads/fixture').collection('activities').where('type','==','call').get();assert.equal(history.size,1);assert.equal(history.docs[0].get('phoneDialed'),'+919000071237');assert.equal(history.docs[0].get('talkDurationSeconds'),10);
 const afterCall=ok(await call('profile',{conversationId},t));assert.equal(afterCall.details.alternateMobile,'9000071237');assert.equal(afterCall.details.address,'Synthetic saved street number 20');assert.equal(afterCall.orderReady,true);
 const catalog=ok(await call('catalogue',{conversationId},t));assert.deepEqual(catalog.products,[{id:'fixture',name:'Synthetic product',sku:'DEMO'}]);
 const req={conversationId,requestId:randomUUID(),payment:'prepaid',details:afterCall.details,items:[{productId:'fixture',quantity:1}]};
 deny(await call('previewOrder',{...req,payment:'cod'},t),'FAILED_PRECONDITION');
 const quote=ok(await call('previewOrder',req,t));assert.equal(quote.total,600);
 assert.equal((await db.collection('customerReorderOrders').get()).size,0);
 const confirm={...req,quoteHash:quote.quoteHash};
 const [a,b]=await Promise.all([call('confirmOrder',confirm,t),call('confirmOrder',confirm,t)]);const A=ok(a),B=ok(b);assert.equal(A.orderId,B.orderId);assert.equal([A,B].filter(x=>x.replayed).length,1);
 const recovered=ok(await call('recoverOrder',{conversationId,requestId:req.requestId},t));assert.equal(recovered.orderId,A.orderId);
 deny(await call('recoverOrder',{conversationId,requestId:req.requestId},o),'PERMISSION_DENIED');
 const next={...req,requestId:randomUUID()};const quote2=ok(await call('previewOrder',next,t));const again=ok(await call('confirmOrder',{...next,quoteHash:quote2.quoteHash},t));assert.notEqual(again.orderId,A.orderId);
 const queue=ok(await call('list',{},m,'manageCustomerReorderQueue'));assert.equal(queue.orders.length,2);assert.ok(queue.orders.every(x=>x.source==='whatsapp_staff'&&x.paymentStatus==='not_applicable'&&x.status==='pending_review'));
 deny(await call('list',{},t,'manageCustomerReorderQueue'),'PERMISSION_DENIED');
 const newNumber='9000071235',newWa='91'+newNumber,newConversation=createHash('sha256').update(phoneNumberId+':'+newWa).digest('hex');
 await db.doc('whatsappConversations/'+newConversation).set({waId:newWa,phoneNumberId});
 deny(await call('createProfile',{conversationId:newConversation,requestId:randomUUID(),details},t),'FAILED_PRECONDITION');
 deny(await call('profile',{conversationId:newConversation},t),'FAILED_PRECONDITION');
 await inbound(newConversation,newWa);
 const blank=ok(await call('profile',{conversationId:newConversation},t));assert.equal(blank.missingLead,true);assert.equal(blank.primaryMobile,newNumber);assert.equal(blank.orderReady,false);
 const create={conversationId:newConversation,requestId:randomUUID(),details};
 const [c1,c2]=await Promise.all([call('createProfile',create,t),call('createProfile',create,t)]);assert.equal([ok(c1),ok(c2)].filter(x=>x.replayed).length,1);
 const created=ok(await call('profile',{conversationId:newConversation},t));assert.ok(created.leadId);assert.equal(created.orderReady,false);
 deny(await call('profile',{conversationId:newConversation},o),'PERMISSION_DENIED');
 assert.equal((await db.collection('leads').where('mobile','==',newNumber).get()).size,1);
 const raceNumber='9000071236',raceWa='91'+raceNumber,raceId=createHash('sha256').update(phoneNumberId+':'+raceWa).digest('hex'),raceAlias=createHash('sha256').update(phoneNumberId+':'+raceNumber).digest('hex');
 await Promise.all([db.doc('whatsappConversations/'+raceId).set({waId:raceWa,phoneNumberId}),db.doc('whatsappConversations/'+raceAlias).set({waId:raceNumber,phoneNumberId})]);
 await Promise.all([inbound(raceId,raceWa),inbound(raceAlias,raceNumber)]);
 const race=await Promise.all([call('createProfile',{conversationId:raceId,requestId:randomUUID(),details},t),call('createProfile',{conversationId:raceAlias,requestId:randomUUID(),details},o)]);
 const createdRace=race.filter(r=>r.ok&&r.body.result?.saved===true);assert.equal(createdRace.length,1);deny(race.find(r=>!r.ok),'FAILED_PRECONDITION');
 const raceLeads=await db.collection('leads').where('mobile','==',raceNumber).get();assert.equal(raceLeads.size,1);assert.equal((await db.doc('whatsappWorkflowLeadLinks/'+createHash('sha256').update(raceNumber).digest('hex')).get()).get('leadId'),raceLeads.docs[0].id);

 for(const name of ['sales','customerStoreOrders','customerStoreCredentials','stockMovements'])assert.equal((await db.collection(name).get()).size,0);
 console.log('PASS actual authenticated Sales Desk transport: saved assigned CRM profile, authoritative quote, exact retry/recovery, distinct reorder, manager queue, no payment or sale');
}finally{await db.terminate();}
