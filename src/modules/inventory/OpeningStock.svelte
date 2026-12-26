<script lang="ts">
 import {auth} from '../../services/firebase/client';
 type Warehouse='store'|'exhibition'|'online';
 type Product={id:string;name:string;sku:string;purchaseCost:number};
 type Batch={id:string;productId:string;warehouseId?:string;warehouseType?:string;remainingQty:number;unitCost:number;batchNo:string;expiryDate:string;status:string;productName:string};
 type Input={warehouse:Warehouse;productId:string;quantity:string;unitCost:string;batchNo:string;mfgMonth:string;expiryMonth:string};
  let {products,batches,reload}:{products:Product[];batches:Batch[];reload:()=>Promise<void>}=$props();
 const labels:Record<Warehouse,string>={store:'Store',exhibition:'Exhibition',online:'Online'};
 let warehouse=$state<Warehouse>('store'),note=$state('Opening inventory from physical count'),entries=$state<Input[]>([]),error=$state(''),notice=$state(''),saving=$state(false),recoveryBlocked=$state(false),reviewed=$state(false);
 let pending=$state(false);
 let done=$state(false),reviewedWarehouses=$state<Record<Warehouse,boolean>>({store:false,exhibition:false,online:false}),legacyReviewed=$state(false),restored=$state(false);
 const draftKey=(uid:string)=>'wellwith:opening-stock-draft:'+uid;
 const visibleEntries=$derived(entries.filter(r=>r.warehouse===warehouse));
 
 const allExisting=$derived(batches.filter(b=>b.remainingQty>0));
 const key=(uid:string)=>'wellwith:opening-stock:'+uid;
 const existing=$derived(batches.filter(b=>b.warehouseId===warehouse&&b.warehouseType===warehouse&&b.remainingQty>0));
 const unresolved=$derived(batches.filter(b=>b.remainingQty>0&&(!['store','exhibition','online'].includes(b.warehouseId??'')||b.warehouseId!==b.warehouseType)));
 const oldQty=$derived(existing.reduce((sum,b)=>sum+b.remainingQty,0));
 const enteredQty=$derived(visibleEntries.reduce((sum,r)=>sum+(Number(r.quantity)||0),0));
 const enteredValue=$derived(visibleEntries.reduce((sum,r)=>sum+(Number(r.quantity)||0)*(Number(r.unitCost)||0),0));
 const absent=$derived([...new Set(existing.filter(b=>!visibleEntries.some(r=>r.productId===b.productId)).map(b=>b.productId))]);
 
 function changed(){reviewed=false;legacyReviewed=false;reviewedWarehouses={...reviewedWarehouses,[warehouse]:false};}
 function add(){entries=[...entries,{warehouse,productId:'',quantity:'',unitCost:'',batchNo:'',mfgMonth:'',expiryMonth:''}];changed();}
 function selectWarehouse(w:Warehouse){warehouse=w;error='';}
 function restore(){
   const uid=auth?.currentUser?.uid;if(!uid)return;
   try{const saved=sessionStorage.getItem(draftKey(uid));if(saved){const d=JSON.parse(saved);if(d.uid===uid&&Array.isArray(d.entries)&&d.entries.every((r:any)=>['store','exhibition','online'].includes(r.warehouse))){entries=d.entries;if(typeof d.note==='string')note=d.note;}}
   const raw=sessionStorage.getItem(key(uid));if(!raw){restored=true;return;}const p=JSON.parse(raw);if(p.uid!==uid||!p.payload||typeof p.payload.requestId!=='string'||!Array.isArray(p.payload.existing)||!Array.isArray(p.payload.newBatches))throw Error('Invalid saved request');pending=true;warehouse='store';note=p.payload.note;entries=p.payload.newBatches.map((x:any)=>({warehouse:x.warehouse,productId:x.productId,batchNo:x.batchNo,mfgMonth:x.mfgDate.slice(0,7),expiryMonth:x.expiryDate.slice(0,7),quantity:String(x.quantity),unitCost:String(x.unitCost)}));error='Previous opening stock outcome is unconfirmed. Retry the exact saved request.';restored=true;}
   catch{recoveryBlocked=true;error='Opening stock recovery is unavailable. Review stock ledger before continuing.';}
 }
 $effect(()=>{restore();});
 $effect(()=>{const uid=auth?.currentUser?.uid;if(!uid||!restored||pending||done)return;try{sessionStorage.setItem(draftKey(uid),JSON.stringify({uid,entries:entries.map(r=>({...r})),note}));notice='Draft rows saved in this tab.';}catch{recoveryBlocked=true;error='Unable to save count draft safely.';}});

