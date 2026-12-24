<script lang="ts">
  // Offline fixture entry only. The emulator enforces role checks before projection.
  type Summary = {status:string;permission:string;preview:null|{
    channel:string;date:string;lines:number;total:number;revision:number;expires:string
  }};
  let { review = null }: { review?: Summary|null } = $props();
</script>

{#if review}
  <section aria-label="Invoice delivery review">
    <header><strong>Invoice delivery</strong><span>Simulation only</span></header>
    <p role="status">{review.status} · Sending disabled</p>
    <dl>
      <dt>Permission</dt><dd>{review.permission}</dd>
      {#if review.preview}
        {@const item = review.preview}
        <dt>Evidence</dt><dd>Inbound opt-in · revision {item.revision}</dd>
        <dt>Expires (UTC)</dt><dd>{item.expires}</dd>
        <dt>Invoice</dt><dd>{item.channel} · {item.date}</dd>
        <dt>Saved total</dt><dd>{item.lines} lines · ₹{item.total.toFixed(2)}</dd>
      {/if}
    </dl>
    <details><summary>Review guidance</summary>
      <p>Only future invoice PDFs for 90 days. No marketing. Customers can revoke at any time by replying STOP. Check the exact request and customer match. Respect any withdrawal. Escalate mismatches for identity review. This preview cannot grant permission or send a PDF.</p>
    </details>
  </section>
{/if}

<style>
  section{max-width:32rem;padding:1rem;border:1px solid #ccd2c4;border-radius:1rem;background:white;color:#233125;font:1rem/1.5 system-ui}
  header,dl{display:flex;justify-content:space-between;flex-wrap:wrap;gap:.5rem}
  span,p[role]{font-weight:600;color:#42552a;background:#eff4e8;padding:.25rem .5rem;border-radius:.5rem}
  dt{color:#53604f}dd{margin:0;text-align:right}dl{display:grid;grid-template-columns:auto 1fr}
  summary{cursor:pointer;padding:.65rem 0;color:#344b22}summary:focus-visible{outline:3px solid #496330}
</style>
