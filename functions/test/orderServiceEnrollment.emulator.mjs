import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {createHash} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {issueOrderServiceChallenge,inspectOrderServiceInbound,inspectReleasedOrderServiceInbound,writeOrderServiceInbound,isOrderServicePermissionInbound,isOrderServiceSpecificWithdrawal} from '../lib/whatsapp/orderServiceEnrollment.js';
import {customerCommunicationPreferences} from '../lib/customerStore/communicationPreferences.js';
import {ORDER_ONLY_PERMISSION_TEXT} from '../lib/whatsapp/orderEnrollmentChallengePlan.js';
import {STORE_COMMUNICATION_VERSION,preferenceMobileHash} from '../lib/customerStore/communicationPreferenceModel.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID as accountId} from '../lib/whatsapp/templateSync.js';
if(!/^(127\.0\.0\.1|localhost):[0-9]+$/.test(process.env.FIRESTORE_EMULATOR_HOST??''))throw Error('Loopback emulator only');
const app=initializeApp({projectId:'demo-wa-order-enroll'}),db=getFirestore(app);after(async()=>{await db.terminate();await deleteApp(app)});
const hash=x=>createHash('sha256').update(x).digest('hex'),now=Date.parse('2026-12-29T12:00:00Z'),scope={accountId,phoneNumberId:'12345'},code='a'.repeat(22),otherCode='b'.repeat(22);
let serial=0;
async function seed(extra={}){
 const number=String(9000001000+(++serial)),wa='91'+number,customerId='synthetic-customer-'+serial,conversationId=hash(scope.phoneNumberId+':'+wa),cust=db.doc('customers/'+customerId),cred=db.doc('customerStoreCredentials/'+customerId),pre=db.doc('customerStoreCommunicationPreferences/'+customerId),epoch=db.doc('whatsappOrderIdentityEpochs/'+customerId),grant=db.doc('whatsappOrderServiceEnrollments/'+customerId),claim=db.doc('whatsappOrderServiceRecipientClaims/'+conversationId),challenge=db.doc('whatsappOrderServiceChallenges/'+conversationId),conv=db.doc('whatsappConversations/'+conversationId),auth={uid:'customer_'+customerId,token:{wellwithCustomer:true,customerId}};
 const batch=db.batch();batch.set(db.doc('whatsappOrderServiceRuntime/enrollment'),{schema:1,intakeEnabled:true,version:1,accountId,phoneNumberId:scope.phoneNumberId,enabledAtMs:now-10000});batch.set(cust,{status:'active',mobile:number,mobileNormalized:number,...extra.customer});batch.set(cred,{customerId,mobile:number,enabled:true,mustChangePin:false,...extra.credential});batch.set(pre,{customerId,actorUid:auth.uid,mobileHash:preferenceMobileHash(number),version:STORE_COMMUNICATION_VERSION,revision:1,source:'customer-store-in-app',choices:{appOrder:false,appOffers:false,whatsappService:true,whatsappOffers:false,...extra.choices}});batch.set(conv,{waId:wa,phoneNumberId:scope.phoneNumberId});await batch.commit();
 const issue=(override=code,data={action:'issue',confirmed:true})=>issueOrderServiceChallenge(db,{auth,data},scope,()=>now,()=>override);
 const event=(text=ORDER_ONLY_PERMISSION_TEXT+' Code: '+code,opts={})=>{const wamid='wamid.synthetic-consent-'+serial+'-'+hash(text).slice(0,8),messageId=hash(scope.phoneNumberId+':'+wamid);return {accountId,phoneNumberId:scope.phoneNumberId,waId:wa,conversationId,messageId,message:{type:'text',from:wa,id:wamid,timestamp:String((now+1000)/1000),text:{body:text}},now:now+2000,...opts};};
 const commit=async ev=>db.runTransaction(async tx=>{const message=conv.collection('messages').doc(ev.messageId);if((await tx.get(message)).exists)return null;const p=await inspectOrderServiceInbound(db,tx,ev,scope);if(!p)return null;const marker=writeOrderServiceInbound(tx,p);tx.create(message,{direction:'inbound',type:'text',content:{text:ev.message.text.body},waId:wa,phoneNumberId:scope.phoneNumberId,wamid:ev.message.id,messageAt:Timestamp.fromMillis(Number(ev.message.timestamp)*1000),...(marker?{orderServiceConsentEvidenceId:marker}:{})});return {kind:p.kind,marker};});
 return {number,wa,customerId,conversationId,cust,cred,pre,epoch,grant,claim,challenge,conv,auth,issue,event,commit};
}
test('customer explicit one-use challenge + verified exact signed response persist grant; no PIN, sends, sale or order',async()=>{
 const f=await seed(),a=await f.issue();assert.equal(a.state,'challenge_issued');assert.equal(a.permissionText,ORDER_ONLY_PERMISSION_TEXT+' Code: '+code);assert.equal((await f.epoch.get()).exists,false);assert.equal((await f.grant.get()).exists,false);assert.ok(!JSON.stringify((await f.challenge.get()).data()).includes(code));
 assert.equal(await f.commit(f.event(ORDER_ONLY_PERMISSION_TEXT+' Code: '+otherCode)),null);
 assert.equal(await f.commit(f.event(undefined,{accountId:'99999'})),null);
 const v=await Promise.all([f.commit(f.event()),f.commit(f.event())]);assert.equal(v.filter(x=>x?.kind==='grant').length,1);const marker=v.find(x=>x?.marker).marker;
 const g=(await f.grant.get()).data(),p=(await db.doc('whatsappOrderServiceConsentEvidence/'+marker).get()).data();assert.equal(g.state,'granted');assert.equal(g.epoch,1);assert.equal(g.consentEvidenceDigest,marker);assert.equal(p.challengeHash,(await f.challenge.get()).get('nonceHash'));assert.equal((await f.epoch.get()).get('status'),'active');assert.equal((await f.challenge.get()).get('consumed'),true);assert.equal((await f.issue()).state,'granted');
 assert.equal(await db.runTransaction(tx=>inspectReleasedOrderServiceInbound(db,tx,f.event(),scope)),null); // consumed exact message cannot grant twice
 for(const c of ['whatsappOrderServiceOutbox','customerStoreOrders','sales','payments'])assert.equal((await db.collection(c).get()).size,0);
});
test('STOP independently creates immutable suppression and revokes exact active grant and epoch; no implicit regrant',async()=>{
 const f=await seed();await f.issue();await f.commit(f.event());
 const stop=f.event('STOP');const x=await f.commit(stop);assert.equal(x.kind,'stop');assert.equal((await f.grant.get()).get('state'),'withdrawn');assert.equal((await f.epoch.get()).get('epoch'),2);assert.equal((await f.epoch.get()).get('status'),'revoked');assert.equal((await db.doc('whatsappOrderServiceStops/'+f.conversationId).get()).exists,true);assert.equal(await f.commit(stop),null);assert.equal((await f.issue()).state,'withdrawn_review_required');
 const g=await seed();assert.equal((await g.commit(g.event('unsubscribe'))).kind,'stop');assert.equal((await g.epoch.get()).exists,false);assert.equal((await g.issue()).state,'withdrawn_review_required');
});
test('replacement invalidates nonce, away/back raw customer/credential revision and no retroactive grant',async()=>{
 const f=await seed();await f.issue();await f.issue(otherCode);assert.equal(await f.commit(f.event()),null);assert.equal((await f.commit(f.event(ORDER_ONLY_PERMISSION_TEXT+' Code: '+otherCode))).kind,'grant');
 const a=await seed();await a.issue();await a.cust.update({mobile:'8000000000',mobileNormalized:'8000000000'});await a.cust.update({mobile:a.number,mobileNormalized:a.number});assert.equal(await a.commit(a.event()),null);assert.equal((await a.grant.get()).exists,false);
 const b=await seed();await b.issue();await b.cred.update({enabled:false});await b.cred.update({enabled:true});assert.equal(await b.commit(b.event()),null);
 const c=await seed();await c.issue();const old=c.event();old.message.timestamp=String((now-1000)/1000);assert.equal(await c.commit(old),null);
});
test('duplicate/declined/missing identity, historical STOP, wrong-auth and malformed challenge blocked',async()=>{
 const f=await seed({choices:{whatsappService:false}});await assert.rejects(f.issue(),/identity or communication/);
 const g=await seed();await db.doc('customers/synthetic-other-match').set({alternateMobile:g.number,status:'active'});await assert.rejects(g.issue(),/identity or communication/);
 const h=await seed();await h.conv.collection('messages').doc('old-stop').set({direction:'inbound',type:'text',content:{text:'STOP'}});assert.equal((await h.issue()).state,'withdrawn_review_required');
 const i=await seed({credential:{mustChangePin:true}});await assert.rejects(i.issue(),/identity or communication/);
 await assert.rejects(issueOrderServiceChallenge(db,{auth:{uid:'owner',token:{role:'owner'}},data:{action:'issue',confirmed:true}},scope),/Sign in/);
 await assert.rejects(h.issue(code,{action:'issue',confirmed:true,recipient:'918000000000'}),/explicit order-only/);
});

