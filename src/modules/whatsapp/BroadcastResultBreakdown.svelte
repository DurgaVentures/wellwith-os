<script lang="ts">
 import {onDestroy} from 'svelte';
 type Group='delivered'|'failed'|'pending'|'held';
 type Row={recipientId:string;name:string;mobile:string|null;mobileSuffix:string;identityMatched:boolean;eventLabel:string;state:string;providerStatusAt:number|null;errorCode:number|null;failureReason:string|null};
 type Page={state:'ready'|'changed';campaignId:string;group:Group;page:number;pageSize:number;total:number;counts:Record<Group,number>;stateCounts:Record<string,number>;failureReasons:{key:string;label:string;count:number}[];revision:string;rows:Row[]};
 let {campaignId,counts,readPage}:{campaignId:string;counts:Record<string,number>;readPage:(input:{campaignId:string;group:Group;page:number;reason?:string;revision?:string})=>Promise<Page>}=$props();
 const labels:Record<Group,string>={delivered:'Delivered',failed:'Failed',pending:'Pending',held:'Held'};
 const states:Record<string,string>={delivered:'Delivered',read:'Read',failed:'Failed',undeliverable:'Undeliverable',invalid_number:'Invalid number',confirmed_no_account:'Confirmed no account',queued:'Not attempted',sending:'Attempt in progress',accepted:'Accepted by provider',sent:'Sent, awaiting delivery',uncertain:'Outcome uncertain',held:'Held for review'};
 const summary=$derived({delivered:(counts.delivered??0)+(counts.read??0),failed:(counts.failed??0)+(counts.undeliverable??0)+(counts.invalid_number??0)+(counts.confirmed_no_account??0),pending:(counts.queued??0)+(counts.sending??0)+(counts.accepted??0)+(counts.sent??0)+(counts.uncertain??0),held:counts.held??0});
 const groups:Group[]=['delivered','failed','pending','held'];
 let selected=$state<Group|null>(null),pageData=$state<Page|null>(null),reason=$state(''),busy=$state(false),notice=$state(''),error=$state(''),updated=$state(0),statusCounts=$state<Record<Group,number>|null>(null),latestStates=$state<Record<string,number>|null>(null);
 const displayedStates=$derived(latestStates??counts);
 let request=0,destroyed=false;
 onDestroy(()=>{destroyed=true;request++;});
 async function load(g:Group,page=1,filter='',revision?:string){const stamp=++request;selected=g;reason=filter;busy=true;error='';notice='';pageData=null;
  try{const response=await readPage({campaignId,group:g,page,...(filter?{reason:filter}:{}),...(revision?{revision}:{})});
   if(destroyed||request!==stamp)return;
   if(response?.campaignId!==campaignId||response.group!==g||!Array.isArray(response.rows))throw Error('Unexpected results');
   statusCounts=response.counts;latestStates=response.stateCounts;updated=Date.now();
   if(response.state==='changed'){notice='Delivery statuses changed while you were browsing. Refresh to start from the latest page.';return;}
   if(response.state!=='ready')throw Error('Results unavailable');pageData=response;
  }catch{if(!destroyed&&request===stamp)error='Customer results unavailable. Refresh to check again.';}
  finally{if(!destroyed&&request===stamp)busy=false;}
 }
 function choose(g:Group){void load(g);}
 function pageBy(delta:number){if(pageData&&selected)void load(selected,pageData.page+delta,reason,pageData.revision);}
 const dateLabel=(n:number)=>new Date(n).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',hour:'numeric',minute:'2-digit'});
