import {test} from 'node:test';import assert from 'node:assert/strict';
import {reviewExhibitionInstallRoster,planExhibitionInstallRosterReview,MARKETING_SCOPE} from '../lib/whatsapp/exhibitionInstallReview.js';
const event={id:'jatre',eventName:'Bengaluru Jatre',venue:'Fixture',city:'Bengaluru',startDate:'2026-12-05',endDate:'2026-12-13',revision:'a'.repeat(64)};
const c={eventId:event.id,customerId:'fixture',mobile:'9000000001',customerActive:true,identityVerified:true,rosterVerified:true};
const p={eventId:event.id,eventRevision:event.revision,customerId:c.customerId,mobile:c.mobile,scope:MARKETING_SCOPE,source:'paper-signed-roster',evidenceRef:'paper-1',capturedDate:'2026-12-06',verifiedBy:'owner',proofDigest:'b'.repeat(64),explicitYes:true};
const sp={mobile:c.mobile,knownStop:false,withdrawal:false,currentOfferDecline:false,historyComplete:true,paperWithdrawalReviewComplete:true};
const review=(rows=[c],proof=[p],stops=[sp],complete=true)=>reviewExhibitionInstallRoster(event,rows,proof,stops,complete,'2026-12-28');
test('exact selected event template, normalized dedupe and explicit paper review never enable sending',()=>{
 const r=review([c,{...c,mobile:'+91 90000 00001'}]);assert.equal(r.reviewEligible,1);assert.equal(r.duplicates,1);assert.equal(r.verifiedPaper,1);assert.equal(r.marketingEligible,0);assert.equal(r.sendEnabled,false);assert.equal(r.phonesExposed,false);assert.match(r.message.text,/Bengaluru Jatre/);assert.equal(r.message.button.url,'https://store.wellwithkarnataka.in/?install=1');assert.ok(!JSON.stringify(r).includes(c.mobile));
});
test('STOP, decline and withdrawal override signed paper; no proof from a purchase or generic consent',()=>{
 for(const key of ['knownStop','withdrawal','currentOfferDecline'])assert.equal(review([c],[p],[{...sp,[key]:true}]).knownSuppressed,1);
 assert.equal(review([c],[]).evidenceMissing,1);
 assert.equal(review([c],[{...p,scope:'invoice-single'}]).evidenceConflict,1);
 assert.equal(review([c],[{...p,eventRevision:'c'.repeat(64)}]).evidenceConflict,1);
 assert.equal(review([c],[{...p,explicitYes:false}]).evidenceConflict,1);
 assert.equal(review([c],[p],[{...sp,paperWithdrawalReviewComplete:false}]).suppressionUnverified,1);
});
test('identity conflict, foreign event, stale paper and incomplete source held',()=>{
 assert.equal(review([c,{...c,customerId:'other'}]).identityHeld,1);
 assert.equal(review([{...c,identityVerified:false}]).identityHeld,1);
 assert.equal(review([{...c,eventId:'other'}]).state,'review_required');
 assert.equal(review([c],[{...p,capturedDate:'2026-12-20'}]).evidenceConflict,1);
 assert.equal(review([c],[p],[sp],false).state,'review_required');
 assert.equal(planExhibitionInstallRosterReview(event,[c],[p],[sp],true,'2026-12-28').reason,'release_disabled');
});
test('reviewed digital explicit marketing consent allowed, never general service consent',()=>{
 const r=review([c],[{...p,source:'recorded-explicit-marketing',capturedDate:'2026-12-20'}]);assert.equal(r.recordedExplicit,1);assert.equal(r.marketingEligible,0);
});
