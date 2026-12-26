<script lang="ts">
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 let {customerId}:{customerId:string}=$props();
 type History={id:string;invoiceNo:string;date:string;productName:string;quantity:number;paidQuantity:number;paidAmountPaise:number;unitPricePaise:number|null;segment:string;sourceChannel:string;sourceUnit:string;matchedUnit:string;priceEligible:boolean;historyOnly:boolean;fullyPaid:boolean;kind:string};
 let rows=$state<History[]>([]),loading=$state(false),error=$state('');
 let generation=0;
 const fmt=(v:number)=>'₹'+(v/100).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
 async function load(id:string){const n=++generation,uid=auth?.currentUser?.uid;rows=[];error='';loading=true;if(!uid||!functions||!id){loading=false;return;}
  try{const r=(await httpsCallable<{action:'history';customerId:string},{rows:History[]}>(functions,'managePreviousPurchases')({action:'history',customerId:id})).data;if(n===generation&&auth?.currentUser?.uid===uid)rows=r.rows;}
  catch(e){if(n===generation)error=e instanceof Error?e.message:'Previous purchases unavailable.';}finally{if(n===generation)loading=false;}
 }
 $effect(()=>{void load(customerId);});
</script>
<section class="history" aria-label="Previous purchases">
 <header><h3>Previous purchases</h3><small>Vyapar · historical reference only</small></header>
 {#if loading}<p>Loading previous purchases…</p>{:else if error}<p role="alert">{error} <button onclick={()=>load(customerId)}>Retry</button></p>{:else if !rows.length}<p>No imported previous purchases.</p>{:else}
 {#each rows as row (row.id)}<article><strong>{row.productName}</strong><small>{row.date} · {row.invoiceNo} · {row.sourceChannel.toUpperCase()}</small><span>{row.quantity} {row.sourceUnit||'qty'} · {row.kind==='purchase'?fmt(row.unitPricePaise??0)+' billed/unit':row.kind==='free'?'Free item':'Credit note'}</span><small>Historical billed amount: {fmt(row.paidAmountPaise)} · {row.fullyPaid?'Fully paid':'Not fully paid'} · {row.historyOnly?'Historical product only':row.priceEligible?'Reorder price reference':'No price suggestion'}</small></article>{/each}
 {/if}
</section>
<style>.history{margin-top:14px;border-top:1px solid #edf0ec;display:grid;gap:6px;font-size:12px}.history header{display:flex;justify-content:space-between;gap:8px;align-items:center}.history h3{font-size:13px;margin:10px 0}.history p{margin:5px 0}.history small{font-size:11px;color:#68756b}.history article{display:grid;gap:3px;border:1px solid #e6ebe6;border-radius:8px;padding:8px;overflow-wrap:anywhere}</style>
