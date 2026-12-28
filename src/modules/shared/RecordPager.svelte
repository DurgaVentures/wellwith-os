<script lang="ts">
  import '../../styles/ww2-foundation.css';
  let {page, pageSize, total, onPage, label='records'}:{page:number; pageSize:number; total:number; onPage:(page:number)=>void; label?:string}=$props();
  const last=$derived(Math.max(1,Math.ceil(total/pageSize)));
  const start=$derived(total?(page-1)*pageSize+1:0);
  const end=$derived(Math.min(page*pageSize,total));
</script>
{#if total>0}
  <nav class="pager ww2-pager" aria-label={`Pagination for ${label}`}>
    <span class="ww2-pager-range" aria-live="polite">{start}–{end} of {total} {label}</span>
    <div class="controls ww2-pager-controls"><button class="ww2-control ww2-pager-button" type="button" aria-label="Previous page" onclick={()=>onPage(page-1)} disabled={page<=1}>‹</button><strong class="ww2-pager-page">{page} / {last}</strong><button class="ww2-control ww2-pager-button" type="button" aria-label="Next page" onclick={()=>onPage(page+1)} disabled={page>=last}>›</button></div>
  </nav>
{/if}
