<script lang="ts">
 import {onMount} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 type Lot={id:string;productName:string;sku:string;batchNo:string;remainingQty:number;receiptNo?:string;goodsReceiptId?:string;referenceNo?:string;purchaseNo?:string};
 type Draft={action:'legacy_exhibition_assignment_preview';batchIds:string[];movementDate:string};
 type Attempt=Omit<Draft,'action'>&{action:'legacy_exhibition_assignment';requestId:string;reviewDigest:string};
 type Row={batchId:string;productName:string;sku:string;batchNo:string;remainingQty:number;unitCost:number|null;status:string};
 type Review={status:'preview';reviewDigest:string;destination:'exhibition';warehouseName:string;movementDate:string;rows:Row[]};
 type Receipt={status:'completed';requestId:string;reviewDigest:string;results:{batchId:string;movementId:string;remainingQty:number}[];replayed:boolean};
 type Marker={uid:string;payload:Attempt;quantities:{batchId:string;remainingQty:number}[]};
 let {batches,uid,role,active,blocked,onShow,onComplete}:{batches:Lot[];uid:string;role:string;active:boolean;blocked:boolean;onShow:()=>void;onComplete:(message:string)=>Promise<void>}=$props();
 const roles=['super_admin','owner','manager','inventory_manager'];
 const limit=60,key=(u:string)=>'wellwith:legacy-exhibition-assignment:'+u;
 const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&!/^(?:__.*__|\.|\.\.)$/.test(v);
 const uuid=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
 const digest=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
 const positive=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=Number.MAX_SAFE_INTEGER;
 const utcToday=()=>new Date().toISOString().slice(0,10);
 let selected=$state<string[]>([]),manual=$state(false),review=$state<Review|null>(null),reviewDraft=$state<Draft|null>(null),pending=$state<Marker|null>(null),busy=$state(false),storageBlocked=$state(false),error=$state(''),notice=$state('');
 let mounted=false,generation=0;
 const current=(g:number,u:string,r:string)=>mounted&&generation===g&&uid===u&&role===r&&roles.includes(r)&&auth?.currentUser?.uid===u;
 const chosen=$derived(manual?selected.filter(id=>batches.some(b=>b.id===id)):batches.length<=limit?batches.map(b=>b.id):[]);
 const total=$derived(chosen.reduce((sum,id)=>sum+(batches.find(b=>b.id===id)?.remainingQty??0),0));
 const draft=():Draft=>({action:'legacy_exhibition_assignment_preview',batchIds:[...chosen].sort(),movementDate:utcToday()});
 const reviewCurrent=$derived(!!review&&!!reviewDraft&&JSON.stringify(draft())===JSON.stringify(reviewDraft)&&review.rows.every(r=>batches.some(b=>b.id===r.batchId&&b.remainingQty===r.remainingQty)));
 function invalidate(){review=null;reviewDraft=null;error='';notice='';}
 function toggle(id:string){const before=[...chosen];manual=true;selected=before.includes(id)?before.filter(x=>x!==id):[...before,id];invalidate();}
 function selectAll(){manual=true;selected=batches.length<=limit?batches.map(b=>b.id):[];invalidate();}
 function clearSelection(){manual=true;selected=[];invalidate();}
 function readMarker():Marker|null{
  const raw=localStorage.getItem(key(uid));if(!raw)return null;
  const m=JSON.parse(raw),p=m?.payload,q=m?.quantities;
  if(m.uid!==uid||p?.action!=='legacy_exhibition_assignment'||!uuid(p.requestId)||!digest(p.reviewDigest)||typeof p.movementDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(p.movementDate)||!Array.isArray(p.batchIds)||p.batchIds.length<1||p.batchIds.length>limit||!p.batchIds.every(validId)||new Set(p.batchIds).size!==p.batchIds.length||!Array.isArray(q)||q.length!==p.batchIds.length||!p.batchIds.every((id:string,i:number)=>q[i]?.batchId===id&&positive(q[i]?.remainingQty)))throw Error('Invalid saved assignment');
  return m as Marker;
 }
 function restore(){
  try{pending=readMarker();storageBlocked=false;if(pending){review=null;reviewDraft=null;}}
  catch{storageBlocked=true;error='Saved assignment recovery is unavailable. Review Inventory Audit before another assignment.';}
 }
 onMount(()=>{
  mounted=true;generation++;restore();
  const sync=(e:StorageEvent)=>{if(e.key!==key(uid)||busy)return;restore();};
  window.addEventListener('storage',sync);return()=>{mounted=false;generation++;window.removeEventListener('storage',sync);};
 });
 async function preview(){
  const g=generation,u=uid,r=role;if(!functions||!current(g,u,r)||!active||blocked||busy||pending||storageBlocked||!chosen.length||chosen.length>limit)return;
  busy=true;invalidate();const p=draft();
  try{
   if(readMarker()){restore();return;}
   const v=(await httpsCallable<Draft,Review>(functions,'manageInventoryTransactions')(p)).data;
   if(!current(g,u,r))return;
   if(v.status!=='preview'||!digest(v.reviewDigest)||v.destination!=='exhibition'||v.warehouseName!=='Exhibition Warehouse'||v.movementDate!==p.movementDate||!Array.isArray(v.rows)||v.rows.length!==p.batchIds.length||!p.batchIds.every((id,i)=>v.rows[i]?.batchId===id&&positive(v.rows[i].remainingQty)&&(v.rows[i].unitCost===null||typeof v.rows[i].unitCost==='number'&&Number.isFinite(v.rows[i].unitCost)&&v.rows[i].unitCost>=0)))throw Error('Review response could not be verified. Refresh inventory.');
   review=v;reviewDraft=p;
   if(!reviewCurrent)error='Current stock differs from this review. Refresh Inventory and review again.';
  }catch(e){if(current(g,u,r))error=e instanceof Error?e.message:'Unable to review the selected batches.';}finally{if(current(g,u,r))busy=false;}
 }
 async function submit(){
  const g=generation,u=uid,r=role;if(!functions||!current(g,u,r)||!active||busy||storageBlocked||(!pending&&(blocked||!reviewCurrent)))return;
  busy=true;error='';
  try{
   // Use the existing browser lock convention, but fail closed on browsers
   // without locking: two tabs must not replace one account's recovery record.
   if(!navigator.locks){error='Safe cross-tab recovery is unavailable in this browser. Use an updated browser for this assignment.';return;}
   await navigator.locks.request(key(u),async()=>{
    if(!current(g,u,r)||!active)return;
    let m=pending;
    try{
     const saved=readMarker();
     if(m){if(!saved||JSON.stringify(saved)!==JSON.stringify(m)){restore();error='Saved assignment changed in another tab. Review its outcome before continuing.';return;}}
     else{
      if(saved){restore();error='Recover the saved assignment before starting another.';return;}
      if(blocked||!reviewCurrent||!review||!reviewDraft||reviewDraft.movementDate!==utcToday()){review=null;reviewDraft=null;error='Review the current date and stock again.';return;}
      m={uid:u,payload:{...reviewDraft,action:'legacy_exhibition_assignment',requestId:crypto.randomUUID(),reviewDigest:review.reviewDigest},quantities:review.rows.map(v=>({batchId:v.batchId,remainingQty:v.remainingQty}))};
      localStorage.setItem(key(u),JSON.stringify(m));if(JSON.stringify(readMarker())!==JSON.stringify(m))throw Error('Recovery marker mismatch');pending=m;
     }
    }catch{storageBlocked=true;error='Safe recovery storage unavailable. No assignment was submitted.';return;}
    if(!m||!current(g,u,r)||!active)return;
    const marker=JSON.stringify(m),p=m.payload;
    const clearExact=()=>{if(localStorage.getItem(key(u))!==marker)throw Error('Recovery marker changed');localStorage.removeItem(key(u));pending=null;review=null;reviewDraft=null;};
    try{
     const v=(await httpsCallable<Attempt,Receipt>(functions!,'manageInventoryTransactions')(p)).data;
     if(!current(g,u,r))return;
     if(v.status!=='completed'||v.requestId!==p.requestId||v.reviewDigest!==p.reviewDigest||!Array.isArray(v.results)||v.results.length!==m.quantities.length||!m.quantities.every((q,i)=>v.results[i]?.batchId===q.batchId&&v.results[i]?.remainingQty===q.remainingQty&&typeof v.results[i]?.movementId==='string'&&!!v.results[i].movementId))throw Error('Unconfirmed assignment response');
     notice='Assigned '+v.results.length+' batches ('+v.results.reduce((n,x)=>n+x.remainingQty,0)+' units) to Exhibition Warehouse. Stock and cost unchanged.';
     try{clearExact();}catch{error='Assignment confirmed, but saved recovery could not be cleared. Retry only the exact saved request.';return;}
     // Do not allow another operation while refreshing the stock list.
     try{await onComplete(notice);}catch{if(current(g,u,r)){error='Assignment confirmed. Inventory refresh failed; reload the page before another assignment.';storageBlocked=true;}}
    }catch(e){
     if(!current(g,u,r))return;
     if((e as {details?:{notApplied?:boolean}})?.details?.notApplied===true&&!notice){try{clearExact();error='No assignment applied. '+(e instanceof Error?e.message:'Review the current records again.');}catch{error='Could not clear saved assignment. Retry the exact request only.';}}
     else error='Assignment outcome unconfirmed. Retry the exact saved request; do not start a new assignment.';
    }
   });
  }finally{if(current(g,u,r))busy=false;}
 }
