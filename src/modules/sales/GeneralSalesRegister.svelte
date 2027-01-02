<script lang="ts">
  import { onDestroy } from 'svelte';
  import { httpsCallable } from 'firebase/functions';
  import { auth, functions } from '../../services/firebase/client';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { indiaSaleWindow, formatRegisterMoney } from './salesRegisterMetrics.mjs';

  type Row={invoiceNo:string|null;date:string;channel:string;status:string;paymentMode:string;totalPaise:number|null};
  type Totals={grossPaise:number;count:number;unknown:number};
  type Page={date:string;page:number;rows:Row[];nextPage:number|null;capped:boolean;verifiedAt:string;totals?:Totals};
  let { showTotals = true }: {showTotals?:boolean} = $props();
  let date=$state(indiaSaleWindow().today);
  let rows=$state<Row[]>([]);
  let totals=$state<Totals|null>(null);
  let loading=$state(false), error=$state(''), verifiedAt=$state(''), capped=$state(false);
  let nextPage=$state<number|null>(null);
  let loadedDate=$state('');
  let uid=$state(''), epoch=0;
  const channelLabel:Record<string,string>={store:'Store',exhibition:'Exhibition',b2b:'B2B',online:'Online',other:'Other'};
  const statusLabel:Record<string,string>={completed:'Completed',cancelled:'Cancelled',void:'Void',pending:'Pending',draft:'Draft',refunded:'Refunded',other:'Other'};
  function clear() { rows=[]; totals=null; nextPage=null; capped=false; verifiedAt=''; loadedDate=''; }
  $effect(()=>{if(!showTotals)totals=null;});
  onDestroy(()=>{epoch++;uid='';clear();});
  if(auth)observeComponentAuth(auth,user=>{
    epoch++; uid=user?.uid??''; clear(); loading=false; error='';
    if(uid)void fetchPage(0);
  });
  else error='Sign in to view sales.';
  async function fetchPage(page:number){
    if(!functions||!uid)return;
    if(page!==0&&(loading||date!==loadedDate||nextPage!==page))return;
    const who=uid, chosen=date, requestEpoch=++epoch;
    if(page===0)clear();
    loading=true;error='';
    const current=()=>epoch===requestEpoch&&auth?.currentUser?.uid===who&&date===chosen;
    try{
      const { data } = await httpsCallable<{date:string;page:number},Page>(functions,'readGeneralSalesRegister')({date:chosen,page});
      if(!current())return;
      if(data.date!==chosen||data.page!==page||!Array.isArray(data.rows)||data.rows.length>50)throw Error('Invalid sales response.');
      rows=page===0?data.rows:[...rows,...data.rows];
      totals=showTotals&&data.totals?(page===0?data.totals:totals?{grossPaise:totals.grossPaise+data.totals.grossPaise,count:totals.count+data.totals.count,unknown:totals.unknown+data.totals.unknown}:null):null;
      nextPage=data.nextPage;capped=data.capped; verifiedAt=data.verifiedAt;loadedDate=chosen;
    }catch(e){
      if(current()){
        // An authorization/network error is never represented as a blank/zero
        // result. Clear previous pages as well; no stale cached data after denial.
        clear();
        const code=(e as {code?:string})?.code;
        error=code==='functions/permission-denied'?'Sales Register access is not available for this account.':'Could not verify the sales register. Refresh to try again.';
      }
    }finally{if(current())loading=false;}
  }
  function onDateChanged(event:Event){
    date=(event.currentTarget as HTMLInputElement).value;
    epoch++;loading=false;clear();error='';
    if(date)void fetchPage(0);
  }
  const complete=$derived(nextPage===null&&!capped&&!loading&&!!verifiedAt);
  const formatStamp=(value:string)=>new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'}).format(new Date(value));
</script>

