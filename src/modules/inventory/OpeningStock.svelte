<script lang="ts">
 import {tick,untrack} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 type Warehouse='store'|'exhibition'|'online';
 type Product={id:string;name:string;sku:string;purchaseCost:number};
 type Batch={id:string;productId:string;warehouseId?:string;warehouseType?:string;remainingQty:number;unitCost:number;batchNo:string;expiryDate:string;status:string;productName:string};
 type Input={warehouse:Warehouse;productId:string;quantity:string;unitCost:string;batchNo:string;mfgMonth:string;expiryMonth:string};
 type Ack={saleId:string;digest:string;disposition:'delivered_before_opening';reason:string};
 type Shortage={saleId:string;invoiceNo:string;channel:string;eligible:boolean;reason?:string;digest?:string;items?:{productId:string;productName:string;sku:string;pendingQuantity:number;allocatedFromStock:number}[]};
 type Payload={acknowledgements:Ack[];requestId:string;warehouse:'all';action:'preview'|'post'|'supplementPreview'|'supplementPost';reviewDigest:string|null;existing:{id:string;productId:string;expectedQty:number;expectedCost:number;batchNo:string;expiryDate:string;countedQty:number;warehouseId:string;warehouseType:string}[];newBatches:{warehouse:Warehouse;productId:string;quantity:number;unitCost:number;batchNo:string;mfgDate:string;expiryDate:string}[];note:string};
 let {products,batches,reload}:{products:Product[];batches:Batch[];reload:()=>Promise<void>}=$props();
 const labels:Record<Warehouse,string>={store:'Store',exhibition:'Exhibition',online:'Online'};
 const displayQty=(n:number)=>n.toLocaleString('en-IN',{maximumFractionDigits:3});
 const money=(n:number)=>n.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
 const quantityOk=(s:string)=>!!s.trim()&&Number(s)>0&&Number.isSafeInteger(Math.round(Number(s)*1e8))&&Math.round(Number(s)*1e8)/1e8===Number(s);
 const costOk=(s:string)=>!!s.trim()&&Number.isFinite(Number(s))&&Number(s)>=0&&Math.abs(Number(s)*100-Math.round(Number(s)*100))<0.00001;
 const monthOk=(s:string)=>/^\d{4}-(0[1-9]|1[0-2])$/.test(s);
 let warehouse=$state<Warehouse>('store'),entries=$state<Input[]>([]),note=$state('Opening inventory from physical count');
 let error=$state(''),notice=$state(''),recoveryBlocked=$state(false),restored=$state(false),activeIndex=$state(-1),saving=$state(false),done=$state(false),reviewOpen=$state(false),reviewed=$state(false),legacyReviewed=$state(false),reviewedWarehouses=$state<Record<Warehouse,boolean>>({store:false,exhibition:false,online:false});
 let setupAvailable=$state(false),setupCompleted=$state(false),supplementMode=$state(false),supplementChecking=$state(false);
 let pending=$state<{uid:string;payload:Payload}|null>(null),previewed=$state<Payload|null>(null),serverTotals=$state<null|Record<Warehouse,{quantity:number;valuePaise:number}>>(null);
 let shortageRows=$state<Shortage[]>([]),shortageAck=$state<Record<string,Ack>>({}),shortageLoaded=$state(false),shortageLoading=$state(false),shortageError=$state('');
 const allShortagesReviewed=$derived(shortageLoaded&&shortageRows.every(s=>s.eligible&&shortageAck[s.saleId]?.digest===s.digest));
 const everyWarehouse=$derived(Object.values(reviewedWarehouses).every(Boolean));
 const allExisting=$derived(batches.filter(b=>b.remainingQty>=0));
 const historicalZero=$derived(allExisting.filter(b=>b.remainingQty===0).length);
 const monthEnd=(s:string)=>new Date(Date.UTC(Number(s.slice(0,4)),Number(s.slice(5,7)),0)).toISOString().slice(0,10);
 const draftKey=(uid:string)=>'wellwith:opening-stock-draft:'+uid;
 const key=(uid:string)=>'wellwith:opening-stock:'+uid;
 const confirmedKey=(uid:string)=>'wellwith:opening-stock-confirmed:'+uid;
 const visibleEntries=$derived(entries.map((row,index)=>({row,index})).filter(x=>x.row.warehouse===warehouse));
 const oldRows=$derived(batches.filter(b=>b.remainingQty>0));
 const existing=$derived(oldRows.filter(b=>b.warehouseId===warehouse&&b.warehouseType===warehouse));
 const unresolved=$derived(oldRows.filter(b=>!['store','exhibition','online'].includes(b.warehouseId??'')||b.warehouseId!==b.warehouseType));
 const totals=$derived.by(()=>Object.fromEntries((Object.keys(labels) as Warehouse[]).map(w=>{const rows=entries.filter(r=>r.warehouse===w);return [w,{rows:rows.length,quantity:rows.reduce((n,r)=>n+(quantityOk(r.quantity)?Number(r.quantity):0),0),value:rows.reduce((n,r)=>n+(quantityOk(r.quantity)&&costOk(r.unitCost)?Number(r.quantity)*Number(r.unitCost):0),0)}];})) as Record<Warehouse,{rows:number;quantity:number;value:number}>);
 const oldQty=$derived(existing.reduce((n,b)=>n+b.remainingQty,0));
 const reviewWarehouses=$derived((Object.keys(labels) as Warehouse[]).map(w=>{
  const old=oldRows.filter(b=>b.warehouseId===w&&b.warehouseType===w);
  const omitted=[...new Map(old.filter(b=>!entries.some(r=>r.warehouse===w&&r.productId===b.productId)).map(b=>[b.productId,b.productName||b.productId])).values()];
  return {warehouse:w,old,omitted,oldQty:old.reduce((n,b)=>n+b.remainingQty,0)};
 }));
 const incompleteCount=$derived(entries.filter(r=>!complete(r)).length);
 const duplicate=(row:Input)=>!!row.productId&&!!row.batchNo.trim()&&entries.filter(r=>r.warehouse===row.warehouse&&r.productId===row.productId&&r.batchNo.trim().toLowerCase()===row.batchNo.trim().toLowerCase()).length>1;
 const fieldsComplete=(r:Input)=>products.some(p=>p.id===r.productId)&&quantityOk(r.quantity)&&costOk(r.unitCost)&&!!r.batchNo.trim()&&monthOk(r.mfgMonth)&&monthOk(r.expiryMonth)&&r.mfgMonth<=r.expiryMonth;
 const complete=(r:Input)=>fieldsComplete(r)&&!duplicate(r);
 const emptyRow=(r:Input)=>![r.productId,r.quantity,r.unitCost,r.batchNo,r.mfgMonth,r.expiryMonth].some(v=>v.trim());
 const activeEntry=$derived(visibleEntries.find(x=>x.index===activeIndex));
 const completed=$derived(visibleEntries.filter(x=>complete(x.row)).length);
 const suggested=(id:string)=>products.find(p=>p.id===id)?.purchaseCost;
 const blocked=$derived(recoveryBlocked||!!pending||saving||done);
 function changed(){setupAvailable=false;setupCompleted=false;previewed=null;serverTotals=null;notice='';reviewed=false;legacyReviewed=false;reviewedWarehouses={store:false,exhibition:false,online:false};}
 let productSelect:HTMLSelectElement|undefined=$state();
 async function focusProduct(){await tick();productSelect?.focus({preventScroll:true});productSelect?.scrollIntoView({block:'nearest'});}
 function edit(index:number){if(blocked)return;activeIndex=index;void focusProduct();}
 function add(){if(blocked)return;const empty=visibleEntries.find(x=>emptyRow(x.row));if(empty){edit(empty.index);return;}activeIndex=entries.length;entries=[...entries,{warehouse,productId:'',quantity:'',unitCost:'',batchNo:'',mfgMonth:'',expiryMonth:''}];changed();void focusProduct();}
 function saveBatch(next=false){if(blocked||!activeEntry||!complete(activeEntry.row))return;activeIndex=-1;if(next)add();}
 function selectWarehouse(w:Warehouse){warehouse=w;activeIndex=entries.findIndex(r=>r.warehouse===w&&!complete(r));}
 function remove(index:number){if(blocked)return;const row=entries[index];if(row&&!emptyRow(row)&&!confirm('Remove this draft batch?'))return;entries=entries.filter((_,i)=>i!==index);activeIndex=activeIndex===index?-1:activeIndex>index?activeIndex-1:activeIndex;changed();}
 function useSuggested(row:Input){const n=suggested(row.productId);if(!row.unitCost.trim()&&typeof n==='number'&&Number.isFinite(n)&&n>=0){row.unitCost=String(Math.round(n*100)/100);changed();}}
 function restore(){
   const uid=auth?.currentUser?.uid;if(!uid)return;
   try{
    const saved=sessionStorage.getItem(draftKey(uid));
    if(saved){const d=JSON.parse(saved);if(d.uid!==uid||!Array.isArray(d.entries)||!d.entries.every((r:any)=>['store','exhibition','online'].includes(r.warehouse)&&['productId','quantity','unitCost','batchNo','mfgMonth','expiryMonth'].every(k=>typeof r[k]==='string')))throw Error('Invalid draft');entries=d.entries;if(typeof d.note==='string')note=d.note;if(d.supplement===true)supplementMode=true;}
    const confirmed=sessionStorage.getItem(confirmedKey(uid));if(confirmed){const r=JSON.parse(confirmed);if(r.uid===uid&&r.recorded===true&&typeof r.openingId==='string'){if(!supplementMode){done=true;notice=(r.supplement?'Additional opening stock recorded: ':'Opening stock recorded: ')+displayQty(r.after)+' units · ₹'+money(r.valuePaise/100);}}}
    const raw=sessionStorage.getItem(key(uid));if(raw){const p=JSON.parse(raw);if(p.uid!==uid||!['post','supplementPost'].includes(p.payload?.action)||typeof p.payload.requestId!=='string'||!Array.isArray(p.payload.existing)||!Array.isArray(p.payload.newBatches))throw Error('Invalid pending request');pending=p;done=false;supplementMode=p.payload.action==='supplementPost';note=p.payload.note;entries=p.payload.newBatches.map((x:any)=>({warehouse:x.warehouse,productId:x.productId,batchNo:x.batchNo,mfgMonth:x.mfgDate.slice(0,7),expiryMonth:x.expiryDate.slice(0,7),quantity:String(x.quantity),unitCost:String(x.unitCost)}));error='Previous opening result unconfirmed. Retry the exact saved request.';}
    untrack(()=>{if(!pending)activeIndex=entries.findIndex(r=>r.warehouse===warehouse&&!complete(r));});
    restored=true;
   }catch{recoveryBlocked=true;error='Could not read the saved draft. Existing browser data is retained; do not clear it.';}
 }
 $effect(()=>{if(auth?.currentUser?.uid)untrack(restore);});
 $effect(()=>{const uid=auth?.currentUser?.uid;if(!uid||!restored||blocked)return;try{sessionStorage.setItem(draftKey(uid),JSON.stringify({uid,entries:entries.map(r=>({...r})),note,...(supplementMode?{supplement:true}:{})}));if(!previewed)notice='Saved in this tab';}catch{recoveryBlocked=true;error='Unable to save draft safely. Keep this page open.';}});
 async function beginSupplement(){if(supplementChecking||pending||recoveryBlocked||saving||!functions||!auth?.currentUser)return;const uid=auth.currentUser.uid;supplementChecking=true;error='';try{const r=(await httpsCallable<{action:'supplementStatus'},{available:boolean;openingId:string}>(functions,'recordOpeningStock')({action:'supplementStatus'})).data;if(auth?.currentUser?.uid!==uid)return;if(!r?.available){error='No confirmed opening stock is available to supplement.';return;}if(entries.length&&!supplementMode&&!confirm('Keep existing draft entries as missing stock only? Do not include any already recorded items.'))return;done=false;supplementMode=true;note='Physical stock omitted from first opening count';reviewOpen=false;activeIndex=-1;changed();notice='Enter only physical batches that were not recorded before.';}catch(e){error=e instanceof Error?e.message:'Unable to check recorded opening stock.';}finally{supplementChecking=false;}}
 async function loadShortages(){if(!functions||!auth?.currentUser||shortageLoading)return;const uid=auth.currentUser.uid;shortageLoading=true;setupAvailable=false;setupCompleted=false;shortageLoaded=false;shortageError='';previewed=null;serverTotals=null;reviewed=false;
  try{const r=(await httpsCallable<{action:'listShortages'},{shortages:Shortage[]}>(functions,'recordOpeningStock')({action:'listShortages'})).data;if(auth?.currentUser?.uid!==uid)return;if(!Array.isArray(r?.shortages))throw Error('Shortage list not confirmed');shortageRows=r.shortages;shortageAck=Object.fromEntries(Object.entries(shortageAck).filter(([id,a])=>shortageRows.some(s=>s.saleId===id&&s.eligible&&s.digest===a.digest)));shortageLoaded=true;}
  catch(e){shortageError=e instanceof Error?e.message:'Unable to check historical shortages.';}finally{shortageLoading=false;}
 }
 function acknowledge(s:Shortage){if(!s.eligible||!s.digest||blocked)return;setupAvailable=false;setupCompleted=false;previewed=null;serverTotals=null;reviewed=false;if(shortageAck[s.saleId]){const next={...shortageAck};delete next[s.saleId];shortageAck=next;return;}shortageAck={...shortageAck,[s.saleId]:{saleId:s.saleId,digest:s.digest,disposition:'delivered_before_opening',reason:'Customer received goods before opening stock'}};}
 let reviewPanel:HTMLElement|undefined=$state();
 async function openReview(){if(blocked)return;reviewOpen=true;activeIndex=-1;await tick();reviewPanel?.scrollIntoView({block:'start'});if(!supplementMode)await loadShortages();}
 function closeReview(){if(blocked)return;reviewOpen=false;setupAvailable=false;setupCompleted=false;reviewed=false;legacyReviewed=false;reviewedWarehouses={store:false,exhibition:false,online:false};previewed=null;serverTotals=null;}
 async function reviewAndCheck(){
  if(blocked||!reviewOpen||incompleteCount||(!supplementMode&&!allShortagesReviewed))return;
  reviewedWarehouses={store:true,exhibition:true,online:true};legacyReviewed=true;await previewStock();
 }
 async function confirmOpening(){
  if(blocked||!reviewOpen||!previewed||!serverTotals||!everyWarehouse||!legacyReviewed)return;
  reviewed=true;await submit();
 }
 function buildPayload():Payload|null{
   if(!everyWarehouse||!legacyReviewed){error='Review all three warehouses and the old legacy source records first.';return null;}
   if(entries.some(r=>!complete(r))){error='Enter the product, positive quantity (up to eight decimals in stock units), actual unit cost, batch number and manufacturing/expiry months on every row. Remove unused rows.';return null;}
   if(!supplementMode&&!allShortagesReviewed){error='Review every pending invoice individually before checking stock.';return null;}
   if(supplementMode&&!entries.length){error='Enter at least one missing batch.';return null;}
   const payload:Payload={acknowledgements:supplementMode?[]:Object.values(shortageAck),requestId:crypto.randomUUID(),warehouse:'all',action:supplementMode?'supplementPreview':'preview',reviewDigest:null,existing:(supplementMode?[]:allExisting).map(b=>({id:b.id,productId:b.productId,expectedQty:b.remainingQty,expectedCost:b.unitCost,batchNo:b.batchNo,expiryDate:b.expiryDate,countedQty:0,warehouseId:b.warehouseId??'',warehouseType:b.warehouseType??''})),newBatches:entries.map(r=>({warehouse:r.warehouse,productId:r.productId,batchNo:r.batchNo.trim(),mfgDate:r.mfgMonth+'-01',expiryDate:monthEnd(r.expiryMonth),quantity:Number(r.quantity),unitCost:Number(r.unitCost)})),note:note.trim()};return payload;
 }
 async function previewStock(){
  if(saving||recoveryBlocked||!auth?.currentUser||!functions||pending)return;
  const uid=auth.currentUser.uid;error='';notice='';setupAvailable=false;setupCompleted=false;previewed=null;serverTotals=null;reviewed=false;
  const payload=buildPayload();if(!payload)return;
  saving=true;
  try{const r=(await httpsCallable<Payload,{recorded:boolean;ready:boolean;setupAvailable?:boolean;reason?:string;reviewDigest?:string;policy?:{b2bWarehouse:string;quantityOfferWarehouse:string};after:number;valuePaise:number;closedHistoricalBatches:number;historicalShortagesReviewed:number;warehouseTotals:Record<Warehouse,{quantity:number;valuePaise:number}>}>(functions,'recordOpeningStock')(payload)).data;
   if(auth?.currentUser?.uid!==uid)return;
   if(r?.recorded!==false)throw Error('Opening preview not confirmed.');
   if(!r.ready||!r.reviewDigest||(!supplementMode&&!r.policy)){setupAvailable=r.setupAvailable===true;error=r.reason||'Opening release review pending.';return;}
   const policyLabel=(v:string)=>v==='disabled'?'Disabled':labels[v as Warehouse]??v;
   serverTotals=r.warehouseTotals;previewed={...payload,action:supplementMode?'supplementPost':'post',reviewDigest:r.reviewDigest};notice=supplementMode?'Checked missing batches: '+displayQty(r.after)+' additional units, ₹'+money(r.valuePaise/100)+'. Existing balances unchanged.':'Server preview checked '+r.closedHistoricalBatches+' old batches; '+displayQty(r.after)+' new units, ₹'+money(r.valuePaise/100)+'. B2B: '+policyLabel(r.policy!.b2bWarehouse)+'; ₹652 offer: '+policyLabel(r.policy!.quantityOfferWarehouse)+'. No stock posted yet.';
  }catch(e){error=e instanceof Error?e.message:'Opening preview needs review.';}finally{saving=false;}
 }
 async function completeSetup(){
  if(blocked||!setupAvailable||!reviewOpen||!functions||!auth?.currentUser)return;
  const uid=auth.currentUser.uid;saving=true;error='';
  try{const r=(await httpsCallable<{action:'prepareApprovedReview'},{prepared:boolean}>(functions,'recordOpeningStock')({action:'prepareApprovedReview'})).data;
   if(auth?.currentUser?.uid!==uid)return;
   if(r?.prepared!==true)throw Error('Opening setup not confirmed.');
   setupAvailable=false;setupCompleted=true;previewed=null;serverTotals=null;
  }catch(e){error=e instanceof Error?e.message:'Setup not confirmed. Retry safely.';}finally{saving=false;}
 }
 async function submit(){
  if(saving||recoveryBlocked||!auth?.currentUser||!functions)return;
  const uid=auth.currentUser.uid;error='';notice='';
  if(!pending){
   if(!reviewed||!everyWarehouse||!legacyReviewed||!previewed){error='Complete the server preview and confirm all warehouse counts.';return;}
   const payload=$state.snapshot(previewed);
   try{const p={uid,payload};sessionStorage.setItem(key(uid),JSON.stringify(p));pending=p;}catch{recoveryBlocked=true;error='Could not save recovery request. No stock was sent.';return;}
  }
  const p=pending;if(!p||p.uid!==uid)return;saving=true;
  try{const r=(await httpsCallable<Payload,{recorded:boolean;warehouse:'all';after:number;valuePaise:number;openingId:string;supplement?:boolean}>(functions,'recordOpeningStock')(p.payload)).data;
   if(!r?.recorded||r.warehouse!==p.payload.warehouse||typeof r.openingId!=='string')throw Error('Opening result not confirmed');
   if(auth?.currentUser?.uid!==uid)return;
   sessionStorage.setItem(confirmedKey(uid),JSON.stringify({...r,uid}));sessionStorage.removeItem(key(uid));pending=null;sessionStorage.removeItem(draftKey(uid));done=true;supplementMode=false;entries=[];activeIndex=-1;previewed=null;reviewed=false;reviewOpen=false;notice=(r.supplement?'Additional opening stock recorded: ':'Opening stock recorded: ')+r.after+' units, ₹'+(r.valuePaise/100).toFixed(2)+'.';await reload();
  }catch(e){const code=(e as {code?:string})?.code??'';
   if(['functions/failed-precondition','functions/invalid-argument','functions/permission-denied'].includes(code)){try{sessionStorage.removeItem(key(uid));pending=null;reviewed=false;previewed=null;error=e instanceof Error?e.message:'Opening stock not recorded.';}catch{recoveryBlocked=true;error='Recovery storage unavailable.';}}
   else error='Opening stock result is not confirmed. Retry the same saved request; do not start another.';
  }finally{saving=false;}
 }
