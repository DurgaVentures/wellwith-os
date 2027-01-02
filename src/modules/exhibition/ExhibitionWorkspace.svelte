<script lang="ts">
 import ExhibitionDesk from '../customers/ExhibitionDesk.svelte';
 import ExhibitionPerformance from './ExhibitionPerformance.svelte';
 import ExhibitionPredictor from './ExhibitionPredictor.svelte';
 import ExhibitionPriceGuide from './ExhibitionPriceGuide.svelte';
 import {exhibitionTabs,exhibitionTabForModule,type ExhibitionTab} from './exhibitionWorkspace';
 import type {ModuleKey} from '../../permissions/rbac';
 let {role,initialModule}:{role:unknown;initialModule:ModuleKey}=$props();
 const tabs=$derived(exhibitionTabs(role));
 let selected=$state<ExhibitionTab>('events');
 $effect(()=>{const desired=exhibitionTabForModule(initialModule),available=tabs;selected=available.some(t=>t.id===desired)?desired:available[0]?.id??'events';});
 const current=$derived(tabs.some(t=>t.id===selected)?selected:tabs[0]?.id);
</script>
<svelte:head><title>Exhibition · WELLWITH OS</title></svelte:head>
<section class="exhibition-workspace" aria-label="Exhibition workspace">
 <header class="workspace-head"><h1>Exhibition</h1></header>
 {#if tabs.length}
 <nav class="workspace-tabs" aria-label="Exhibition views">{#each tabs as tab (tab.id)}<button class:current={current===tab.id} aria-pressed={current===tab.id} onclick={()=>selected=tab.id}>{tab.label}</button>{/each}</nav>
 {#if current==='events'}<ExhibitionDesk embedded view="events"/>
 {:else if current==='performance'}<ExhibitionPerformance embedded/>
 {:else if current==='predictor'}<ExhibitionPredictor/>
 {:else if current==='prices'}<ExhibitionPriceGuide embedded/>
 {/if}
 {:else}<p role="alert">Exhibition access is unavailable for your assigned role.</p>{/if}
</section>
<style>
 .exhibition-workspace{display:grid;gap:9px;min-width:0;max-width:100%;color:#263a2e}
 .workspace-head{display:flex;align-items:center;gap:8px;min-width:0}.workspace-head h1{margin:0;font-size:clamp(23px,4vw,28px);line-height:1.15;color:#24372b;letter-spacing:-.55px}
 .workspace-tabs{display:flex;align-items:stretch;gap:3px;padding:3px;border:1px solid #dce6df;border-radius:10px;background:#f0f4f0;min-width:0;max-width:100%;overflow-x:auto}
 .workspace-tabs button{flex:1 1 0;border:1px solid transparent;border-radius:7px;background:transparent;color:#526458;padding:6px 8px;min-height:38px;font:inherit;font-size:12px;font-weight:650;cursor:pointer;min-width:0;white-space:nowrap}
 .workspace-tabs .current{background:white;border-color:#bdd0c1;color:#25533a;box-shadow:0 1px 2px #1f3c2712}.workspace-tabs button:focus-visible{outline:2px solid #315d45;outline-offset:-2px}
 @media(min-width:760px){.workspace-tabs{width:max-content}.workspace-tabs button{flex:0 1 auto;padding-inline:16px}}
 @media(max-width:400px){.workspace-tabs{gap:1px;padding:2px}.workspace-tabs button{padding:5px 4px;font-size:11px;min-height:36px}}
</style>