<section class="general-register" aria-label="General Sales Register">
  <header>
    <div><p class="eyebrow">Sales</p><h2>Sales Register</h2><p class="subtitle">Daily invoice overview · read only</p></div>
    <button class="refresh" disabled={loading||!date||!uid} onclick={()=>fetchPage(0)}>Refresh</button>
  </header>
  <div class="controls">
    <label for="general-sale-day">Business date (IST)</label>
    <input id="general-sale-day" type="date" value={date} max={indiaSaleWindow().today} min="2000-01-01" onchange={onDateChanged}/>
    <button disabled={loading||date===indiaSaleWindow().today} onclick={()=>{date=indiaSaleWindow().today;void fetchPage(0);}}>Today</button>
  </div>
  {#if totals&&showTotals}
    <div class="summary">
      <div><small>{complete?'Completed invoices':'Loaded completed invoices'}</small><strong>{totals.count}</strong></div>
      <div><small>{complete?'Gross billed amount':'Gross billed amount loaded'}</small><strong>{formatRegisterMoney(totals.grossPaise)}</strong></div>
      {#if totals.unknown}<p>{totals.unknown} completed invoice(s) have an unverified amount and are excluded from the total.</p>{/if}
      <p>Gross invoice values, not payment collections or profit. {#if !complete}Load all pages for the daily total.{/if}</p>
    </div>
  {/if}
  {#if error}<p class="notice error" role="alert">{error}</p>{/if}
  {#if verifiedAt}<p class="notice">Verified {formatStamp(verifiedAt)} · {rows.length} invoices loaded. Refresh for changes; pages are live reads, not a locked accounting snapshot.</p>{/if}
  {#if rows.length}
    <div class="list" role="table" aria-label="General sales invoices">
      <div class="row heading" role="row"><span role="columnheader">Invoice</span><span role="columnheader">Channel</span><span role="columnheader">Payment mode</span><span role="columnheader">Status</span><span role="columnheader">Invoice total</span></div>
      {#each rows as row}
        <div class="row" role="row">
          <span role="cell" class="invoice"><strong>{row.invoiceNo??'Unclassified invoice'}</strong></span>
          <span role="cell" class="channel">{channelLabel[row.channel]??'Other'}</span>
          <span role="cell" class="payment">{row.paymentMode}</span>
          <span role="cell" class="status"><span class:completed={row.status==='completed'}>{statusLabel[row.status]??'Other'}</span></span>
          <span role="cell" class="money">{row.totalPaise===null?'Unverified':formatRegisterMoney(row.totalPaise)}</span>
        </div>
      {/each}
    </div>
  {:else if verifiedAt&&!loading}<p class="notice">No invoices found for this date.</p>{/if}
  {#if capped}<p class="notice">This day has more than 500 invoices. The displayed total is partial. Use your existing authorised full register for further reconciliation.</p>{/if}
  {#if nextPage!==null}<button class="load" onclick={()=>fetchPage(nextPage!)} disabled={loading}>{loading?'Loading…':'Load more invoices'}</button>
  {:else if loading}<p class="notice" role="status">Verifying sales…</p>{/if}
</section>

<style>
  .general-register{max-width:1180px;margin:auto;padding:14px;display:grid;gap:12px;color:#292524}
  header{display:flex;align-items:center;justify-content:space-between;gap:10px}
  h2{font-size:1.35rem;margin:0}.eyebrow{font-size:.7rem;color:#a04012;text-transform:uppercase;font-weight:750;letter-spacing:.07em;margin:0 0 3px}.subtitle{font-size:.8rem;color:#57534e;margin:2px 0 0}
  button,input{font:inherit}button{border:1px solid #e7e5e4;border-radius:9px;padding:8px 12px;background:#fff;color:#292524;font-weight:650;cursor:pointer}button:disabled{opacity:.5;cursor:default}.refresh{border-color:#fed7aa;color:#9a3412;background:#fff7ed}
  .controls{display:flex;flex-wrap:wrap;align-items:center;gap:7px;font-size:.8rem}.controls label{font-weight:700}.controls input{border:1px solid #d6d3d1;border-radius:8px;padding:7px;background:#fff;min-width:0;color:#292524}
  .summary{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;padding:11px;background:#fff7ed;border:1px solid #fed7aa;border-radius:13px}.summary>div{min-width:0}.summary small{display:block;color:#78716c;font-size:.72rem}.summary strong{display:block;font-size:1.2rem;overflow-wrap:anywhere}.summary p{grid-column:1/-1;margin:0;color:#57534e;font-size:.72rem}
  .notice{font-size:.75rem;margin:0;color:#57534e;overflow-wrap:anywhere}.error{padding:8px;background:#fef2f2;color:#991b1b;border-radius:8px}
  .list{border:1px solid #e7e5e4;border-radius:12px;overflow:hidden;background:#fff}.row{display:grid;grid-template-columns:1.4fr .85fr .95fr .9fr 1fr;align-items:center;gap:8px;padding:10px;font-size:.8rem;border-bottom:1px solid #f5f5f4;min-width:0}.row:last-child{border-bottom:0}.row span{min-width:0;overflow-wrap:anywhere}.row.heading{font-size:.7rem;background:#fafaf9;color:#57534e;font-weight:750}.money{text-align:right;font-weight:700}.status>span{display:inline-block;background:#f5f5f4;border-radius:999px;padding:3px 6px;font-size:.7rem}.status>.completed{background:#ecfdf5;color:#166534}.load{color:#9a3412;justify-self:center}
  @media(max-width:600px){.general-register{padding:9px;gap:10px}.row{grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:5px 7px;padding:9px}.heading{display:none}.invoice{grid-column:1/3;grid-row:1}.money{grid-column:3;grid-row:1}.channel{grid-column:1;grid-row:2;color:#57534e}.payment{grid-column:2;grid-row:2;color:#57534e}.status{grid-column:3;grid-row:2;text-align:right}.summary strong{font-size:1.05rem}}
</style>
