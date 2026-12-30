import {test} from 'node:test';import assert from 'node:assert/strict';
import {initializeApp,getApps} from 'firebase-admin/app';import {getFirestore} from 'firebase-admin/firestore';
import {manageWhatsAppBroadcastCentre} from '../lib/whatsapp/exhibitionBroadcastCallable.js';
import {createHash} from 'node:crypto';
import {digestPaperRows} from '../lib/whatsapp/exhibitionBroadcastPaperBatch.js';
import {previewPaperBatch,commitPaperBatch} from '../lib/whatsapp/exhibitionBroadcastPaperBatchReader.js';
import {MARKETING_SCOPE} from '../lib/whatsapp/exhibitionInstallReview.js';
import {reviewBroadcastQueue,stageBroadcastQueue,approveBroadcastQueue,sendBroadcastQueueBatch} from '../lib/whatsapp/exhibitionBroadcastQueue.js';
import {captureBroadcastProviderStatus,readBroadcastResults} from '../lib/whatsapp/exhibitionBroadcastRepository.js';
import {readRecordedBroadcastScope} from '../lib/whatsapp/exhibitionBroadcastRecordedScope.js';
import {readBroadcastImagePreview} from '../lib/whatsapp/exhibitionBroadcastImage.js';
import {readExactBroadcastTemplate,diagnoseBroadcastTemplate} from '../lib/whatsapp/exhibitionBroadcastProvider.js';
import {rehearseExhibitionInstallTemplate} from '../lib/whatsapp/exhibitionInstallTemplateDraft.js';
import {readCrmExhibitionRosterCounts} from '../lib/whatsapp/exhibitionBroadcastRosterReader.js';
const project='demo-broadcast-roster';
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18496'||process.env.GCLOUD_PROJECT!==project)throw Error('Exact isolated demo emulator required');
const app=getApps()[0]??initializeApp({projectId:project});if(app.options.projectId!==project)throw Error('Wrong project');
const db=getFirestore(app);
process.env.WHATSAPP_PHONE_NUMBER_ID='456';
test('registered owner callable and actual Firestore counts, exact identity and legacy separation',async()=>{
 const docs={
 'users/fixture-owner':{role:'owner',status:'active'},'users/fixture-super':{role:'super_admin',status:'active'},'users/fixture-cashier':{role:'cashier',status:'active'},'users/fixture-inactive':{role:'owner',status:'inactive'},
 'exhibitionEvents/ex-1':{eventName:'Bangalore Jathre',venue:'Fixture Ground',city:'Bangalore',startDate:'2026-12-05',endDate:'2026-12-13'},
 'exhibitionEvents/ex-2':{eventName:'Mysuru Mela',venue:'Fixture Hall',city:'Mysuru',startDate:'2026-12-16',endDate:'2026-12-20'},
 'businessSettings/invoice':{activeExhibition:{enabled:true,name:'Bangalore Jathre',venue:'Fixture Ground',city:'Bangalore',startDate:'2026-12-05',endDate:'2026-12-14'}},
 'customers/c1':{name:'Fixture One',mobile:'9000000001',mobileNormalized:'9000000001',crmSegmentChannel:'exhibition',acquisitionEventId:'ex-1',acquisitionEventName:'Bangalore Jathre',acquisitionEventCity:'Bangalore',status:'active'},
 'customers/c2':{mobile:'9000000002',acquisitionChannel:'Exhibition',status:'active'},
 'customers/c3':{name:'Fixture Three',mobile:'9000000003',lastInvoiceNo:'EX-100',status:'active'},
 'customers/c4':{mobile:'9000000004',crmSegmentChannel:'store',acquisitionChannel:'Exhibition'},
 'customers/c5':{mobile:'9000000002',crmSegmentChannel:'store'},
 'customers/c6':{mobile:'',crmSegmentChannel:'exhibition'},
 'customers/c7':{mobile:'123',crmSegmentChannel:'exhibition'},
 'exhibitionCaptures/cap-1':{exhibitionId:'ex-1',customerId:'c3',mobile:'9000000003',exhibitionName:'Bangalore Jathre',exhibitionLocation:'Fixture Ground, Bangalore',exhibitionStartDate:'2026-12-05',exhibitionEndDate:'2026-12-13'},
 'exhibitionCaptures/legacy':{exhibitionId:'__legacy_pos_exhibition__',customerId:'c1',mobile:'9000000001',exhibitionName:'Bangalore Jathre',exhibitionLocation:'Fixture Ground, Bangalore',exhibitionStartDate:'2026-12-05',exhibitionEndDate:'2026-12-14'},
 'sales/sale-1':{channel:'exhibition',status:'completed',exhibitionId:'ex-2',customerId:'c1',customerMobile:'9000000001',exhibitionName:'Mysuru Mela'},
 'sales/sale-2':{channel:'exhibition',status:'completed',exhibitionId:'ex-1',customerId:'c2',customerMobile:'9000000002'},
 'sales/voided':{channel:'exhibition',status:'cancelled',exhibitionId:'ex-1',customerId:'c1',customerMobile:'9000000001'}
 };
 const batch=db.batch();for(const [path,data] of Object.entries(docs))batch.set(db.doc(path),data);await batch.commit();
 const invoke=(uid,data,role=uid==='fixture-owner'?'owner':uid==='fixture-super'?'super_admin':'cashier')=>manageWhatsAppBroadcastCentre.run({auth:{uid,token:{role}},data});
 await assert.rejects(()=>invoke('fixture-cashier',{action:'list'}),/Owner/);await assert.rejects(()=>invoke('fixture-inactive',{action:'list'},'owner'),/Owner/);await assert.rejects(()=>manageWhatsAppBroadcastCentre.run({data:{action:'list'}}),/Sign in/);
 for(const action of ['list','preview','results','previewPaperBatch','physicalRosterPage']){await assert.rejects(()=>invoke('fixture-owner',{action},''),/Refresh Owner/);await assert.rejects(()=>invoke('fixture-owner',{action},'super_admin'),/Refresh Owner/);await assert.rejects(()=>invoke('fixture-cashier',{action},'owner'),/Refresh Owner/);}
 const superList=await invoke('fixture-super',{action:'list'});assert.equal(superList.events.length,3);
 const list=await invoke('fixture-owner',{action:'list'});assert.equal(list.events.length,3);assert.equal(list.runtimeEnabled,true);
 const manifest=list.events.map(({id,revision})=>({id,revision}));
 const args={audience:'exhibitions_all',events:manifest};
 const preview=await invoke('fixture-owner',{action:'preview',...args});assert.equal(preview.state,'counts_only');assert.equal(preview.crmExhibitionRows,5);assert.equal(preview.validMobileRows,3);assert.equal(preview.uniqueCandidateNumbers,3);assert.equal(preview.identityHeld,1);assert.equal(preview.missingMobile,1);assert.equal(preview.invalidMobile,1);assert.equal(preview.exactAssignedCustomers,2);assert.equal(preview.multiEventCustomers,1);assert.equal(preview.legacyRows,1);assert.equal(preview.legacyExactRows,1);assert.equal(preview.legacyMappingRequired,true);assert.equal(preview.marketingEligible,0);assert.equal(preview.foreignIdentityRows,1);assert.equal(preview.excludedSaleRows,1);assert.ok(!JSON.stringify(preview).includes('9000000001'));
 assert.deepEqual(await readCrmExhibitionRosterCounts(db,'fixture-owner',args),preview);
 const stale=await invoke('fixture-owner',{action:'preview',audience:'exhibitions_all',events:manifest.slice(0,2)});assert.equal(stale.reason,'event_manifest_changed');
 const forged=await invoke('fixture-owner',{action:'approve',confirmed:true,recipientList:[{mobile:'9000000001'}]});assert.equal(forged.sendEnabled,false);
 assert.equal((await db.collection('whatsappBroadcastCampaigns').get()).size,0);
 // Exact protected paper sources and independently reviewed withdrawal ledger
 // are synthetic server-only fixture documents, never browser input.
 const hash=s=>createHash('sha256').update(s).digest('hex'),line='456',now=Date.now();
 const event=manifest.find(e=>e.id==='ex-1'),selected={audience:'exhibitions_selected',events:[event]},paper={manifest:selected,documentRefs:['fixture-paper']};
 assert.equal((await previewPaperBatch(db,'fixture-owner',paper,line,now)).reason,'paper_source_not_verified');
 const signed=[{rowReference:'row-1',customerId:'c1',mobile:'9000000001',capturedDate:'2026-12-06',proofDigest:'a'.repeat(64),explicitMarketingWordingVerified:true,signatureOrRecordedExplicitYesVerified:true},{rowReference:'row-2',customerId:'c3',mobile:'9000000003',capturedDate:'2026-12-07',proofDigest:'b'.repeat(64),explicitMarketingWordingVerified:true,signatureOrRecordedExplicitYesVerified:true}];
 const proof=db.doc('whatsappBroadcastPaperSources/fixture-paper');await proof.set({schema:1,documentRef:'fixture-paper',documentDigest:'c'.repeat(64),eventId:event.id,eventRevision:event.revision,scope:MARKETING_SCOPE,sourceObjectRef:'fixture-actual-source',wordingDigest:'d'.repeat(64),reviewedBy:'fixture-owner',sourceReviewComplete:true,rowCount:signed.length,rosterDigest:digestPaperRows(signed)});
 for(const row of signed){await proof.collection('signedRows').doc(row.rowReference).set(row);await db.doc('whatsappBroadcastWithdrawalReviews/'+hash(row.customerId+':'+row.mobile)).set({schema:1,customerId:row.customerId,mobileHash:hash(row.mobile),line,sourceDigest:'e'.repeat(64),reviewedBy:'fixture-owner',reviewedThrough:now,knownWithdrawalSourcesComplete:true,paperWithdrawalReviewComplete:true,withdrawn:false});}
 const verified=await previewPaperBatch(db,'fixture-owner',paper,line,now);assert.equal(verified.state,'review_only');assert.equal(verified.importEligible,2);assert.equal(verified.uniqueImportCandidates,2);assert.equal(verified.marketingEligible,0);assert.ok(!JSON.stringify(verified).includes('9000000001'));
 const registeredPaper=await invoke('fixture-owner',{action:'previewPaperBatch',audience:selected.audience,events:selected.events,documentRefs:paper.documentRefs});assert.deepEqual(registeredPaper,verified);
 await assert.rejects(()=>invoke('fixture-cashier',{action:'previewPaperBatch',audience:selected.audience,events:selected.events,documentRefs:paper.documentRefs}),/Owner/);
 await db.doc('whatsappInvoiceStops/'+hash(line+':919000000003')).set({fixture:true});
 const later=await previewPaperBatch(db,'fixture-owner',paper,line,now);assert.equal(later.suppressed,1);assert.equal(later.importEligible,1);assert.notEqual(later.digest,verified.digest);
 assert.equal((await previewPaperBatch(db,'fixture-owner',{manifest:args,documentRefs:['fixture-paper']},line,now)).reason,'legacy_mapping_review_required');
 assert.equal((await commitPaperBatch(db,'fixture-owner',paper,line,{digest:later.digest,count:1,requestId:'req-1',confirmed:true},now)).state,'release_disabled');
 assert.equal((await invoke('fixture-owner',{action:'commitPaperBatch',audience:selected.audience,events:selected.events,documentRefs:paper.documentRefs,digest:later.digest,count:1,requestId:'req-1',confirmed:true})).state,'release_disabled');
 assert.equal((await db.collection('whatsappBroadcastPaperEvidence').get()).size,0);assert.equal((await db.collection('whatsappBroadcastPaperBatchReceipts').get()).size,0);
 const physicalSources=[{eventId:event.id,eventRevision:event.revision,sourceLocation:'Fixture physical binder',batchReference:'batch1',captureStartDate:'2026-12-05',captureEndDate:'2026-12-13',exactScopeText:'I agree to receive WELLWITH reorder offers and app-install marketing on WhatsApp'}];
 const invokeClaim=(uid,role,data)=>manageWhatsAppBroadcastCentre.run({auth:{uid,token:{role}},data});
 const physicalArgs={audience:selected.audience,events:selected.events,sources:physicalSources};
 await assert.rejects(()=>invoke('fixture-owner',{action:'previewPhysicalPaper',...physicalArgs},''),/Refresh Owner/);
 await assert.rejects(()=>invokeClaim('fixture-cashier','owner',{action:'physicalRosterPage',...physicalArgs,digest:'a'.repeat(64),page:1}),/Owner/);
 const physical=await invokeClaim('fixture-owner','owner',{action:'previewPhysicalPaper',...physicalArgs});assert.equal(physical.state,'review_only');assert.equal(physical.importEligible,1);assert.equal(physical.suppressed,1);assert.ok(!JSON.stringify(physical).includes('9000000001'));
 const detail=await invokeClaim('fixture-owner','owner',{action:'physicalRosterPage',...physicalArgs,digest:physical.digest,page:1});assert.equal(detail.total,1);assert.equal(detail.rows[0].mobile,'9000000001');assert.equal(detail.rows[0].name,'Fixture One');assert.equal(detail.rows[0].eventId,event.id);
 await assert.rejects(()=>invokeClaim('fixture-owner','owner',{action:'physicalRosterPage',...physicalArgs,digest:'a'.repeat(64),page:1}),/changed/);
 const request={action:'commitPhysicalPaper',...physicalArgs,digest:physical.digest,count:1,requestId:'p1',scopeConfirmed:true,everyListedRowMatched:true,allKnownOfflineWithdrawalsReviewed:true};
 await assert.rejects(()=>invokeClaim('fixture-owner','owner',{...request,everyListedRowMatched:false}),/Exact review/);
 await assert.rejects(()=>invokeClaim('fixture-cashier','owner',request),/Owner/);
 await assert.rejects(()=>invokeClaim('fixture-owner','super_admin',request),/Owner/);
 await assert.rejects(()=>invokeClaim('fixture-owner','owner',{...request,digest:'c'.repeat(64)}),/changed/);
 const [first,second]=await Promise.all([invokeClaim('fixture-owner','owner',request),invokeClaim('fixture-owner','owner',request)]);
 assert.equal(first.state,'recorded');assert.equal(second.state,'recorded');assert.equal(first.imported,1);assert.equal(second.imported,1);assert.equal(Number(first.duplicate)+Number(second.duplicate),1);assert.equal(first.sendEnabled,false);
 const evidence=await db.collection('whatsappBroadcastPhysicalPaperEvidence').get();assert.equal(evidence.size,1);assert.equal(evidence.docs[0].get('customerId'),'c1');assert.equal(evidence.docs[0].get('ownerAttestedEveryListedRowMatched'),true);assert.equal(evidence.docs[0].get('source'),'owner-attested-physical-paper');
 assert.equal((await db.collection('whatsappBroadcastPhysicalPaperReceipts').get()).size,1);
 await db.doc('whatsappInvoiceStops/'+hash(line+':919000000001')).set({fixture:true});
 await assert.rejects(()=>invokeClaim('fixture-owner','owner',{...request,requestId:'p2'}),/changed/);
 await assert.rejects(()=>invokeClaim('fixture-owner','owner',{...request,digest:'c'.repeat(64)}),/already used/);
 const held=await invokeClaim('fixture-owner','owner',{action:'send',campaignId:'f'.repeat(64)});assert.equal(held.sendEnabled,false);
 assert.equal((await db.collection('whatsappBroadcastCampaigns').get()).size,0);
 assert.equal((await db.collection('whatsappBroadcastAttempts').get()).size,0);
 // Legacy alias: exact source metadata + actual IST capture date. A legacy
 // customer with a capture on the corrected end day is new; Dec14 stays held.
 await db.doc('customers/c8').set({mobile:'9000000008',mobileNormalized:'9000000008',crmSegmentChannel:'exhibition',status:'active'});
 await db.doc('customers/c9').set({mobile:'9000000009',mobileNormalized:'9000000009',crmSegmentChannel:'exhibition',status:'active'});
 await db.doc('exhibitionCaptures/legacy-dated').set({exhibitionId:'__legacy_pos_exhibition__',customerId:'c8',mobile:'9000000008',exhibitionName:'Bangalore Jathre',exhibitionLocation:'Fixture Ground, Bangalore',exhibitionStartDate:'2026-12-05',exhibitionEndDate:'2026-12-14',createdAt:new Date('2026-12-13T18:29:59Z')});
 await db.doc('exhibitionCaptures/legacy-outside').set({exhibitionId:'__legacy_pos_exhibition__',customerId:'c9',mobile:'9000000009',exhibitionName:'Bangalore Jathre',exhibitionLocation:'Fixture Ground, Bangalore',exhibitionStartDate:'2026-12-05',exhibitionEndDate:'2026-12-14',createdAt:new Date('2026-12-13T18:30:00Z')});
 const aliasReview={legacyRevision:manifest.find(e=>e.id==='__legacy_pos_exhibition__').revision,targetId:event.id,targetRevision:event.revision,confirmed:true};
 const aliasRequest={action:'previewLegacyAlias',...args,review:aliasReview};
 const alias=await invoke('fixture-owner',aliasRequest);assert.equal(alias.state,'alias_counts_only');assert.equal(alias.legacyRows,3);assert.equal(alias.datedMatchingRows,1);assert.equal(alias.noActualDate,1);assert.equal(alias.outsideCorrectedDates,1);assert.equal(alias.newActiveCustomers,1);assert.equal(alias.combinedActiveCustomers,3);assert.equal(alias.marketingEligible,0);assert.ok(!JSON.stringify(alias).includes('9000000008'));
 assert.equal((await invoke('fixture-owner',{...aliasRequest,review:{...aliasReview,confirmed:false}})).state,'review_required');
 await assert.rejects(()=>invoke('fixture-cashier',aliasRequest),/Owner/);
 assert.equal((await db.collection('whatsappBroadcastPhysicalPaperEvidence').get()).size,1);assert.equal((await db.collection('whatsappBroadcastCampaigns').get()).size,0);
 const aliasPhysical={audience:'exhibitions_selected',events:[event,manifest.find(e=>e.id==='__legacy_pos_exhibition__')],sources:physicalSources,aliasReview};
 const aliasProof=await invoke('fixture-owner',{action:'previewPhysicalPaper',...aliasPhysical});assert.equal(aliasProof.state,'review_only');assert.equal(aliasProof.importEligible,1);
 const aliasPage=await invoke('fixture-owner',{action:'physicalRosterPage',...aliasPhysical,digest:aliasProof.digest,page:1});assert.equal(aliasPage.rows[0].customerId,'c8');
 const queueInput={physical:{manifest:{audience:aliasPhysical.audience,events:aliasPhysical.events},sources:physicalSources,aliasReview},templateId:'1001',requestId:'campaign-one',mapping:[{index:1,source:'exhibition_name'}]};
 let providerGets=0;const fakeFetch=async(url,opts)=>{assert.equal(opts.method??'GET','GET');providerGets++;return new Response(JSON.stringify({data:[{...rehearseExhibitionInstallTemplate(),id:'1001',status:'APPROVED'}]}),{status:200});};
 const provider=await readExactBroadcastTemplate('synthetic-only',fakeFetch);assert.equal(providerGets,1);
 // Sanitized fresh provider review failures never expose raw Meta errors or
 // accept a template with different structure, body, or install CTA.
 const exactTemplate={...rehearseExhibitionInstallTemplate(),id:'1001',status:'APPROVED'};
 const providerCatalogMock=(data,status=200)=>async()=>new Response(JSON.stringify(data),{status});
 const expandedTemplate={...exactTemplate,components:[{type:'HEADER',format:'TEXT',text:'Fixture static header'},exactTemplate.components[0],{type:'FOOTER',text:'Fixture static footer'},{type:'BUTTONS',buttons:[{type:'URL',text:'Install Now',url:'https://store.wellwithkarnataka.in/?install=1'}]}]};
 const expandedProvider=await readExactBroadcastTemplate('synthetic-only',providerCatalogMock({data:[expandedTemplate]}));assert.notEqual(expandedProvider.templateDigest,provider.templateDigest);

 const expectProviderHold=async(mock,reason)=>assert.rejects(()=>readExactBroadcastTemplate('synthetic-only',mock),err=>err.reason===reason&&err.message===reason);
 await expectProviderHold(providerCatalogMock({error:{message:'fixture private provider error'}},400),'provider_catalog_request_rejected');
 await expectProviderHold(providerCatalogMock({error:{message:'fixture private provider error'}},403),'provider_catalog_access_denied');
 await expectProviderHold(providerCatalogMock({data:[exactTemplate],paging:{next:'fixture-private-page'}}),'provider_catalog_incomplete');
 await expectProviderHold(providerCatalogMock({data:[]}),'provider_exact_template_not_unique');
 await expectProviderHold(providerCatalogMock({data:[{...exactTemplate,parameter_format:'NAMED'}]}),'provider_template_structure_mismatch');
 await expectProviderHold(providerCatalogMock({data:[{...exactTemplate,components:[{...exactTemplate.components[0],text:'Different body'},exactTemplate.components[1]]}]}),'provider_template_body_mismatch');
 await expectProviderHold(providerCatalogMock({data:[{...exactTemplate,components:[exactTemplate.components[0],{type:'BUTTONS',buttons:[{type:'URL',text:'Install App',url:'https://example.invalid'}]}]}]}),'provider_template_install_button_mismatch');
 await expectProviderHold(async()=>{throw Error('fixture private transport error');},'provider_catalog_connection_failed');
 await expectProviderHold(providerCatalogMock({data:[{...expandedTemplate,components:[{type:'HEADER',format:'VIDEO',example:{header_handle:['fixture']}},...expandedTemplate.components.slice(1)]}]}),'provider_supported_header_required');
 await expectProviderHold(providerCatalogMock({data:[{...expandedTemplate,components:[{...expandedTemplate.components[0],text:'Hello {{1}}'},...expandedTemplate.components.slice(1)]}]}),'provider_static_text_header_required');
 await expectProviderHold(providerCatalogMock({data:[{...expandedTemplate,components:[...expandedTemplate.components.slice(0,2),{type:'FOOTER',text:'Call {{1}}'},expandedTemplate.components[3]]}]}),'provider_static_text_footer_required');
 await expectProviderHold(providerCatalogMock({data:[{...expandedTemplate,components:[expandedTemplate.components[0],expandedTemplate.components[1],expandedTemplate.components[1],expandedTemplate.components[2],expandedTemplate.components[3]]}]}),'provider_template_structure_mismatch');
 await expectProviderHold(providerCatalogMock({data:[{...expandedTemplate,components:[{...expandedTemplate.components[0],unexpected:'x'},...expandedTemplate.components.slice(1)]}]}),'provider_static_text_header_required');

 const diagnostic=await diagnoseBroadcastTemplate('synthetic-only',providerCatalogMock({data:[exactTemplate]}));assert.deepEqual(diagnostic.componentTypes,['BODY','BUTTONS']);assert.equal(diagnostic.buttonLabel,'Install App');assert.equal(diagnostic.installOriginMatches,true);assert.equal(diagnostic.installPathMatches,true);assert.equal(diagnostic.installQueryMatches,true);assert.equal(diagnostic.installFragmentEmpty,true);assert.ok(!JSON.stringify(diagnostic).includes('1001'));assert.ok(!JSON.stringify(diagnostic).includes('https://'));
 assert.equal(await diagnoseBroadcastTemplate('synthetic-only',providerCatalogMock({error:{message:'private'}},403)),undefined);

 assert.equal((await reviewBroadcastQueue(db,'fixture-owner','owner',queueInput,line,provider)).state,'review_required');
 await invoke('fixture-owner',{action:'commitPhysicalPaper',...aliasPhysical,digest:aliasProof.digest,count:1,requestId:'alias-paper',scopeConfirmed:true,everyListedRowMatched:true,allKnownOfflineWithdrawalsReviewed:true});
 const previewQueue=await reviewBroadcastQueue(db,'fixture-owner','owner',queueInput,line,provider);assert.equal(previewQueue.state,'campaign_review');assert.equal(previewQueue.count,1);assert.equal(previewQueue.sendEnabled,false);assert.ok(!JSON.stringify(previewQueue).includes('9000000008'));
 const qReview={digest:previewQueue.digest,count:1,confirmed:true};
 await assert.rejects(()=>stageBroadcastQueue(db,'fixture-owner','owner',queueInput,line,provider,{...qReview,count:2}),/changed/);
 const [q1,q2]=await Promise.all([stageBroadcastQueue(db,'fixture-owner','owner',queueInput,line,provider,qReview),stageBroadcastQueue(db,'fixture-owner','owner',queueInput,line,provider,qReview)]);
 assert.equal(q1.id,q2.id);assert.equal(Number(q1.duplicate)+Number(q2.duplicate),1);
 const stored=await db.doc('whatsappBroadcastCampaigns/'+q1.id).get();assert.equal(stored.get('state'),'review');assert.equal((await stored.ref.collection('recipients').get()).size,1);
 await assert.rejects(()=>approveBroadcastQueue(db,'fixture-owner','owner',q1.id,{...qReview,confirmed:false},line,provider),/confirmation/);
 await assert.rejects(()=>sendBroadcastQueueBatch(db,'fixture-owner','owner',q1.id,line,'synthetic-only',fakeFetch),/Approved campaign required/);assert.equal(providerGets,1);
 assert.equal((await db.collection('whatsappBroadcastAttempts').get()).size,0);
 const approved=await approveBroadcastQueue(db,'fixture-owner','owner',q1.id,qReview,line,provider);assert.equal(approved.state,'approved');
 const approvedDoc=await stored.ref.get();const approvedAt=approvedDoc.get('approvedAtMs'),sendUntil=approvedDoc.get('sendUntil');assert.equal(sendUntil-approvedAt,60*60*1000);assert.ok(approvedAt<approvedDoc.get('expiresAt'));assert.equal((await approveBroadcastQueue(db,'fixture-owner','owner',q1.id,qReview,line,provider)).duplicate,true);assert.equal((await stored.ref.get()).get('sendUntil'),sendUntil);
 const anotherInput={...queueInput,requestId:'campaign-repeat'};
 const anotherPreview=await reviewBroadcastQueue(db,'fixture-owner','owner',anotherInput,line,provider);
 const anotherReview={digest:anotherPreview.digest,count:1,confirmed:true};
 const another=await stageBroadcastQueue(db,'fixture-owner','owner',anotherInput,line,provider,anotherReview);
 await approveBroadcastQueue(db,'fixture-owner','owner',another.id,anotherReview,line,provider);
 let posts=0;const mockProvider=async(url,opts)=>{if(opts.method==='POST'){posts++;const body=JSON.parse(opts.body);assert.equal(body.to,'919000000008');assert.equal(body.template.name,'wellwith_exhibition_app_install_v1');assert.equal(body.template.components[0].parameters[0].text,'Bangalore Jathre');return new Response(JSON.stringify({messages:[{id:'wamid.fixture-delivery'}]}),{status:200});}return fakeFetch(url,opts);};
 await Promise.all([sendBroadcastQueueBatch(db,'fixture-owner','owner',q1.id,line,'synthetic-only',mockProvider),sendBroadcastQueueBatch(db,'fixture-owner','owner',q1.id,line,'synthetic-only',mockProvider),sendBroadcastQueueBatch(db,'fixture-owner','owner',another.id,line,'synthetic-only',mockProvider)]);
 await sendBroadcastQueueBatch(db,'fixture-owner','owner',another.id,line,'synthetic-only',mockProvider);
 await sendBroadcastQueueBatch(db,'fixture-owner','owner',q1.id,line,'synthetic-only',mockProvider);
 assert.equal(posts,1);assert.equal((await db.collection('whatsappBroadcastAttempts').get()).size,1);assert.equal((await db.collection('whatsappBroadcastInvitationAttempts').get()).size,1);
 const attempt=(await db.collection('whatsappBroadcastAttempts').get()).docs[0],a=attempt.data(),stamp=String(Math.floor(Date.now()/1000));
 const status={id:'wamid.fixture-delivery',recipient_id:'919000000008',status:'delivered',timestamp:stamp,biz_opaque_callback_data:'ww-broadcast:'+attempt.id};
 assert.equal(await db.runTransaction(tx=>captureBroadcastProviderStatus(db,tx,'1024692244044681',line,status)),true);
 assert.equal((await readBroadcastResults(db,'fixture-owner',a.campaignId)).counts.delivered,1);
 assert.equal(await db.runTransaction(tx=>captureBroadcastProviderStatus(db,tx,'wrong-account',line,status)),false);
 const expiredInput={...queueInput,requestId:'expired-campaign'},expiredPreview=await reviewBroadcastQueue(db,'fixture-owner','owner',expiredInput,line,provider),expiredReview={digest:expiredPreview.digest,count:1,confirmed:true};
 const expired=await stageBroadcastQueue(db,'fixture-owner','owner',expiredInput,line,provider,expiredReview);await approveBroadcastQueue(db,'fixture-owner','owner',expired.id,expiredReview,line,provider);
 const past=Date.now()-61*60*1000,expiredRef=db.doc('whatsappBroadcastCampaigns/'+expired.id);await expiredRef.update({createdAt:past-1000,expiresAt:past+15*60*1000,approvedAtMs:past,sendUntil:past+60*60*1000});
 const getsBefore=providerGets,closed=await sendBroadcastQueueBatch(db,'fixture-owner','owner',expired.id,line,'synthetic-only',mockProvider);
 assert.equal(closed.expired,true);assert.equal(closed.attempted,0);assert.equal(providerGets,getsBefore);assert.equal(posts,1);assert.equal((await expiredRef.get()).get('state'),'stopped');assert.equal((await readBroadcastResults(db,'fixture-owner',expired.id)).counts.held,1);
 await db.doc('whatsappAdStops/'+hash(line+':919000000008')).set({fixture:true});
 assert.equal((await reviewBroadcastQueue(db,'fixture-owner','owner',{...queueInput,requestId:'campaign-two'},line,provider)).state,'review_required');
 // Separate one-time owner statement. No physical row inspection claim,
 // no copied paper wording and no global communication preference write.
 await db.doc('customers/c10').set({name:'Fixture Ten',mobile:'9000000010',mobileNormalized:'9000000010',crmSegmentChannel:'exhibition',acquisitionEventId:'ex-1',acquisitionEventName:'Bangalore Jathre',acquisitionEventCity:'Bangalore',status:'active'});
 const promisedLink={version:'owner-promised-app-link-v1',sourceReferences:['Fixture owner paper permission statement','Fixture owner promised install link','Fixture owner all exhibitions statement']};
 const promisedInput={audience:'exhibitions_selected',events:[event],sources:[],promisedLink};
 const promisedPreview=await invoke('fixture-owner',{action:'previewPhysicalPaper',...promisedInput});assert.equal(promisedPreview.state,'review_only');assert.equal(promisedPreview.importEligible,1);assert.ok(!JSON.stringify(promisedPreview).includes('9000000010'));
 const ownerReview={digest:promisedPreview.digest,count:1,requestId:'promised-owner',statementConfirmed:true};
 await assert.rejects(()=>invoke('fixture-owner',{action:'commitPhysicalPaper',...promisedInput,...ownerReview,scopeConfirmed:true,everyListedRowMatched:true,allKnownOfflineWithdrawalsReviewed:true}),/one-time promised link/);
 await assert.rejects(()=>invoke('fixture-owner',{action:'commitPromisedLink',...promisedInput,...ownerReview,statementConfirmed:false}),/Exact promised link/);
 await assert.rejects(()=>invoke('fixture-cashier',{action:'commitPromisedLink',...promisedInput,...ownerReview}),/Owner/);
 const promisedQueueInput={physical:{manifest:{audience:promisedInput.audience,events:promisedInput.events},sources:[],promisedLink},templateId:'1001',requestId:'promised-campaign',mapping:[{index:1,source:'exhibition_name'}]};
 assert.equal((await reviewBroadcastQueue(db,'fixture-owner','owner',promisedQueueInput,line,provider)).state,'review_required');
 const [promise1,promise2]=await Promise.all([invoke('fixture-owner',{action:'commitPromisedLink',...promisedInput,...ownerReview}),invoke('fixture-owner',{action:'commitPromisedLink',...promisedInput,...ownerReview})]);assert.equal(promise1.imported,1);assert.equal(Number(promise1.duplicate)+Number(promise2.duplicate),1);
 const pe=(await db.collection('whatsappBroadcastPromisedLinkEvidence').get()).docs[0].data(),pr=(await db.collection('whatsappBroadcastPromisedLinkReceipts').get()).docs[0].data();
 assert.equal(pe.source,'owner-attested-promised-app-link');assert.equal(pe.scope,'one-time-whatsapp-app-install-link');assert.equal(pe.ownerAttestedEveryListedRowMatched,undefined);assert.equal(pr.independentPaperInspection,false);assert.equal(pr.offlineWithdrawalsIndependentlyReviewed,false);assert.deepEqual(pr.sourceReferences,promisedLink.sourceReferences);
 // Exact owner-selected registered image, immutable source and provider media ID.
 const imageBytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XnYQAAAAASUVORK5CYII=','base64');
 const imagePath='whatsappMedia/fixture-owner/fixture.png',imageId='fixture-image',imageReader=async path=>{assert.equal(path,imagePath);return {bytes:imageBytes,generation:'1001',mimeType:'image/png',size:imageBytes.length};};
 await db.doc('whatsappMedia/'+imageId).set({name:'Fixture.png',mimeType:'image/png',size:imageBytes.length,type:'image',uploadedBy:'fixture-owner',storagePath:imagePath});
 const imagePreview=await readBroadcastImagePreview(db,imageId,imageReader);assert.equal(imagePreview.base64,imageBytes.toString('base64'));assert.equal(imagePreview.mimeType,'image/png');
 const imageTemplate={...expandedTemplate,components:[{type:'HEADER',format:'IMAGE',example:{header_handle:['fixture sample never used']}},...expandedTemplate.components.slice(1)]};
 const imageProvider=await readExactBroadcastTemplate('synthetic-only',providerCatalogMock({data:[imageTemplate]}));
 assert.equal((await reviewBroadcastQueue(db,'fixture-owner','owner',promisedQueueInput,line,imageProvider,imageReader)).reason,'provider_image_header_requires_selection');
 const imageInput={...promisedQueueInput,imageId,imageDigest:imagePreview.digest};
 assert.equal((await reviewBroadcastQueue(db,'fixture-owner','owner',{...imageInput,imageDigest:'a'.repeat(64)},line,imageProvider,imageReader)).state,'review_required');
 const pp=await reviewBroadcastQueue(db,'fixture-owner','owner',imageInput,line,imageProvider,imageReader);assert.equal(pp.state,'campaign_review');assert.equal(pp.count,1);assert.equal(pp.templatePresentation.headerType,'image');assert.equal(pp.templatePresentation.footer,'Fixture static footer');assert.equal(pp.templatePresentation.buttonLabel,'Install Now');assert.equal(pp.presentationDigest,imageProvider.templateDigest);assert.equal(pp.imageReview.digest,imagePreview.digest);
 const pqReview={digest:pp.digest,count:1,confirmed:true};await assert.rejects(()=>stageBroadcastQueue(db,'fixture-owner','owner',imageInput,line,imageProvider,pqReview,imageReader),/review changed/);
 const approvedPresentation={...pqReview,presentationDigest:pp.presentationDigest},pq=await stageBroadcastQueue(db,'fixture-owner','owner',imageInput,line,imageProvider,approvedPresentation,imageReader);
 await assert.rejects(()=>approveBroadcastQueue(db,'fixture-owner','owner',pq.id,pqReview,line,imageProvider,imageReader),/expired or changed/);
 await approveBroadcastQueue(db,'fixture-owner','owner',pq.id,approvedPresentation,line,imageProvider,imageReader);
 let promisedPosts=0,uploads=0;const promisedProvider=async(url,opts)=>{const u=new URL(url);if(opts.method==='POST'&&u.pathname.endsWith('/media')){uploads++;assert.equal(opts.body.get('type'),'image/png');assert.deepEqual(Buffer.from(await opts.body.get('file').arrayBuffer()),imageBytes);return new Response(JSON.stringify({id:'3001'}),{status:200});}if(opts.method==='POST'){promisedPosts++;const body=JSON.parse(opts.body);assert.equal(body.to,'919000000010');assert.deepEqual(body.template.components,[{type:'header',parameters:[{type:'image',image:{id:'3001'}}]},{type:'body',parameters:[{type:'text',text:'Bangalore Jathre'}]}]);return new Response(JSON.stringify({messages:[{id:'wamid.promised-fixture'}]}),{status:200});}if(u.pathname.endsWith('/3001')){assert.equal(u.searchParams.get('phone_number_id'),line);return new Response(JSON.stringify({id:'3001',messaging_product:'whatsapp',mime_type:'image/png',file_size:imageBytes.length,sha256:hash(imageBytes)}),{status:200});}return providerCatalogMock({data:[imageTemplate]})(url,opts);};
 const changedReader=async path=>({...await imageReader(path),generation:'1002'});
 await assert.rejects(()=>sendBroadcastQueueBatch(db,'fixture-owner','owner',pq.id,line,'synthetic-only',promisedProvider,changedReader),/image changed/);assert.equal(uploads,0);assert.equal(promisedPosts,0);
 await sendBroadcastQueueBatch(db,'fixture-owner','owner',pq.id,line,'synthetic-only',promisedProvider,imageReader);assert.equal(uploads,1);assert.equal(promisedPosts,1);
 await sendBroadcastQueueBatch(db,'fixture-owner','owner',pq.id,line,'synthetic-only',promisedProvider,imageReader);assert.equal(uploads,1);assert.equal(promisedPosts,1);
 assert.equal((await db.doc('customerStoreCommunicationPreferences/c10').get()).exists,false);
 await db.doc('whatsappInvoiceStops/'+hash(line+':919000000010')).set({fixture:true});
 assert.equal((await reviewBroadcastQueue(db,'fixture-owner','owner',{...promisedQueueInput,requestId:'promised-after-stop'},line,provider)).state,'review_required');
});

