<script lang="ts">
 import {visibleHierarchy,type HierarchyRow} from './metaDevelopmentReport.mjs';
 let {rows,levelLabel='Ad hierarchy'}:{rows:HierarchyRow[];levelLabel?:string}=$props();
 let search=$state(''),sort=$state<'spend'|'impressions'|'clicks'|'name'>('spend'),expanded=$state<string[]>([]),shown=$state(80);
 let filtered=$derived(visibleHierarchy(rows,search,sort));
 let visible=$derived.by(()=>{
  const out:{row:HierarchyRow;depth:number}[]=[];
  function walk(nodes:HierarchyRow[],depth:number){for(const row of nodes){out.push({row,depth});if(search.trim()||expanded.includes(row.key))walk(row.children,depth+1);}}
  walk(filtered,0);return out;
 });
 const label={campaign:'Campaign',adset:'Ad set',ad:'Ad'};
 function toggle(key:string){shown=Math.max(80,shown);expanded=expanded.includes(key)?expanded.filter(k=>k!==key):[...expanded,key];}
 function expandAll(){const keys:string[]=[];function walk(n:HierarchyRow[]){for(const x of n){if(x.children.length){keys.push(x.key);walk(x.children);}}}walk(filtered);expanded=keys;shown=80;}
 let count=$derived.by(()=>{const c={campaign:0,adset:0,ad:0};function walk(n:HierarchyRow[]){for(const x of n){c[x.kind]++;walk(x.children);}}walk(rows);return c;});
