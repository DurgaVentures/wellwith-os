/** Disconnected, counts-only event roster rehearsal. Never grants marketing
 * consent, sends a message, exports phones or registers a production reader. */
export const EXHIBITION_INSTALL_AUDIENCE_PREVIEW_ENABLED=false;
export const LEGACY_POS_EVENT_ID='__legacy_pos_exhibition__';
export const MAX_EVENT_SOURCE_ROWS=1000;
export const MAX_AUDIENCE_NUMBERS=1000;
type Source='capture'|'sale'|'acquisition';
export type EventSnapshot={id:string;eventName:string;venue:string;city:string;startDate:string;endDate:string;revision:string};
export type ReviewedLegacyAlias={source:'owner_reviewed_same_roster';canonicalEventId:string;canonicalRevision:string;legacy:EventSnapshot;attestationDigest:string};
export type RosterRow={source:Source;eventId:string;customerId?:string;mobile?:string;mobileNormalized?:string;eventName?:string;venue?:string;city?:string;location?:string;startDate?:string;endDate?:string;status?:string;channel?:string;genericConsent?:boolean;consentRecorded?:boolean};
export type SuppressionEvidence={mobile:string;knownStop:boolean;recordedOffersDecline:boolean;historyComplete:boolean;storedHistoryScanned?:boolean;historicalStop?:boolean};
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const text=(v:unknown,min:number,max:number):v is string=>typeof v==='string'&&v.trim()===v&&v.length>=min&&v.length<=max;
const date=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
function eventOkay(e:EventSnapshot,legacy=false){return !!e&&(legacy?e.id===LEGACY_POS_EVENT_ID:id(e.id))&&text(e.eventName,1,120)&&text(e.venue,1,150)&&text(e.city,1,100)&&date(e.startDate)&&date(e.endDate)&&e.startDate<=e.endDate&&hex(e.revision);}
function mobile(v:unknown){if(typeof v!=='string'||!/^[+0-9 ()-]+$/.test(v.trim()))return '';let n=v.replace(/\D/g,'');if(n.length===12&&n.startsWith('91'))n=n.slice(2);if(n.length===11&&n.startsWith('0'))n=n.slice(1);return /^[6-9]\d{9}$/.test(n)?n:'';}
const hold=(reason:string)=>({state:'review_required' as const,reason,marketingEligible:0});
function aliasOkay(event:EventSnapshot,alias:ReviewedLegacyAlias|undefined){return !alias||alias.source==='owner_reviewed_same_roster'&&alias.canonicalEventId===event.id&&alias.canonicalRevision===event.revision&&eventOkay(alias.legacy,true)&&hex(alias.attestationDigest);}
function exactLegacyProvenance(row:RosterRow,e:EventSnapshot){
 if(row.eventName!==e.eventName||row.startDate!==e.startDate||row.endDate!==e.endDate)return false;
 if(row.source==='capture')return row.location===e.venue+', '+e.city;
 if(row.source==='sale')return row.venue===e.venue&&row.city===e.city;
 // Legacy acquisition rows lack the original exact event snapshot.
 return false;
}
function canonicalContradiction(row:RosterRow,e:EventSnapshot){
 return (row.eventName!==undefined&&row.eventName!==''&&row.eventName!==e.eventName)
 || (row.startDate!==undefined&&row.startDate!==''&&row.startDate!==e.startDate)
 || (row.endDate!==undefined&&row.endDate!==''&&row.endDate!==e.endDate)
 || (row.venue!==undefined&&row.venue!==''&&row.venue!==e.venue)
 || (row.city!==undefined&&row.city!==''&&row.city!==e.city)
 || (row.location!==undefined&&row.location!==''&&row.location!==e.venue+', '+e.city);
}
type Group={customerIds:Set<string>;genericYes:boolean;genericOther:boolean;rows:number;sources:Set<Source>};
/** Counts only. Caller supplies COMPLETE exact event-ID bounded read results;
 * never name-based membership. Alias must be an independently reviewed private
 * record; even then exact legacy provenance is required for every row. */