test('354-recipient approved image queue stages once and safely recovers same lost response',async()=>{
 const now=Date.now(),uid='bulk-owner',role='owner',line='456',eventId='bulk-event',imageId='bulk-image',count=354;
 const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XnYQAAAAASUVORK5CYII=','base64'),path='whatsappMedia/bulk-owner/fixture.png',reader=async actual=>{assert.equal(actual,path);return {bytes,generation:'1001',mimeType:'image/png',size:bytes.length};};
 const batch=db.batch();batch.set(db.doc('users/'+uid),{role,status:'active'});batch.set(db.doc('exhibitionEvents/'+eventId),{eventName:'Fixture Bulk Exhibition',venue:'Fixture Hall',city:'Fixture City',startDate:'2026-12-01',endDate:'2026-12-02'});batch.set(db.doc('whatsappMedia/'+imageId),{name:'Bulk.png',mimeType:'image/png',size:bytes.length,type:'image',uploadedBy:uid,storagePath:path});
 for(let i=0;i<count;i++){const mobile=String(9000100000+i);batch.set(db.doc('customers/bulk-'+i),{name:'Fixture '+i,mobile,mobileNormalized:mobile,crmSegmentChannel:'exhibition',acquisitionEventId:eventId,acquisitionEventName:'Fixture Bulk Exhibition',acquisitionEventCity:'Fixture City',status:'active'});}
 await batch.commit();
 const invoke=data=>manageWhatsAppBroadcastCentre.run({auth:{uid,token:{role}},data});
 const {events}=await invoke({action:'list'}),event=events.find(e=>e.id===eventId),manifest=events.map(e=>({id:e.id,revision:e.revision})),legacy=events.find(e=>e.legacy),target=events.find(e=>e.id==='ex-1'),aliasReview={legacyRevision:legacy.revision,targetId:target.id,targetRevision:target.revision,confirmed:true},promisedLink={version:'owner-promised-app-link-v1',sourceReferences:['Synthetic exact bulk paper permission statement','Synthetic one-time promised app link statement']};
 const reviewInput={audience:'exhibitions_all',events:manifest,sources:[],promisedLink,datedRoster:true,aliasReview},preview=await invoke({action:'previewPhysicalPaper',...reviewInput});assert.ok(preview.importEligible>=count);
 const recorded=await invoke({action:'commitPromisedLink',...reviewInput,digest:preview.digest,count:preview.importEligible,requestId:'bulk-consent',statementConfirmed:true});assert.equal(recorded.imported,preview.importEligible);
 // A newly appearing customer is not automatically attested by the resolver.
 await db.doc('customers/bulk-new').set({name:'Fixture new',mobile:'9000100999',mobileNormalized:'9000100999',crmSegmentChannel:'exhibition',acquisitionEventId:eventId,acquisitionEventName:'Fixture Bulk Exhibition',acquisitionEventCity:'Fixture City',status:'active'});
 const requested={audience:'exhibitions_selected',events:[{id:event.id,revision:event.revision}]},scope=await readRecordedBroadcastScope(db,uid,role,requested);assert.equal(scope.state,'recorded_scope');assert.deepEqual(scope.physical.promisedLink.sourceReferences,promisedLink.sourceReferences);assert.equal(scope.physical.aliasReview.targetId,target.id);
 assert.equal((await readRecordedBroadcastScope(db,'fixture-owner','owner',requested,scope.receiptId)).state,'review_required');await assert.rejects(()=>readRecordedBroadcastScope(db,'fixture-cashier','cashier',requested),/Owner/);
 const reused=await readRecordedBroadcastScope(db,uid,role,requested,scope.receiptId);assert.equal(reused.receiptId,scope.receiptId);
 const spec=rehearseExhibitionInstallTemplate(),template={...spec,id:'2001',status:'APPROVED',components:[{type:'HEADER',format:'IMAGE',example:{header_handle:['synthetic sample never used']}},...spec.components]},provider=await readExactBroadcastTemplate('synthetic-only',async()=>new Response(JSON.stringify({data:[template]}),{status:200}));
 const rotatedTemplate={...template,components:template.components.map((part,i)=>i===0?{example:{header_handle:['synthetic rotated provider example never used']},format:'IMAGE',type:'HEADER'}:Object.fromEntries(Object.entries(part).reverse()))},rotatedProvider=await readExactBroadcastTemplate('synthetic-only',async()=>new Response(JSON.stringify({data:[rotatedTemplate]}),{status:200}));
 assert.notEqual(rotatedProvider.templateDigest,provider.templateDigest);assert.equal(rotatedProvider.semanticTemplateDigest,provider.semanticTemplateDigest);
 for(const variant of [{...template,status:'REJECTED'},{...template,category:'UTILITY'},{...template,components:template.components.map(p=>p.type==='BODY'?{...p,text:'Changed body'}:p)},{...template,components:template.components.map(p=>p.type==='BUTTONS'?{...p,buttons:[{...p.buttons[0],url:'https://example.invalid/'}]}:p)}])await assert.rejects(()=>readExactBroadcastTemplate('synthetic-only',async()=>new Response(JSON.stringify({data:[variant]}),{status:200})));
 const image=await readBroadcastImagePreview(db,imageId,reader),input={physical:scope.physical,selection:scope.requested,cohortDigestVersion:2,templateId:'2001',requestId:'bulk-campaign',mapping:[{index:1,source:'exhibition_name'}],imageId,imageDigest:image.digest};
 const started=Date.now(),r=await reviewBroadcastQueue(db,uid,role,input,line,provider,reader);assert.equal(r.state,'campaign_review');assert.equal(r.count,count);assert.equal(r.missingEvidenceRows,1);
 // Held-only churn must not invalidate a still-identical reviewed cohort.
 await db.doc('customers/bulk-new').update({name:'Changed unrecorded name'});
 await db.doc('customers/bulk-new-two').set({name:'Another unrecorded customer',mobile:'9000100998',mobileNormalized:'9000100998',crmSegmentChannel:'exhibition',acquisitionEventId:eventId,acquisitionEventName:'Fixture Bulk Exhibition',acquisitionEventCity:'Fixture City',status:'active'});
 const unchanged=await reviewBroadcastQueue(db,uid,role,input,line,provider,reader);assert.equal(unchanged.count,count);assert.equal(unchanged.missingEvidenceRows,2);assert.equal(unchanged.digest,r.digest,'Unrecorded/held-only churn does not invalidate same exact recipients');
 const confirmed={digest:r.digest,count,confirmed:true,presentationDigest:r.presentationDigest},savedStarted=Date.now(),saved=await stageBroadcastQueue(db,uid,role,input,line,rotatedProvider,confirmed,reader);assert.equal(saved.state,'review');assert.equal(saved.count,count);
 const recovered=await stageBroadcastQueue(db,uid,role,input,line,provider,confirmed,reader);assert.equal(recovered.id,saved.id);assert.equal(recovered.duplicate,true);const head=await db.doc('whatsappBroadcastCampaigns/'+saved.id).get();assert.equal(head.get('state'),'review');assert.equal((await head.ref.collection('recipients').get()).size,count);assert.equal((await head.ref.collection('recipients').where('state','==','queued').get()).size,count);assert.equal(head.get('templateDigestVersion'),2);assert.equal(head.get('templateDigest'),provider.semanticTemplateDigest);assert.equal((await approveBroadcastQueue(db,uid,role,saved.id,confirmed,line,rotatedProvider,reader)).state,'approved');assert.ok((await head.ref.collection('recipients').get()).docs.every(d=>d.get('eventId')===eventId&&d.get('customerId')!=='bulk-new'));
 assert.equal((await db.collection('whatsappBroadcastAttempts').where('campaignId','==',saved.id).get()).size,0);
 // Production callable wire shape (not just the core stage helper). Mock only
 // the provider's GET, with no message sends or live Storage needed here.
 const originalFetch=globalThis.fetch,oldToken=process.env.WHATSAPP_ACCESS_TOKEN,wireTemplate={...spec,id:'2002',status:'APPROVED'};
 let catalogueReads=0;process.env.WHATSAPP_ACCESS_TOKEN='synthetic-only';globalThis.fetch=async(url,opts)=>{assert.match(String(url),/message_templates/);assert.equal(opts?.method??'GET','GET');catalogueReads++;const fresh={...wireTemplate,components:wireTemplate.components.map(part=>Object.fromEntries(Object.entries(part.type==='BODY'?{...part,example:{body_text:[[String(catalogueReads)]]}}:part).reverse()))};return new Response(JSON.stringify({data:[fresh]}),{status:200});};
 try{
  const wire={...requested,useRecordedEvidence:true,sources:[],requestId:'bulk-wire-campaign',templateId:'2002',mapping:[{index:1,source:'exhibition_name'}]};
  const wr=await invoke({action:'reviewCampaign',...wire});assert.equal(wr.state,'campaign_review');assert.equal(wr.count,count);assert.equal(wr.recordedEvidenceKey,scope.receiptId);
  const wireReview={digest:wr.digest,count:wr.count,confirmed:true,presentationDigest:wr.presentationDigest};
  await db.doc('customers/bulk-new-two').update({name:'Changed held-only name'});
  const ws=await invoke({action:'stageCampaign',...wire,recordedEvidenceKey:wr.recordedEvidenceKey,review:wireReview});assert.equal(ws.state,'review');assert.equal(ws.count,count);
  assert.equal((await invoke({action:'stageCampaign',...wire,recordedEvidenceKey:wr.recordedEvidenceKey,review:wireReview})).duplicate,true);
  const wa=await invoke({action:'approveCampaign',campaignId:ws.id,review:wireReview});assert.equal(wa.state,'approved');assert.equal((await db.doc('whatsappBroadcastCampaigns/'+ws.id).get()).get('reviewInput.cohortDigestVersion'),2);
  assert.equal((await db.collection('whatsappBroadcastAttempts').where('campaignId','==',ws.id).get()).size,0);
  const changedWire={...wire,requestId:'bulk-wire-eligible-changed'},before=await invoke({action:'reviewCampaign',...changedWire});assert.equal(before.count,count);
  await db.doc('customers/bulk-0').update({name:'Changed eligible customer name'});
  await assert.rejects(()=>invoke({action:'stageCampaign',...changedWire,recordedEvidenceKey:before.recordedEvidenceKey,review:{digest:before.digest,count:before.count,confirmed:true,presentationDigest:before.presentationDigest}}),e=>e.code==='failed-precondition'&&e.details?.reason==='eligible_recipient_count_changed');
  assert.equal(catalogueReads,6);
 }finally{globalThis.fetch=originalFetch;if(oldToken===undefined)delete process.env.WHATSAPP_ACCESS_TOKEN;else process.env.WHATSAPP_ACCESS_TOKEN=oldToken;}
 console.log('354 synthetic exact rows: review '+(savedStarted-started)+'ms; stage+idempotent recovery '+(Date.now()-savedStarted)+'ms; complete fixture '+(Date.now()-now)+'ms. No provider POST.');
});

