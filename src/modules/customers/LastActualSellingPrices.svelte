<script lang="ts">
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 let {customerId}:{customerId:string}=$props();
 type Price={productId:string;productName:string;segment:'retail'|'b2b';unit:'pack'|'piece';unitLabel:string;pricePaise:number;date:string;invoiceNo:string;source:'wellwith'|'vyapar';channel:string;quantity:number;returnNote:string};
 type Result={rows:Price[];excludedInvoices:number;ambiguousPrices:number};
 let result=$state<Result|null>(null),loading=$state(false),error=$state(''),opened=$state(false),limit=$state(20),generation=0;
 const fmt=(v:number)=>'₹'+(v/100).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
 async function load(id:string){
  const n=++generation,uid=auth?.currentUser?.uid;result=null;error='';loading=true;limit=20;
  if(!uid||!functions||!id){loading=false;return;}
  try{const r=(await httpsCallable<{action:'last_prices';customerId:string},Result>(functions,'managePreviousPurchases')({action:'last_prices',customerId:id})).data;if(n===generation&&auth?.currentUser?.uid===uid)result=r;}
  catch(e){if(n===generation)error=e instanceof Error?e.message:'Last prices unavailable.';}finally{if(n===generation)loading=false;}
 }
 function toggle(){opened=!opened;if(opened&&!result&&!loading)void load(customerId);}
</script>
<section class="last-prices" aria-label="Last actual selling prices">
 <header><div><h3>Last actual selling prices</h3><small>Per product · retail / B2B · selling unit</small></div><button type="button" onclick={toggle} aria-expanded={opened}>{opened?'Hide':'View prices'}</button></header>
 {#if opened}
  <p>Actual billed unit price, including applicable GST. This is a history reference, not a guaranteed next price. POS and online checkout retain their current minimum-price and quantity-offer rules.</p>
  {#if loading}<p>Loading verified linked invoices…</p>{:else if error}<p role="alert">{error} <button type="button" onclick={()=>load(customerId)}>Retry</button></p>{:else if result}
   <div class="price-meta"><small>{result.rows.length} verified item/unit prices. Linked, paid, completed invoices and eligible Vyapar history only. Mobile-only records and cancellations are excluded. Proven fully returned items are excluded; other return-related billed prices are labeled.</small>
   {#if result.ambiguousPrices}<small>{result.ambiguousPrices} conflicting latest prices need review.</small>{/if}</div>
   {#each result.rows.slice(0,limit) as row (row.productId+':'+row.segment+':'+row.unit)}
    <article><div><strong>{row.productName}</strong><small>{row.segment.toUpperCase()} · {row.unit==='piece'?'Loose piece':row.unitLabel||'Pack'} · {row.channel.toUpperCase()}</small><small>{row.date} · {row.invoiceNo} · {row.source==='vyapar'?'Vyapar':'WELLWITH'}</small>{#if row.returnNote}<small class="return-caveat">{row.returnNote}</small>{/if}</div><b>{fmt(row.pricePaise)}</b></article>
   {:else}<p>No verified linked item prices.</p>{/each}
   {#if result.rows.length>limit}<button type="button" onclick={()=>limit+=20}>Show more</button>{/if}
  {/if}
 {/if}
</section>
<style>
.last-prices{border:1px solid #dce7e0;border-radius:12px;padding:12px;display:grid;gap:9px;margin:12px 0;font-size:13px;min-width:0}.last-prices header{display:flex;align-items:center;justify-content:space-between;gap:10px}.last-prices h3{font-size:14px;margin:0}.last-prices small{font-size:11px;color:#64756a;display:block;overflow-wrap:anywhere}.last-prices p{margin:0;color:#64756a;line-height:1.5}.last-prices article{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:9px;border:1px solid #e2ece5;border-radius:8px;min-width:0}.last-prices article div{min-width:0;overflow-wrap:anywhere}.last-prices article b{white-space:nowrap;color:#14583c}.last-prices button{border:1px solid #cbded2;border-radius:8px;padding:8px 10px;min-height:36px;background:#eff7f1;color:#14583c;font-weight:650;flex-shrink:0}.price-meta{display:grid;gap:4px}.last-prices .return-caveat{color:#9a5b14;font-weight:600}
</style>
