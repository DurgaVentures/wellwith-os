import {test} from 'node:test';import assert from 'node:assert/strict';
import {planPhysicalPaperReview,confirmPhysicalPaperReview,PHYSICAL_PAPER_WRITES_ENABLED} from '../lib/whatsapp/exhibitionBroadcastPhysicalPaper.js';
const e={id:'evt',eventName:'Jatre',venue:'Fixture',city:'Bangalore',startDate:'2026-12-05',endDate:'2026-12-13',revision:'a'.repeat(64)};
const source={eventId:e.id,eventRevision:e.revision,sourceLocation:'Paper binder fixture',batchReference:'batch1',captureStartDate:e.startDate,captureEndDate:e.endDate,exactScopeText:'I agree to receive WELLWITH reorder offers and app-install marketing on WhatsApp'};
const member={customerId:'c1',name:'Fixture',mobile:'9000000001',eventId:e.id,eventRevision:e.revision,active:true},stop={customerId:member.customerId,mobile:member.mobile,knownStop:false,currentOfferDecline:false,storedHistoryComplete:true,knownWithdrawal:false,currentProfileEvidenceDigest:'b'.repeat(64)};
const plan=(sources=[source],members=[member],stops=[stop],events=[e])=>planPhysicalPaperReview('owner',events,sources,members,stops,true);
test('owner-attested physical batch is distinct from scanned evidence, binds exact roster and scope; preview hides numbers',()=>{
 const p=plan();assert.equal(p.preview.importEligible,1);assert.equal(p.proofs[0].source,'owner-attested-physical-paper');assert.equal(p.proofs[0].captureStartDate,e.startDate);assert.equal(p.proofs[0].captureEndDate,e.endDate);assert.equal(p.preview.marketingEligible,0);assert.ok(!JSON.stringify(p.preview).includes(member.mobile));
 assert.notEqual(plan([{...source,exactScopeText:source.exactScopeText+' updated'}]).preview.digest,p.preview.digest);
 assert.notEqual(plan(undefined,[{...member,name:'Changed'}]).preview.digest,p.preview.digest);
 const confirms={digest:p.preview.digest,count:1,scopeConfirmed:true,everyListedRowMatched:true,allKnownOfflineWithdrawalsReviewed:true};assert.equal(confirmPhysicalPaperReview(confirms,p),true);assert.equal(confirmPhysicalPaperReview({...confirms,everyListedRowMatched:false},p),false);assert.equal(confirmPhysicalPaperReview({...confirms,allKnownOfflineWithdrawalsReviewed:false},p),false);assert.equal(PHYSICAL_PAPER_WRITES_ENABLED,false);
});
test('no source locator/date, mismatched identity, current STOP, unknown history and legacy remain held',()=>{
 for(const patch of [{sourceLocation:''},{captureStartDate:'2026-12-04'},{eventRevision:'c'.repeat(64)}])assert.equal(plan([{...source,...patch}]).preview.state,'review_required');
 assert.equal(plan(undefined,[{...member,active:false}]).preview.identityHeld,1);
 assert.equal(plan(undefined,undefined,[{...stop,knownStop:true}]).preview.suppressed,1);
 assert.equal(plan(undefined,undefined,[{...stop,storedHistoryComplete:false}]).preview.historyHeld,1);
 assert.equal(plan(undefined,undefined,undefined,[{...e,id:'__legacy_pos_exhibition__'}]).preview.state,'review_required');
});