test('concurrent signed STOP and grant cannot leave an active enrollment',async()=>{
 const f=await seed();await f.issue();
 await Promise.all([f.commit(f.event()),f.commit(f.event('STOP'))]);
 assert.equal((await db.doc('whatsappOrderServiceStops/'+f.conversationId).get()).exists,true);
 const grant=await f.grant.get(),epoch=await f.epoch.get();
 assert.ok(!grant.exists||grant.get('state')==='withdrawn');
 assert.ok(!epoch.exists||epoch.get('status')==='revoked');
 assert.equal((await f.issue()).state,'withdrawn_review_required');
});

test('saved store preference withdrawal revokes the exact epoch; later checkbox opt-in is not a new signed grant',async()=>{
 const f=await seed();await f.issue();await f.commit(f.event());
 const choices={appOrder:false,appOffers:false,whatsappService:false,whatsappOffers:false};
 const save=(expectedRevision,whatsappService)=>customerCommunicationPreferences(db,{auth:f.auth,data:{action:'save',version:STORE_COMMUNICATION_VERSION,expectedRevision,choices:{...choices,whatsappService}}});
 assert.equal((await save(1,false)).choices.whatsappService,false);assert.equal((await f.epoch.get()).get('status'),'revoked');assert.equal((await f.epoch.get()).get('epoch'),2);
 assert.equal((await save(2,true)).choices.whatsappService,true);assert.equal((await f.epoch.get()).get('status'),'revoked');
 assert.equal((await f.issue(otherCode)).state,'challenge_issued');assert.equal((await f.grant.get()).get('epoch'),1);
});

test('reserved order-service control message cannot become a generic automation enquiry',()=>{
 assert.equal(isOrderServicePermissionInbound({type:'text',text:{body:ORDER_ONLY_PERMISSION_TEXT+' Code: '+code}}),true);
 assert.equal(isOrderServicePermissionInbound({type:'text',text:{body:ORDER_ONLY_PERMISSION_TEXT+' Code: invalid'}}),false);
 assert.equal(isOrderServicePermissionInbound({type:'text',text:{body:'Hello'}}),false);
 assert.equal(isOrderServiceSpecificWithdrawal({type:'text',text:{body:' STOP ORDER UPDATES '}}),true);
 assert.equal(isOrderServiceSpecificWithdrawal({type:'text',text:{body:'STOP'}}),false); // general STOP must still reach the existing CTWA and linear fences
});

test('general STOP ALL and STOP MESSAGES revoke order consent even without another workflow',async()=>{
 for(const text of ['STOP ALL','STOP MESSAGES']){
  const f=await seed();await f.issue();await f.commit(f.event());
  assert.equal((await f.commit(f.event(text))).kind,'stop');assert.equal((await f.epoch.get()).get('status'),'revoked');
  assert.equal((await f.issue()).state,'withdrawn_review_required');
 }
});
