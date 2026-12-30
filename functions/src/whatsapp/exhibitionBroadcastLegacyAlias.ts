/** Read-only legacy alias candidate. Only individually dated, exact source rows
 * may be mapped into a canonical event for counts. No consent or source update. */
import {createHash} from 'node:crypto';
import {LEGACY_POS_EVENT_ID,type EventSnapshot,type RosterRow} from './exhibitionInstallAudiencePreviewPlan.js';
import {prepareCrmExhibitionRosterMembers,type CrmRosterRow} from './exhibitionBroadcastRosterCounts.js';
type DatedRow=RosterRow&{actualDate?:string;sourceRevision?:string;sourcePath?:string};
export type LegacyAliasReview={legacyRevision:string;targetId:string;targetRevision:string;confirmed:boolean};
const date=(x:unknown):x is string=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const held=(reason:string)=>({state:'review_required' as const,reason,marketingEligible:0,sendEnabled:false,phonesExposed:false});
type PrivateRoster=ReturnType<typeof prepareCrmExhibitionRosterMembers>;
export function previewLegacyAlias(customers:CrmRosterRow[],events:EventSnapshot[],rows:DatedRow[],review:LegacyAliasReview,onPrivate?:(roster:PrivateRoster,events:EventSnapshot[],bindings:Map<string,{digest:string;sources:{path:string;revision:string}[]}>)=>void){
 const legacy=events.find(e=>e.id===LEGACY_POS_EVENT_ID),target=events.find(e=>e.id===review?.targetId&&e.id!==LEGACY_POS_EVENT_ID);
 if(!legacy||!target||review.confirmed!==true||legacy.revision!==review.legacyRevision||target.revision!==review.targetRevision||!legacy.eventName||!legacy.venue||!legacy.city||legacy.eventName!==target.eventName||legacy.venue!==target.venue||legacy.city!==target.city||legacy.startDate!==target.startDate||!date(target.startDate)||!date(target.endDate)||!date(legacy.endDate)||target.endDate<target.startDate||target.endDate>legacy.endDate)return held('exact_legacy_identity_and_corrected_date_review_required');
 const canonical=events.filter(e=>e.id!==LEGACY_POS_EVENT_ID),ordinary=rows.filter(r=>r.eventId!==LEGACY_POS_EVENT_ID),legacyRows=rows.filter(r=>r.eventId===LEGACY_POS_EVENT_ID),mapped:DatedRow[]=[];
 let unverifiedMetadata=0,noActualDate=0,outsideCorrectedDates=0,acquisitionOnly=0,nonCompletedSale=0;
 for(const r of legacyRows){
  if(r.source==='acquisition'){acquisitionOnly++;continue;}
  if(r.source==='sale'&&(r.status!=='completed'||r.channel!=='exhibition')){nonCompletedSale++;continue;}
  if(r.eventName!==legacy.eventName||r.startDate!==legacy.startDate||r.endDate!==legacy.endDate||!(r.source==='capture'?r.location===legacy.venue+', '+legacy.city:r.venue===legacy.venue&&r.city===legacy.city)){unverifiedMetadata++;continue;}
  if(!date(r.actualDate)){noActualDate++;continue;}
  if(r.actualDate<target.startDate||r.actualDate>target.endDate){outsideCorrectedDates++;continue;}
  mapped.push({...r,eventId:target.id,eventName:target.eventName,startDate:target.startDate,endDate:target.endDate,venue:target.venue,city:target.city,location:target.venue+', '+target.city});
 }
 const baseline=prepareCrmExhibitionRosterMembers(customers,canonical,ordinary,true),candidate=prepareCrmExhibitionRosterMembers(customers,canonical,[...ordinary,...mapped],true),aliasOnly=prepareCrmExhibitionRosterMembers(customers,[target],mapped,true);
 if(baseline.counts.state!=='counts_only'||candidate.counts.state!=='counts_only'||aliasOnly.counts.state!=='counts_only')return held('alias_source_or_roster_cap');
 const legacyUnique=new Set(aliasOnly.members.filter(m=>m.active).map(m=>m.customerId));
 const prior=new Set(baseline.members.filter(m=>m.active).map(m=>m.customerId));
 const bindings=new Map<string,{digest:string;sources:{path:string;revision:string}[]}>();
 if(onPrivate){
  for(const m of aliasOnly.members){const relevant=mapped.filter(r=>r.customerId===m.customerId&&r.mobile?.replace(/\D/g,'').replace(/^91(?=\d{10}$)|^0(?=\d{10}$)/,'')===m.mobile);
   if(!relevant.length||relevant.some(r=>!r.sourceRevision||!/^[a-f0-9]{64}$/.test(r.sourceRevision)||!r.sourcePath||! /^(exhibitionCaptures|sales)\/[^/]+$/.test(r.sourcePath)))return held('alias_source_revision_required');
   const sources=relevant.map(r=>({path:r.sourcePath!,revision:r.sourceRevision!})).sort((a,b)=>a.path.localeCompare(b.path));if(sources.length>20)return held('alias_member_source_cap');bindings.set(m.eventId+':'+m.customerId+':'+m.mobile,{digest:createHash('sha256').update(JSON.stringify([legacy.revision,target.revision,relevant.map(r=>[r.source,r.sourceRevision,r.actualDate]).sort(),sources])).digest('hex'),sources});
  }
  onPrivate(candidate,canonical,bindings);
 }

 return {state:'alias_counts_only' as const,targetId:target.id,targetName:target.eventName,startDate:target.startDate,endDate:target.endDate,legacyEndDate:legacy.endDate,legacyRows:legacyRows.length,datedMatchingRows:mapped.length,activeUniqueLegacyCustomers:legacyUnique.size,newActiveCustomers:[...legacyUnique].filter(id=>!prior.has(id)).length,baselineExactCustomers:baseline.counts.exactAssignedCustomers,baselineActiveCustomers:prior.size,combinedExactCustomers:candidate.counts.exactAssignedCustomers,combinedActiveCustomers:new Set(candidate.members.filter(m=>m.active).map(m=>m.customerId)).size,inactiveAliasCustomers:new Set(aliasOnly.members.filter(m=>!m.active).map(m=>m.customerId)).size,remainingUnmatched:candidate.counts.eventAssignmentPending,unverifiedMetadata,noActualDate,outsideCorrectedDates,acquisitionOnly,nonCompletedSale,identityOrSegmentHeldRows:aliasOnly.counts.foreignIdentityRows+aliasOnly.counts.unlinkedRows+aliasOnly.counts.notCrmSegmentRows,marketingEligible:0,sendEnabled:false,phonesExposed:false};
}
