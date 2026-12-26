<script lang="ts">
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 type Warehouse='store'|'exhibition'|'online';
 type Product={id:string;name:string;sku:string;purchaseCost:number};
 type Batch={id:string;productId:string;warehouseId?:string;warehouseType?:string;remainingQty:number;unitCost:number;batchNo:string;expiryDate:string;status:string;productName:string};
 type Input={productId:string;quantity:string;unitCost:string;batchNo:string;mfgMonth:string;expiryMonth:string};
 type Payload={requestId:string;warehouse:Warehouse;existing:{id:string;productId:string;expectedQty:number;expectedCost:number;batchNo:string;expiryDate:string;countedQty:number}[];newBatches:{productId:string;quantity:number;unitCost:number;batchNo:string;mfgDate:string;expiryDate:string}[];note:string};
 let {products,batches,reload}:{products:Product[];batches:Batch[];reload:()=>Promise<void>}=$props();
 const labels:Record<Warehouse,string>={store:'Store',exhibition:'Exhibition',online:'Online'};
 let warehouse=$state<Warehouse>('store'),note=$state('Opening inventory from physical count'),entries=$state<Input[]>([]),error=$state(''),notice=$state(''),saving=$state(false),recoveryBlocked=$state(false),reviewed=$state(false);
 let pending=$state<{uid:string;payload:Payload}|null>(null);
 let done=$state<Record<string,boolean>>({});
 const key=(uid:string)=>'wellwith:opening-stock:'+uid;
 const existing=$derived(batches.filter(b=>b.warehouseId===warehouse&&b.warehouseType===warehouse&&b.remainingQty>0));
 const unresolved=$derived(batches.filter(b=>b.remainingQty>0&&(!['store','exhibition','online'].includes(b.warehouseId??'')||b.warehouseId!==b.warehouseType)));
 const oldQty=$derived(existing.reduce((sum,b)=>sum+b.remainingQty,0));
 const enteredQty=$derived(entries.reduce((sum,r)=>sum+(Number(r.quantity)||0),0));
 const enteredValue=$derived(entries.reduce((sum,r)=>sum+(Number(r.quantity)||0)*(Number(r.unitCost)||0),0));
 const absent=$derived([...new Set(existing.filter(b=>!entries.some(r=>r.productId===b.productId)).map(b=>b.productId))]);
 const monthOk=(s:string)=>/^\d{4}-(0[1-9]|1[0-2])$/.test(s);
 const monthEnd=(s:string)=>new Date(Date.UTC(Number(s.slice(0,4)),Number(s.slice(5,7)),0)).toISOString().slice(0,10);
 function add(){entries=[...entries,{productId:'',quantity:'',unitCost:'',batchNo:'',mfgMonth:'',expiryMonth:''}];reviewed=false;}
 function reset(){reviewed=false;error='';notice='';entries=[];}
 function restore(){
   const uid=auth?.currentUser?.uid;if(!uid)return;
   try{const raw=sessionStorage.getItem(key(uid));if(!raw)return;const p=JSON.parse(raw);if(p.uid!==uid||!p.payload||typeof p.payload.requestId!=='string'||!Array.isArray(p.payload.existing)||!Array.isArray(p.payload.newBatches))throw Error('Invalid saved request');pending=p;warehouse=p.payload.warehouse;note=p.payload.note;entries=p.payload.newBatches.map((x:any)=>({productId:x.productId,batchNo:x.batchNo,mfgMonth:x.mfgDate.slice(0,7),expiryMonth:x.expiryDate.slice(0,7),quantity:String(x.quantity),unitCost:String(x.unitCost)}));error='Previous opening stock outcome is unconfirmed. Retry the exact saved request.';}
   catch{recoveryBlocked=true;error='Opening stock recovery is unavailable. Review stock ledger before continuing.';}
 }
 $effect(()=>{restore();});
 async function submit(){
  if(saving||recoveryBlocked||!auth?.currentUser||!functions)return;
  const uid=auth.currentUser.uid;error='';notice='';
  if(!pending){
   if(!reviewed||unresolved.length){error='Review the warehouse and resolve unassigned stock first.';return;}
   if(entries.some(r=>!products.some(p=>p.id===r.productId)||!r.quantity.trim()||!Number.isSafeInteger(Number(r.quantity))||Number(r.quantity)<=0||Number(r.quantity)>1e9||!r.batchNo.trim()||!r.unitCost.trim()||!Number.isFinite(Number(r.unitCost))||Number(r.unitCost)<0||!monthOk(r.mfgMonth)||!monthOk(r.expiryMonth))){error='Enter the product, positive whole quantity, actual unit cost, batch number and manufacturing/expiry months on every row. Remove unused rows.';return;}
   const payload:Payload={requestId:crypto.randomUUID(),warehouse,existing:existing.map(b=>({id:b.id,productId:b.productId,expectedQty:b.remainingQty,expectedCost:b.unitCost,batchNo:b.batchNo,expiryDate:b.expiryDate,countedQty:0})),newBatches:entries.map(r=>({productId:r.productId,batchNo:r.batchNo.trim(),mfgDate:r.mfgMonth+'-01',expiryDate:monthEnd(r.expiryMonth),quantity:Number(r.quantity),unitCost:Number(r.unitCost)})),note:note.trim()};
   try{const p={uid,payload};sessionStorage.setItem(key(uid),JSON.stringify(p));pending=p;}catch{recoveryBlocked=true;error='Could not save recovery request. No stock was sent.';return;}
  }
  const p=pending;if(!p||p.uid!==uid)return;saving=true;
  try{const r=(await httpsCallable<Payload,{recorded:boolean;warehouse:Warehouse;after:number;valuePaise:number}>(functions,'recordOpeningStock')(p.payload)).data;
   if(!r?.recorded||r.warehouse!==p.payload.warehouse)throw Error('Opening result not confirmed');
   if(auth?.currentUser?.uid!==uid)return;
   sessionStorage.removeItem(key(uid));pending=null;done={...done,[r.warehouse]:true};reviewed=false;notice='Opening stock recorded: '+r.after+' units, ₹'+(r.valuePaise/100).toFixed(2)+'.';await reload();
  }catch(e){const code=(e as {code?:string})?.code??'';
   if(['functions/failed-precondition','functions/invalid-argument','functions/permission-denied'].includes(code)){try{sessionStorage.removeItem(key(uid));pending=null;reviewed=false;error=e instanceof Error?e.message:'Opening stock not recorded.';}catch{recoveryBlocked=true;error='Recovery storage unavailable.';}}
   else error='Opening stock result is not confirmed. Retry the same saved request; do not start another.';
  }finally{saving=false;}
 }
