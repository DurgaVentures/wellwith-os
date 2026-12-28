<script lang="ts">
 import type {Snippet} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 import {observeComponentAuth} from '../../services/firebase/componentAuth';
 import {counterExpenseCategories} from '../../../functions/src/expenses/counterExpenseCategories';
 let {ownOnly=false,onChanged=()=>{},drawerShiftId='',parentBlocked=false,directForm}: {ownOnly?:boolean;onChanged?:()=>void;drawerShiftId?:string;parentBlocked?:boolean;directForm?:Snippet<[boolean]>}=$props();
 type Row={id:string;requesterUid:string;requesterName:string;amountPaise:number;category:string;description:string;proofReference:string;status:string;expenseNo:string;resolutionNote:string;createdAt:number};
 type Listing={own:Row[];pending:Row[];canPay:boolean;mayReview:boolean;payoutsEnabled:boolean;activeShiftId:string|null;more:boolean};
 type Action={action:'request';requestId:string;amount:number;category:string;description:string;proofReference:string}
  |{action:'pay';id:string;shiftId:string;amountPaise:number}
  |{action:'cancel';id:string}|{action:'decline';id:string;reason:string};
 let uid=$state(''),data=$state<Listing|null>(null),loading=$state(false),saving=$state(false),error=$state(''),notice=$state(''),expanded=$state(false),showForm=$state(false),recovery=$state<Action|null>(null),blocked=$state(false),blockedByCashierAction=$state(false);
 let category=$state('Other'),amount=$state<number|undefined>(),description=$state(''),proofReference=$state('');
 let declineId=$state(''),declineReason=$state(''),showOwn=$state(false);
 const key=(u:string)=>'wellwith-staff-counter-expense-v1:'+u;
 const money=(paise:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(paise/100);
 const requestCount=$derived(data?.pending?.length??0);
 const ownPending=$derived(data?.own?.filter(r=>r.status==='pending').length??0);
 const embedded=$derived(!!drawerShiftId);
 const exactDrawer=$derived(!embedded||!!data?.canPay&&data.activeShiftId===drawerShiftId);
 const busy=$derived(saving||loading||!!recovery||blocked||parentBlocked||!exactDrawer);
 const label=(status:string)=>({pending:'Awaiting payment',paid:'Paid from counter',declined:'Declined',cancelled:'Cancelled'}[status]??status);
 async function load(){
  if(!uid||!functions||auth?.currentUser?.uid!==uid)return;
  loading=true;error='';const user=uid;
  try{const r=await httpsCallable<{action:'list';scope?:'own'},Listing>(functions,'manageStaffCounterExpenses')(ownOnly?{action:'list',scope:'own'}:{action:'list'});if(uid===user)data=ownOnly?{...r.data,pending:[],canPay:false,activeShiftId:null,mayReview:false}:r.data;}
  catch(e){if(uid===user){data=null;error=e instanceof Error?e.message:'Could not load expense requests.';}}
  finally{if(uid===user)loading=false;}
 }
 function restore(user:string){
  if(uid!==user){showOwn=false;showForm=false;amount=undefined;description='';proofReference='';category='Other';declineId='';declineReason='';notice='';error='';}
  uid=user;data=null;recovery=null;blocked=false;blockedByCashierAction=false;
  if(!user)return;
  try{const raw=sessionStorage.getItem(key(user));if(raw){const value=JSON.parse(raw);if(value.uid!==user||!['request','pay','cancel','decline'].includes(value.action?.action))throw new Error('Invalid request recovery');if(ownOnly&&['pay','decline'].includes(value.action.action)){blocked=true;blockedByCashierAction=true;}else recovery=value.action;expanded=true;}}
  catch{blocked=true;expanded=true;}
  void load();
 }
 async function submit(){
  if(!uid||!recovery||saving||loading||parentBlocked||!functions||auth?.currentUser?.uid!==uid)return;
  const user=uid,p=$state.snapshot(recovery);if(ownOnly&&['pay','decline'].includes(p.action))return;saving=true;error='';notice='';
  try{
   const r=await httpsCallable<Action,{saved:boolean;status:string;expenseNo?:string}>(functions,'manageStaffCounterExpenses')(p);
   if(!r.data.saved)throw new Error('Request not confirmed.');
   if(uid!==user||auth?.currentUser?.uid!==user)return;
   // A successful request does not deduct cash, but only a confirmed payout can change the summary.
   if(r.data.status==='paid'||r.data.status==='pending'){try{onChanged();}catch{/* Receipt remains authoritative; refresh is independent. */}}
   sessionStorage.removeItem(key(user));recovery=null;
   notice=r.data.status==='paid'?'Cash payout recorded · '+r.data.expenseNo:r.data.status==='pending'?'Request submitted. No cash has been deducted yet.':'Expense request '+r.data.status+'.';
   showForm=false;amount=undefined;description='';proofReference='';declineId='';declineReason='';await load();
  }catch(e){
   if(uid!==user)return;
   const code=(e as {code?:string})?.code;
   if(['functions/invalid-argument','functions/permission-denied','functions/not-found','functions/failed-precondition','functions/already-exists'].includes(code??'')){
    try{sessionStorage.removeItem(key(user));recovery=null;await load();error=(e instanceof Error?e.message:'Expense action not applied.')+(p.action==='pay'?' If cash was already handed over, do not pay again. Ask Accounts to review.':'');}
    catch{blocked=true;error='Unable to clear saved request.';}
   }else error='Outcome not confirmed. Retry the exact saved action; do not enter or pay it again.';
  }finally{if(uid===user)saving=false;}
 }
 async function begin(action:Action){
  if(busy||!uid||!data||ownOnly&&['pay','decline'].includes(action.action))return;
  try{sessionStorage.setItem(key(uid),JSON.stringify({uid,action}));recovery=action;}catch{blocked=true;error='Recovery storage is unavailable. No action was sent.';return;}
  await submit();
 }
 async function requestExpense(){
  if(amount===undefined||!Number.isFinite(amount)||amount<=0||amount>100000||Math.abs(amount*100-Math.round(amount*100))>0.00001||!description.trim()){error='Enter an amount and a purpose.';return;}
  await begin({action:'request',requestId:crypto.randomUUID(),amount:Math.round(amount*100)/100,category,description:description.trim(),proofReference:proofReference.trim()});
 }
 async function confirmPaid(row:Row){
  if(ownOnly||!data?.canPay||!data.activeShiftId||busy||!exactDrawer)return;
  if(!window.confirm('Confirm '+money(row.amountPaise)+' has physically been handed to '+row.requesterName+' from this Store cash drawer. Do not confirm before handing over the cash.'))return;
  await begin({action:'pay',id:row.id,shiftId:data.activeShiftId,amountPaise:row.amountPaise});
 }
 if(auth)observeComponentAuth(auth,u=>restore(u?.uid??''));
</script>
<section class="counter-requests" class:embedded aria-label={embedded?'Add counter expense':'Staff counter expenses'}>
 {#if !embedded}
 <button class="counter-heading" aria-expanded={expanded} onclick={()=>{expanded=!expanded;if(expanded)void load();}}>
  <span class="counter-icon" aria-hidden="true">₹</span><span class="counter-title"><b>Small expenses / counter cash</b><small>{!ownOnly&&(data?.canPay||data?.mayReview)?requestCount+' awaiting payment':ownPending+' of your requests awaiting payment'}</small></span>
  <span class="chevron" aria-hidden="true">{expanded?'−':'+'}</span>
 </button>
 {/if}
 {#if expanded||embedded}
 <div class="counter-body">
  {#if error}<p class="warn" role="alert">{error}</p>{/if}{#if notice}<p class="good" role="status">{notice}</p>{/if}
  {#if recovery}<div class="warn">Request awaiting confirmation. <button type="button" onclick={submit} disabled={loading||saving||parentBlocked}>Retry saved action</button></div>{/if}
  {#if blocked}<p class="warn">{blockedByCashierAction?'An existing cashier / finance action is awaiting confirmation. Reopen that workspace to resolve it before making another request.':'Recovery storage unavailable. No new action will be sent.'}</p>{/if}
  <div class="counter-actions">{#if embedded}<b>Check pending staff expenses first</b>{:else}<button class="primary" onclick={()=>{showForm=!showForm;error='';}} disabled={busy||!data}>{showForm?'Hide form':'＋ Request cash expense'}</button>{/if}<button class="secondary" onclick={load} disabled={loading||saving}>↻ Refresh</button></div>
  {#if showForm&&!embedded}
   <div class="counter-form">
    <p>Submit the real amount needed. The assigned Store cashier records payment when handing over the cash.</p>
    <label>Category<select bind:value={category}>{#each counterExpenseCategories as c}<option value={c}>{c}</option>{/each}</select></label>
    <label>Amount (₹)<input type="number" min="0.01" max="100000" step="0.01" inputmode="decimal" bind:value={amount} placeholder="0.00"/></label>
    <label class="wide">Purpose<input bind:value={description} maxlength="180" placeholder="e.g. Courier collection"/></label>
    <label class="wide">Bill / receipt reference (optional)<input bind:value={proofReference} maxlength="80" placeholder="Receipt or bill number"/></label>
    <button class="primary wide" onclick={requestExpense} disabled={busy}>Submit request</button>
   </div>
  {/if}
  {#if loading}<p class="muted">Loading expense requests…</p>{:else if !data}<p class="muted">No confirmed connection. Try Refresh.</p>{:else}
   {#if !data.payoutsEnabled}<p class="warn">Requests can be entered now. New counter payouts are awaiting the protected security release. Do not hand out cash or record a duplicate expense for these requests.</p>{/if}
   {#if data.more}<p class="warn">Only up to 150 requests per list are shown. Finance can inspect the expense register for paid entries.</p>{/if}
   {#if !ownOnly&&(data.canPay||data.mayReview)}
   <div class="list-heading"><b>Awaiting counter payment</b><small>{data.canPay?'Your drawer is open':!data.payoutsEnabled?'Counter payout activation pending':'Only the assigned cashier can mark cash paid'}</small></div>
    {#each data.pending as row (row.id)}
     <article class="request-card"><div class="request-content"><strong>{money(row.amountPaise)}</strong><b>{row.description}</b><small>{row.requesterName} · {row.category}{row.proofReference?' · Proof provided':''}</small></div>
      <div class="row-actions">{#if data.canPay}<button class="primary" disabled={busy} onclick={()=>void confirmPaid(row)}>Confirm paid</button>{/if}<button class="secondary" onclick={()=>{declineId=row.id;declineReason='';}} disabled={busy}>Decline</button></div>
      {#if declineId===row.id}<label class="wide">Decline reason<input bind:value={declineReason} maxlength="180"/></label><button class="secondary" disabled={busy||!declineReason.trim()} onclick={()=>void begin({action:'decline',id:row.id,reason:declineReason.trim()})}>Confirm decline</button>{/if}
     </article>
    {:else}<p class="muted">No expenses awaiting payment.</p>{/each}
   {/if}
   {#if embedded}<button class="secondary own-history" onclick={()=>showOwn=!showOwn} aria-expanded={showOwn}>{showOwn?'Hide':'View'} my request history ({data.own.length})</button>{/if}
   {#if !embedded||showOwn}
   <div class="list-heading"><b>My requests</b><small>Payment status and receipt</small></div>
   {#each data.own as row (row.id)}<article class="request-card"><div class="request-content"><strong>{money(row.amountPaise)}</strong><b>{row.description}</b><small>{row.category} · {label(row.status)}{row.expenseNo?' · '+row.expenseNo:''}{row.resolutionNote?' · '+row.resolutionNote:''}</small></div>{#if row.status==='pending'}<button class="secondary" onclick={()=>void begin({action:'cancel',id:row.id})} disabled={busy}>Cancel</button>{/if}</article>{:else}<p class="muted">No requests submitted.</p>{/each}
   {/if}
  {/if}
  {#if embedded&&directForm}
   {#if !loading&&data&&!exactDrawer}<p class="warn" role="alert">The pending request list is not confirmed for this drawer. Refresh before recording a new expense.</p>{/if}
   {#if requestCount>0}<p class="warn">If this expense is already requested above, confirm that request instead. Record a new expense only for separate cash already paid.</p>{/if}
   {@render directForm(!!data&&exactDrawer&&!busy)}
  {/if}
 </div>
 {/if}
</section>
<style>
 .counter-requests{color:#1f3a2e;min-width:0;background:#fff;border:1px solid #dce8df;border-radius:15px;overflow:hidden;margin:6px 0 10px}
 .counter-requests.embedded{margin:0;border:0;background:transparent;overflow:visible}.embedded .counter-body{padding:0}.counter-actions>b{font-size:12px}.own-history{margin:6px 0}
 .counter-heading{width:100%;display:flex;align-items:center;gap:10px;text-align:left;border:0;padding:9px 11px;background:#f8fcf9;color:inherit;min-height:50px;cursor:pointer}
 .counter-icon{width:34px;height:34px;flex:0 0 34px;display:grid;place-items:center;background:#e4f0e7;border-radius:10px;font-weight:850;font-size:20px}
 .counter-title{display:grid;flex:1;min-width:0;gap:3px}.counter-title b{font-size:14px}.counter-title small,.muted,.list-heading small{font-size:11px;color:#687e70}.chevron{font-size:20px}
 .counter-body{padding:12px;min-width:0}.counter-actions{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
 button{min-height:38px;font:inherit;padding:7px 11px;font-size:12px;cursor:pointer;border-radius:9px;font-weight:700}button:disabled{opacity:.5;cursor:not-allowed}.primary{border:1px solid #32664c;background:#32664c;color:#fff}.secondary{border:1px solid #ccdfcf;background:white;color:#32664c}
 .counter-form{margin:12px 0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;padding:12px;border:1px solid #deebe0;border-radius:12px;background:#f8faf8}.counter-form p{margin:0;grid-column:1/-1;font-size:12px;line-height:1.5}
 label{display:grid;gap:5px;font-size:11px;min-width:0;font-weight:650}.wide{grid-column:1/-1}input,select{min-height:40px;border:1px solid #cfddd3;background:white;border-radius:8px;padding:7px;box-sizing:border-box;width:100%;min-width:0;color:#1f3a2e;font:inherit;font-size:14px}
 .list-heading{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin:14px 0 6px}.list-heading b{font-size:12px}.request-card{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:8px;border:1px solid #e4eae5;border-radius:10px;margin-bottom:6px}.request-content{display:grid;flex:1;gap:3px;min-width:120px;overflow-wrap:anywhere}.request-content strong{font-size:18px;font-weight:800}.request-content b{font-size:12px}.request-content small{font-size:11px;color:#687e70}.row-actions{display:flex;gap:5px;flex-wrap:wrap}
 .warn,.good{font-size:12px;padding:8px 10px;border-radius:8px;line-height:1.45}.warn{background:#fff4e5;color:#895621}.good{background:#e7f3e9;color:#2e6746}.muted{margin:10px 0}
 @media(max-width:380px){.counter-form{grid-template-columns:1fr}.counter-body{padding:9px}.request-card{padding:8px}.list-heading{display:grid;gap:2px}}
</style>
