<script lang="ts">
 import {EXHIBITION_INSTALL_TEMPLATE} from '../../../functions/src/whatsapp/exhibitionInstallTemplateDraft';
 type EventChoice={id:string;eventName:string;startDate:string;endDate:string;revision:string;legacy?:boolean};
 type EventCounts={eventId:string;eventLabel:string;eventStart:string;eventEnd:string;eventRevision:string;uniqueCandidates:number;chosenForReview:number;message:{ready:boolean;text?:string}};
 type Review={state:string;reason?:string;selectedEvents?:EventCounts[];uniqueCandidateNumbers?:number;duplicateRows?:number;crossEventDuplicateNumbers?:number;reviewEligible?:number;knownSuppressed?:number;identityHeld?:number;suppressionUnverified?:number;evidenceMissing?:number;evidenceConflict?:number;recencyAmbiguous?:number;providerTemplateVerified?:boolean};
 let {events=[],review=null}:{events?:EventChoice[];review?:Review|null}=$props();
 let confirmed=$state(false);
 const exact=$derived(confirmed&&review?.state==='preview_only'&&events.length>0&&new Set(events.map(e=>e.id)).size===events.length&&review.selectedEvents?.length===events.length&&new Set(review.selectedEvents.map(e=>e.eventId)).size===events.length&&events.every(e=>!e.legacy&&!/^__.*__$/.test(e.id)&&review.selectedEvents?.some(r=>r.eventId===e.id&&r.eventRevision===e.revision&&r.eventLabel===e.eventName&&r.eventStart===e.startDate&&r.eventEnd===e.endDate))?review:null);
 const needsReview=$derived((exact?.identityHeld??0)+(exact?.suppressionUnverified??0)+(exact?.evidenceMissing??0)+(exact?.evidenceConflict??0)+(exact?.recencyAmbiguous??0));
</script>
<section class="cross-review" aria-label="All exhibition app install audience review">
 <header><div><small>WHATSAPP · MARKETING</small><h2>All exhibitions</h2></div><span>Review only</span></header>
 <label class="confirm"><input type="checkbox" bind:checked={confirmed}/> Review all {events.length} listed event records</label>
 <details open><summary>Selected event records</summary>
 {#each events as e(e.id)}<div class="event"><b>{e.eventName}</b><small>{e.startDate} – {e.endDate}</small>{#if e.legacy}<span class="warning">Legacy event · reconciliation required</span>{/if}</div>{/each}
 </details>
 {#if events.some(e=>e.legacy)}<p class="warning">A legacy event has not been mapped to its canonical event. Counts are withheld to prevent duplicate messages.</p>
 {:else if exact}
 <div class="counts">
  <div><small>Unique customers</small><b>{exact.uniqueCandidateNumbers??0}</b></div>
  <div><small>Evidence reviewed</small><b>{exact.reviewEligible??0}</b></div>
  <div><small>Suppressed</small><b>{exact.knownSuppressed??0}</b></div>
  <div><small>Needs review</small><b>{needsReview}</b></div>
  <div><small>Cross-event repeats</small><b>{exact.crossEventDuplicateNumbers??0}</b></div>
 </div>
 <p>{exact.providerTemplateVerified?'Approved template metadata verified':'Provider approval not yet verified'}.</p>
 {#each exact.selectedEvents??[] as e(e.eventId)}<details><summary>{e.eventLabel} · {e.chosenForReview} reviewed</summary><small>{e.uniqueCandidates} candidates at this event</small><p class="bubble">{e.message.ready?e.message.text:'Message not reviewed'}</p></details>{/each}
 {:else}<p class="warning">{review?.reason==='overlapping_event_alias_review'?'Overlapping event names or dates need exact alias review.':'Exact selected event list, customer identity, paper permissions and withdrawal evidence must be reconciled before a count is shown.'}</p>{/if}
 <footer><b>{EXHIBITION_INSTALL_TEMPLATE.name}</b><small>Each eligible number will be considered once, using the latest eligible event. No broadcast or consent changes are enabled.</small><button disabled>Broadcast unavailable</button></footer>
</section>
<style>
.cross-review{display:grid;gap:12px;max-width:760px;margin:auto;padding:14px;background:#fff;border:1px solid #dee8df;border-radius:16px;color:#203f31}header{display:flex;align-items:center;justify-content:space-between;gap:8px}h2{margin:3px 0;font-size:20px}header span{font-size:11px;background:#e6f0e5;padding:6px 8px;border-radius:12px;white-space:nowrap}.confirm{display:flex;gap:8px;align-items:center;font-weight:650}.confirm input{width:18px;height:18px;flex-shrink:0}small{color:#5e7565;overflow-wrap:anywhere}.event{display:grid;gap:4px;padding:8px 0;border-top:1px solid #d9e6db}.warning{padding:8px;background:#fff4df;color:#664f22;border-radius:8px}.counts{display:grid;gap:8px;grid-template-columns:repeat(2,minmax(0,1fr))}.counts>div{display:grid;gap:4px;border:1px solid #d9e6db;padding:10px;border-radius:10px}.counts b{font-size:21px}details{border:1px solid #d9e6db;border-radius:8px;padding:10px}summary{cursor:pointer;font-weight:650}.bubble{background:#e6f4e9;padding:12px;border-radius:10px;white-space:pre-wrap;overflow-wrap:anywhere}footer{display:grid;gap:6px;border-top:1px solid #d9e6db;padding-top:10px;overflow-wrap:anywhere}button{padding:10px;border:0;border-radius:8px;background:#e5e7e6;color:#516054;cursor:not-allowed}
@media(min-width:600px){.counts{grid-template-columns:repeat(3,minmax(0,1fr))}}
</style>