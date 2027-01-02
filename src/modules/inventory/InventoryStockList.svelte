<script lang="ts" generics="B extends StockBatchIdentity & {mfgDate:string;receivedDate:string;quantityReceived:number;unitCost:number;warehouseId?:string;warehouseType?:string;exhibitionId?:string}">
 import {type StockBatchIdentity,type StockDisplayGroup,stockQuantityLabel,formatStockQuantity} from './inventoryStockDisplay.mjs';
 let {groups,label='Product stock list',readOnly,canTransfer=false,busy=false,statusFor,warehouseFor,onTransfer=(_b:B)=>{}}:{groups:StockDisplayGroup<B>[];label?:string;readOnly:boolean;canTransfer?:boolean;busy?:boolean;statusFor:(b:B)=>string;warehouseFor:(b:B)=>string;onTransfer?:(b:B)=>void}=$props();
 const money=(value:number)=>Number.isFinite(value)?'₹'+value.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2}):'—';
</script>
<div class="inventory-product-list" aria-label={label} role="region">
 {#each groups as group (group.key)}
  <details class="inventory-product-row inventory-stock-card">
   <summary class="inventory-product-summary">
    <div class="product-row-name"><strong>{group.name}</strong><small>{group.sku} · {group.rows.length} {group.rows.length===1?'batch':'batches'}</small></div>
    <div class="product-row-qty"><strong>{stockQuantityLabel(group.quantity,group.unit,group.divisor)}</strong><small>Available</small></div>
    <div class="product-row-state"><span class="status-pill" class:warning={group.status==='near expiry'} class:danger={group.status==='expired'} class:muted-pill={group.status==='depleted'}>{group.status}</span>{#if group.expiredCount&&group.status!=='expired'}<small>{group.expiredCount} expired</small>{/if}</div>
    <span class="product-row-chevron" aria-hidden="true">›</span>
   </summary>
   <div class="product-lot-list">
    {#each group.rows as batch (batch.id)}
     <article class="product-lot" data-batch-id={batch.id} aria-label={'Batch '+(batch.batchNo||batch.id)}>
      <div class="product-lot-head"><div><b>{batch.batchNo||'No batch number'}</b><small>{warehouseFor(batch)}</small></div><div class="lot-quantity"><b>{stockQuantityLabel(statusFor(batch)==='expired'?0:Math.max(0,batch.remainingQty),group.unit,group.divisor)}</b><small>{statusFor(batch)==='expired'?stockQuantityLabel(batch.remainingQty,group.unit,group.divisor)+' expired':'Available'} · {formatStockQuantity(batch.remainingQty)} {group.divisor?'pack eq.':group.unit} (display)</small></div></div>
      <div class="product-lot-meta"><div><small>Expiry</small><b>{batch.expiryDate||'—'}</b></div>{#if !readOnly}<div><small>MFG</small><b>{batch.mfgDate||'—'}</b></div><div><small>Received</small><b>{formatStockQuantity(batch.quantityReceived)}</b><small>{batch.receivedDate||'—'}</small></div><div><small>Unit cost</small><b>{money(batch.unitCost)}</b></div><div><small>Stock value</small><b>{money(batch.remainingQty*batch.unitCost)}</b></div>{/if}<div><small>Status</small><b>{statusFor(batch)}</b></div></div>
      {#if canTransfer}<div class="lot-action"><button class="secondary-action" disabled={busy||statusFor(batch)==='expired'||batch.remainingQty<=0} onclick={()=>onTransfer(batch)}>{batch.exhibitionId?'Event transfer':'Transfer'}</button></div>{/if}
     </article>
    {/each}
    {#if group.divisor}<p class="pack-note">Pack count is estimated from Product Master ({group.divisor} pieces per pack). Ledger quantities are not changed.</p>{/if}
   </div>
  </details>
 {/each}
</div>