</script>
{#if !active&&(pending||storageBlocked)}
 <section class="panel"><p>Legacy Exhibition assignment needs review or recovery.</p><button class="secondary-action" onclick={onShow}>Review legacy assignment</button></section>
{:else if active}
 <section class="panel legacy-assignment" aria-label="Legacy Exhibition stock assignment">
  <div class="panel-title"><div><h2>Legacy stock → Exhibition Warehouse</h2><p>Assign already-received, unassigned GRN stock. No purchase or quantity change.</p></div><span class="status-pill">{batches.length} batches · {batches.reduce((n,b)=>n+b.remainingQty,0)} units</span></div>
  {#if notice}<p role="status" class="success-message">{notice}</p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if pending}
   <p>Saved assignment: {pending.quantities.length} batches · {pending.quantities.reduce((n,q)=>n+q.remainingQty,0)} units. Retry this exact request to confirm its outcome.</p>
   <button class="primary-action" onclick={submit} disabled={busy||storageBlocked}>{busy?'Checking…':'Retry exact assignment'}</button>
  {:else if !storageBlocked&&batches.length}
   <p class="muted">Up to 60 selected batches are reviewed and assigned together. No automatic partial assignment.</p>
   {#if batches.length>limit}<p>More than 60 candidates. Select up to 60 expressly; any others remain unassigned.</p>{/if}
   <div class="legacy-actions"><button class="secondary-action" onclick={selectAll} disabled={busy||blocked||batches.length>limit}>Select all</button><button class="secondary-action" onclick={clearSelection} disabled={busy||blocked}>Clear selection</button><span>{chosen.length} selected · {total} units</span></div>
   <div class="table-scroll"><table class="batch-table"><thead><tr><th>Select</th><th>Product</th><th>Batch</th><th>GRN / reference</th><th>Remaining units</th></tr></thead><tbody>
   {#each batches as b (b.id)}<tr><td><input type="checkbox" aria-label={'Select '+b.productName+' batch '+(b.batchNo||b.id)} checked={chosen.includes(b.id)} onchange={()=>toggle(b.id)} disabled={busy||blocked||(!chosen.includes(b.id)&&chosen.length>=limit)}/></td><td><strong>{b.productName}</strong><small>{b.sku}</small></td><td>{b.batchNo||'—'}</td><td>{b.receiptNo||b.goodsReceiptId||b.referenceNo||b.purchaseNo||'Legacy GRN'}</td><td>{b.remainingQty}</td></tr>{/each}
   </tbody></table></div>
   {#if review&&reviewCurrent}
    <div class="legacy-review"><h3>Review exact batches</h3><p>Assign these existing lots to shared Exhibition Warehouse. Quantity, status and unit cost will not change.</p>
    <div class="table-scroll"><table class="batch-table"><thead><tr><th>Product / batch</th><th>Quantity</th><th>Recorded cost / unit</th><th>Status</th></tr></thead><tbody>{#each review.rows as row (row.batchId)}<tr><td>{row.productName||row.sku||row.batchId} · {row.batchNo||'—'}</td><td>{row.remainingQty}</td><td>{row.unitCost===null?'Not recorded':('₹'+row.unitCost)}</td><td>{row.status}</td></tr>{/each}</tbody></table></div>
    <div class="legacy-actions"><button class="primary-action" onclick={submit} disabled={busy||blocked}>{busy?'Submitting…':'Confirm assignment'}</button><button class="secondary-action" onclick={invalidate} disabled={busy}>Cancel review</button></div></div>
   {:else}<button class="primary-action" onclick={preview} disabled={busy||blocked||!chosen.length||chosen.length>limit}>{busy?'Reviewing…':'Review selected batches'}</button>{/if}
  {:else if !storageBlocked}<p class="muted">No eligible unassigned legacy stock was found.</p>{/if}
 </section>
{/if}
<style>
 .legacy-actions{display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;margin:.65rem 0}
 .legacy-assignment{min-width:0}
 .legacy-assignment .panel-title{flex-wrap:wrap}
 .legacy-assignment .table-scroll{max-width:100%;overflow:auto}
 .legacy-assignment input[type=checkbox]{width:1.2rem;height:1.2rem;min-height:0}
 .legacy-assignment button{min-height:44px;max-width:100%;white-space:normal}
 .legacy-review{border:1px solid var(--border,#dce5df);border-radius:.75rem;padding:.75rem;margin-top:.75rem;min-width:0}
 .legacy-review h3{margin:0 0 .25rem}
</style>