</script>
<section class="opening-panel">
 <h2>Opening stock</h2><p>Choose one warehouse and add every batch physically present. Final confirmation replaces that warehouse balance, not adds to it. Earlier records remain intact. No purchase bill is created.</p>
 <div class="warehouse-choice">{#each Object.entries(labels) as [w,label]}<button class:chosen={warehouse===w} disabled={!!pending||saving||recoveryBlocked} onclick={()=>{if(entries.length&&!confirm('Discard unsaved count rows for this warehouse?'))return;warehouse=w as Warehouse;reset();}}>{label}{done[w]?' ✓':''}</button>{/each}</div>
 <div class="summary"><span>System balance <strong>{oldQty}</strong></span><span>Physical count <strong>{enteredQty}</strong></span><span>Opening value <strong>₹{enteredValue.toFixed(2)}</strong></span></div>
 {#if unresolved.length}<p class="error" role="alert">Unassigned or ambiguous existing stock must be resolved first ({unresolved.length} batches).</p>{/if}
 {#each entries as row,i}<div class="entry">
 <label>Product<select bind:value={row.productId} disabled={saving||!!pending} onchange={()=>{row.unitCost='';reviewed=false;}}><option value="">Select product</option>{#each products as p (p.id)}<option value={p.id}>{p.name} · {p.sku}</option>{/each}</select></label>
 <label>Actual quantity<input aria-label={'Actual quantity '+(i+1)} type="text" inputmode="numeric" bind:value={row.quantity} disabled={saving||!!pending} oninput={()=>reviewed=false}/></label>
 <label>Purchase cost per unit (₹)<input type="text" inputmode="decimal" bind:value={row.unitCost} disabled={saving||!!pending} oninput={()=>reviewed=false}/></label>
 <label>Actual batch number<input bind:value={row.batchNo} disabled={saving||!!pending} oninput={()=>reviewed=false}/></label>
 <label>Manufacturing month & year<input type="month" bind:value={row.mfgMonth} disabled={saving||!!pending} onchange={()=>reviewed=false}/></label>
 <label>Expiry month & year<input type="month" bind:value={row.expiryMonth} disabled={saving||!!pending} onchange={()=>reviewed=false}/></label>
 <button disabled={saving||!!pending} onclick={()=>{entries=entries.filter((_,n)=>n!==i);reviewed=false;}}>Remove batch</button>
 </div>{/each}
 <button disabled={saving||!!pending} onclick={add}>+ Add product / batch</button>
 <p>Manufacturing month is stored as its first day; expiry month as its last day.</p>
 {#if existing.length}<details><summary>Existing batches to close ({existing.length})</summary>{#each existing as b (b.id)}<p>{b.productName} · {b.batchNo} · {b.remainingQty} units · ₹{b.unitCost} each</p>{/each}</details>{/if}
 {#if absent.length}<details><summary>{absent.length} existing products omitted: will become zero</summary>{#each absent as id}<p>{existing.find(b=>b.productId===id)?.productName??id}</p>{/each}</details>{/if}
 {#if !entries.length}<p class="error">No physical rows entered. Confirm only if this warehouse is completely empty.</p>{/if}
 <label>Reason<input bind:value={note} disabled={saving||!!pending} oninput={()=>reviewed=false}/></label>
 <label class="confirm"><input type="checkbox" bind:checked={reviewed} disabled={saving||!!pending}/> I checked all physical stock and costs. Replace the entire {labels[warehouse]} balance, including zero for omitted products.</label>
 <button class="post" disabled={saving||recoveryBlocked||(!pending&&(!reviewed||unresolved.length>0||done[warehouse]))} onclick={submit}>{saving?'Recording…':pending?'Retry saved opening request':'Confirm opening stock'}</button>
 {#if error}<p class="error" role="alert">{error}</p>{/if}
 {#if notice}<p role="status">{notice}</p>{/if}
 </section>
<style>
 .opening-panel{border:1px solid var(--border-color,#dce5df);padding:16px;border-radius:14px;display:grid;gap:12px;min-width:0}
 .opening-panel h2,.opening-panel p{margin:0}
 .warehouse-choice,.summary{display:flex;gap:8px;flex-wrap:wrap}
 .warehouse-choice button,.entry button,.opening-panel>button{border:1px solid #b4c8bc;background:transparent;padding:9px;border-radius:8px;text-align:left;color:inherit}
 .chosen{background:#d6f1df!important;color:#17492a!important}
 .summary span{flex:1;min-width:95px;background:#edf5ef;color:#19462d;padding:8px;border-radius:8px}
 .summary strong{display:block;font-size:20px}
 label{display:grid;gap:5px;font-size:13px}
 label input:not([type=checkbox]),select{width:100%;min-width:0;box-sizing:border-box;border:1px solid #b4c8bc;border-radius:8px;padding:9px;background:transparent;color:inherit}
 .entry{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(140px,100%),1fr));gap:8px;border:1px solid #b4c8bc;padding:10px;border-radius:8px}
 .confirm{display:flex;align-items:flex-start;gap:8px}
 .opening-panel .post{background:#185c38;color:white;text-align:center;font-weight:600}
 button:disabled{opacity:.5}
 .error{color:#b02820}
</style>
