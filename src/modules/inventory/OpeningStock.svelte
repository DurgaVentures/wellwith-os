<script lang="ts">
 import {auth} from '../../services/firebase/client';
 type Warehouse='store'|'exhibition'|'online';
 type Product={id:string;name:string;sku:string;purchaseCost:number};
 type Batch={id:string;productId:string;warehouseId?:string;warehouseType?:string;remainingQty:number;unitCost:number;batchNo:string;expiryDate:string;status:string;productName:string};
 type Input={warehouse:Warehouse;productId:string;quantity:string;unitCost:string;batchNo:string;mfgMonth:string;expiryMonth:string};
 let {products,batches}:{products:Product[];batches:Batch[];reload:()=>Promise<void>}=$props();
 const labels:Record<Warehouse,string>={store:'Store',exhibition:'Exhibition',online:'Online'};
 const displayQty=(n:number)=>n.toLocaleString('en-IN',{maximumFractionDigits:3});
 const money=(n:number)=>n.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
 const quantityOk=(s:string)=>!!s.trim()&&Number(s)>0&&Number.isSafeInteger(Math.round(Number(s)*1e8))&&Math.round(Number(s)*1e8)/1e8===Number(s);
 const costOk=(s:string)=>!!s.trim()&&Number.isFinite(Number(s))&&Number(s)>=0&&Math.abs(Number(s)*100-Math.round(Number(s)*100))<0.00001;
 const monthOk=(s:string)=>/^\d{4}-(0[1-9]|1[0-2])$/.test(s);
 let warehouse=$state<Warehouse>('store'),entries=$state<Input[]>([]),note=$state('Opening inventory from physical count');
 let error=$state(''),notice=$state(''),recoveryBlocked=$state(false),restored=$state(false),activeIndex=$state(-1),pending=$state(false);
 const draftKey=(uid:string)=>'wellwith:opening-stock-draft:'+uid;
 const requestKey=(uid:string)=>'wellwith:opening-stock:'+uid;
 const visibleEntries=$derived(entries.map((row,index)=>({row,index})).filter(x=>x.row.warehouse===warehouse));
 const oldRows=$derived(batches.filter(b=>b.remainingQty>0));
 const existing=$derived(oldRows.filter(b=>b.warehouseId===warehouse&&b.warehouseType===warehouse));
 const unresolved=$derived(oldRows.filter(b=>!['store','exhibition','online'].includes(b.warehouseId??'')||b.warehouseId!==b.warehouseType));
 const omitted=$derived([...new Set(existing.filter(b=>!visibleEntries.some(x=>x.row.productId===b.productId)).map(b=>b.productId))]);
 const totals=$derived.by(()=>Object.fromEntries((Object.keys(labels) as Warehouse[]).map(w=>{const rows=entries.filter(r=>r.warehouse===w);return [w,{rows:rows.length,quantity:rows.reduce((n,r)=>n+(quantityOk(r.quantity)?Number(r.quantity):0),0),value:rows.reduce((n,r)=>n+(quantityOk(r.quantity)&&costOk(r.unitCost)?Number(r.quantity)*Number(r.unitCost):0),0)}];})) as Record<Warehouse,{rows:number;quantity:number;value:number}>);
 const oldQty=$derived(existing.reduce((n,b)=>n+b.remainingQty,0));
 const duplicate=(row:Input)=>!!row.productId&&!!row.batchNo.trim()&&entries.filter(r=>r.warehouse===row.warehouse&&r.productId===row.productId&&r.batchNo.trim().toLowerCase()===row.batchNo.trim().toLowerCase()).length>1;
 const fieldsComplete=(r:Input)=>products.some(p=>p.id===r.productId)&&quantityOk(r.quantity)&&costOk(r.unitCost)&&!!r.batchNo.trim()&&monthOk(r.mfgMonth)&&monthOk(r.expiryMonth)&&r.mfgMonth<=r.expiryMonth;
 const complete=(r:Input)=>fieldsComplete(r)&&!duplicate(r);
 const completed=$derived(visibleEntries.filter(x=>complete(x.row)).length);
 const suggested=(id:string)=>products.find(p=>p.id===id)?.purchaseCost;
 const blocked=$derived(recoveryBlocked||pending);
 function add(){if(blocked)return;activeIndex=entries.length;entries=[...entries,{warehouse,productId:'',quantity:'',unitCost:'',batchNo:'',mfgMonth:'',expiryMonth:''}];}
 function selectWarehouse(w:Warehouse){warehouse=w;activeIndex=-1;}
 function remove(index:number){if(blocked)return;const row=entries[index];if(row&&[row.productId,row.quantity,row.unitCost,row.batchNo,row.mfgMonth,row.expiryMonth].some(Boolean)&&!confirm('Remove this draft batch?'))return;entries=entries.filter((_,i)=>i!==index);activeIndex=-1;}
 function useSuggested(row:Input){const n=suggested(row.productId);if(!row.unitCost.trim()&&typeof n==='number'&&Number.isFinite(n)&&n>=0)row.unitCost=String(Math.round(n*100)/100);}
 function restore(){
   const uid=auth?.currentUser?.uid;if(!uid)return;
   try{
    const saved=sessionStorage.getItem(draftKey(uid));
    if(saved){const d=JSON.parse(saved);if(d.uid!==uid||!Array.isArray(d.entries)||!d.entries.every((r:any)=>['store','exhibition','online'].includes(r.warehouse)&&['productId','quantity','unitCost','batchNo','mfgMonth','expiryMonth'].every(k=>typeof r[k]==='string')))throw Error('Invalid draft');entries=d.entries;if(typeof d.note==='string')note=d.note;}
    if(sessionStorage.getItem(requestKey(uid))){pending=true;error='An earlier opening request must be reviewed before editing. Your saved draft is retained.';}
    restored=true;
   }catch{recoveryBlocked=true;error='Could not read the saved draft. Existing browser data is retained; do not clear it.';}
 }
 $effect(()=>{restore();});
 $effect(()=>{const uid=auth?.currentUser?.uid;if(!uid||!restored||blocked)return;try{sessionStorage.setItem(draftKey(uid),JSON.stringify({uid,entries:entries.map(r=>({...r})),note}));notice='Saved in this tab';}catch{recoveryBlocked=true;error='Unable to save draft safely. Keep this page open.';}});
