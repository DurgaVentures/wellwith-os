<script lang="ts">
  let {page, pageSize, total, onPage, label='records'}:{page:number; pageSize:number; total:number; onPage:(page:number)=>void; label?:string}=$props();
  const last=$derived(Math.max(1,Math.ceil(total/pageSize)));
  const start=$derived(total?(page-1)*pageSize+1:0);
  const end=$derived(Math.min(page*pageSize,total));
</script>
{#if total>0}
  <nav class="pager" aria-label={`Pagination for ${label}`}>
    <span aria-live="polite">{start}–{end} of {total} {label}</span>
    <div class="controls"><button type="button" aria-label="Previous page" onclick={()=>onPage(page-1)} disabled={page<=1}>‹</button><strong>{page} / {last}</strong><button type="button" aria-label="Next page" onclick={()=>onPage(page+1)} disabled={page>=last}>›</button></div>
  </nav>
{/if}
<style>
 .pager{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;font-size:12px;color:#617268;flex-wrap:wrap;min-width:0}
 .controls{display:flex;align-items:center;gap:8px;white-space:nowrap}.controls strong{color:#315d45;font-size:12px;font-variant-numeric:tabular-nums}.controls button{width:40px;min-height:40px;background:#fff;color:#315d45;border:1px solid #dce7df;border-radius:10px;font-size:21px;line-height:1;padding:0}.controls button:hover:not(:disabled){background:#edf4ef}.controls button:disabled{opacity:.38;cursor:not-allowed}
</style>
