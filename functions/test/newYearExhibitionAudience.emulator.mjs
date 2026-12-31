import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {resolveNewYearCanonicalManifest,chooseNewYearMembers,reviewNewYearExhibitionAudience,NEW_YEAR_ONE_TIME_SCOPE} from '../lib/whatsapp/newYearExhibitionAudience.js';
import {planReusablePaperScope,REUSABLE_MARKETING_SCOPE,grantKey} from '../lib/whatsapp/reusableBroadcastModel.js';
import {readPhysicalSuppression} from '../lib/whatsapp/exhibitionBroadcastPhysicalPaperReader.js';
import {planPhysicalPaperReview} from '../lib/whatsapp/exhibitionBroadcastPhysicalPaper.js';
import {readDatedEventWindow,readPromisedDatedRoster} from '../lib/whatsapp/exhibitionBroadcastDatedMembers.js';
const hash=s=>createHash('sha256').update(s).digest('hex'),rev=d=>hash(d.id+':'+d.updateTime.seconds+':'+d.updateTime.nanoseconds);
const project='demo-new-year-audience';if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18496'||process.env.GCLOUD_PROJECT!==project)throw Error('Synthetic Firestore only.');
const db=getFirestore(initializeApp({projectId:project}));after(()=>db.terminate());
const uid='fixture-owner',claim='owner',line='456',baseEvent={id:'e',revision:'a'.repeat(64),eventName:'Bangalore Jathre',venue:'Fixture venue',city:'Bengaluru',startDate:'2026-12-05',endDate:'2026-12-13'},legacy={...baseEvent,id:'__legacy_pos_exhibition__',revision:'b'.repeat(64),endDate:'2026-12-15'};
const m=(customerId,mobile,event=baseEvent)=>({customerId,mobile,name:customerId,eventId:event.id,eventRevision:event.revision,active:true,membershipSource:{path:'sales/'+customerId,revision:'c'.repeat(64)}});
test('exact canonical December alias and latest single identity; wrong dates or ties held',()=>{
 const requested={audience:'exhibitions_all',events:[baseEvent,legacy].map(e=>({id:e.id,revision:e.revision}))};
 const accepted=resolveNewYearCanonicalManifest([baseEvent,legacy],requested);assert.equal(accepted.aliasReview.targetId,'e');
 assert.equal(resolveNewYearCanonicalManifest([baseEvent,{...legacy,venue:'Other'}],requested),null);
 assert.equal(resolveNewYearCanonicalManifest([baseEvent,legacy],{...requested,events:[requested.events[0]]}),null);
 const newer={...baseEvent,id:'n',revision:'d'.repeat(64),startDate:'2026-12-16',endDate:'2026-12-20'};
 const rows=[m('a','6999999901'),m('a','6999999901',newer),m('b','6999999902'),m('c','6999999902')];
 const chosen=chooseNewYearMembers(rows,[baseEvent,newer],new Set(['e','n']));assert.equal(chosen.chosen.length,1);assert.equal(chosen.chosen[0].eventId,'n');assert.equal(chosen.identityHeld,2);
});
test('only exact completed purchase plus independently recorded permission, suppression and prior provider checked; no writes',async()=>{
 await db.doc('users/'+uid).set({role:claim,status:'active'});
 await db.doc('users/fixture-cashier').set({role:'cashier',status:'active'});
 const {id:_id,revision:_rev,...event}=baseEvent;await db.doc('exhibitionEvents/e').set(event);
 const letters=['a','b','c','d','e'];const phones=letters.map((_,i)=>'699999990'+(i+1));
 for(let i=0;i<letters.length;i++){
  const k=letters[i],mobile=phones[i];await db.doc('customers/'+k).set({name:'Fixture '+k,status:'active',mobile,mobileNormalized:mobile,crmSegmentChannel:'exhibition',acquisitionEventId:'e',acquisitionEventName:event.eventName});
  if(k!=='e')await db.doc('sales/'+k).set({customerId:k,customerMobile:mobile,exhibitionId:'e',exhibitionName:event.eventName,saleDate:'2026-12-07',channel:'exhibition',status:'completed'});
 }
 const snapshots=await db.getAll(...letters.map(id=>db.doc('customers/'+id)));
 const identities=letters.map((customerId,i)=>({customerId,mobile:phones[i],customerRevision:rev(snapshots[i]),sourceHeld:false}));
 const checks=await db.runTransaction(tx=>Promise.all(identities.map(r=>readPhysicalSuppression(db,tx,r,line))),{readOnly:true});
 const selected=identities.filter(r=>r.customerId!=='d'),plan=planReusablePaperScope(uid,line,'fixture-paper',{scope:REUSABLE_MARKETING_SCOPE,sourceLocation:'Fixture archive',batchReference:'fixture-batch',captureStartDate:'2026-12-05',captureEndDate:'2026-12-13',exactScopeText:'I agree to receive future WELLWITH offers on WhatsApp.'},selected,checks.filter(r=>r.customerId!=='d'),{explicitFutureOffers:true,everyRowMatched:true,knownOfflineWithdrawalsReviewed:true});
 await db.doc('whatsappReusableMarketingScopeReceipts/'+plan.receipt.receiptId).set(plan.receipt);
 for(const grant of plan.grants){const row=identities.find(r=>r.customerId===grant.customerId);await db.doc('whatsappReusableMarketingGrants/'+grantKey(line,row.customerId,row.mobile)).set(grant);}
 await db.doc('whatsappAdStops/'+hash(line+':91'+phones[1])).set({stopped:true});
 const prior='e'.repeat(64),rid='f'.repeat(64),aid='a'.repeat(64),recipientHash=hash('91'+phones[2]);
 await db.doc('whatsappBroadcastInvitationAttempts/'+hash(line+':wellwith_exhibition_app_install_v1:en:'+recipientHash)).set({campaignId:prior,recipientId:rid,attemptId:aid});
 await db.doc('whatsappBroadcastCampaigns/'+prior+'/recipients/'+rid).set({attemptId:aid,recipientHash,state:'failed',errorCode:131049});
 await db.doc('whatsappBroadcastPromisedLinkEvidence/old').set({customerId:'d',source:'owner-attested-promised-app-link',mobile:phones[3]});
 const g=await db.runTransaction(tx=>readDatedEventWindow(db,tx),{readOnly:true}),manifest={audience:'exhibitions_all',events:g.events.map(e=>({id:e.id,revision:e.revision}))},input={manifest,requestId:'fixture-review'};
 await assert.rejects(()=>reviewNewYearExhibitionAudience(db,'fixture-cashier','cashier',line,input));
 const result=await reviewNewYearExhibitionAudience(db,uid,claim,line,input);assert.equal(result.state,'new_year_audience_review');assert.equal(result.eligible,1);assert.equal(result.suppressed,1);assert.equal(result.permissionHeld,1);assert.equal(result.providerHeld,1);assert.equal(result.purchaseHeld,1);assert.equal(result.sendEnabled,false);assert.doesNotMatch(JSON.stringify(result),/699999990/);
 const canonical=resolveNewYearCanonicalManifest(g.events,manifest),roster=await db.runTransaction(tx=>readPromisedDatedRoster(db,tx,uid,canonical),{readOnly:true}),member=roster.members.find(m=>m.customerId==='d'),ev=g.events[0];
 const source={eventId:ev.id,eventRevision:ev.revision,sourceLocation:'Fixture paper',batchReference:'fixture-offer',captureStartDate:'2026-12-05',captureEndDate:'2026-12-13',exactScopeText:NEW_YEAR_ONE_TIME_SCOPE};
 const one=planPhysicalPaperReview(uid,[ev],[source],[member],[checks[3]],true);assert.equal(one.proofs.length,1);const proof=one.proofs[0],receipt='b'.repeat(64);
 await db.doc('whatsappBroadcastPhysicalPaperReceipts/'+receipt).set({uid,source:'owner-attested-physical-paper'});
 await db.doc('whatsappBroadcastPhysicalPaperEvidence/'+proof.digest).set({...proof,receiptId:receipt,ownerAttestedEveryListedRowMatched:true,ownerAttestedExplicitMarketingScope:true,ownerAttestedKnownOfflineWithdrawalsReviewed:true});
 assert.equal((await reviewNewYearExhibitionAudience(db,uid,claim,line,{...input,physicalSources:[{...source,exactScopeText:'Old app link'}]})).eligible,1);
 const exact=await reviewNewYearExhibitionAudience(db,uid,claim,line,{...input,physicalSources:[source]});assert.equal(exact.eligible,2);assert.equal(exact.exactOneTimePermission,1);
 assert.equal((await db.collection('whatsappBroadcastCampaigns').get()).size,0);assert.equal((await db.collection('whatsappBroadcastAttempts').get()).size,0);
});
