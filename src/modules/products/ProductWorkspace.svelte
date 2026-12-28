<script lang="ts">
  import ProductMaster from './ProductMaster.svelte';
  import ProductCategoryMaster from './ProductCategoryMaster.svelte';
  import {canAccessModule,type ModuleKey} from '../../permissions/rbac';
  let {role,initialModule}:{role:unknown;initialModule:ModuleKey}=$props();
  const tabs=$derived([{id:'products' as const,label:'Products'},{id:'productCategories' as const,label:'Categories'}].filter(tab=>canAccessModule(role,tab.id)));
  let selected=$state<'products'|'productCategories'>('products');
  let editorLocked=$state(false);
  $effect(()=>{
    const desired=initialModule,allowed=tabs;
    selected=allowed.find(tab=>tab.id===desired)?.id??allowed[0]?.id??'products';
    editorLocked=false;
  });
  const current=$derived(tabs.find(tab=>tab.id===selected)?.id);
  function switchTab(id:'products'|'productCategories'){
    if(editorLocked||!tabs.some(tab=>tab.id===id))return;
    selected=id;
  }
</script>
<section class="product-workspace" aria-label="Product Master workspace">
  {#if current}
    <nav class="product-workspace-tabs" aria-label="Product Master sections">
      {#each tabs as tab (tab.id)}
        <button type="button" aria-pressed={current===tab.id} disabled={editorLocked&&current!==tab.id} onclick={()=>switchTab(tab.id)}>{tab.label}</button>
      {/each}
    </nav>
    {#if editorLocked}<p class="workspace-note" role="status">Save or cancel your current edit before switching sections.</p>{/if}
    {#if current==='products'}<ProductMaster onEditorLock={locked=>editorLocked=locked}/>
    {:else if current==='productCategories'}<ProductCategoryMaster onEditorLock={locked=>editorLocked=locked}/>{/if}
  {:else}<p role="alert">Your assigned role does not have access to Product Master.</p>{/if}
</section>
<style>
  .product-workspace{min-width:0;max-width:100%}
  .product-workspace-tabs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;padding:4px;border:1px solid #dce6df;border-radius:12px;background:#edf3ee;margin-bottom:10px}
  .product-workspace-tabs button{min-width:0;min-height:44px;padding:8px;border:1px solid transparent;border-radius:8px;background:transparent;font:inherit;font-size:13px;font-weight:700;color:#51685a;cursor:pointer}
  .product-workspace-tabs button[aria-pressed=true]{background:#fff;border-color:#b6cbbb;color:#24513a;box-shadow:0 1px 3px #1f3c2720}
  .product-workspace-tabs button:disabled{opacity:.55;cursor:not-allowed}
  .product-workspace-tabs button:focus-visible{outline:2px solid #315d45;outline-offset:1px}
  .workspace-note{font-size:12px;color:#526458;margin:0 0 8px}
</style>

