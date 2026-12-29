<script lang="ts">
 import {EXHIBITION_INSTALL_TEMPLATE,rehearseExhibitionInstallMessage} from '../../../functions/src/whatsapp/exhibitionInstallTemplateDraft';
 type Exhibition={id:string;eventName:string;startDate:string;endDate:string};
 type Counts={state:string;eventId?:string;eventLabel?:string;uniqueCandidateNumbers?:number;duplicates?:number;knownSuppressed?:number;identityHeld?:number;suppressionUnverified?:number;evidenceMissing?:number;evidenceConflict?:number;reviewEligible?:number;verifiedPaper?:number;recordedExplicit?:number};
 let {events=[],review=null}:{events?:Exhibition[];review?:Counts|null}=$props();
 let selected=$state('');
 const event=$derived(events.find(e=>e.id===selected));
 const message=$derived(rehearseExhibitionInstallMessage(event?.eventName));
 const exactReview=$derived(review?.state==='preview_only'&&review.eventId===selected&&review.eventLabel===event?.eventName?review:null);
</script>
<section class="install-review" aria-label="Exhibition app install review">
 <header><div><small>WHATSAPP · MARKETING</small><h2>Exhibition reorders</h2></div><span class="badge">Review only</span></header>
 <label>Exhibition <select bind:value={selected}><option value="">Select exact exhibition</option>{#each events as e(e.id)}<option value={e.id}>{e.eventName} · {e.startDate} – {e.endDate}</option>{/each}</select></label>
 {#if event&&message.ready}
 <article class="bubble"><p>{message.text}</p><div class="cta">{message.button.text} ↗</div><small>{message.button.url}</small></article>
 <div class="counts">
 {#if exactReview}
  <div><small>Unique candidates</small><b>{exactReview.uniqueCandidateNumbers??'—'}</b></div>
  <div><small>Evidence reviewed</small><b>{exactReview.reviewEligible??'—'}</b></div>
  <div><small>Suppressed</small><b>{exactReview.knownSuppressed??'—'}</b></div>
  <div><small>Needs review</small><b>{(exactReview.identityHeld??0)+(exactReview.suppressionUnverified??0)+(exactReview.evidenceMissing??0)+(exactReview.evidenceConflict??0)}</b></div>
 {:else}<p>Audience review is not available yet. The exact paper roster and current mobile/withdrawal proof have to be reconciled first.</p>{/if}
 </div>
 {:else}<p>Choose an exhibition to preview the reusable message. Its name fills automatically.</p>{/if}
 <footer><b>{EXHIBITION_INSTALL_TEMPLATE.name}</b><small>Provider approval requires independent verification. No message can be sent from this screen.</small><button disabled>Broadcast unavailable</button></footer>
</section>
<style>
 .install-review{display:grid;gap:12px;max-width:720px;margin:auto;padding:14px;background:#fff;border:1px solid #dee8df;border-radius:16px;color:#203f31}
 header{display:flex;align-items:center;justify-content:space-between;gap:8px}h2{font-size:20px;margin:3px 0}.badge{font-size:11px;background:#e6f0e5;padding:6px 8px;border-radius:12px;white-space:nowrap}small{color:#5e7565;overflow-wrap:anywhere}label{display:grid;gap:5px;font-weight:650}select{width:100%;min-width:0;padding:10px;border:1px solid #cbdccf;border-radius:8px;background:#fff;color:#203f31}.bubble{background:#e6f4e9;padding:12px;border-radius:14px;overflow-wrap:anywhere}.bubble p{white-space:pre-wrap;line-height:1.5;margin:0 0 10px}.cta{border-top:1px solid #c5dac9;text-align:center;padding:10px 0;font-weight:700}.counts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.counts>div{display:grid;gap:4px;padding:10px;border:1px solid #d9e6db;border-radius:10px}.counts b{font-size:22px}.counts p{grid-column:1/-1}footer{display:grid;gap:6px;border-top:1px solid #d9e6db;padding-top:10px;overflow-wrap:anywhere}button{padding:10px;border:0;border-radius:8px;background:#e5e7e6;color:#516054;cursor:not-allowed}
 @media(min-width:600px){.counts{grid-template-columns:repeat(4,minmax(0,1fr))}}
</style>