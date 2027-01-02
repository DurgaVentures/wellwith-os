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
 <header class="workspace-head"><div><p>FIELD OPERATIONS</p><h1>Exhibition</h1></div><span>Management workspace</span></header>
 {#if tabs.length}
 <nav class="workspace-tabs" aria-label="Exhibition views">{#each tabs as tab (tab.id)}<button class:current={current===tab.id} aria-pressed={current===tab.id} onclick={()=>selected=tab.id}>{tab.label}</button>{/each}</nav>
 {#if current==='events'||current==='visitors'}<ExhibitionDesk embedded view={current}/>
 {:else if current==='performance'}<ExhibitionPerformance embedded/>
 {:else if current==='predictor'}<ExhibitionPredictor/>
 {:else if current==='prices'}<ExhibitionPriceGuide embedded/>
 {/if}
 {:else}<p role="alert">Exhibition access is unavailable for your assigned role.</p>{/if}
</section>
<style>
 .exhibition-workspace{display:grid;gap:10px;min-width:0;max-width:100%}.workspace-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}.workspace-head>div{flex:0 1 auto;min-width:0}.workspace-head p{margin:0 0 3px;font-size:10px;font-weight:800;letter-spacing:.08em;color:#64756a}.workspace-head h1{margin:0;font-size:clamp(23px,4vw,30px);line-height:1.1;color:#24372b}.workspace-head>span{border:1px solid #dce6df;border-radius:999px;background:#f0f6f1;color:#315d45;font-size:11px;padding:6px 10px;white-space:nowrap}.workspace-tabs{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:6px;padding:5px;border:1px solid #dce6df;border-radius:12px;background:#f6f8f6;min-width:0}.workspace-tabs button{border:1px solid transparent;border-radius:8px;background:transparent;color:#526458;padding:8px;min-height:42px;font:inherit;font-size:13px;font-weight:650;cursor:pointer;min-width:0;overflow-wrap:anywhere}.workspace-tabs .current{background:white;border-color:#b6cbbb;color:#24513a;box-shadow:0 1px 3px #1f3c2720}.workspace-tabs button:focus-visible{outline:2px solid #315d45;outline-offset:1px}
 @media(max-width:550px){.workspace-tabs{grid-template-columns:repeat(2,minmax(0,1fr))}.workspace-tabs button{font-size:12px}}
</style>