test('owner-only campaign customer result rows: exact categories, pagination, live transitions and CRM identity',async()=>{
 const uid='results-owner',claim='owner',campaignId=createHash('sha256').update('synthetic-result-campaign').digest('hex'),ref=db.doc('whatsappBroadcastCampaigns/'+campaignId),now=Date.now();
 const states=[...Array(26).fill('delivered'),'read','failed','failed','failed','undeliverable','invalid_number','confirmed_no_account','accepted','sent','uncertain','sending','queued','held'];
 const codes={27:131049,28:131050,29:130472,30:131026};
 const rows=states.map((state,i)=>{const mobile=String(9000200000+i),customerId='result-'+i,recipientHash=createHash('sha256').update('91'+mobile).digest('hex'),recipientId=createHash('sha256').update(campaignId+':'+recipientHash).digest('hex');return {recipientId,recipientHash,customerId,mobile,eventId:'ex-1',eventRevision:'d'.repeat(64),eventLabel:'Synthetic Exhibition',evidenceDigest:['e'.repeat(64)],state,...(codes[i]?{errorCode:codes[i]}:{}),...(state==='accepted'?{attemptId:'a'.repeat(64),providerMessageId:'wamid.synthetic-result'}:{}),providerStatusAt:now-1000};});
 const batch=db.batch();batch.set(db.doc('users/'+uid),{role:claim,status:'active'});batch.set(ref,{id:campaignId,state:'approved',count:rows.length,createdBy:uid,accountId:'123',phoneNumberId:'456',createdAt:now-5000});
 for(const [i,row] of rows.entries()){batch.set(ref.collection('recipients').doc(row.recipientId),row);batch.set(db.doc('customers/'+row.customerId),{name:'Synthetic customer '+i,mobile:row.mobile,mobileNormalized:i===29?'9000200999':row.mobile});}await batch.commit();
 const invoke=(group,page=1,extra={},actor=uid,role=claim)=>manageWhatsAppBroadcastCentre.run({auth:{uid:actor,token:{role}},data:{action:'resultRows',campaignId,group,page,...extra}});
 await assert.rejects(()=>invoke('delivered',1,{},'fixture-cashier','cashier'),/Owner/);await assert.rejects(()=>invoke('delivered',1,{},uid,'super_admin'),/Refresh Owner/);await assert.rejects(()=>invoke('bad'),/Select a result page/);
 const first=await invoke('delivered'),second=await invoke('delivered',2,{revision:first.revision});assert.deepEqual(first.counts,{delivered:27,failed:6,pending:5,held:1});assert.equal(first.stateCounts.read,1);assert.equal(first.rows.length,25);assert.equal(second.rows.length,2);assert.equal(new Set([...first.rows,...second.rows].map(x=>x.recipientId)).size,27);assert.ok(first.rows.every(r=>r.identityMatched&&r.name&&r.mobile));
 const fail=await invoke('failed');assert.equal(fail.total,6);assert.equal(fail.failureReasons.length,6);assert.deepEqual(new Set(fail.failureReasons.map(x=>x.key)),new Set(['marketing_limit','marketing_optout','marketing_experiment','undeliverable','invalid_number','no_account']));
 const mismatch=fail.rows.find(r=>r.errorCode===130472);assert.equal(mismatch.identityMatched,false);assert.equal(mismatch.mobile,null);assert.equal(mismatch.name,'');assert.ok(!JSON.stringify(mismatch).includes('9000200029'));
 const undeliverable=await invoke('failed',1,{reason:'undeliverable'});assert.equal(undeliverable.total,1);assert.equal(undeliverable.rows[0].errorCode,131026);assert.match(undeliverable.rows[0].failureReason,/account status unknown/);
 const pending=await invoke('pending');assert.deepEqual(new Set(pending.rows.map(r=>r.state)),new Set(['queued','sending','accepted','sent','uncertain']));assert.equal((await invoke('held')).total,1);
 const {applySignedBroadcastStatus}=await import('../lib/whatsapp/exhibitionBroadcastModel.js'),accepted=rows.find(r=>r.state==='accepted'),updated=applySignedBroadcastStatus({accountId:'123',phoneNumberId:'456',createdAt:now-5000},accepted,'456','123',{status:'delivered',id:accepted.providerMessageId,recipient_id:'91'+accepted.mobile,timestamp:String(Math.floor(now/1000))},now);
 assert.equal(updated.state,'delivered');await ref.collection('recipients').doc(accepted.recipientId).set(updated);
 const stale=await invoke('delivered',2,{revision:first.revision});assert.equal(stale.state,'changed');assert.equal(stale.rows.length,0);
 const latest=await invoke('delivered');assert.equal(latest.counts.delivered,28);assert.equal(latest.counts.pending,4);assert.equal((await invoke('failed',1,{},'fixture-super','super_admin')).total,6);
 assert.equal((await db.collection('whatsappBroadcastAttempts').where('campaignId','==',campaignId).get()).size,0);
});

