<script lang="ts" generics="T">
  import type { Snippet } from 'svelte';
  let { items, pageSize = 8, label = 'Records', children }: {items: T[]; pageSize?: number; label?: string; children: Snippet<[T[]]>} = $props();
  let requested = $state(1);
  const count = $derived(Math.max(1, Math.ceil(items.length / pageSize)));
  const page = $derived(Math.min(requested, count));
  const start = $derived((page - 1) * pageSize);
</script>
{@render children(items.slice(start, start + pageSize))}
{#if count > 1}<nav class="hr-pages" aria-label={label + ' pagination'}><small>{start+1}–{Math.min(items.length,start+pageSize)} of {items.length}</small><div><button type="button" onclick={()=>requested=page-1} disabled={page===1} aria-label="Previous page">‹</button><b>{page}/{count}</b><button type="button" onclick={()=>requested=page+1} disabled={page===count} aria-label="Next page">›</button></div></nav>{/if}
<style>
.hr-pages{grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;border-top:1px solid #e3ece4;padding:10px 4px;margin-top:5px;color:#53675a;font-size:12px;min-width:0}.hr-pages div{display:flex;align-items:center;gap:12px}.hr-pages button{width:40px;min-height:40px;border:1px solid #dae6dd;background:#fff;border-radius:10px;color:#235940;font-size:22px;cursor:pointer}.hr-pages button:disabled{opacity:.45;cursor:default}
</style>