</script>
<section class="opening-panel">
 <header class="opening-head"><div><p class="eyebrow">INVENTORY</p><h2>Opening stock</h2></div><span class="draft-badge">{done?'Recorded':supplementMode?'Missing stock':'Opening count'}</span></header>
 {#if done}<p class="opening-help">Opening stock has been recorded. If you confirmed before entering everything, add only the missing physical batches without resetting stock.</p><button class="done-button" disabled={supplementChecking||recoveryBlocked} onclick={beginSupplement}>{supplementChecking?'Checking…':'Add remaining opening stock'}</button>{:else if supplementMode}<p class="review-warning"><strong>Only missing stock.</strong> Existing stock stays exactly as it is. Enter only physical batches not yet recorded, excluding purchases and previously entered units.</p>{:else}<p class="opening-help">Enter ALL physical batches in all three warehouses before confirming. Confirm replaces all previous stock; Save &amp; add next only saves a draft.</p><button disabled={supplementChecking||!!pending} onclick={beginSupplement}>Already confirmed? Add remaining opening stock</button>{/if}
 <div class="warehouse-choice" aria-label="Warehouse">
 {#each Object.entries(labels) as [w,label]}<button class:chosen={warehouse===w} aria-pressed={warehouse===w} aria-label={label} disabled={blocked} onclick={()=>selectWarehouse(w as Warehouse)}><strong>{label}</strong><small>{totals[w as Warehouse].rows} batches</small><span>{displayQty(totals[w as Warehouse].quantity)} units</span></button>{/each}
 </div>
 <div class="summary">
 <div><span>System</span><strong>{displayQty(oldQty)}</strong><small>units</small></div>
 <div><span>Counted</span><strong>{displayQty(totals[warehouse].quantity)}</strong><small>units</small></div>
 <div><span>Value</span><strong>₹{money(totals[warehouse].value)}</strong></div>
 </div>
 <div class="entry-head"><div><h3>{labels[warehouse]} batches</h3><small>{completed} of {visibleEntries.length} ready · draft only</small></div><button class="add-button" disabled={blocked} onclick={add}>+ Add batch</button></div>
 {#if activeEntry&&!blocked}
  {@const {row,index}=activeEntry}
  <article class="entry">
   <div class="entry-title"><strong>Batch {visibleEntries.findIndex(x=>x.index===index)+1}</strong><button class="remove" disabled={blocked} onclick={()=>remove(index)}>Remove</button></div>
   <label class="wide">Product<select aria-label="Product" bind:this={productSelect} bind:value={row.productId} disabled={blocked} onchange={changed}><option value="">Select product</option>{#each products as p (p.id)}<option value={p.id}>{p.name} · {p.sku}</option>{/each}</select></label>
   <label>Actual quantity<input aria-label={'Actual quantity '+(visibleEntries.findIndex(x=>x.index===index)+1)} type="text" inputmode="decimal" bind:value={row.quantity} disabled={blocked} oninput={changed}/></label>
   <label>Purchase cost per unit (₹)<input type="text" inputmode="decimal" bind:value={row.unitCost} disabled={blocked} oninput={changed}/>{#if !row.unitCost.trim()&&typeof suggested(row.productId)==='number'}<button class="suggest-cost" disabled={blocked} onclick={()=>useSuggested(row)}>Use master ₹{money(suggested(row.productId)??0)}</button>{/if}</label>
   <label class="wide">Batch number<input aria-label="Actual batch number" bind:value={row.batchNo} disabled={blocked} oninput={changed}/></label>
   <label class="month-field">Manufacturing month &amp; year<input type="month" bind:value={row.mfgMonth} disabled={blocked} onchange={changed}/></label>
   <label class="month-field">Expiry month &amp; year<input type="month" bind:value={row.expiryMonth} disabled={blocked} onchange={changed}/></label>
   {#if duplicate(row)}<p class="error wide" role="alert">This product and batch already occur in {labels[warehouse]}. Edit the original row or remove the duplicate.</p>{/if}
   <div class="editor-actions wide"><button disabled={blocked||!complete(row)} onclick={()=>saveBatch()}>Save batch</button><button class="done-button" disabled={blocked||!complete(row)} onclick={()=>saveBatch(true)}>Save &amp; add next</button></div>
  </article>
 {/if}
 {#if !visibleEntries.length}<div class="empty-batches"><span>No batches entered</span><small>Add a product and its physically counted batch.</small></div>{/if}
 {#if visibleEntries.some(x=>x.index!==activeIndex)||blocked}
 <div class="batch-list" aria-label="Draft batches">
 {#each visibleEntries as {row,index},i}
 {#if index!==activeIndex||blocked}
 <article class="batch-card">
  <div class="batch-summary"><strong>{products.find(p=>p.id===row.productId)?.name||row.productId||'Batch '+(i+1)}</strong>
  <small>{row.batchNo?'Batch '+row.batchNo:'No batch number'}{row.expiryMonth?' · Exp '+row.expiryMonth:''}</small>
  <span>{quantityOk(row.quantity)?displayQty(Number(row.quantity))+' units':'Quantity missing'}{costOk(row.unitCost)?' × ₹'+money(Number(row.unitCost)):''}</span>
  {#if complete(row)}<strong class="batch-value">₹{money(Number(row.quantity)*Number(row.unitCost))}</strong>{:else}<small class="incomplete">{duplicate(row)?'Duplicate batch':'Incomplete draft'}</small>{/if}
  </div><div class="batch-actions"><button disabled={blocked} onclick={()=>edit(index)}>Edit batch</button><button class="remove" disabled={blocked} onclick={()=>remove(index)}>Delete</button></div>
 </article>
 {/if}
 {/each}
 </div>
 {/if}
 {#if !done&&!pending}
  {#if !reviewOpen}
  <button class="done-button" disabled={blocked} onclick={openReview}>Review &amp; check stock</button>
  {:else}
  <section class="review-panel" bind:this={reviewPanel} aria-label="Opening stock review">
   <div class="review-heading"><div><h3>Review opening stock</h3><p class="opening-help">{supplementMode?'Check only the additional missing batches.':'Check all three warehouses together.'}</p></div><button disabled={blocked} onclick={closeReview}>Back to entry</button></div>
   <div class="review-totals">
    {#each reviewWarehouses as item}
     <div class="review-total"><strong>{labels[item.warehouse]}</strong><span>{displayQty(totals[item.warehouse].quantity)} units</span><small>₹{money(totals[item.warehouse].value)}</small><small>{totals[item.warehouse].rows} draft batches · {displayQty(item.oldQty)} old units</small>{#if item.omitted.length}<small class="incomplete">{item.omitted.length} omitted products</small>{/if}</div>
    {/each}
   </div>
   {#if supplementMode}<div class="review-warning"><strong>Only newly entered missing batches will be added.</strong><p>Check your current physical quantities. Do not include any previously recorded batches or purchases.</p></div>{:else}<div class="review-warning"><strong>All three warehouse balances will be replaced.</strong><p>Confirm that every physical batch is entered and any omitted product or empty warehouse is actually zero. {oldRows.length} positive-balance old batches and {historicalZero} historical zero-balance batches will be closed and audited. {unresolved.length} legacy/unassigned batches will close without guessing a warehouse.</p></div>
   <details class="old-review"><summary>Existing stock review <span>{allExisting.length} batches</span></summary>
    {#each reviewWarehouses as item}
     <h4>{labels[item.warehouse]}</h4>
     {#each item.old as b (b.id)}<p>{b.productName} · {b.batchNo||'No batch'} · {displayQty(b.remainingQty)} units · ₹{money(b.unitCost)}</p>{/each}
     {#if !item.old.length}<p>No positive-balance old batches</p>{/if}
     {#if item.omitted.length}<p class="incomplete">Omitted, will become zero: {item.omitted.join(', ')}</p>{/if}
    {/each}
    {#if unresolved.length}<details><summary>{unresolved.length} legacy/unassigned batches</summary>{#each unresolved as b (b.id)}<p>{b.productName} · {b.batchNo} · {displayQty(b.remainingQty)} units · {b.warehouseId||'unassigned'} / {b.warehouseType||'unassigned'}</p>{/each}</details>{/if}
    <p>{historicalZero} historical zero-balance batches will be marked closed without changing their quantities or cost.</p>
    <label>Opening reason<input bind:value={note} disabled={blocked} oninput={changed}/></label>
   </details>
   <section class="shortage-review"><h3>Historical pending deliveries</h3>
    {#if shortageLoading}<p>Checking previous invoices…</p>{:else if shortageError}<p class="error" role="alert">{shortageError}</p><button disabled={blocked} onclick={loadShortages}>Retry shortage review</button>{:else if shortageLoaded&&!shortageRows.length}<p>No pending invoices.</p>{:else if shortageLoaded}<p>Choose only invoices whose customer already received all listed pending goods before this opening count. Nothing is deducted again. Leave genuinely outstanding deliveries unchecked.</p>
    {#each shortageRows as s (s.saleId)}<article class="shortage-card"><strong>{s.invoiceNo}</strong>{#if s.eligible}{#each s.items??[] as i}<p>{i.productName} · {displayQty(i.pendingQuantity)} pending units</p>{/each}<button class:chosen={!!shortageAck[s.saleId]} aria-pressed={!!shortageAck[s.saleId]} disabled={blocked} onclick={()=>acknowledge(s)}>{shortageAck[s.saleId]?'Already supplied ✓ (undo)':'Already supplied'}</button>{#if shortageAck[s.saleId]}<small>Customer received goods before opening stock. No extra stock deduction.</small>{/if}{:else}<p class="error">{s.reason||'Separate review required.'}</p>{/if}</article>{/each}
    <button disabled={blocked} onclick={loadShortages}>Refresh pending invoices</button>{/if}
   </section>{/if}
   {#if incompleteCount}<p class="error" role="alert">{incompleteCount} unfinished or duplicate {incompleteCount===1?'batch':'batches'}. Complete or remove before checking stock.</p>{/if}
   {#if setupAvailable}
    <button class="done-button review-action" disabled={blocked} onclick={completeSetup}>{saving?'Completing setup…':'Complete setup'}</button>
    <small>No inventory or invoice changes. After setup, check your counts again.</small>
   {:else if setupCompleted}<p role="status">Setup complete. Check stock again to confirm your saved counts.</p>{/if}
   {#if !previewed}
    <button class="done-button review-action" disabled={blocked||incompleteCount>0||(supplementMode?!entries.length:!allShortagesReviewed)} onclick={reviewAndCheck}>{saving?'Checking…':supplementMode?'Check missing batches':'I reviewed all three counts and old stock — check'}</button>
    <small>Checks the server only. It does not change stock.</small>
   {:else if serverTotals}
    <div class="summary" aria-label="Server verified warehouse totals">{#each Object.entries(labels) as [w,label]}<div><span>{label} verified</span><strong>{displayQty(serverTotals[w as Warehouse].quantity)} units</strong><small>₹{money(serverTotals[w as Warehouse].valuePaise/100)}</small></div>{/each}</div>
    <p class="review-warning"><strong>{supplementMode?'Ready to add these missing batches only.':'Ready to replace all old balances with this exact checked count.'}</strong> {supplementMode?'Existing balances will not be reset.':'This action posts the counts together and cannot be undone from this screen.'}</p>
   {/if}
   <button class="add-button review-action" disabled={blocked||!previewed||!serverTotals||!everyWarehouse||!legacyReviewed} onclick={confirmOpening}>{supplementMode?'Confirm additional opening stock':'Confirm opening stock'}</button>
  </section>
  {/if}
 {:else if pending}
  <button class="add-button" disabled={saving||recoveryBlocked||done} onclick={submit}>{saving?'Checking…':'Retry saved opening stock'}</button>
 {/if}
 <div class="draft-footer"><div><strong role="status">{notice||'Draft saved in this tab'}</strong><small>Keep this tab open. Refresh is safe, but closing the tab or clearing browser data can remove your draft.</small></div></div>
 {#if error}<p class="error" role="alert">{error}</p>{/if}
</section>
<style>
 .opening-panel{--green:#17603d;--line:#dce6df;display:grid;gap:12px;border:1px solid var(--line);padding:14px;border-radius:16px;min-width:0}
 .opening-panel h2,.opening-panel h3,.opening-panel p{margin:0}
 .opening-head,.entry-head,.entry-title,.batch-card,.draft-footer{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0}
 .opening-head h2{font-size:22px;line-height:1.15}
 .eyebrow{font-size:10px;font-weight:700;letter-spacing:.07em;color:#64756a}
 .opening-help,small{font-size:12px;color:#64756a;line-height:1.4}
 .draft-badge{background:#f0ebe0;color:#6c541e;border-radius:999px;padding:5px 9px;font-size:11px;white-space:nowrap;font-weight:650}
 .warehouse-choice,.summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
 button{font:inherit;min-height:44px;border:1px solid #b5c9bb;background:transparent;color:inherit;border-radius:9px;padding:8px;cursor:pointer}
 button:disabled{cursor:default;opacity:.5}
 .warehouse-choice button{display:grid;text-align:left;gap:2px;min-width:0;min-height:65px;padding:7px}
 .warehouse-choice button strong,.warehouse-choice button span{overflow-wrap:anywhere}
 .warehouse-choice button strong{font-size:13px}
 .warehouse-choice button span{font-size:12px;font-weight:650}
 .warehouse-choice button small{font-size:10px}
 .chosen{background:#e5f4e9;color:#185839;border-color:#2d8653}
 .summary>div{background:#f0f6f1;color:#19462d;border-radius:9px;padding:8px;min-width:0}
 .summary span,.summary small{display:block;font-size:11px}
 .summary strong{display:block;font-size:16px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
 .entry-head h3{font-size:16px}
 .entry-head small{display:block}
 .add-button,.done-button{background:var(--green);color:white;border-color:var(--green);font-weight:650;white-space:nowrap}
 .batch-list{display:grid;gap:6px;min-width:0}
 .editor-actions{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.4fr);gap:6px}
 .editor-actions button{white-space:normal;min-width:0;font-size:13px}
 .incomplete{color:#805418;font-weight:650}
 .empty-batches{padding:18px;text-align:center;border:1px dashed #bacbc0;border-radius:10px;display:grid;gap:4px}
 .entry{border:1px solid var(--line);border-radius:12px;padding:10px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;min-width:0}
 .wide,.entry-title{grid-column:1/-1}
 label{display:grid;gap:4px;font-size:12px;font-weight:600;min-width:0}
 label input,select{width:100%;min-width:0;box-sizing:border-box;border:1px solid #b5c9bb;border-radius:9px;min-height:44px;padding:8px;background:transparent;color:inherit;font:inherit;font-size:16px;max-width:100%}
 .month-field input{appearance:none;-webkit-appearance:none;display:block;text-align:left}
 .month-field input::-webkit-date-and-time-value{text-align:left;min-width:0;max-width:100%}
 .review-panel{display:grid;gap:10px;border:1px solid var(--line);border-radius:12px;padding:10px;min-width:0;scroll-margin-top:12px}
 .review-heading{display:flex;align-items:center;justify-content:space-between;gap:8px}.review-heading h3{font-size:16px}.review-heading button{font-size:12px;flex-shrink:0}
 .review-totals{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}.review-total{background:#f0f6f1;border-radius:8px;padding:8px;display:grid;gap:3px;min-width:0;overflow-wrap:anywhere}.review-total strong{font-size:13px}.review-total span{font-size:15px;font-weight:700;color:var(--green)}.review-total small{font-size:11px}.review-warning{background:#fff6e4;border:1px solid #e5cfa2;border-radius:9px;padding:10px;font-size:12px;line-height:1.45;color:#634818;overflow-wrap:anywhere}.review-warning strong{display:block;margin-bottom:3px}.review-action{white-space:normal;min-width:0}.review-panel h4{font-size:13px;margin:8px 0 4px}
 @media(max-width:360px){.review-totals{grid-template-columns:minmax(0,1fr)}.review-total{grid-template-columns:1fr 1fr;gap:4px}.review-total small{overflow-wrap:anywhere}}
 .suggest-cost{font-size:11px;min-height:36px;padding:5px}
 .batch-card{border:1px solid var(--line);border-radius:12px;padding:10px}
 .batch-summary{display:grid;gap:3px;min-width:0}
 .batch-summary strong,.batch-summary span{overflow-wrap:anywhere}
 .batch-summary span{font-size:12px}
 .batch-value{color:var(--green)}
 .batch-actions{display:grid;gap:5px;flex-shrink:0}
 .batch-actions button,.remove{font-size:12px;min-height:44px}
 .remove,.error{color:#a52c25}
 .shortage-review{display:grid;gap:8px;border:1px solid var(--line);border-radius:12px;padding:10px}.shortage-card{display:grid;gap:5px;border:1px solid var(--line);border-radius:9px;padding:8px}.shortage-card p,.shortage-review>p{font-size:13px}.shortage-card button{justify-self:start}
 .old-review{border:1px solid var(--line);border-radius:10px;padding:9px;min-width:0}
 .old-review summary{cursor:pointer;font-size:13px;font-weight:650;overflow-wrap:anywhere}
 .old-review summary span{font-size:11px;color:#64756a;font-weight:400}
 .old-review p{margin:6px 0;font-size:12px;overflow-wrap:anywhere}
 .draft-footer{align-items:flex-start;border-top:1px solid var(--line);padding-top:10px}
 .draft-footer>div{min-width:0;display:grid;gap:3px}
 .draft-footer strong{font-size:13px;color:var(--green)}
 .posting-disabled{font-size:11px;white-space:normal}
 @media(max-width:640px){.month-field{grid-column:1/-1}.month-field input{width:100%;max-width:100%;min-width:0}.batch-actions{display:flex;align-items:center;gap:4px}.batch-actions button{padding:5px;min-width:44px}.batch-card{padding:8px}}
 @media(max-width:360px){.opening-panel{padding:9px;gap:9px}.entry{grid-template-columns:minmax(0,1fr)}.summary>div{padding:6px}.summary strong{font-size:15px}.draft-footer{display:grid}.warehouse-choice button{padding:5px}.warehouse-choice button strong{font-size:12px}}
</style>
