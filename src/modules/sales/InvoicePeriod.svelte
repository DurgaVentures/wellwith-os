<script lang="ts">
  import { httpsCallable } from 'firebase/functions';
  import { functions } from '../../services/firebase/client';
  type Review = {period:string;current:string;version:string;open:boolean;stock:boolean;cod:boolean};
  let period=$state(new Date(Date.now()+19800000).toISOString().slice(0,7));
  let review=$state<Review|null>(null);
  let busy=$state(false), message=$state(''),reason=$state('');
  let accountingOpen=$state(false), taxOpen=$state(false), historical=$state(false);
  let stock=$state(false),cod=$state(false);
  async function submit(action:'review'|'open'|'close'){
    if(!functions||busy)return;
    busy=true;message='';
    try {
      const invoke=httpsCallable<unknown,Review & {auditId:string}>(functions,'manageInvoicePeriod');
      if(action!=='review'){
        if(review?.period!==period)throw new Error('Review this month first.');
        const {data}=await invoke({action,period,reason,stock,cod,accountingOpen,taxOpen,historical,version:review.version});
        message='Recorded decision '+data.auditId;
      }
      review=null;
      const {data}=await invoke({action:'review',period});
      review=data;
      accountingOpen=taxOpen=historical=false;
      stock=data.stock;cod=data.cod;reason='';
    }catch(e){message=e instanceof Error?e.message:'Review again before retrying.';}
    finally{busy=false;}
  }
</script>
<details>
  <summary>Owner · Invoice correction periods</summary>
  <p>Review the issue month, sale month and current India month. This setting only controls invoice corrections. Close each month here before closing accounting or GST.</p>
  <label>Month <input type="month" disabled={busy} bind:value={period} onchange={()=>{review=null;message='';}} /></label>
  <button disabled={busy||!period} onclick={()=>submit('review')}>Review month</button>
  {#if review && review.period===period}
    <p>{review.period} is {review.open?'open':'closed'} for corrections. Stock changes {review.stock?'enabled':'disabled'}. COD changes {review.cod?'enabled':'disabled'}.</p>
    <fieldset disabled={busy}>
      <label>Reason and finance reference <input bind:value={reason} maxlength="500" /></label>
      <label><input type="checkbox" bind:checked={accountingOpen} /> Finance confirmed accounting remains open</label>
      <label><input type="checkbox" bind:checked={taxOpen} /> Finance confirmed GST remains open</label>
      {#if period<review.current}
        <label><input type="checkbox" bind:checked={historical} /> I confirm this earlier month is still eligible</label>
      {/if}
      <label><input type="checkbox" bind:checked={stock} /> Adjusted Returns and inventory reconciliation verified</label>
      <label><input type="checkbox" bind:checked={cod} /> COD receivables and settlement reconciliation verified</label>
      <button disabled={reason.trim().length<12||!accountingOpen||!taxOpen||period>review.current||(period<review.current&&!historical)} onclick={()=>submit('open')}>Save open period</button>
      <button disabled={reason.trim().length<12} onclick={()=>submit('close')}>Close corrections</button>
    </fieldset>
  {/if}
  <p role="status">{message}</p>
</details>
<style>
  details{margin:1rem 0;padding:1rem;background:white;border:1px solid #ccd8d2;border-radius:12px;overflow-wrap:anywhere}
  summary,button{cursor:pointer;font-weight:600}
  label{display:block;margin:.6rem 0}
  input,button{padding:.5rem;max-width:100%;box-sizing:border-box}
  fieldset{min-width:0;border:none;padding:0}
</style>