</script>
<section class="hierarchy" aria-label="Campaign ad set ad hierarchy">
 <header><div><h3>{levelLabel}</h3><p>{count.campaign} campaigns · {count.adset} ad sets · {count.ad} ads in report</p></div><span class="chip">Single report</span></header>
 {#if rows.length}
 <div class="tools"><label>Search name or ID<input type="search" bind:value={search} oninput={()=>shown=80} placeholder="Campaign, ad set or ad…" /></label><label>Sort by<select bind:value={sort} onchange={()=>shown=80}><option value="spend">Spend (highest)</option><option value="impressions">Impressions</option><option value="clicks">Clicks</option><option value="name">Name A–Z</option></select></label><div class="fold"><button type="button" onclick={expandAll} disabled={!!search.trim()}>Expand all</button><button type="button" onclick={()=>expanded=[]} disabled={!!search.trim()}>Collapse all</button></div></div>
 {#if search.trim()}<p class="note">Matching branches shown; parent totals still cover the full selected period.</p>{/if}
 {#if visible.length}
 <div class="table" role="table" aria-label="Meta ad performance hierarchy">
  <div class="table-head" role="row"><span role="columnheader">Hierarchy</span><span role="columnheader">Spend</span><span role="columnheader">Impressions</span><span role="columnheader">Clicks</span><span role="columnheader">CTR</span><span role="columnheader">CPC</span><span role="columnheader">CPM</span></div>
  {#each visible.slice(0,shown) as {row,depth} (row.key)}
   <div class="tree-row" class:root={depth===0} role="row" style:--depth={depth}>
    <div class="entity" role="cell">
     {#if row.children.length}<button type="button" class="toggle" aria-label={(search.trim()||expanded.includes(row.key)?'Collapse ':'Expand ')+row.label} aria-expanded={!!search.trim()||expanded.includes(row.key)} disabled={!!search.trim()} onclick={()=>toggle(row.key)}>{search.trim()||expanded.includes(row.key)?'−':'+'}</button>{:else}<span class="dot" aria-hidden="true">·</span>{/if}
     <div class="name"><small>{label[row.kind]}</small><strong>{row.label}</strong><small class="id">ID {row.id}</small></div>
    </div>
    <div class="value spend" role="cell"><small>Spend</small><b>{row.spend}</b></div><div class="value" role="cell"><small>Impressions</small><b>{row.impressions}</b></div><div class="value" role="cell"><small>Clicks</small><b>{row.clicks}</b></div><div class="value" role="cell"><small>CTR</small><b>{row.ctr}</b></div><div class="value" role="cell"><small>CPC</small><b>{row.cpc}</b></div><div class="value" role="cell"><small>CPM</small><b>{row.cpm}</b></div>
   </div>
  {/each}
 </div>
 {#if visible.length>shown}<button type="button" class="more" onclick={()=>shown+=80}>Show more ({visible.length-shown} remaining)</button>{/if}
 {:else}<p class="empty">No matching names or IDs in the selected report.</p>{/if}
 <p class="note">Shows entities returned by Meta for this period. Current delivery status, budget, unique reach, frequency, conversions and revenue are not inferred from this report.</p>
 {:else}<p class="empty">No ad-level delivery rows were returned. The selected account totals reconciled to zero; inactive or undelivered ads are not listed here.</p>{/if}
</section>
<style>
 .hierarchy{min-width:0;display:grid;gap:10px;border:1px solid #fed7aa;border-radius:14px;padding:12px;background:#fafaf9;color:#292524;container-type:inline-size}
 header{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}h3,p{margin:0}h3{font-size:16px}header p,.note,.empty{font-size:12px;color:#57534e;line-height:1.45}.chip{font-size:10px;font-weight:700;color:#9a3412;border:1px solid #fed7aa;background:#fff7ed;padding:5px 7px;border-radius:999px;white-space:nowrap}
 .tools{display:flex;align-items:end;gap:8px;flex-wrap:wrap}.tools label{font-size:11px;font-weight:700;display:grid;gap:3px;flex:1;min-width:min(120px,100%)}.tools label:first-child{flex:2;min-width:min(180px,100%)}input,select{width:100%;min-width:0;border:1px solid #d6d3d1;border-radius:8px;padding:8px;background:white;color:#292524;font:inherit;font-size:12px;min-height:36px}.fold{display:flex;gap:4px;flex-wrap:wrap}
 button{font:inherit;cursor:pointer;border:1px solid #d6d3d1;border-radius:7px;color:#292524;background:white;padding:6px 9px;font-size:11px;min-height:31px}button:disabled{cursor:default;opacity:.55}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #c2410c;outline-offset:2px}
 .table{min-width:0;display:grid;gap:6px}.table-head{display:none}.tree-row{min-width:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px 8px;background:white;border:1px solid #e7e5e4;border-radius:9px;padding:8px;margin-inline-start:calc(var(--depth)*6px)}.tree-row.root{background:#fff7ed;border-color:#fed7aa}.entity{grid-column:1/-1;display:flex;align-items:center;gap:6px;min-width:0;border-bottom:1px solid #e7e5e4;padding-bottom:5px}.entity .toggle,.dot{flex:none;width:29px;min-width:29px;height:29px;display:grid;place-content:center;padding:0;line-height:1;font-size:18px;font-weight:700;color:#c2410c}.dot{font-size:19px;color:#78716c}.name{display:grid;gap:1px;min-width:0}.name strong{font-size:13px;overflow-wrap:anywhere}.name small,.value small{font-size:10px;color:#57534e}.name .id{font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.value{min-width:0;display:grid;gap:2px;font-variant-numeric:tabular-nums}.value b{font-size:12px;overflow-wrap:anywhere}.value.spend b{color:#9a3412}.more{justify-self:start}.empty{padding:12px;border:1px dashed #d6d3d1;border-radius:8px}
 @container (min-width:700px){
  .table-head,.tree-row{display:grid;grid-template-columns:minmax(155px,2.1fr) repeat(6,minmax(55px,.8fr));align-items:center;gap:8px;padding:7px 8px;margin-inline-start:0}.table-head{font-size:10px;font-weight:700;color:#57534e}.table-head span:not(:first-child){text-align:right}.entity{grid-column:auto;border:0;padding:0;padding-inline-start:calc(var(--depth)*10px)}.value{text-align:right}.value small{display:none}.tree-row{border-radius:7px}
 }
</style>
