<script lang="ts">
 import {onMount,onDestroy} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 import {validCounterExpenseNo,validCounterCorrectionVersion} from '../../../functions/src/expenses/counterExpenseDuplicateVoid';
 type Candidate={shiftId:string;expenseNo:string};
 type Base={shiftId:string;retainedExpenseNo:string;duplicateExpenseNos:string[];reason:string};
 type Preview=Base&{action:'preview'};
 type Commit=Base&{action:'commit';requestId:string;reviewDigest:string};
 type Result={shiftId:string;retainedExpenseNo:string;duplicateExpenseNos:string[];paidPaise:number;correctionPaise:number;recordedBeforePaise:number;recordedAfterPaise:number;pettyBeforePaise:number;pettyAfterPaise:number;otherCashMovements:number;unresolvedPayments:number;businessDayChanged:boolean;reviewDigest:string;ready?:boolean;saved:boolean;eventId?:string;replayed?:boolean};
 let {uid,candidate,onClose,onDone,onBusy}: {uid:string;candidate:Candidate|null;onClose:()=>void;onDone:()=>void|Promise<void>;onBusy:(v:boolean)=>void}=$props();
 let visible=$state(false),busy=$state(false),blocked=$state(false),pending=$state<Commit|null>(null),preview=$state<Result|null>(null),previewInput=$state<Base|null>(null),success=$state<Result|null>(null),error=$state('');
 let shiftId=$state(''),first=$state(''),second=$state(''),retained=$state(''),reason=$state('');
 const storageKey=()=>'wellwith-counter-duplicate-void-v1:'+uid;
 const cash=(paise:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(paise/100);
 const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
 const secure=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v);
 let mounted=true;onDestroy(()=>{mounted=false;});
 const canUse=()=>mounted&&auth?.currentUser?.uid===uid&&!!functions;
 const candidateState=$derived(candidate);
 $effect(()=>{const c=candidateState;if(c&&!pending&&!blocked&&!busy&&!visible){shiftId=c.shiftId;first=c.expenseNo;second='';retained='';reason='';preview=null;previewInput=null;success=null;error='';visible=true;}});
 $effect(()=>{onBusy(visible||busy||blocked||!!pending);});
 function currentInput():Base|null{
  const nums=[first,second].map(x=>x.trim().toUpperCase()).filter(Boolean).sort(),retainedExpenseNo=retained.trim().toUpperCase(),why=reason.trim();
  if(!shiftId||nums.length<1||nums.length>2||new Set(nums).size!==nums.length||!nums.every(validCounterExpenseNo)||!validCounterExpenseNo(retainedExpenseNo)||nums.includes(retainedExpenseNo)||why.length<15||why.length>300)return null;
  return {shiftId,retainedExpenseNo,duplicateExpenseNos:nums,reason:why};
 }
 function validPayload(p:any):p is Commit{return p&&p.action==='commit'&&Object.keys(p).sort().join(',')==='action,duplicateExpenseNos,reason,requestId,retainedExpenseNo,reviewDigest,shiftId'&&typeof p.shiftId==='string'&&p.shiftId.length>0&&p.shiftId.length<=150&&!p.shiftId.includes('/')&&typeof p.reason==='string'&&p.reason.length>=15&&p.reason.length<=300&&validCounterExpenseNo(p.retainedExpenseNo)&&Array.isArray(p.duplicateExpenseNos)&&p.duplicateExpenseNos.length>=1&&p.duplicateExpenseNos.length<=2&&p.duplicateExpenseNos.every(validCounterExpenseNo)&&new Set(p.duplicateExpenseNos).size===p.duplicateExpenseNos.length&&!p.duplicateExpenseNos.includes(p.retainedExpenseNo)&&typeof p.requestId==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(p.requestId)&&validCounterCorrectionVersion(p.reviewDigest);}
 function validResult(r:Result,b:Base){
  return r&&r.shiftId===b.shiftId&&r.retainedExpenseNo===b.retainedExpenseNo&&same(r.duplicateExpenseNos,b.duplicateExpenseNos)&&secure(r.paidPaise)&&r.paidPaise>0&&secure(r.correctionPaise)&&r.correctionPaise===r.paidPaise*b.duplicateExpenseNos.length&&secure(r.recordedBeforePaise)&&secure(r.recordedAfterPaise)&&r.recordedAfterPaise===r.recordedBeforePaise+r.correctionPaise&&secure(r.pettyBeforePaise)&&secure(r.pettyAfterPaise)&&r.pettyAfterPaise>=r.paidPaise&&r.pettyAfterPaise===r.pettyBeforePaise-r.correctionPaise&&secure(r.otherCashMovements)&&r.otherCashMovements>=0&&secure(r.unresolvedPayments)&&r.unresolvedPayments>=0&&typeof r.businessDayChanged==='boolean'&&validCounterCorrectionVersion(r.reviewDigest);
 }
 function resetPreview(){if(!pending&&!busy){preview=null;previewInput=null;success=null;error='';}}
 onMount(()=>{
  try{const raw=sessionStorage.getItem(storageKey());if(raw){const r=JSON.parse(raw);if(r.uid!==uid||!validPayload(r.payload))throw Error('invalid saved correction');pending=r.payload;shiftId=r.payload.shiftId;first=r.payload.duplicateExpenseNos[0];second=r.payload.duplicateExpenseNos[1]??'';retained=r.payload.retainedExpenseNo;reason=r.payload.reason;visible=true;}}
  catch{blocked=true;visible=true;error='Correction recovery is unavailable. Ask Accounts to verify the existing receipts; no new request will be sent.';}
 });
 function cancel(){if(busy||pending||blocked)return;visible=false;preview=null;previewInput=null;success=null;error='';onClose();}
 async function prepare(){
  const b=currentInput();if(!canUse()||busy||pending||blocked)return;if(!b){error='Enter the exact PC receipt numbers and reason (at least 15 characters).';return;}
  busy=true;error='';preview=null;previewInput=null;
  try{const r=(await httpsCallable<Preview,Result>(functions!,'voidDuplicateCounterExpenses')({action:'preview',...b})).data;
   if(!canUse())return;if(!validResult(r,b)||!r.ready||r.saved)throw Error('Correction preview could not be verified.');preview=r;previewInput=b;
  }catch(e){if(canUse())error=e instanceof Error?e.message:'Correction preview unavailable.';}finally{busy=false;}
 }
 async function start(){
  if(busy||pending||blocked||!canUse()||!preview||!previewInput||!same(previewInput,currentInput()))return;
  const b=$state.snapshot(previewInput),r=$state.snapshot(preview);
  if(!window.confirm('Void duplicate records '+b.duplicateExpenseNos.join(', ')+' for '+cash(r.correctionPaise)+' and retain '+b.retainedExpenseNo+'? This is not a refund or new cash payment. Original receipts remain in history. Expected recorded cash after correction: '+cash(r.recordedAfterPaise)+'.'))return;
  if(!canUse())return;
  const p:Commit={action:'commit',...b,requestId:crypto.randomUUID(),reviewDigest:r.reviewDigest};
  try{if(sessionStorage.getItem(storageKey())!==null)throw Error('Existing saved correction');sessionStorage.setItem(storageKey(),JSON.stringify({uid,payload:p}));pending=p;}
  catch{blocked=true;error='Existing or unavailable correction recovery. No new request sent.';return;}
  await submit();
 }
 async function submit(){
  if(busy||!pending||blocked||!canUse())return;
  const p=$state.snapshot(pending),raw=JSON.stringify({uid,payload:p});busy=true;error='';
  let confirmed:Result|null=null;
  try{
   if(sessionStorage.getItem(storageKey())!==raw)throw Error('Saved correction changed; do not submit another request.');
   const r=(await httpsCallable<Commit,Result>(functions!,'voidDuplicateCounterExpenses')(p)).data;
   if(!canUse())return;
   if(!validResult(r,p)||!r.saved||!validCounterCorrectionVersion(r.eventId)||r.reviewDigest!==p.reviewDigest||typeof r.replayed!=='boolean')throw Error('Correction outcome not verified.');
   confirmed=r;
   if(sessionStorage.getItem(storageKey())!==raw)throw Error('Confirmed correction, saved recovery changed. Do not submit again.');
   sessionStorage.removeItem(storageKey());pending=null;preview=null;previewInput=null;success=r;
  }catch(e){
   if(!canUse())return;
   if(confirmed){success=confirmed;error='Correction confirmed. Recovery storage could not clear; do not submit another correction.';blocked=true;}
   else{const code=(e as {code?:string})?.code;
    if(['functions/invalid-argument','functions/failed-precondition'].includes(code??'')){
     try{if(sessionStorage.getItem(storageKey())!==raw)throw Error('Recovery changed');sessionStorage.removeItem(storageKey());pending=null;preview=null;previewInput=null;error=(e instanceof Error?e.message:'Correction not applied.')+' Review the exact receipts again.';}
     catch{blocked=true;error='Unable to clear saved correction. Do not submit another.';}
    }else error='Correction outcome not confirmed. Retry the same saved request; do not create another.';
   }
  }finally{busy=false;}
  if(confirmed&&canUse()){try{await onDone();}catch{error='Correction confirmed. Refresh the expense register to see the updated totals.';}}
 }