test('saved customer Lists: owner authorization, persistent filters, exact dynamic statuses and no customer mutation',async()=>{
 const {manageCustomerLists}=await import('../lib/customerLists/manageCustomerLists.js'),uid='results-owner',role='owner',campaignId=createHash('sha256').update('synthetic-result-campaign').digest('hex');
 await db.doc('customers/list-exact-customer').set({name:'List Synthetic Customer',mobile:'9000500000',mobileNormalized:'9000500000',status:'active',crmSegmentChannel:'exhibition',acquisitionEventId:'ex-1'});
 await db.doc('customers/list-inactive-customer').set({name:'List Synthetic Inactive',mobile:'9000500001',mobileNormalized:'9000500001',status:'inactive',crmSegmentChannel:'exhibition',acquisitionEventId:'ex-1'});
 await db.doc('leads/list-exact-lead').set({name:'List Synthetic Lead',mobile:'9000500002',stage:'follow_up',source:'Exhibition'});
 const before=(await db.doc('customers/list-exact-customer').get()).data(),invoke=(data,actor=uid,claim=role)=>manageCustomerLists.run({auth:{uid:actor,token:{role:claim}},data});
 await assert.rejects(()=>invoke({action:'menu'},'fixture-cashier','cashier'),/Owner/);await assert.rejects(()=>invoke({action:'menu'},uid,'super_admin'),/Owner/);
 const menu=await invoke({action:'menu'});assert.ok(menu.campaigns.some(c=>c.id===campaignId));assert.ok(menu.exhibitions.some(e=>e.id==='ex-1'));
 const filters={kind:'broadcast',campaignId,group:'delivered',deliveryState:'read'},r=await invoke({action:'rows',filter:filters,page:1});assert.equal(r.total,1);assert.equal(r.rows[0].state,'read');
 const failed=await invoke({action:'rows',filter:{kind:'broadcast',campaignId,group:'failed',reason:'marketing_limit'},page:1});assert.equal(failed.total,1);assert.equal(failed.rows[0].errorCode,131049);
 const uncertainty=await invoke({action:'rows',filter:{kind:'broadcast',campaignId,group:'pending',deliveryState:'uncertain'},page:1});assert.equal(uncertainty.total,1);
 const saved=await invoke({action:'save',name:'Fixture Read Customers',filter:filters});assert.equal(saved.state,'saved');assert.equal((await invoke({action:'save',name:'fixture read customers',filter:filters})).duplicate,true);
 await assert.rejects(()=>invoke({action:'save',name:'Fixture Read Customers',filter:{kind:'leads',stage:'new'}}),e=>e.code==='already-exists');
 const after=(await invoke({action:'menu'},'fixture-super','super_admin')).saved.find(d=>d.id===saved.id);assert.deepEqual(after.filter,filters);
 const exactCustomer={kind:'customers',status:'active',channel:'exhibition',exhibitionId:'ex-1'},customers=await invoke({action:'rows',filter:exactCustomer,page:1});assert.ok(customers.rows.some(r=>r.id==='list-exact-customer'));assert.ok(!customers.rows.some(r=>r.id==='list-inactive-customer'));
 const leads=await invoke({action:'rows',filter:{kind:'leads',stage:'follow_up'},page:1});assert.ok(leads.rows.some(r=>r.id==='list-exact-lead'));assert.equal(leads.rows.find(r=>r.id==='list-exact-lead').status,'follow_up');
 await assert.rejects(()=>invoke({action:'save',name:'Forged list',filter:{...exactCustomer,allowSending:true}}),/valid filters/);
 assert.deepEqual((await db.doc('customers/list-exact-customer').get()).data(),before);
 const doc=(await db.doc('customerListDefinitions/'+saved.id).get()).data();assert.ok(!JSON.stringify(doc).includes('9000500000'));assert.equal(doc.createdBy,uid);
});

