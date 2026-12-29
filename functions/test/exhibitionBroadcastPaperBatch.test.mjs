import {test} from 'node:test';import assert from 'node:assert/strict';
import {preparePaperBatchReview,digestPaperRows,paperReviewReceiptId,PAPER_BATCH_WRITE_ENABLED} from '../lib/whatsapp/exhibitionBroadcastPaperBatch.js';
import {MARKETING_SCOPE} from '../lib/whatsapp/exhibitionInstallReview.js';
const event={id:'event',eventName:'Jatre',venue:'Fixture',city:'Bangalore',startDate:'2026-12-05',endDate:'2026-12-13',revision:'a'.repeat(64)};
const row={rowReference:'row1',customerId:'customer',mobile:'9000000001',capturedDate:event.startDate,proofDigest:'b'.repeat(64),explicitMarketingWordingVerified:true,signatureOrRecordedExplicitYesVerified:true};
const src={documentRef:'doc1',documentDigest:'c'.repeat(64),eventId:event.id,eventRevision:event.revision,scope:MARKETING_SCOPE,sourceObjectRef:'private-source',wordingDigest:'d'.repeat(64),reviewedBy:'owner',sourceReviewComplete:true,rowCount:1,rosterDigest:digestPaperRows([row]),rows:[row]};
const member={customerId:row.customerId,mobile:row.mobile,eventId:event.id,eventRevision:event.revision,active:true};
const w={customerId:row.customerId,mobile:row.mobile,historyComplete:true,paperWithdrawalReviewComplete:true,knownStop:false,currentOfferDecline:false,withdrawn:false,reviewDigest:'e'.repeat(64)};
const review=(s=[src],members=[member],withdrawals=[w],events=[event])=>preparePaperBatchReview({uid:'owner',events,requestedRefs:s.map(x=>x.documentRef),sources:s,members,withdrawals,complete:true});
test('one exact batch review binds source, event, rows, withdrawal digest and never exposes identities in returned preview',()=>{
 const r=review();assert.equal(r.preview.importEligible,1);assert.equal(r.preview.uniqueImportCandidates,1);assert.equal(r.preview.marketingEligible,0);assert.equal(r.preview.writeEnabled,false);assert.ok(!JSON.stringify(r.preview).includes(row.mobile));assert.equal(r.evidence.length,1);
 const changed=review(undefined,undefined,[{...w,reviewDigest:'f'.repeat(64)}]);assert.notEqual(changed.preview.digest,r.preview.digest);
 assert.equal(paperReviewReceiptId('owner','request',r.preview.digest),paperReviewReceiptId('owner','request',changed.preview.digest));assert.equal(PAPER_BATCH_WRITE_ENABLED,false);
});
test('missing or altered document, scope, inactive identity, STOP and unknown withdrawal held',()=>{
 for(const patch of [{sourceReviewComplete:false},{sourceObjectRef:''},{scope:'invoice'},{rosterDigest:'f'.repeat(64)},{rowCount:2}])assert.equal(review([{...src,...patch}]).preview.state,'review_required');
 assert.equal(review(undefined,[{...member,active:false}]).preview.identityHeld,1);assert.equal(review(undefined,undefined,[{...w,currentOfferDecline:true}]).preview.suppressed,1);assert.equal(review(undefined,undefined,[{...w,historyComplete:false}]).preview.withdrawalHeld,1);
 const unsigned={...row,signatureOrRecordedExplicitYesVerified:false};assert.equal(review([{...src,rows:[unsigned],rosterDigest:digestPaperRows([unsigned])}]).preview.scopeHeld,1);
});
test('duplicate paper evidence rows across sources held instead of selecting one; synthetic legacy manifest blocked',()=>{
 const r=review([src,{...src,documentRef:'doc2'}]);assert.equal(r.preview.importEligible,0);assert.equal(r.preview.duplicateRows,2);assert.equal(review(undefined,undefined,undefined,[{...event,id:'__legacy_pos_exhibition__'}]).preview.state,'review_required');
});