</script>
<section class="opening-panel">
 <header class="opening-head"><div><p class="eyebrow">INVENTORY</p><h2>Opening stock</h2></div><span class="draft-badge">Draft only</span></header>
 <p class="opening-help">Enter physical stock by warehouse. No stock is posted yet.</p>
 <div class="warehouse-choice" aria-label="Warehouse">
 {#each Object.entries(labels) as [w,label]}<button class:chosen={warehouse===w} aria-pressed={warehouse===w} aria-label={label} disabled={blocked} onclick={()=>selectWarehouse(w as Warehouse)}><strong>{label}</strong><small>{totals[w as Warehouse].rows} batches</small><span>{displayQty(totals[w as Warehouse].quantity)} units</span></button>{/each}
 </div>
 <div class="summary">
 <div><span>System</span><strong>{displayQty(oldQty)}</strong><small>units</small></div>
 <div><span>Counted</span><strong>{displayQty(totals[warehouse].quantity)}</strong><small>units</small></div>
 <div><span>Value</span><strong>₹{money(totals[warehouse].value)}</strong></div>
 </div>
 <div class="entry-head"><div><h3>{labels[warehouse]} batches</h3><small>{completed} of {visibleEntries.length} ready</small></div><button class="add-button" disabled={blocked} onclick={add}>+ Add batch</button></div>
 {#if !visibleEntries.length}<div class="empty-batches"><span>No batches entered</span><small>Add a product and its physically counted batch.</small></div>{/if}
 {#each visibleEntries as {row,index},i}
 {#if fieldsComplete(row)&&activeIndex!==index}
  <article class="batch-card"><div class="batch-summary"><strong>{products.find(p=>p.id===row.productId)?.name??row.productId}</strong><small>Batch {row.batchNo} · Exp {row.expiryMonth}</small><span>{displayQty(Number(row.quantity))} units × ₹{money(Number(row.unitCost))}</span><strong class="batch-value">₹{money(Number(row.quantity)*Number(row.unitCost))}</strong>{#if duplicate(row)}<small class="error">Duplicate batch</small>{/if}</div><div class="batch-actions"><button disabled={blocked} onclick={()=>activeIndex=index}>Edit batch</button><button class="remove" disabled={blocked} onclick={()=>remove(index)}>Delete</button></div></article>
 {:else}
  <article class="entry">
   <div class="entry-title"><strong>Batch {i+1}</strong><button class="remove" disabled={blocked} onclick={()=>remove(index)}>Remove</button></div>
   <label class="wide">Product<select aria-label="Product" bind:value={row.productId} disabled={blocked}><option value="">Select product</option>{#each products as p (p.id)}<option value={p.id}>{p.name} · {p.sku}</option>{/each}</select></label>
   <label>Actual quantity<input aria-label={'Actual quantity '+(i+1)} type="text" inputmode="decimal" bind:value={row.quantity} disabled={blocked}/></label>
   <label>Purchase cost per unit (₹)<input type="text" inputmode="decimal" bind:value={row.unitCost} disabled={blocked}/>{#if !row.unitCost.trim()&&typeof suggested(row.productId)==='number'}<button class="suggest-cost" disabled={blocked} onclick={()=>useSuggested(row)}>Use master ₹{money(suggested(row.productId)??0)}</button>{/if}</label>
   <label class="wide">Batch number<input aria-label="Actual batch number" bind:value={row.batchNo} disabled={blocked}/></label>
   <label>Manufacturing month &amp; year<input type="month" bind:value={row.mfgMonth} disabled={blocked}/></label>
   <label>Expiry month &amp; year<input type="month" bind:value={row.expiryMonth} disabled={blocked}/></label>
   {#if duplicate(row)}<p class="error wide" role="alert">This product and batch already occur in {labels[warehouse]}. Edit the original row or remove the duplicate.</p>{/if}
   <button class="done-button wide" disabled={blocked||!complete(row)} onclick={()=>activeIndex=-1}>Save batch</button>
  </article>
 {/if}
 {/each}
 {#if visibleEntries.length}<button class="add-button add-bottom" disabled={blocked} onclick={add}>+ Add another batch</button>{/if}
 <details class="old-review"><summary>Existing stock review <span>{existing.length} batches</span></summary>
 {#each existing as b (b.id)}<p>{b.productName} · {b.batchNo||'No batch'} · {displayQty(b.remainingQty)} units · ₹{money(b.unitCost)}</p>{/each}
 {#if omitted.length}<p>{omitted.length} existing products are not yet entered. If omitted at final posting, they will become zero.</p>{/if}
 {#if unresolved.length}<details><summary>{unresolved.length} legacy/unassigned batches</summary>{#each unresolved as b (b.id)}<p>{b.productName} · {b.batchNo} · {displayQty(b.remainingQty)} units · {b.warehouseId||'unassigned'} / {b.warehouseType||'unassigned'}</p>{/each}</details>{/if}
 <p>Old balances will be closed and audited only after the final posting review.</p>
 <label>Opening reason<input bind:value={note} disabled={blocked}/></label>
 </details>
 <div class="draft-footer"><div><strong role="status">{notice||'Preparing draft'}</strong><small>Keep this tab open. Refresh is safe, but closing the tab or clearing browser data can remove your draft.</small></div><button class="posting-disabled" disabled>Posting not yet enabled</button></div>
 {#if error}<p class="error" role="alert">{error}</p>{/if}
</section>
<style>
 .opening-panel{--green:#17603d;--line:#dce6df;display:grid;gap:12px;border:1px solid var(--line);padding:14px;border-radius:16px;min-width:0}
 .opening-panel h2,.opening-panel h3,.opening-panel p{margin:0}
 .opening-head,.entry-head,.entry-title,.batch-card,.draft-footer{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0}
 .opening-head h2{font-size:22px;line-height:1.15}
 .eyebrow{font-size:10px;font-weight:700;letter-spacing:.07em;color:#64756a}
 .opening-help,small{font-size:12px;color:#64756a;line-height:1.4}
 .draft-badge{background:#f0ebe0;color:#6c541e;border-radius:999px;padding:5px 9px;font-size:11px;white-space:nowrap;font-weight:650}
 .warehouse-choice,.summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
 button{font:inherit;min-height:44px;border:1px solid #b5c9bb;background:transparent;color:inherit;border-radius:9px;padding:8px;cursor:pointer}
 button:disabled{cursor:default;opacity:.5}
 .warehouse-choice button{display:grid;text-align:left;gap:2px;min-width:0;min-height:65px;padding:7px}
 .warehouse-choice button strong,.warehouse-choice button span{overflow-wrap:anywhere}
 .warehouse-choice button strong{font-size:13px}
 .warehouse-choice button span{font-size:12px;font-weight:650}
 .warehouse-choice button small{font-size:10px}
 .chosen{background:#e5f4e9;color:#185839;border-color:#2d8653}
 .summary>div{background:#f0f6f1;color:#19462d;border-radius:9px;padding:8px;min-width:0}
 .summary span,.summary small{display:block;font-size:11px}
 .summary strong{display:block;font-size:16px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
 .entry-head h3{font-size:16px}
 .entry-head small{display:block}
 .add-button,.done-button{background:var(--green);color:white;border-color:var(--green);font-weight:650;white-space:nowrap}
 .add-bottom{justify-self:stretch}
 .empty-batches{padding:18px;text-align:center;border:1px dashed #bacbc0;border-radius:10px;display:grid;gap:4px}
 .entry{border:1px solid var(--line);border-radius:12px;padding:10px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;min-width:0}
 .wide,.entry-title{grid-column:1/-1}
 label{display:grid;gap:4px;font-size:12px;font-weight:600;min-width:0}
 label input,select{width:100%;min-width:0;box-sizing:border-box;border:1px solid #b5c9bb;border-radius:9px;min-height:44px;padding:8px;background:transparent;color:inherit;font:inherit;font-size:15px}
 .suggest-cost{font-size:11px;min-height:36px;padding:5px}
 .batch-card{border:1px solid var(--line);border-radius:12px;padding:10px}
 .batch-summary{display:grid;gap:3px;min-width:0}
 .batch-summary strong,.batch-summary span{overflow-wrap:anywhere}
 .batch-summary span{font-size:12px}
 .batch-value{color:var(--green)}
 .batch-actions{display:grid;gap:5px;flex-shrink:0}
 .batch-actions button,.remove{font-size:12px;min-height:44px}
 .remove,.error{color:#a52c25}
 .old-review{border:1px solid var(--line);border-radius:10px;padding:9px;min-width:0}
 .old-review summary{cursor:pointer;font-size:13px;font-weight:650;overflow-wrap:anywhere}
 .old-review summary span{font-size:11px;color:#64756a;font-weight:400}
 .old-review p{margin:6px 0;font-size:12px;overflow-wrap:anywhere}
 .draft-footer{align-items:flex-start;border-top:1px solid var(--line);padding-top:10px}
 .draft-footer>div{min-width:0;display:grid;gap:3px}
 .draft-footer strong{font-size:13px;color:var(--green)}
 .posting-disabled{font-size:11px;white-space:normal}
 @media(max-width:360px){.opening-panel{padding:9px;gap:9px}.entry{grid-template-columns:minmax(0,1fr)}.summary>div{padding:6px}.summary strong{font-size:15px}.draft-footer{display:grid}.warehouse-choice button{padding:5px}.warehouse-choice button strong{font-size:12px}}
</style>
