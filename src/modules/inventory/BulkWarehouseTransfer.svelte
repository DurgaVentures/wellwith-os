<script lang="ts">
 import {onMount} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 type Warehouse='store'|'exhibition'|'online';
 type Lot={id:string;productName:string;sku:string;batchNo:string;expiryDate:string;remainingQty:number;status:string;warehouseId?:string;warehouseType?:string;exhibitionId?:string;openingStockClosed?:boolean;openingStockClosedId?:string};
 type EventOption={id:string;eventName:string;venue:string;city:string;status:string;stockScopeVersion?:number};
 type EventScope={sourceEventId?:string;destinationEventId?:string};
 type Line={sourceBatchId:string;quantity:number}|{sourceBatchId:string;moveEntireRemaining:true};
 type DraftRow={sourceBatchId:string;quantity:string;moveEntireRemaining?:boolean};
 type ReviewedRow={sourceBatchId:string;productName:string;batchNo:string;expiryDate:string;available:number;quantity:number;after:number;moveEntireRemaining?:true;piecesPerPack?:number;estimatedPieces?:number};
 type Review=EventScope&{ready:true;reviewDigest:string;rows:ReviewedRow[];quantity:number;source:Warehouse;destination:Warehouse;movementDate:string};
 type Draft=EventScope&{action:'warehouse_bulk_transfer_preview';source:Warehouse;destination:Warehouse;movementDate:string;note:string;lines:Line[]};
 type Attempt=Omit<Draft,'action'>&{action:'warehouse_bulk_transfer';requestId:string;reviewDigest:string};
 type Result={completed:boolean;replayed:boolean;requestId:string;results:{sourceBatchId:string;destinationBatchId:string;transferId:string;quantity:number;moveEntireRemaining?:true;piecesPerPack?:number;estimatedPieces?:number}[];quantity:number};
 let {batches,uid,events=[],initialSource='store',initialSourceEventId='',initialBatchId='',blocked=false,onPending=(_v:boolean)=>{},onComplete=(_message:string)=>{},onClose=()=>{}}:{batches:Lot[];uid:string;events?:EventOption[];initialSource?:Warehouse;initialSourceEventId?:string;initialBatchId?:string;blocked?:boolean;onPending?:(v:boolean)=>void;onComplete?:(message:string)=>void|Promise<void>;onClose?:()=>void}=$props();
 const names:Record<Warehouse,string>={store:'Store',exhibition:'Exhibition',online:'Online Orders'};
 const warehouses:Warehouse[]=['store','exhibition','online'];
 const key=(user:string)=>'wellwith:warehouse-bulk-transfer:'+user;
 const today=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
 let source=$state<Warehouse>('store'),destination=$state<Warehouse>('exhibition'),sourceEventId=$state(''),destinationEventId=$state(''),note=$state(''),rows=$state<DraftRow[]>([{sourceBatchId:'',quantity:''}]),review=$state<Review|null>(null),reviewedDraft=$state<Draft|null>(null),pending=$state<Attempt|null>(null),pendingQuantities=$state<number[]|null>(null),recoveryBlocked=$state(false),busy=$state(false),error=$state(''),query=$state(''),confirmedMessage=$state('');
 let date=$state(today());
 let generation=0,mounted=false;
 const current=(g:number,user:string)=>mounted&&generation===g&&uid===user&&auth?.currentUser?.uid===user;
 const sourceEvents=$derived(events.filter(e=>['active','draft','planned','upcoming','closing'].includes(e.status)));
 const destinationEvents=$derived(events.filter(e=>['active','draft','planned','upcoming'].includes(e.status)&&e.stockScopeVersion===1));
 function eventLabel(id:string){const e=events.find(x=>x.id===id);return e?[e.eventName,e.venue,e.city].filter(Boolean).join(' · '):'Event '+id;}
 function locationLabel(w:Warehouse,id?:string){return w==='exhibition'?(id?eventLabel(id):'Shared Exhibition stock'):names[w];}
 const sameLocation=()=>source===destination&&sourceEventId===destinationEventId;
 const eventScope=():EventScope=>sourceEventId||destinationEventId?{sourceEventId,destinationEventId}:{};
 function exactScope(a:EventScope,b:EventScope){return a.sourceEventId===b.sourceEventId&&a.destinationEventId===b.destinationEventId;}
 const options=$derived(batches.filter(b=>b.status==='active'&&b.warehouseId===source&&b.warehouseType===source&&String(b.exhibitionId??'')===sourceEventId&&!b.openingStockClosed&&!Object.hasOwn(b,'openingStockClosedId')&&Number.isFinite(b.remainingQty)&&b.remainingQty>0&&(!b.expiryDate||b.expiryDate>=date)).sort((a,b)=>a.productName.localeCompare(b.productName)||(a.expiryDate||'9999').localeCompare(b.expiryDate||'9999')||a.batchNo.localeCompare(b.batchNo)));
 const lot=(id:string)=>options.find(b=>b.id===id);
 const isEntire=(l:Line):l is Extract<Line,{moveEntireRemaining:true}>=>'moveEntireRemaining' in l;
 const fractional=(qty:number|undefined)=>typeof qty==='number'&&Number.isFinite(qty)&&qty>0&&qty<=1000000&&!Number.isInteger(qty);
 const validLine=(l:any)=>!!l&&typeof l.sourceBatchId==='string'&&(Object.keys(l).sort().join(',')==='quantity,sourceBatchId'&&Number.isSafeInteger(l.quantity)&&l.quantity>0&&l.quantity<=1000000||Object.keys(l).sort().join(',')==='moveEntireRemaining,sourceBatchId'&&l.moveEntireRemaining===true);
 const knownQuantities=(lines:Line[],values:unknown):values is number[]=>Array.isArray(values)&&values.length===lines.length&&lines.every((l,i)=>isEntire(l)?fractional(values[i]):values[i]===l.quantity);
 const exactQuantities=(p:Attempt,values:number[]|null)=>p.lines.some(isEntire)?values:p.lines.map(l=>isEntire(l)?0:l.quantity);
 const total=(values:number[])=>values.reduce((n,q)=>n+q,0);
 function markerFor(actorUid:string,p:Attempt,quantities:number[]|null){return JSON.stringify({uid:actorUid,payload:p,...(p.lines.some(isEntire)?{reviewedQuantities:quantities}:{})});}
 const valid=$derived(rows.length>0&&rows.length<=40&&new Set(rows.map(r=>r.sourceBatchId)).size===rows.length&&!sameLocation()&&!(sourceEventId&&destination==='exhibition'&&!destinationEventId)&&(!sourceEventId||source==='exhibition'&&sourceEvents.some(e=>e.id===sourceEventId))&&(!destinationEventId||destination==='exhibition'&&destinationEvents.some(e=>e.id===destinationEventId))&&rows.every(r=>!!lot(r.sourceBatchId)&&(r.moveEntireRemaining?fractional(lot(r.sourceBatchId)!.remainingQty):/^\d+$/.test(r.quantity)&&Number.isSafeInteger(Number(r.quantity))&&Number(r.quantity)>0&&Number(r.quantity)<=Math.floor(lot(r.sourceBatchId)!.remainingQty)&&Number(r.quantity)<=1000000)));
 const previewDraft=():Draft=>({action:'warehouse_bulk_transfer_preview',source,destination,...eventScope(),movementDate:date,note:note.trim(),lines:rows.map(r=>r.moveEntireRemaining?{sourceBatchId:r.sourceBatchId,moveEntireRemaining:true as const}:{sourceBatchId:r.sourceBatchId,quantity:Number(r.quantity)})});
 function invalidate(){review=null;reviewedDraft=null;error='';}
 function resetRows(){rows=[{sourceBatchId:'',quantity:''}];query='';invalidate();}
 function sourceChanged(){sourceEventId='';if(source===destination&&source!=='exhibition')destination=warehouses.find(v=>v!==source)!;if(destination!=='exhibition')destinationEventId='';resetRows();}
 function destinationChanged(){destinationEventId='';invalidate();}
 function validSavedScope(p:Attempt){const scoped='sourceEventId' in p||'destinationEventId' in p;return !scoped?p.source!==p.destination:typeof p.sourceEventId==='string'&&typeof p.destinationEventId==='string'&&(!p.sourceEventId||p.source==='exhibition')&&(!p.destinationEventId||p.destination==='exhibition')&&(!!p.sourceEventId||!!p.destinationEventId)&&(p.source!==p.destination||p.sourceEventId!==p.destinationEventId);}
 function restore(){
  source=initialSource;sourceEventId=initialSource==='exhibition'?initialSourceEventId:'';destination=warehouses.find(v=>v!==source)!;destinationEventId='';rows=[{sourceBatchId:initialBatchId,quantity:''}];pending=null;pendingQuantities=null;recoveryBlocked=false;
  try{const raw=localStorage.getItem(key(uid));if(!raw)return;const stored=JSON.parse(raw);const p=stored?.payload as Attempt;
   if(stored.uid!==uid||p?.action!=='warehouse_bulk_transfer'||!warehouses.includes(p.source)||!warehouses.includes(p.destination)||!validSavedScope(p)||typeof p.requestId!=='string'||typeof p.reviewDigest!=='string'||!Array.isArray(p.lines)||!p.lines.length||p.lines.length>40||!p.lines.every(validLine)||p.lines.some(isEntire)&&!knownQuantities(p.lines,stored.reviewedQuantities))throw Error('Invalid saved transfer');
   pending=p;pendingQuantities=p.lines.some(isEntire)?stored.reviewedQuantities:null;source=p.source;destination=p.destination;sourceEventId=p.sourceEventId??'';destinationEventId=p.destinationEventId??'';note=p.note;date=p.movementDate;rows=p.lines.map(r=>isEntire(r)?{sourceBatchId:r.sourceBatchId,quantity:'',moveEntireRemaining:true}:{sourceBatchId:r.sourceBatchId,quantity:String(r.quantity)});onPending(true);
  }catch{recoveryBlocked=true;error='Saved transfer recovery is unavailable. Review Warehouse Transfer history before starting another transfer.';onPending(true);}
 }
 onMount(()=>{
  mounted=true;generation++;restore();
  const sync=(e:StorageEvent)=>{if(e.storageArea!==localStorage||e.key!==key(uid))return;if(!pending&&!busy){restore();onPending(!!pending||recoveryBlocked);}else if(e.newValue&&pending){try{if(JSON.parse(e.newValue).payload?.requestId!==pending.requestId){recoveryBlocked=true;onPending(true);error='A different saved transfer exists for this account. Review the ledger before proceeding.';}}catch{recoveryBlocked=true;onPending(true);}}};
  window.addEventListener('storage',sync);return()=>{mounted=false;generation++;window.removeEventListener('storage',sync);};
 });
 async function preview(){
  const actorUid=uid,g=generation;if(!functions||!current(g,actorUid)||busy||pending||recoveryBlocked||blocked||!valid)return;busy=true;invalidate();
  const p=previewDraft();
  try{const r=(await httpsCallable<Draft,Review>(functions,'manageInventoryTransactions')(p)).data;if(!current(g,actorUid))return;if(!r.ready||typeof r.reviewDigest!=='string'||!(/^[a-f0-9]{64}$/.test(r.reviewDigest))||!Array.isArray(r.rows)||r.rows.length!==p.lines.length||r.source!==p.source||r.destination!==p.destination||!exactScope(r,p)||r.movementDate!==p.movementDate||r.quantity!==total(r.rows.map(x=>x.quantity))||!p.lines.every((l,i)=>{const x=r.rows[i];return x?.sourceBatchId===l.sourceBatchId&&Number.isFinite(x.available)&&Number.isFinite(x.after)&&x.after>=0&&(isEntire(l)?x.moveEntireRemaining===true&&fractional(x.quantity)&&x.available===x.quantity&&x.after===0&&Number.isSafeInteger(x.piecesPerPack)&&Number(x.piecesPerPack)>=2&&Number.isSafeInteger(x.estimatedPieces)&&Number(x.estimatedPieces)>0&&Math.abs(x.quantity*Number(x.piecesPerPack)-Number(x.estimatedPieces))<=0.0001:!x.moveEntireRemaining&&x.quantity===l.quantity&&Math.abs(x.available-l.quantity-x.after)<=1e-8);}))throw Error('Bulk transfer preview could not be verified. Refresh inventory.');review=r;reviewedDraft=p;}
  catch(e){if(current(g,actorUid))error=e instanceof Error?e.message:'Unable to preview transfer.';}finally{if(current(g,actorUid))busy=false;}
 }
 async function submit(){
  const actorUid=uid,g=generation;if(!functions||!current(g,actorUid)||busy||recoveryBlocked||blocked&&!pending)return;
  // Busy is set before a potentially delayed Web Lock; never send after account change or unmount.
  busy=true;error='';
  try{
   let p=pending;
   if(!p){
    if(!review||!reviewedDraft||JSON.stringify(previewDraft())!==JSON.stringify(reviewedDraft))return;
    p={...reviewedDraft,action:'warehouse_bulk_transfer',requestId:crypto.randomUUID(),reviewDigest:review.reviewDigest};
    const quantities=review.rows.map(r=>r.quantity);if(!knownQuantities(p.lines,quantities))return;
    pendingQuantities=p.lines.some(isEntire)?quantities:null;
    try{
     const marker=markerFor(actorUid,p,pendingQuantities),claim=()=>{if(!current(g,actorUid)||localStorage.getItem(key(actorUid)))return false;localStorage.setItem(key(actorUid),marker);return localStorage.getItem(key(actorUid))===marker;};
     const claimed=navigator.locks?await navigator.locks.request(key(actorUid),claim):claim();
     // If the claimed marker exists but the account/view changed, leave it for explicit same-account recovery. No RPC is sent.
     if(!current(g,actorUid))return;
     if(!claimed){restore();onPending(!!pending||recoveryBlocked);error='Another saved bulk transfer exists. Recover it before starting a new request.';return;}
    }catch{if(current(g,actorUid)){recoveryBlocked=true;onPending(true);error='Recovery storage unavailable. No stock transfer was submitted.';}return;}
    pending=p;onPending(true);
   }
   if(!current(g,actorUid)||recoveryBlocked)return;
   const quantities=exactQuantities(p,pendingQuantities);if(!quantities||!knownQuantities(p.lines,quantities)){recoveryBlocked=true;onPending(true);error='Saved transfer quantities are unavailable. Review the transfer ledger.';return;}
   const marker=markerFor(actorUid,p,pendingQuantities);
   const clearExact=()=>{const raw=localStorage.getItem(key(actorUid));if(raw&&raw!==marker)throw Error('Different pending transfer');localStorage.removeItem(key(actorUid));};
   try{
    // Recheck exact persisted marker before any RPC. A previously completed marker may have been removed by another tab; do not overwrite it.
    if(!current(g,actorUid))return;
    const saved=localStorage.getItem(key(actorUid));if(saved&&saved!==marker){recoveryBlocked=true;onPending(true);error='A different saved transfer exists. Review the ledger before proceeding.';return;}
    const r=(await httpsCallable<Attempt,Result>(functions,'manageInventoryTransactions')(p)).data;if(!current(g,actorUid))return;
    if(!r.completed||r.requestId!==p.requestId||!Array.isArray(r.results)||r.results.length!==p.lines.length||r.quantity!==total(quantities)||!p.lines.every((l,i)=>r.results.some(x=>x.sourceBatchId===l.sourceBatchId&&x.quantity===quantities[i]&&!!x.moveEntireRemaining===isEntire(l)&&x.destinationBatchId&&x.transferId)))throw Error('Bulk transfer outcome not confirmed.');
    confirmedMessage='Transferred '+r.quantity+(p.lines.some(isEntire)?' exact pack-equivalent units across ':' whole units across ')+r.results.length+' batches to '+locationLabel(p.destination,p.destinationEventId)+'.';
    try{clearExact();pending=null;pendingQuantities=null;onPending(false);invalidate();}catch{error='Transfer completed successfully, but saved recovery could not be cleared. Retry this exact request to confirm again; do not create a new transfer.';return;}
    try{await onComplete(confirmedMessage);if(current(g,actorUid))onClose();}catch{if(current(g,actorUid))error='Transfer completed successfully. Inventory refresh failed; refresh the warehouse view before more transfers.';}
   }catch(e){if(!current(g,actorUid))return;const details=(e as {details?:{notApplied?:boolean}})?.details;if(details?.notApplied===true&&!confirmedMessage){try{clearExact();pending=null;pendingQuantities=null;onPending(false);invalidate();error=e instanceof Error?e.message:'Nothing transferred. Refresh and preview again.';}catch{error='Could not clear saved transfer. Retry the exact saved request.';}}
    else error=confirmedMessage?'Transfer already confirmed. Retry the exact saved request only.':'Bulk transfer outcome not confirmed. Retry the exact saved request; do not start another transfer.';}
  }finally{if(current(g,actorUid))busy=false;}
 }
