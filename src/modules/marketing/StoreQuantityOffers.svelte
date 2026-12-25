<script lang="ts">
 import {onMount} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {functions} from '../../services/firebase/client';
 import {validTiers,toPaise,type QuantityOffer} from '../../../functions/src/customerStore/quantityPricing';
 type Product={id:string;name:string;sku:string;onlinePrice:number;minimumOnlinePrice:number};
 let {products}:{products:Product[]}=$props();
 let offers=$state<QuantityOffer[]>([]),productId=$state(''),version=$state(0),active=$state(false),startsAt=$state(''),endsAt=$state('');
 let rows=$state<{minQuantity:number;unitPrice:number}[]>([{minQuantity:2,unitPrice:0}]);
 let loading=$state(false),saving=$state(false),error=$state(''),notice=$state('');
 const product=$derived(products.find(p=>p.id===productId));
 const fmt=(v:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(v);
 async function load(){
  if(!functions)return;loading=true;error='';
  try{const r=await httpsCallable(functions,'manageSalesRecommendations')({action:'quantityList'});offers=(r.data as {offers:QuantityOffer[]}).offers??[];}
  catch(e){error=e instanceof Error?e.message:'Unable to load quantity offers.';}finally{loading=false;}
 }
 function select(id:string){
  productId=id;error='';notice='';
  const current=offers.find(o=>o.productId===id);
  version=current?.version??0;active=current?.active??false;startsAt=current?.startsAt??'';endsAt=current?.endsAt??'';
  rows=current?.tiers.map(t=>({minQuantity:t.minQuantity,unitPrice:t.unitPricePaise/100}))??[{minQuantity:2,unitPrice:0}];
 }
 function addTier(){if(rows.length>=6)return;rows=[...rows,{minQuantity:Math.min(50,(rows.at(-1)?.minQuantity??1)+1),unitPrice:0}];}
 async function save(){
  if(!functions||saving||!productId)return;notice='';error='';
  const tiers=validTiers(rows.map(t=>({minQuantity:Number(t.minQuantity),unitPricePaise:toPaise(Number(t.unitPrice))})));
  if(!tiers){error='Use increasing quantities from 2 to 50 and decreasing positive prices.';return;}
  if(active&&(!product||product.minimumOnlinePrice<=0||tiers.some(t=>t.unitPricePaise<toPaise(product.minimumOnlinePrice)||t.unitPricePaise>=toPaise(product.onlinePrice)))){error='Every active tier must be below the online price and at or above Product Master minimum.';return;}
  saving=true;
  try{
   const result=await httpsCallable(functions,'manageSalesRecommendations')({action:'quantitySave',productId,expectedVersion:version,active,startsAt,endsAt,tiers});
   const updated=(result.data as {offer:QuantityOffer}).offer;
   offers=[...offers.filter(o=>o.productId!==productId),updated];version=updated.version;
   notice=updated.active?'Quantity offer saved and active.':'Quantity offer saved inactive.';
  }catch(e){error=e instanceof Error?e.message:'Could not save quantity offer.';}finally{saving=false;}
 }
 onMount(()=>{void load();});
</script>
<section class="quantity-panel" aria-label="Quantity offer management">
 <div class="qty-head"><div><p>STORE PROMOTIONS</p><h2>Quantity offers</h2><small>Set the per-unit price for larger purchases. Discounts never replace a lower personal price.</small></div><button class="qty-secondary" onclick={()=>void load()} disabled={loading||saving} aria-label="Refresh quantity offers">↻</button></div>
 {#if error}<p class="qty-error" role="alert">{error}</p>{/if}
 {#if notice}<p class="qty-notice" role="status">{notice}</p>{/if}
 {#if offers.length}<div class="qty-existing">{#each offers as offer (offer.productId)}<button onclick={()=>select(offer.productId)} disabled={saving}><strong>{products.find(p=>p.id===offer.productId)?.name||'Product unavailable'}</strong><span>{offer.tiers.length} tier{offer.tiers.length===1?'':'s'} · {offer.active?'Active':'Paused'}</span></button>{/each}</div>{/if}
 <label>Product<select value={productId} onchange={e=>select(e.currentTarget.value)} disabled={loading||saving}><option value="">Select product</option>{#each products as p (p.id)}<option value={p.id}>{p.name} · {p.sku}</option>{/each}</select></label>
 {#if product}
  <div class="qty-baseline"><span>Online price <b>{fmt(product.onlinePrice)}</b></span><span>Minimum <b>{fmt(product.minimumOnlinePrice)}</b></span></div>
  {#each rows as row,index}
    <div class="qty-row"><label>Buy at least<input type="number" min="2" max="50" step="1" bind:value={row.minQuantity} disabled={saving}/></label><label>Price per unit ₹<input type="number" min=".01" step=".01" bind:value={row.unitPrice} disabled={saving}/></label><button class="qty-secondary" disabled={rows.length<=1||saving} onclick={()=>rows=rows.filter((_,i)=>i!==index)} aria-label={'Remove tier '+(index+1)}>×</button></div>
  {/each}
  <button class="qty-secondary" disabled={rows.length>=6||saving} onclick={addTier}>＋ Add tier</button>
  <div class="qty-dates"><label>Starts (optional)<input type="date" bind:value={startsAt} disabled={saving}/></label><label>Ends (optional)<input type="date" bind:value={endsAt} disabled={saving}/></label></div>
  <label class="qty-active"><input type="checkbox" bind:checked={active} disabled={saving}/> Activate offer in Online Store</label>
  <button class="qty-primary" onclick={()=>void save()} disabled={saving}>{saving?'Saving…':'Save quantity offer'}</button>
  <p class="qty-foot">An active combo takes precedence. The regular personal-price history does not inherit a bulk discount.</p>
 {/if}
</section>
<style>
 .quantity-panel{padding:15px;border:1px solid #dfe8e0;border-radius:13px;background:#fff;margin:0 0 13px;color:#2d4434;display:grid;gap:10px;min-width:0}.qty-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}.qty-head p{font-size:10px;letter-spacing:.1em;font-weight:700;color:#627b67;margin:0 0 4px}.qty-head h2{font-size:18px;margin:0 0 4px}.qty-head small{font-size:12px;color:#647768}.qty-secondary,.qty-primary{min-height:40px;border:1px solid #dbe6dd;border-radius:9px;font-weight:700;background:#f4f8f4;color:#315d45;padding:8px 12px;justify-self:start}.qty-primary{background:#315d45;color:white;width:100%}.qty-secondary:disabled,.qty-primary:disabled{opacity:.5}.qty-existing{display:flex;gap:7px;overflow:auto;padding-bottom:5px}.qty-existing button{display:grid;gap:4px;min-width:max-content;text-align:left;background:#f5f9f4;border:1px solid #dbe7dc;border-radius:8px;padding:8px}.qty-existing strong{font-size:12px}.qty-existing span{font-size:10px;color:#607866}.qty-baseline{display:flex;gap:10px;background:#eaf3e9;border-radius:8px;padding:10px;font-size:12px}.qty-baseline span{flex:1}.qty-baseline b{display:block;font-size:15px;margin-top:4px}.quantity-panel label{display:grid;gap:5px;min-width:0;font-size:12px;font-weight:650}.quantity-panel input,.quantity-panel select{width:100%;min-width:0;padding:9px;border:1px solid #dce8df;border-radius:8px;background:#fff;font-size:14px}.qty-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) 40px;gap:7px;align-items:end}.qty-dates{display:grid;grid-template-columns:1fr 1fr;gap:8px}.quantity-panel .qty-active{display:flex;align-items:center;gap:7px}.qty-active input{width:18px;height:18px;accent-color:#315d45}.qty-error,.qty-notice{padding:8px;border-radius:7px;font-size:12px;margin:0}.qty-error{background:#ffece7;color:#913e2f}.qty-notice{background:#eaf5e9;color:#315d45}.qty-foot{font-size:11px;color:#617a67;margin:0;line-height:1.4}
 @media(max-width:600px){.quantity-panel{padding:11px}.quantity-panel input,.quantity-panel select{font-size:16px}.qty-dates{grid-template-columns:1fr}}
</style>
