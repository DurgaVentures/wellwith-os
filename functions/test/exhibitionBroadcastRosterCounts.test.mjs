import {test} from 'node:test';import assert from 'node:assert/strict';
import {crmExhibitionSegment,planCrmExhibitionRosterCounts} from '../lib/whatsapp/exhibitionBroadcastRosterCounts.js';
import {preparePaperReviewEvidence,PAPER_EVIDENCE_WRITES_ENABLED} from '../lib/whatsapp/exhibitionBroadcastPaperReview.js';
import {MARKETING_SCOPE} from '../lib/whatsapp/exhibitionInstallReview.js';
const event={id:'event',eventName:'Bangalore Jathre',venue:'Fixture',city:'Bangalore',startDate:'2026-12-05',endDate:'2026-12-13',revision:'a'.repeat(64)};
test('CRM segmentation exact explicit override, acquisition fallback and EX prefix',()=>{for(const x of [{crmSegmentChannel:' exhibition '},{acquisitionSource:'POS exhibition'},{lastInvoiceNo:'EX-1'}])assert.equal(crmExhibitionSegment(x),true);for(const x of [{crmSegmentChannel:'store',acquisitionSource:'exhibition'},{acquisitionChannel:'online',lastInvoiceNo:'EX-1'},{type:'online'}])assert.equal(crmExhibitionSegment(x),false);});
test('counts-only matches exact mobile and current unique identity, no inference from legacy rows',()=>{
 const rows=[{id:'c1',mobile:'9000000001',crmSegmentChannel:'exhibition'},{id:'c2',mobile:'9000000001',crmSegmentChannel:'store'},{id:'c3',mobile:'9000000003',crmSegmentChannel:'exhibition'}],src={eventId:event.id,source:'sale',channel:'exhibition',status:'completed',customerId:'c3',mobile:'9000000003'};
 const a=planCrmExhibitionRosterCounts(rows,[event],[src,{...src,customerId:'c1',mobile:'9000000001'}],true);assert.equal(a.crmExhibitionRows,2);assert.equal(a.uniqueCandidateNumbers,2);assert.equal(a.identityHeld,1);assert.equal(a.exactAssignedCustomers,1);assert.equal(a.marketingEligible,0);assert.ok(!JSON.stringify(a).includes('9000000003'));
 assert.equal(planCrmExhibitionRosterCounts(rows,[event],[src],false).state,'review_required');
 const alternate=planCrmExhibitionRosterCounts([...rows,{id:'other',mobile:'9000000004',alternateMobile:'9000000003',crmSegmentChannel:'store'}],[event],[src],true);assert.equal(alternate.exactAssignedCustomers,0);assert.equal(alternate.identityHeld,2);
});
test('paper input is not proof: exact server-discovered signed row, identity, scope and withdrawal check mandatory',()=>{
 const request={eventId:event.id,eventRevision:event.revision,documentRef:'paper',rowReference:'row1',capturedDate:event.startDate,scope:MARKETING_SCOPE,reviewerAttestation:true},verified={customerId:'c',mobile:'9000000001',eventMembershipVerified:true,exactDocumentRef:'paper',exactRowReference:'row1',proofDigest:'b'.repeat(64),explicitMarketingWordingVerified:true,signatureOrRecordedExplicitYesVerified:true,withdrawalSourcesComplete:true,withdrawn:false};
 assert.equal(preparePaperReviewEvidence(event,request,verified,'owner').explicitYes,true);
 for(const patch of [{withdrawn:true},{withdrawalSourcesComplete:false},{signatureOrRecordedExplicitYesVerified:false},{exactRowReference:'different'},{explicitMarketingWordingVerified:false},{eventMembershipVerified:false}])assert.equal(preparePaperReviewEvidence(event,request,{...verified,...patch},'owner'),null);
 assert.equal(preparePaperReviewEvidence(event,{...request,scope:'invoice-only'},verified,'owner'),null);assert.equal(PAPER_EVIDENCE_WRITES_ENABLED,false);
});

import {previewLegacyAlias} from '../lib/whatsapp/exhibitionBroadcastLegacyAlias.js';
test('legacy alias exact corrected date, completed sale, duplicate and metadata holds',()=>{
 const legacy={...event,id:'__legacy_pos_exhibition__',revision:'b'.repeat(64),endDate:'2026-12-14'};
 const review={legacyRevision:legacy.revision,targetId:event.id,targetRevision:event.revision,confirmed:true};
 const member={id:'c1',mobile:'9000000001',status:'active',crmSegmentChannel:'exhibition'};
 const base={source:'sale',eventId:legacy.id,customerId:'c1',mobile:member.mobile,eventName:legacy.eventName,venue:legacy.venue,city:legacy.city,startDate:legacy.startDate,endDate:legacy.endDate,actualDate:'2026-12-13',channel:'exhibition',status:'completed'};
 const result=previewLegacyAlias([member],[event,legacy],[base,{...base,actualDate:'2026-12-14'},{...base,status:'cancelled'},{...base,eventName:'Other'},{...base,source:'acquisition'},{...base,actualDate:''}],review);
 assert.equal(result.state,'alias_counts_only');assert.equal(result.newActiveCustomers,1);assert.equal(result.outsideCorrectedDates,1);assert.equal(result.nonCompletedSale,1);assert.equal(result.unverifiedMetadata,1);assert.equal(result.acquisitionOnly,1);assert.equal(result.noActualDate,1);assert.equal(result.sendEnabled,false);
 assert.equal(previewLegacyAlias([member],[event,legacy],[base],{...review,targetRevision:'f'.repeat(64)}).state,'review_required');
 assert.equal(previewLegacyAlias([member],[{...event,venue:'Other'},legacy],[base],review).state,'review_required');
});
