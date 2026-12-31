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

test('same dormant queue: exact one eligible sample, strict route and once-only, full excludes it; offer revision and STOP held',async()=>{
 const {listNewYearSampleCandidatesCore,reviewNewYearCompleteCore,reviewNewYearQueueCore,stageNewYearQueue,stageNewYearQueueCore,approveNewYearQueueCore,sendNewYearQueueBatchCore}=await import('../lib/whatsapp/newYearExhibitionQueue.js');
 const {readExactBroadcastTemplate}=await import('../lib/whatsapp/exhibitionBroadcastProvider.js');
 const {readBroadcastImage,broadcastImageDigest}=await import('../lib/whatsapp/exhibitionBroadcastImage.js');
 const {NEW_YEAR_EXHIBITION_TEMPLATE:t}=await import('../lib/whatsapp/exhibitionInstallTemplateDraft.js');
 const {WHATSAPP_BUSINESS_ACCOUNT_ID:accountId}=await import('../lib/whatsapp/templateSync.js');
 const {captureBroadcastProviderStatus}=await import('../lib/whatsapp/exhibitionBroadcastRepository.js');
 const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
 const canonicalHash=x=>hash(JSON.stringify(canonical(x))),offerClock=()=>Date.parse('2027-01-01T01:00:00Z');
 {
  await db.doc('products/fixture-pulp').set({sku:'pulp',status:'active',mrp:849,minimumOnlinePrice:650,name:'Synthetic Pulp',gstRate:5});
  const p=await db.doc('products/fixture-pulp').get(),productRevision=canonicalHash([p.id,p.updateTime.seconds,p.updateTime.nanoseconds]),base={schema:1,enabled:true,productId:p.id,productRevision,approvedBy:uid,startsAtMs:Date.parse('2026-12-31T18:30:00Z'),endsAtMs:Date.parse('2027-01-01T18:30:00Z'),pricePaise:70000,includeOneFreeNewYearGift:true};
  const oldDigest=canonicalHash(['new-year-store-offer-v1',base]);await db.doc('customerStoreNewYearOffer/current').set({...base,digest:oldDigest});
  const bytes=new Uint8Array([137,80,78,71,13,10,26,10,1]),reader=async()=>({bytes,generation:'123',mimeType:'image/png',size:bytes.length});
  await db.doc('whatsappMedia/fixture-image').set({type:'image',mimeType:'image/png',uploadedBy:uid,name:'Fixture.png',storagePath:'whatsappMedia/'+uid+'/fixture.png',size:bytes.length});
  const source=await readBroadcastImage(db,'fixture-image',reader),template={id:'1004',name:t.name,language:'en',category:'MARKETING',status:'APPROVED',parameter_format:'POSITIONAL',components:[{type:'HEADER',format:'IMAGE'},{type:'BODY',text:t.body},{type:'BUTTONS',buttons:[{type:'URL',text:'Order Now',url:'https://store.wellwithkarnataka.in/'}]}]};
  const calls=[],fetcher=async(u,i)=>{const path=new URL(u).pathname,method=i?.method??'GET';if(method==='POST'){calls.push(path);if(path.endsWith('/media'))return Response.json({id:'9000'});if(path.endsWith('/marketing_messages')){const wire=JSON.parse(i.body);assert.equal(wire.product_policy,'STRICT');assert.equal(wire.template.components.length,2);return Response.json({contacts:[{wa_id:wire.to}],messages:[{id:'wamid.sample'}]});}throw Error('Unexpected route '+path);}
   if(path.endsWith('/message_templates'))return Response.json({data:[template]});if(path.endsWith('/phone_numbers'))return Response.json({data:[{id:line}]});if(path.endsWith('/'+accountId))return Response.json({id:accountId,marketing_messages_onboarding_status:'ONBOARDED'});if(path.endsWith('/9000'))return Response.json({id:'9000',messaging_product:'whatsapp',mime_type:'image/png',file_size:bytes.length,sha256:source.binding.sha256});throw Error('Unexpected mock '+path);};
  const provider=await readExactBroadcastTemplate('mock',fetcher,'1004'),g=await db.runTransaction(tx=>readDatedEventWindow(db,tx),{readOnly:true}),manifest={audience:'exhibitions_all',events:g.events.map(e=>({id:e.id,revision:e.revision}))},i={manifest,requestId:'fixture-sample',templateId:'1004',imageId:'fixture-image',imageDigest:broadcastImageDigest(source.binding),mode:'sample'};
  assert.equal((await listNewYearSampleCandidatesCore(db,uid,claim,line,i,provider,1,'',reader,offerClock)).state,'review_required'); // old v1 cannot send current terms
  const upgraded={...base,schema:2,quantityPolicy:'multi_v2',maxQuantity:50,priorOfferDigest:oldDigest};await db.doc('customerStoreNewYearOffer/quantityV2').set({...upgraded,digest:canonicalHash(['new-year-store-offer-v2',upgraded])});
  const whole=await reviewNewYearCompleteCore(db,uid,claim,line,{...i,mode:'all'},provider,reader,offerClock);assert.equal(whole.summary.eligible,1);assert.equal(whole.queueReview.count,1);assert.equal(whole.queueReview.sendEnabled,false);assert.equal(whole.queueReview.sampleDelivery,'missing');await assert.rejects(stageNewYearQueue(db,uid,claim,line,{...i,mode:'all'},provider,{...whole.queueReview,confirmed:true},reader),/sample is awaiting signed delivery/);await assert.rejects(stageNewYearQueueCore(db,uid,claim,line,{...i,mode:'all'},provider,{...whole.queueReview,confirmed:true},reader,true,offerClock),/sample is awaiting signed delivery/);
  const choices=await listNewYearSampleCandidatesCore(db,uid,claim,line,i,provider,1,'',reader,offerClock);assert.equal(choices.state,'sample_choices');assert.equal(choices.eligible,1);assert.equal(choices.choices[0].mobileSuffix,'9901');assert.doesNotMatch(JSON.stringify(choices),/6999999901/);assert.equal((await listNewYearSampleCandidatesCore(db,uid,claim,line,i,provider,1,'6999999901',reader,offerClock)).state,'review_required');
  assert.equal((await reviewNewYearQueueCore(db,uid,claim,line,{...i,sampleRecipientId:'a'.repeat(64)},provider,reader,offerClock)).state,'review_required');i.sampleRecipientId=choices.choices[0].id;
  const reviewed=await reviewNewYearQueueCore(db,uid,claim,line,i,provider,reader,offerClock);assert.equal(reviewed.state,'new_year_campaign_review');assert.equal(reviewed.count,1);assert.equal(reviewed.sample.mobileSuffix,'9901');assert.equal(reviewed.sendEnabled,false);
  const review={...reviewed,confirmed:true};
  assert.equal((await stageNewYearQueueCore(db,uid,claim,line,i,provider,review,reader)).state,'release_disabled');
  await assert.rejects(stageNewYearQueueCore(db,uid,claim,line,i,provider,{...review,offerDigest:'f'.repeat(64)},reader,true,offerClock),/Campaign review changed/);
  const stage=await stageNewYearQueueCore(db,uid,claim,line,i,provider,review,reader,true,offerClock);assert.equal(stage.count,1);
  assert.equal((await stageNewYearQueueCore(db,uid,claim,line,i,provider,review,reader,true,offerClock)).duplicate,true);
  assert.equal((await approveNewYearQueueCore(db,uid,claim,line,stage.id,provider,review,reader,true,offerClock)).state,'approved');
  assert.equal((await sendNewYearQueueBatchCore(db,uid,claim,line,stage.id,'mock',fetcher,reader)).attempted,0);assert.deepEqual(calls,[]);
  const outcome=await sendNewYearQueueBatchCore(db,uid,claim,line,stage.id,'mock',fetcher,reader,true,offerClock);assert.equal(outcome.attempted,1);assert.deepEqual(calls,['/v27.0/'+line+'/media','/v27.0/'+line+'/marketing_messages']);
  const rows=await db.collection('whatsappBroadcastCampaigns/'+stage.id+'/recipients').get(),row=rows.docs[0].data();assert.equal(row.state,'accepted');assert.equal(row.providerMessageId,'wamid.sample');
  const {readNewYearSampleDeliveryState}=await import('../lib/whatsapp/newYearSampleDeliveryProof.js');assert.equal(await db.runTransaction(tx=>readNewYearSampleDeliveryState(db,tx,line,review.offerDigest),{readOnly:true}),'pending');
  const {newYearOfferRecipientKeys}=await import('../lib/whatsapp/newYearOfferRecipientLock.js');const [commonKey,ownKey,otherKey]=newYearOfferRecipientKeys(line,row.recipientHash),lock=await db.doc('whatsappBroadcastInvitationAttempts/'+commonKey).get();assert.equal(lock.get('attemptId'),row.attemptId);assert.equal(lock.get('recipientHash'),row.recipientHash);assert.equal((await db.doc('whatsappBroadcastInvitationAttempts/'+ownKey).get()).get('attemptId'),row.attemptId);assert.equal((await db.doc('whatsappBroadcastInvitationAttempts/'+otherKey).get()).exists,false);
  assert.equal(await db.runTransaction(tx=>captureBroadcastProviderStatus(db,tx,accountId,line,{status:'delivered',id:'wamid.sample',recipient_id:'91'+row.mobile,biz_opaque_callback_data:'ww-broadcast:'+row.attemptId,timestamp:String(Math.floor(Date.now()/1000)),pricing:{category:'marketing_lite'}},Date.now())),true);
  // Synthetic pre-migration accepted sample had only the original per-template lock.
  await db.doc('whatsappBroadcastInvitationAttempts/'+commonKey).delete();assert.equal(await db.runTransaction(tx=>captureBroadcastProviderStatus(db,tx,accountId,line,{status:'read',id:'wamid.sample',recipient_id:'91'+row.mobile,biz_opaque_callback_data:'ww-broadcast:'+row.attemptId,timestamp:String(Math.floor(Date.now()/1000)),pricing:{category:'marketing_lite'}},Date.now())),true);assert.equal((await db.doc('whatsappBroadcastInvitationAttempts/'+commonKey).get()).exists,false);assert.equal(await db.runTransaction(tx=>readNewYearSampleDeliveryState(db,tx,line,review.offerDigest),{readOnly:true}),'verified');assert.equal(await db.runTransaction(tx=>readNewYearSampleDeliveryState(db,tx,line,'f'.repeat(64)),{readOnly:true}),'held');
  const after=await sendNewYearQueueBatchCore(db,uid,claim,line,stage.id,'mock',fetcher,reader,true,offerClock);assert.equal(after.attempted,0);assert.equal(calls.length,2);
  // A delivered sample remains excluded from a new full-campaign review.
  const full=await reviewNewYearQueueCore(db,uid,claim,line,{...i,mode:'all',sampleRecipientId:undefined,requestId:'fixture-full'},provider,reader,offerClock);assert.equal(full.state,'review_required');
  const event=g.events.find(x=>x.id==='e'),physical={eventId:event.id,eventRevision:event.revision,sourceLocation:'Fixture paper',batchReference:'fixture-offer',captureStartDate:'2026-12-05',captureEndDate:'2026-12-13',exactScopeText:NEW_YEAR_ONE_TIME_SCOPE};
  const f={...i,mode:'all',sampleRecipientId:undefined,requestId:'fixture-full-one-time',physicalSources:[physical]};
  assert.equal((await listNewYearSampleCandidatesCore(db,uid,claim,line,{...f,mode:'sample',requestId:'fixture-second-sample'},provider,1,'',reader,offerClock)).state,'sample_already_attempted');
  const genericLock=db.doc('whatsappBroadcastInvitationAttempts/'+newYearOfferRecipientKeys(line,hash('916999999904'))[2]);await genericLock.set({campaignId:'f'.repeat(64),recipientId:'e'.repeat(64),attemptId:'d'.repeat(64)});assert.equal((await reviewNewYearQueueCore(db,uid,claim,line,f,provider,reader,offerClock)).state,'review_required');await genericLock.delete();
  const fr=await reviewNewYearQueueCore(db,uid,claim,line,f,provider,reader,offerClock);assert.equal(fr.state,'new_year_campaign_review');assert.equal(fr.count,1);
  const fs=await stageNewYearQueueCore(db,uid,claim,line,f,provider,{...fr,confirmed:true},reader,true,offerClock);
  await approveNewYearQueueCore(db,uid,claim,line,fs.id,provider,{...fr,confirmed:true},reader,true,offerClock);
  await db.doc('whatsappAdStops/'+hash(line+':916999999904')).set({stopped:true});
  const held=await sendNewYearQueueBatchCore(db,uid,claim,line,fs.id,'mock',fetcher,reader,true,offerClock);assert.equal(held.attempted,0);
  const stopped=(await db.collection('whatsappBroadcastCampaigns/'+fs.id+'/recipients').get()).docs[0];assert.equal(stopped.get('state'),'held');assert.equal(calls.filter(x=>x.endsWith('/marketing_messages')).length,1);
  const {readCurrentNewYearOfferForBroadcast}=await import('../lib/customerStore/newYearStoreOffer.js');
  assert.ok(await db.runTransaction(tx=>readCurrentNewYearOfferForBroadcast(db,tx,offerClock()),{readOnly:true}));
  await db.doc('products/fixture-pulp').update({minimumOnlinePrice:651});
  assert.equal(await db.runTransaction(tx=>readCurrentNewYearOfferForBroadcast(db,tx,offerClock()),{readOnly:true}),null);
 }
});