</script>
<section class="result-detail" aria-label="Campaign customer results">
 <div class="results-head"><div><h3>Customer delivery results</h3><small>Choose a group to see its customers.</small></div>{#if selected}<button disabled={busy} onclick={()=>void load(selected!,1,reason)}>Refresh results</button>{/if}</div>
 <div class="result-groups" aria-label="Delivery status groups">
  {#each groups as g(g)}<button class:active={selected===g} aria-pressed={selected===g} onclick={()=>choose(g)} disabled={busy}><span>{labels[g]}</span><strong>{(statusCounts??summary)[g]}</strong>{#if g==='delivered'}<small>{displayedStates.read??0} read</small>{:else if g==='pending'&&(displayedStates.uncertain??0)>0}<small>{displayedStates.uncertain} uncertain</small>{/if}</button>{/each}
 </div>
 <small>Delivered includes read. Accepted or sent is not yet confirmed delivered.</small>
 {#if selected}{#if updated}<small role="status">Checked {dateLabel(updated)} IST</small>{/if}{#if busy}<p role="status">Loading customer results…</p>{/if}{#if notice}<p role="status">{notice}</p>{/if}{#if error}<p role="alert">{error}</p>{/if}
 {#if pageData}
  {#if selected==='failed'&&pageData.failureReasons.length}<label class="reason-label">Failure category<select value={reason} onchange={e=>void load('failed',1,e.currentTarget.value)}><option value="">All failed categories</option>{#each pageData.failureReasons as f(f.key)}<option value={f.key}>{f.label} ({f.count})</option>{/each}</select></label><small>Undeliverable does not prove that the recipient has no WhatsApp account.</small>{/if}
  <div class="result-list" aria-label={labels[selected]+' customers'}>
   {#each pageData.rows as r(r.recipientId)}<article class="result-row"><div><b>{r.name|| (r.identityMatched?'Customer name unavailable':'CRM identity not matched')}</b><span>{r.mobile??'•••• '+r.mobileSuffix}</span><small>{r.eventLabel}</small></div><div><b class="row-status">{states[r.state]??r.state}</b>{#if r.failureReason}<small>{r.failureReason}{r.errorCode!==null?' · code '+r.errorCode:''}</small>{/if}{#if r.providerStatusAt}<small>{dateLabel(r.providerStatusAt)} IST</small>{/if}</div></article>{:else}<p>No customers in this group.</p>{/each}
  </div>
  <div class="page-actions"><button disabled={busy||pageData.page<=1} onclick={()=>pageBy(-1)}>Previous</button><span>Page {pageData.page} / {Math.max(1,Math.ceil(pageData.total/pageData.pageSize))} · {pageData.total}</span><button disabled={busy||pageData.page*pageData.pageSize>=pageData.total} onclick={()=>pageBy(1)}>Next</button></div>
 {/if}{/if}
 <small>Held and uncertain outcomes are not automatic retries.</small>
</section>
<style>
 .result-detail{display:grid;gap:.65rem;min-width:0}.results-head{display:flex;align-items:center;justify-content:space-between;gap:.5rem;flex-wrap:wrap}.results-head h3{margin:0}.result-detail small{color:#64748b;font-size:.76rem;line-height:1.4;overflow-wrap:anywhere}.result-groups{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.4rem}.result-detail button{border:1px solid #cbd5e1;border-radius:.7rem;background:#fff;color:#1e293b;min-height:44px;padding:.45rem .5rem;cursor:pointer;font:inherit;overflow-wrap:anywhere}.result-detail button:disabled{opacity:.55;cursor:default}.result-groups button{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;text-align:left;min-width:0;gap:.2rem}.result-groups button span{font-size:.75rem}.result-groups button strong{font-size:1.12rem}.result-groups button.active{border-color:#0f766e;background:#ecfdf5;color:#065f46}.result-list{border:1px solid #dbe5eb;border-radius:.7rem;overflow:hidden;min-width:0}.result-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:.5rem;padding:.6rem;border-bottom:1px solid #e2e8f0;overflow-wrap:anywhere}.result-row:last-child{border-bottom:0}.result-row>div{display:grid;gap:.18rem;min-width:0;align-content:start}.result-row b,.result-row span{font-size:.83rem}.result-row .row-status{font-size:.8rem}.result-list p,.result-detail p{margin:.15rem 0;font-size:.84rem;padding:.2rem}.reason-label{display:grid;gap:.3rem;font-size:.8rem}.reason-label select{width:100%;min-width:0;min-height:44px;border:1px solid #cbd5e1;border-radius:.5rem;padding:.5rem;background:#fff;color:#1e293b}.page-actions{display:flex;align-items:center;justify-content:space-between;gap:.4rem}.page-actions span{font-size:.75rem;text-align:center}.page-actions button{flex:none}@media(max-width:400px){.result-groups{grid-template-columns:repeat(2,minmax(0,1fr))}.result-row{grid-template-columns:minmax(0,1fr) minmax(0,.9fr)}}
</style>