</script>
{#if visible}
 <section class="duplicate-panel" aria-label="Correct duplicate counter expense">
  <header><div><h2>Correct duplicate expenses</h2><small>Only an open Store counter · originals retained</small></div><button type="button" class="secondary" onclick={cancel} disabled={busy||!!pending||blocked}>Close</button></header>
  {#if error}<p class="warn" role="alert">{error}</p>{/if}
  {#if success}<div class="good" role="status">Correction confirmed · {cash(success.correctionPaise)} duplicate records voided. Recorded expected cash: <b>{cash(success.recordedAfterPaise)}</b>. Retained receipt {success.retainedExpenseNo}.</div>
  {:else if pending}<div class="warn">A correction is awaiting confirmation. Retry the exact saved request only.</div><button type="button" class="primary" onclick={submit} disabled={busy||blocked}>Retry same correction</button>
  {:else if !blocked}
  <div class="duplicate-form">
   <label>Duplicate receipt 1<input bind:value={first} readonly maxlength="24"/></label>
   <label>Duplicate receipt 2 (optional)<input bind:value={second} oninput={resetPreview} maxlength="24" placeholder="PC-20261228-…" disabled={busy}/></label>
   <label class="wide">Retain actual paid staff receipt<input bind:value={retained} oninput={resetPreview} maxlength="24" placeholder="PC-20261228-…" disabled={busy}/></label>
   <label class="wide">Correction reason<textarea bind:value={reason} oninput={resetPreview} maxlength="300" rows="2" placeholder="Only one real expense was paid; the direct records were duplicates." disabled={busy}></textarea></label>
   <button class="primary wide" type="button" onclick={prepare} disabled={busy||!currentInput()}>{busy?'Checking…':'Review exact receipts'}</button>
  </div>
  {#if preview}
   <div class="review-box">
    <p>Keep <b>{preview.retainedExpenseNo}</b> · {cash(preview.paidPaise)}</p>
    {#each preview.duplicateExpenseNos as no}<p>Void duplicate <b>{no}</b> · {cash(preview.paidPaise)}</p>{/each}
    <div class="amounts"><div><small>Recorded expected now</small><b>{cash(preview.recordedBeforePaise)}</b></div><div><small>After correction</small><b>{cash(preview.recordedAfterPaise)}</b></div></div>
    {#if preview.otherCashMovements||preview.unresolvedPayments||preview.businessDayChanged}<p class="warn">Other cash/payment evidence requires review. Figures are recorded estimates, not counted cash.</p>{/if}
    <p class="muted">No actual cash moved. Original receipts stay in history and the duplicate cost is excluded from the current recorded totals.</p>
    <button type="button" class="primary" onclick={start} disabled={busy||!same(previewInput,currentInput())}>Confirm duplicate record correction</button>
   </div>
  {/if}
  {/if}
 </section>
{/if}
<style>
 .duplicate-panel{padding:12px;margin:0 0 12px;border:1px solid #cddfd2;border-radius:12px;background:white;color:#244b33;min-width:0}.duplicate-panel header{display:flex;align-items:center;justify-content:space-between;gap:8px}.duplicate-panel h2{margin:0;font-size:16px}.duplicate-panel small,.muted{font-size:11px;color:#64786c}.duplicate-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:10px 0}.duplicate-form label{display:grid;gap:4px;font-size:11px;font-weight:700;min-width:0}.wide{grid-column:1/-1}.duplicate-form input,.duplicate-form textarea{font:inherit;font-size:13px;min-height:40px;min-width:0;width:100%;box-sizing:border-box;border:1px solid #c9dbce;border-radius:8px;padding:8px;color:#244b33}.primary,.secondary{min-height:40px;border-radius:8px;padding:8px 12px;font:inherit;font-weight:750;font-size:12px;cursor:pointer}.primary{background:#315d45;color:white;border:1px solid #315d45}.secondary{background:white;color:#315d45;border:1px solid #c9dbce}button:disabled{opacity:.5;cursor:not-allowed}.review-box,.warn,.good{padding:10px;border-radius:9px;background:#f3f8f4;font-size:12px;overflow-wrap:anywhere}.review-box p{margin:5px 0}.warn{background:#fff2df;color:#80501f}.good{background:#e3f2e7;color:#245737}.amounts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:8px 0}.amounts div{padding:8px;background:white;border:1px solid #dce8df;border-radius:8px}.amounts b{display:block;margin-top:5px;font-size:19px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}@media(max-width:500px){.duplicate-form{grid-template-columns:1fr}.amounts b{font-size:16px}}
</style>