test('Create Broadcast from a live List resolves exact current unique customer identities without consent or writes',async()=>{
 const {manageCustomerLists}=await import('../lib/customerLists/manageCustomerLists.js'),uid='results-owner',role='owner',campaignId=createHash('sha256').update('synthetic-result-campaign').digest('hex');
 const invoke=(data,actor=uid,claim=role)=>manageCustomerLists.run({auth:{uid:actor,token:{role:claim}},data});
 await db.doc('customers/result-27').update({status:'active'});
 const filter={kind:'broadcast',campaignId,group:'failed',reason:'marketing_limit'},rows=await invoke({action:'rows',filter,page:1});
 const input={action:'reviewBroadcastAudience',filter,revision:rows.revision,campaignId},before=await db.doc('customers/result-27').get(),attempts=(await db.collection('whatsappBroadcastAttempts').get()).size;
 const review=await invoke(input);assert.equal(review.state,'review_only');assert.equal(review.selectedCount,1);assert.equal(review.matchedCustomers,1);assert.equal(review.deliveryPolicyHeld,1);assert.equal(review.permissionVerified,false);assert.equal(review.sendEnabled,false);assert.equal(review.campaignId,campaignId);assert.match(review.digest,/^[a-f0-9]{64}$/);assert.ok(!JSON.stringify(review).includes('9000200027'));assert.equal(review.identities,undefined);
 await assert.rejects(()=>invoke(input,'fixture-cashier','cashier'),/Owner/);await assert.rejects(()=>invoke({...input,revision:'f'.repeat(64)}),/changed/);
 await assert.rejects(()=>invoke({...input,campaignId:'e'.repeat(64)}),/changed/);await assert.rejects(()=>invoke({...input,filter:{...filter,allowSending:true}}),/Refresh the list/);
 assert.deepEqual((await db.doc('customers/result-27').get()).data(),before.data());
 await db.doc('customers/list-collision').set({status:'active',mobile:'9000999998',alternateMobile:'+919000200027'});
 const ambiguous=await invoke(input);assert.equal(ambiguous.matchedCustomers,0);assert.equal(ambiguous.identityHeld,1);assert.notEqual(ambiguous.digest,review.digest);
 await db.doc('customers/list-collision').delete();
 await db.doc('customers/result-27').update({status:'inactive'});const inactive=await invoke(input);assert.equal(inactive.matchedCustomers,0);assert.equal(inactive.inactiveHeld,1);await db.doc('customers/result-27').update({status:'active'});
 await db.doc('leads/list-linked-1').set({name:'Synthetic verified lead',mobile:'9000500000',customerId:'list-exact-customer',stage:'follow_up',source:'Exhibition'});
 await db.doc('leads/list-linked-2').set({name:'Duplicate synthetic lead',mobile:'9000500000',customerId:'list-exact-customer',stage:'follow_up',source:'Exhibition'});
 const lf={kind:'leads',stage:'follow_up'},lr=await invoke({action:'rows',filter:lf,page:1}),ld=await invoke({action:'reviewBroadcastAudience',filter:lf,revision:lr.revision});
 assert.ok(ld.selectedCount>=3);assert.ok(ld.matchedCustomers>=1);assert.ok(ld.duplicateRows>=1);assert.ok(ld.identityHeld>=1);assert.equal(ld.sendEnabled,false);assert.equal(ld.permissionVerified,false);
 const cf={kind:'customers',status:'active',channel:'exhibition',exhibitionId:'ex-1'},cr=await invoke({action:'rows',filter:cf,page:1}),cd=await invoke({action:'reviewBroadcastAudience',filter:cf,revision:cr.revision});
 assert.equal(cd.selectedCount,cr.total);assert.ok(cd.matchedCustomers>=1);assert.equal(cd.sendEnabled,false);
 assert.equal((await db.collection('whatsappBroadcastAttempts').get()).size,attempts);
});