export function rehearseExhibitionInstallAudience(event:EventSnapshot,rows:RosterRow[],sourcesComplete:boolean,suppression:SuppressionEvidence[],alias?:ReviewedLegacyAlias){
 if(!eventOkay(event)||!aliasOkay(event,alias))return hold('event_or_alias_review');
 if(sourcesComplete!==true||!Array.isArray(rows)||rows.length>MAX_EVENT_SOURCE_ROWS*(alias?6:3)||!Array.isArray(suppression)||suppression.length>MAX_AUDIENCE_NUMBERS)return hold('source_incomplete');
 const counts:Record<Source,number>={capture:0,sale:0,acquisition:0},groups=new Map<string,Group>(),customerNumbers=new Map<string,Set<string>>(),bucketCounts=new Map<string,number>();
 let invalidPhoneRows=0,provenanceHeldRows=0,legacyProvenanceHeldRows=0,excludedSaleRows=0,matchedRows=0;
 for(const r of rows){
  if(!r||!['capture','sale','acquisition'].includes(r.source)||!(r.eventId===event.id||alias&&r.eventId===alias.legacy.id))return hold('foreign_source_review');
  const bucket=r.source+':'+r.eventId,next=(bucketCounts.get(bucket)??0)+1;if(next>MAX_EVENT_SOURCE_ROWS)return hold('source_incomplete');bucketCounts.set(bucket,next);counts[r.source]++;
  if(r.eventId===LEGACY_POS_EVENT_ID){if(!alias||!exactLegacyProvenance(r,alias.legacy)){legacyProvenanceHeldRows++;continue;}}
  else if(canonicalContradiction(r,event)){provenanceHeldRows++;continue;}
  if(r.source==='sale'&&(r.channel!=='exhibition'||['cancelled','canceled','void','deleted','draft'].includes(String(r.status??'').toLowerCase()))){excludedSaleRows++;continue;}
  const n=mobile(r.mobile),normalized=r.mobileNormalized===undefined||r.mobileNormalized===''?n:mobile(r.mobileNormalized);
  if(!n||!normalized||n!==normalized){invalidPhoneRows++;continue;}
  matchedRows++;let g=groups.get(n);if(!g){g={customerIds:new Set(),genericYes:false,genericOther:false,rows:0,sources:new Set()};groups.set(n,g);}
  g.rows++;g.sources.add(r.source);if(id(r.customerId)){g.customerIds.add(r.customerId);let ids=customerNumbers.get(r.customerId);if(!ids){ids=new Set();customerNumbers.set(r.customerId,ids);}ids.add(n);}
  if(r.source==='capture'){if(r.genericConsent===true&&r.consentRecorded===true)g.genericYes=true;else g.genericOther=true;}
 }
 if(groups.size>MAX_AUDIENCE_NUMBERS)return hold('audience_cap_review');
 const stops=new Map<string,{stop:boolean;complete:boolean;seen:boolean;scanned:boolean;historicalStop:boolean}>();for(const s of suppression){const n=mobile(s?.mobile);if(!n||!groups.has(n))continue;const prior=stops.get(n);stops.set(n,{stop:prior?.stop===true||s.knownStop===true||s.recordedOffersDecline===true,complete:(prior?.seen!==true||prior.complete)&&s.historyComplete===true,seen:true,scanned:prior?.scanned===true||s.storedHistoryScanned===true,historicalStop:prior?.historicalStop===true||s.historicalStop===true});}
 let duplicateRows=0,identityHeld=0,knownSuppressed=0,suppressionHistoryUnverified=0,storedHistoryScanned=0,historicalStopNumbers=0,genericConsentRecorded=0,genericConsentConflicting=0,paperAttestationNeeded=0,captureNumbers=0,saleOnlyNumbers=0,acquisitionOnlyNumbers=0;
 for(const [n,g] of groups){
  duplicateRows+=g.rows-1;if(g.sources.has('capture'))captureNumbers++;else if(g.sources.has('sale'))saleOnlyNumbers++;else acquisitionOnlyNumbers++;
  const conflict=g.customerIds.size!==1||[...g.customerIds].some(k=>(customerNumbers.get(k)?.size??0)>1),stop=stops.get(n);
  if(conflict)identityHeld++;if(stop?.stop)knownSuppressed++;if(!stop?.complete)suppressionHistoryUnverified++;if(stop?.scanned)storedHistoryScanned++;if(stop?.historicalStop)historicalStopNumbers++;
  if(g.genericYes){genericConsentRecorded++;if(g.genericOther)genericConsentConflicting++;}
  // Generic consent is evidence to review, not marketing authorization.
  if(!conflict&&!stop?.stop)paperAttestationNeeded++;
 }
 return {state:'preview_only' as const,eventLabel:event.eventName,eventStart:event.startDate,eventEnd:event.endDate,legacyAliasIncluded:!!alias,sourceRows:counts,matchedRows,uniqueCandidateNumbers:groups.size,duplicateRows,invalidPhoneRows,provenanceHeldRows,legacyProvenanceHeldRows,excludedSaleRows,captureNumbers,saleOnlyNumbers,acquisitionOnlyNumbers,identityHeld,knownSuppressed,suppressionHistoryUnverified,storedHistoryScanned,historicalStopNumbers,currentIdentityVerificationPending:groups.size,genericConsentRecorded,genericConsentConflicting,paperAttestationNeeded,marketingEligible:0,sendEnabled:false,phonesExposed:false};
}
export interface AudiencePreviewReader{
 readEvent(id:string):Promise<EventSnapshot|null>;
 /** Private server-only owner-reviewed alias and exact current legacy snapshot, not UI-provided details. */
 readReviewedLegacyAlias(canonicalEventId:string):Promise<ReviewedLegacyAlias|null>;
 /** Exact equality query + limit(cap+1); no partial pages silently returned. */
 readSource(source:Source,eventId:string,limit:number):Promise<{rows:RosterRow[];complete:boolean}>;
 /** Exact event candidate numbers only; absent or incomplete history remains unverified. */
 readKnownSuppression(numbers:string[]):Promise<SuppressionEvidence[]>;
}
/** Test-only source orchestration. A future registered server adapter must
 * recheck active owner role before/after and never expose number arrays. */
