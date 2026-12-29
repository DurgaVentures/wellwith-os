import {test} from 'node:test';import assert from 'node:assert/strict';
import {reviewCrossEventInstallRoster,planCrossEventInstallRosterReview} from '../lib/whatsapp/exhibitionInstallCrossEventReview.js';
import {MARKETING_SCOPE} from '../lib/whatsapp/exhibitionInstallReview.js';
import {rehearseExhibitionInstallTemplate} from '../lib/whatsapp/exhibitionInstallTemplateDraft.js';
const event=(id,label,start,end)=>({id,eventName:label,venue:'Fixture',city:'Bengaluru',startDate:start,endDate:end,revision:'a'.repeat(64)});
const a=event('jatre','Bengaluru Jatre','2026-12-05','2026-12-13'),b=event('mela','Mysuru Mela','2026-12-16','2026-12-20');
const c=(e,mobile='9000000001',customerId='fixture')=>({eventId:e.id,customerId,mobile,customerActive:true,identityVerified:true,rosterVerified:true});
const p=(e,mobile='9000000001',customerId='fixture')=>({eventId:e.id,eventRevision:e.revision,customerId,mobile,scope:MARKETING_SCOPE,source:'paper-signed-roster',evidenceRef:'paper-1',capturedDate:e.startDate,verifiedBy:'owner',proofDigest:'b'.repeat(64),explicitYes:true});
const sp=(mobile='9000000001')=>({mobile,knownStop:false,withdrawal:false,currentOfferDecline:false,historyComplete:true,paperWithdrawalReviewComplete:true});
const catalog={data:[{...rehearseExhibitionInstallTemplate(),status:'APPROVED',id:'fixture'}]};
const review=(rows=[c(a),c(b,'+91 90000 00001')],proof=[p(a),p(b)],stops=[sp()],events=[a,b],manifest=events.map(({id,revision})=>({id,revision})),complete=true,provider=catalog)=>reviewCrossEventInstallRoster(manifest,events,rows,proof,stops,complete,'2026-12-28',provider);
test('cross-event normalization dedupes and uses latest eligible event exactly once; sends disabled',()=>{
 const r=review();assert.equal(r.uniqueCandidateNumbers,1);assert.equal(r.crossEventDuplicateNumbers,1);assert.equal(r.reviewEligible,1);assert.equal(r.selectedEvents[0].chosenForReview,0);assert.equal(r.selectedEvents[1].chosenForReview,1);assert.match(r.selectedEvents[1].message.text,/Mysuru Mela/);assert.equal(r.providerTemplateVerified,true);assert.equal(r.marketingEligible,0);assert.equal(r.sendEnabled,false);assert.ok(!JSON.stringify(r).includes('9000000001'));
});
test('latest event without explicit evidence falls back to most recent actually eligible event',()=>{const r=review(undefined,[p(a)]);assert.equal(r.selectedEvents[0].chosenForReview,1);assert.equal(r.selectedEvents[1].chosenForReview,0);});
test('any global suppression or ambiguous identity wins, even with valid proof at other event',()=>{
 for(const key of ['knownStop','withdrawal','currentOfferDecline'])assert.equal(review(undefined,undefined,[sp(),{...sp(),[key]:true}]).knownSuppressed,1);
 assert.equal(review(undefined,undefined,[{...sp(),historyComplete:false}]).suppressionUnverified,1);
 assert.equal(review([c(a),c(b,'9000000001','other')],[]).identityHeld,1);
 assert.equal(review([c(a),c(b,'9000000002')],[],[sp(),sp('9000000002')]).identityHeld,2);
});
test('foreign event, stale manifest, incomplete scan and bad paper cannot become eligible',()=>{
 assert.equal(review([c({...a,id:'not-selected'})]).reason,'foreign_event');
 assert.equal(review(undefined,undefined,undefined,[a,b],[{id:a.id,revision:'c'.repeat(64)},{id:b.id,revision:b.revision}]).reason,'exact_event_manifest_review');
 assert.equal(review(undefined,undefined,undefined,undefined,undefined,false).state,'review_required');
 assert.equal(review(undefined,[p(a),{...p(b),explicitYes:false}]).evidenceConflict,1);
 assert.equal(review(undefined,[p(a),p({...b,id:'foreign'})]).reason,'foreign_paper_or_consent');
 assert.equal(review(undefined,undefined,undefined,undefined,undefined,true,{data:[]}).providerTemplateVerified,false);
});
test('same-dated eligible distinct events hold ambiguity, no arbitrary label; release remains disabled',()=>{
 const tie={...b,startDate:a.startDate,endDate:a.endDate};assert.equal(review([c(a),c(tie)],[p(a),p(tie)],undefined,[a,tie]).recencyAmbiguous,1);
 assert.equal(planCrossEventInstallRosterReview([],[],[],[],[],false,'2026-12-28',{}).reason,'release_disabled');
});
test('bounded complete scan rejects >50 selected events and counts distinguish separate eligible numbers',()=>{
 const events=Array.from({length:51},(_,i)=>({...a,id:'evt'+i}));assert.equal(review([],[],[],events).reason,'incomplete_or_capped_sources');
 const r=review([c(a),c(b,'9000000002','second')],[p(a),p(b,'9000000002','second')],[sp(),sp('9000000002')]);assert.equal(r.uniqueCandidateNumbers,2);assert.equal(r.reviewEligible,2);assert.equal(r.selectedEvents.reduce((n,e)=>n+e.chosenForReview,0),2);
});

test('legacy POS synthetic event and overlapping same-name canonical entries cannot silently double-count',()=>{
 const legacy={...a,id:'__legacy_pos_exhibition__',endDate:'2026-12-14'};assert.equal(review([],[],[],[a,legacy]).reason,'exact_event_manifest_review');
 const duplicate={...a,id:'legacy-import',eventName:'BENGALURU JATRE',endDate:'2026-12-14'};assert.equal(review([],[],[],[a,duplicate]).reason,'overlapping_event_alias_review');
 const separate={...duplicate,startDate:'2026-12-15',endDate:'2026-12-16'};assert.equal(review([],[],[],[a,separate]).state,'preview_only');
});