</script>
<section class="opening-panel">
 <h2>Opening stock</h2><p>Enter physical stock in each of the three tabs. Draft rows are saved in this tab through refresh. When posting is enabled, one final confirmation will replace all warehouse balances together, including reviewed legacy stock. This screen currently only saves a draft; it does not change inventory.</p>
 <div class="warehouse-choice">{#each Object.entries(labels) as [w,label]}<button class:chosen={warehouse===w} disabled={!!pending||saving||recoveryBlocked} onclick={()=>selectWarehouse(w as Warehouse)}>{label}{reviewedWarehouses[w as Warehouse]?' ✓':''}</button>{/each}</div>
 <div class="summary"><span>System balance <strong>{oldQty}</strong></span><span>Physical count <strong>{enteredQty}</strong></span><span>Opening value <strong>₹{enteredValue.toFixed(2)}</strong></span></div>
 
 {#each visibleEntries as row,i}<div class="entry">
 <label>Product<select aria-label="Product" bind:value={row.productId} disabled={saving||!!pending} onchange={()=>{row.unitCost='';changed();}}><option value="">Select product</option>{#each products as p (p.id)}<option value={p.id}>{p.name} · {p.sku}</option>{/each}</select></label>
 <label>Actual quantity<input aria-label={'Actual quantity '+(i+1)} type="text" inputmode="decimal" bind:value={row.quantity} disabled={saving||!!pending} oninput={changed}/></label>
 <label>Purchase cost per unit (₹)<input type="text" inputmode="decimal" bind:value={row.unitCost} disabled={saving||!!pending} oninput={changed}/></label>
 <label>Actual batch number<input bind:value={row.batchNo} disabled={saving||!!pending} oninput={changed}/></label>
 <label>Manufacturing month & year<input type="month" bind:value={row.mfgMonth} disabled={saving||!!pending} onchange={changed}/></label>
 <label>Expiry month & year<input type="month" bind:value={row.expiryMonth} disabled={saving||!!pending} onchange={changed}/></label>
 <button disabled={saving||!!pending} onclick={()=>{entries=entries.filter(r=>r!==row);changed();}}>Remove batch</button>
 </div>{/each}
 <button disabled={saving||!!pending} onclick={add}>+ Add product / batch</button>
 <p>Manufacturing month is stored as its first day; expiry month as its last day.</p>
 {#if existing.length}<details><summary>Existing batches to close ({existing.length})</summary>{#each existing as b (b.id)}<p>{b.productName} · {b.batchNo} · {b.remainingQty} units · ₹{b.unitCost} each</p>{/each}</details>{/if}
 {#if absent.length}<details><summary>{absent.length} existing products omitted: will become zero</summary>{#each absent as id}<p>{existing.find(b=>b.productId===id)?.productName??id}</p>{/each}</details>{/if}
 {#if !visibleEntries.length}<p class="error">No physical rows entered. Confirm this tab only if the warehouse is completely empty.</p>{/if}
 <label class="confirm"><input type="checkbox" bind:checked={reviewedWarehouses[warehouse]} disabled={saving||!!pending} onchange={()=>reviewed=false}/> I reviewed this warehouse's complete physical count, including zero for omitted products.</label>
 <h3>Combined cutover review</h3><p>Old total {allExisting.reduce((n,b)=>n+b.remainingQty,0).toFixed(8)} units; new total {entries.reduce((n,b)=>n+(Number(b.quantity)||0),0).toFixed(8)} units.</p>
 {#if unresolved.length}<details><summary>{unresolved.length} legacy/unassigned batches to close without assigning them</summary>{#each unresolved as b (b.id)}<p>{b.productName} · {b.batchNo} · {b.remainingQty} units · ₹{b.unitCost} · {b.warehouseId||'unassigned'} / {b.warehouseType||'unassigned'}</p>{/each}</details>{/if}
 <label class="confirm"><input type="checkbox" bind:checked={legacyReviewed} disabled={saving||!!pending} onchange={()=>reviewed=false}/> I reviewed the legacy/unassigned rows above (if any). Close their old balance without guessing a warehouse; the new physical rows are authoritative.</label>
 <label>Reason<input bind:value={note} disabled={saving||!!pending} oninput={changed}/></label>
 <label class="confirm"><input type="checkbox" bind:checked={reviewed} disabled={saving||!!pending}/> I checked all physical stock and costs. Replace all three warehouse balances and reviewed legacy stock, including zero for omitted products.</label>
 <p role="status">Draft entry only. Stock posting is not yet enabled. Your counts will be kept in this browser tab through refresh; no inventory or purchase records are modified.</p><button class="post" disabled>Posting not yet enabled</button>
 {#if error}<p class="error" role="alert">{error}</p>{/if}
 {#if notice}<p role="status">{notice}</p>{/if}
 </section>
<style>
 .opening-panel{border:1px solid var(--border-color,#dce5df);padding:16px;border-radius:14px;display:grid;gap:12px;min-width:0}
 .opening-panel h2,.opening-panel p{margin:0}
 .warehouse-choice,.summary{display:flex;gap:8px;flex-wrap:wrap}
 .warehouse-choice button,.entry button,.opening-panel>button{border:1px solid #b4c8bc;background:transparent;padding:9px;border-radius:8px;text-align:left;color:inherit}
 .chosen{background:#d6f1df!important;color:#17492a!important}
 .summary span{flex:1;min-width:95px;background:#edf5ef;color:#19462d;padding:8px;border-radius:8px}
 .summary strong{display:block;font-size:20px}
 label{display:grid;gap:5px;font-size:13px}
 label input:not([type=checkbox]),select{width:100%;min-width:0;box-sizing:border-box;border:1px solid #b4c8bc;border-radius:8px;padding:9px;background:transparent;color:inherit}
 .entry{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(140px,100%),1fr));gap:8px;border:1px solid #b4c8bc;padding:10px;border-radius:8px}
 .confirm{display:flex;align-items:flex-start;gap:8px}
 .opening-panel .post{background:#185c38;color:white;text-align:center;font-weight:600}
 button:disabled{opacity:.5}
 .error{color:#b02820}
</style>