export async function rehearseReadExhibitionInstallAudience(reader:AudiencePreviewReader,eventId:string,includeReviewedLegacyAlias=false){
 if(!id(eventId))return hold('event_review');const event=await reader.readEvent(eventId);if(!event||event.id!==eventId||!eventOkay(event))return hold('event_review');
 const alias=includeReviewedLegacyAlias?await reader.readReviewedLegacyAlias(event.id):null;if(includeReviewedLegacyAlias&&(!alias||!aliasOkay(event,alias)))return hold('alias_review_required');
 const sources:Source[]=['capture','sale','acquisition'],eventIds=[event.id,...(alias?[alias.legacy.id]:[])],rows:RosterRow[]=[];
 for(const eventId of eventIds)for(const source of sources){const r=await reader.readSource(source,eventId,MAX_EVENT_SOURCE_ROWS+1);if(!r||r.complete!==true||!Array.isArray(r.rows)||r.rows.length>MAX_EVENT_SOURCE_ROWS||r.rows.some(x=>x?.eventId!==eventId||x?.source!==source))return hold('source_incomplete');rows.push(...r.rows);}
 const initial=rehearseExhibitionInstallAudience(event,rows,true,[],alias??undefined);if(initial.state!=='preview_only')return initial;
 // Only valid provenance rows in the selected roster are eligible for lookup;
 // never a full customer-directory/other-event suppression scan.
 const numbers=[...new Set(rows.filter(r=>r.eventId===LEGACY_POS_EVENT_ID?!!alias&&exactLegacyProvenance(r,alias.legacy):!canonicalContradiction(r,event)).filter(r=>r.source!=='sale'||r.channel==='exhibition'&&!['cancelled','canceled','void','deleted','draft'].includes(String(r.status??'').toLowerCase())).map(r=>{const n=mobile(r.mobile);return n&&(r.mobileNormalized===undefined||r.mobileNormalized===''||mobile(r.mobileNormalized)===n)?n:'';}).filter(Boolean))];
 if(numbers.length>MAX_AUDIENCE_NUMBERS)return hold('audience_cap_review');const suppression=await reader.readKnownSuppression(numbers);
 return rehearseExhibitionInstallAudience(event,rows,true,suppression,alias??undefined);
}
export async function planReadExhibitionInstallAudience(reader:AudiencePreviewReader,eventId:string,includeReviewedLegacyAlias=false){if(!EXHIBITION_INSTALL_AUDIENCE_PREVIEW_ENABLED)return hold('release_disabled');return rehearseReadExhibitionInstallAudience(reader,eventId,includeReviewedLegacyAlias);}