</script>
<section class="bulk-transfer" aria-label="Bulk warehouse transfer">
 <header><div><h3>Bulk stock transfer</h3><p>Choose exact batches · whole units or entire fractional remainder</p></div><button class="minor" onclick={onClose} disabled={busy||!!pending||recoveryBlocked}>Close</button></header>
 {#if confirmedMessage}<p role="status">{confirmedMessage}</p>{/if}{#if error}<p role="alert" class="error">{error}</p>{/if}
 {#if pending}
  <p class="warning">A saved transfer is awaiting confirmation. Retry the same complete group; do not transfer individual batches again.</p>
  <p>{locationLabel(pending.source,pending.sourceEventId)} → {locationLabel(pending.destination,pending.destinationEventId)} · {pending.lines.length} batches · {total(exactQuantities(pending,pendingQuantities)??[])} units</p>
  <button class="primary" onclick={submit} disabled={busy}>Retry exact bulk transfer</button>
 {:else if !recoveryBlocked&&!confirmedMessage}
  <div class="setup"><label>Source warehouse<select bind:value={source} onchange={sourceChanged} disabled={busy}>{#each warehouses as w}<option value={w}>{names[w]}</option>{/each}</select></label><label>Destination warehouse<select bind:value={destination} onchange={destinationChanged} disabled={busy}>{#each warehouses.filter(w=>w!==source||w==='exhibition'&&events.length>0) as w}<option value={w}>{names[w]}</option>{/each}</select></label></div>
  {#if source==='exhibition'||destination==='exhibition'}<div class="setup">
   {#if source==='exhibition'}<label>Source exhibition<select bind:value={sourceEventId} onchange={resetRows} disabled={busy}>{#if sourceEventId&&!sourceEvents.some(e=>e.id===sourceEventId)}<option value={sourceEventId} disabled>Selected event · unavailable</option>{/if}<option value="">Shared Exhibition stock</option>{#each sourceEvents as e (e.id)}<option value={e.id}>{eventLabel(e.id)}</option>{/each}</select></label>{/if}
   {#if destination==='exhibition'}<label>Destination exhibition<select bind:value={destinationEventId} onchange={invalidate} disabled={busy}>{#if destinationEventId&&!destinationEvents.some(e=>e.id===destinationEventId)}<option value={destinationEventId} disabled>Selected event · unavailable</option>{/if}<option value="" disabled={!!sourceEventId}>{sourceEventId?"Choose destination exhibition":"Shared Exhibition stock"}</option>{#each destinationEvents as e (e.id)}<option value={e.id}>{eventLabel(e.id)}</option>{/each}</select></label>{/if}
  </div>{#if sameLocation()}<p class="warning">Choose a different warehouse or exhibition.</p>{/if}{/if}
  <div class="setup"><label>Transfer date<input value={date} readonly/></label><label>Search lots<input bind:value={query} placeholder="Product / SKU / batch" disabled={busy}/></label></div>
  <p class="hint">Earliest expiry lots appear first for each product. Only lots assigned to the exact selected source are shown. Expired, non-active and incomplete warehouse lots are excluded. Choose Move entire remaining batch to include a fractional pack balance; the server verifies the physical-piece equivalent.</p>
  <div class="lines">{#each rows as row,index}
   <div class="line"><label>Product / batch {index+1}<select bind:value={row.sourceBatchId} onchange={()=>{row.quantity='';row.moveEntireRemaining=false;invalidate();}} disabled={busy}><option value="">Choose batch</option>{#each options.filter(b=>b.id===row.sourceBatchId||(!rows.some((r,i)=>i!==index&&r.sourceBatchId===b.id)&&(!query.trim()||[b.productName,b.sku,b.batchNo].some(v=>String(v??'').toLowerCase().includes(query.trim().toLowerCase()))))) as b (b.id)}<option value={b.id}>{b.productName} · {b.batchNo||'No batch'} · {b.expiryDate||'No expiry'} · {b.remainingQty} available</option>{/each}</select><small>{lot(row.sourceBatchId)?'Available '+lot(row.sourceBatchId)!.remainingQty+' · Expiry '+(lot(row.sourceBatchId)!.expiryDate||'—'):'Select the physical lot'}</small></label><div class="quantity-choice"><label>Whole quantity<input type="number" min="1" step="1" max={Math.floor(lot(row.sourceBatchId)?.remainingQty??0)} value={row.quantity} oninput={(e)=>{row.quantity=e.currentTarget.value;invalidate();}} disabled={busy||!!row.moveEntireRemaining||(lot(row.sourceBatchId)?.remainingQty??0)<1}/></label>{#if fractional(lot(row.sourceBatchId)?.remainingQty)}<label class="remaining-choice"><input type="checkbox" checked={!!row.moveEntireRemaining} onchange={(e)=>{row.moveEntireRemaining=e.currentTarget.checked;row.quantity='';invalidate();}} disabled={busy}/> Move entire remaining batch</label>{/if}</div><button class="minor remove" aria-label={'Remove batch '+(index+1)} disabled={busy||rows.length===1} onclick={()=>{rows=rows.filter((_,i)=>i!==index);invalidate();}}>×</button></div>
  {/each}</div>
  <button class="minor" onclick={()=>{rows=[...rows,{sourceBatchId:'',quantity:''}];invalidate();}} disabled={busy||rows.length>=40}>＋ Add another batch</button>
  <label>Transfer note<input bind:value={note} oninput={invalidate} maxlength="500" disabled={busy} placeholder="Optional reason"/></label>
  <div class="footer"><span>{rows.length}/40 batches</span><button class="primary" onclick={preview} disabled={busy||blocked||!valid}>Review all batches</button></div>
  {#if review}
   <div class="preview"><h4>Confirmed availability · {review.quantity} units</h4><p>{locationLabel(review.source,review.sourceEventId)} → {locationLabel(review.destination,review.destinationEventId)}</p>{#each review.rows as r (r.sourceBatchId)}<div><b>{r.productName} · {r.batchNo||'No batch'}</b><span>{r.available} → {r.after} remaining · {r.quantity} moving{#if r.moveEntireRemaining} (exact pack equivalent; approximately {r.estimatedPieces} pieces of {r.piecesPerPack} per pack){/if}</span></div>{/each}<p>All batches transfer together. A stock change cancels the whole transfer; no partial success.</p><button class="primary" onclick={submit} disabled={busy||blocked}>Confirm {review.rows.length} batch transfer</button></div>
  {/if}
 {/if}
</section>
<style>
.bulk-transfer{display:grid;gap:12px;border:1px solid #dbe8de;background:#fff;border-radius:15px;padding:14px;margin:12px 0;color:#263d30;min-width:0}.bulk-transfer header,.footer{display:flex;justify-content:space-between;align-items:center;gap:12px}.bulk-transfer h3,.bulk-transfer h4{margin:0;font-size:15px}.bulk-transfer p{margin:4px 0;font-size:11px;line-height:1.5;color:#60776a}.setup{display:grid;grid-template-columns:1fr 1fr;gap:10px;min-width:0}.bulk-transfer label{display:grid;gap:5px;font-size:11px;font-weight:700;min-width:0}.bulk-transfer select,.bulk-transfer input{width:100%;box-sizing:border-box;min-width:0;max-width:100%;font:inherit;padding:9px 8px;border:1px solid #dbe5dc;border-radius:9px;background:#fcfdfb;color:#253d2e}.line{display:grid;grid-template-columns:minmax(0,1fr) minmax(90px,120px) auto;gap:8px;align-items:start;padding:10px;border-radius:11px;background:#f5f8f5;min-width:0}.lines{display:grid;gap:8px;max-height:390px;overflow:auto}.quantity-choice{display:grid;gap:8px;min-width:0}.quantity-choice .remaining-choice{display:flex;align-items:flex-start;gap:6px;line-height:1.35;font-size:11px;cursor:pointer}.remaining-choice input[type=checkbox]{width:18px;height:18px;flex:none;accent-color:#285e42;margin:0}.line small{font-weight:400;overflow-wrap:anywhere}.bulk-transfer button{min-height:38px;padding:8px 10px;border-radius:9px;font:inherit;font-size:12px;font-weight:700;cursor:pointer}.bulk-transfer button:disabled{opacity:.55;cursor:default}.primary{background:#285e42;color:#fff;border:0}.minor{background:#edf4ee;color:#285e42;border:1px solid #dbe5dc}.remove{margin-top:18px}.footer span{font-size:11px}.preview{background:#eff6ef;padding:12px;border-radius:11px}.preview>div{display:grid;gap:4px;padding:7px 0;border-bottom:1px solid #d9e8d9;font-size:11px;overflow-wrap:anywhere}.bulk-transfer .warning{background:#fff4dd;color:#875a13;padding:9px;border-radius:8px}.bulk-transfer .error{background:#ffebeb;color:#922f2f;padding:9px;border-radius:8px}.hint{font-size:10px}@media(max-width:480px){.setup{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.line{grid-template-columns:minmax(0,1fr) auto}.line>label:first-child{grid-column:1/-1}.remove{margin-top:18px}.bulk-transfer{padding:10px;gap:10px}.footer{align-items:flex-start}.footer button{max-width:65%}}
</style>
