<script lang="ts">
 import {httpsCallable} from 'firebase/functions';
 import {customerWorkspaceReadCache} from '../../services/firebase/customerWorkspaceReadCache';
 import {auth,functions} from '../../services/firebase/client';
 type Row={sourceId:string;invoiceNo:string;date:string;mobile:string;name:string;productCode:string;productName:string;quantity:number;paidQuantity:number;paidAmountPaise:number;segment:'retail'|'b2b';sourceChannel:'store'|'online'|'b2b'|'exhibition';sourceUnit:string;fullyPaid:boolean;matchedSku?:string;matchedUnit?:string;historyOnly?:boolean;kind:'purchase'|'free'|'credit_note'};
 type Preview={ready:boolean;digest:string|null;issues:{sourceId:string;reason:string}[];rows:number;newCustomers:number;alreadyImported:number;historyOnly:number;priceEligible:number;matches:{sourceId:string;productName:string;unitPricePaise:number|null;fullyPaid:boolean;sourceChannel:string;sourceProductCode:string;sourceUnit:string;matchedUnit:string;historyOnly:boolean;priceEligible:boolean}[]};
 let {refresh}:{refresh:()=>Promise<void>}=$props();
 let chunks=$state<Row[][]>([]),previews=$state<Preview[]>([]),busy=$state(false),message=$state(''),error=$state(''),committed=$state(0),excluded=$state(0),fileName=$state('');
 const count=$derived(chunks.reduce((n,r)=>n+r.length,0));
 const ready=$derived(chunks.length>0&&previews.length===chunks.length&&previews.every(p=>p.ready&&p.digest));
 async function choose(e:Event){
  const file=(e.currentTarget as HTMLInputElement).files?.[0];if(!file||busy)return;
  chunks=[];previews=[];error='';message='';committed=0;excluded=0;fileName=file.name;
  try{
   if(file.size>5*1024*1024)throw Error('Use a normalized JSON file under 5 MB.');
   const data=JSON.parse(await file.text());
   if(!Array.isArray(data)||!data.length||data.length>5000||data.some(r=>!r||typeof r.mobile!=='string'||typeof r.sourceId!=='string'||typeof r.name!=='string'))throw Error('Choose a normalized array of historical purchase rows.');
   if(new Set(data.map(r=>r.sourceId)).size!==data.length)throw Error('Duplicate source IDs must be resolved.');
   const groups=new Map<string,Row[]>();for(const r of data as Row[]){const g=groups.get(r.mobile)??[];g.push(r);groups.set(r.mobile,g);}
   const batches:Row[][]=[];let current:Row[]=[];
   for(const g of groups.values()){
    if(g.length>100)throw Error('A customer has more than 100 rows; a reviewed split is required.');
    if(current.length+g.length>100){batches.push(current);current=[];}current.push(...g);
   }
   if(current.length)batches.push(current);chunks=batches;message='File ready for server preview. No records created.';
  }catch(ex){error=ex instanceof Error?ex.message:'Unable to read normalized file.';}
 }
 async function preview(){
  if(busy||!functions||!auth?.currentUser||!chunks.length)return;
  const uid=auth.currentUser.uid;busy=true;error='';previews=[];committed=0;message='';
  try{
   for(let i=0;i<chunks.length;i++){
    const result=(await httpsCallable<{action:'preview';rows:Row[]},Preview>(functions,'managePreviousPurchases')({action:'preview',rows:$state.snapshot(chunks[i])})).data;
    if(auth.currentUser?.uid!==uid)return;
    previews=[...previews,result];message='Reviewed '+(i+1)+' of '+chunks.length+' chunks.';
   }
   message=ready?'All rows matched. Review the summary before confirming.':'Resolve the highlighted issues and choose the corrected file. Nothing imported.';
  }catch(ex){error=ex instanceof Error?ex.message:'Preview failed.';}finally{busy=false;}
 }
 function excludeProblemGroups(){
  if(busy)return;
  const issueIds=new Set(previews.flatMap(p=>p.issues.map(i=>i.sourceId)));
  const mobiles=new Set(chunks.flat().filter(r=>issueIds.has(r.sourceId)).map(r=>r.mobile));
  if(!mobiles.size)return;
  const before=count;chunks=chunks.map(c=>c.filter(r=>!mobiles.has(r.mobile))).filter(c=>c.length);excluded+=before-count;previews=[];message='Excluded '+(before-count)+' unresolved rows in '+mobiles.size+' customer groups. Review the remaining rows again. Original file is unchanged.';
 }
 async function commit(){
  if(busy||!ready||!functions||!auth?.currentUser)return;
  if(!confirm('Import the reviewed previous purchases? No accounting, stock or sale will be created.'))return;
  const uid=auth.currentUser.uid;customerWorkspaceReadCache.invalidate();busy=true;error='';committed=0;message='';
  try{
   for(let i=0;i<chunks.length;i++){
    const result=(await httpsCallable<{action:'commit';rows:Row[];digest:string},{committed:boolean;imported:number;replayed:number}>(functions,'managePreviousPurchases')({action:'commit',rows:$state.snapshot(chunks[i]),digest:previews[i].digest!})).data;
    if(auth.currentUser?.uid!==uid)return;
    if(!result.committed)throw Error('Import result not confirmed.');
    committed+=result.imported+result.replayed;message='Confirmed '+committed+' of '+count+' historical rows.';
   }
   message='Previous purchases imported and confirmed. No sales or accounting entries created.';chunks=[];previews=[];await refresh();
  }catch(ex){if(auth.currentUser?.uid===uid)customerWorkspaceReadCache.invalidate();error='Import paused after '+committed+' confirmed rows. Preview the same file and retry safely; completed source rows will not duplicate. '+(ex instanceof Error?ex.message:'Result unknown.');previews=[];}finally{busy=false;}
 }
</script>
<details class="import-box">
 <summary>Import previous purchases (Vyapar)</summary>
 <p>Owner only · normalized JSON · invoices through 25 Dec 2026. Previous purchases are separate from WELLWITH sales, stock, GST, payments and invoice numbering.</p>
 <input type="file" accept=".json,application/json" aria-label="Choose normalized previous purchases" disabled={busy} onchange={choose}/>
 {#if count}<p>{fileName} · {count} rows · {chunks.length} chunks</p><button type="button" onclick={preview} disabled={busy}>{busy?'Working…':'Preview import'}</button>{/if}
 {#if excluded}<p>{excluded} rows explicitly excluded for separate review.</p>{/if}
 {#if previews.length}
 <p>{previews.reduce((n,p)=>n+p.rows,0)} matched · {previews.reduce((n,p)=>n+p.alreadyImported,0)} already imported · {previews.reduce((n,p)=>n+p.newCustomers,0)} new customer matches · {previews.reduce((n,p)=>n+p.historyOnly,0)} history-only · {previews.reduce((n,p)=>n+p.priceEligible,0)} price-eligible</p>
 {#each previews.flatMap(p=>p.issues) as issue}<p class="error">{issue.sourceId}: {issue.reason}</p>{/each}
 <details><summary>Matched products and paid unit prices</summary>{#each previews.flatMap(p=>p.matches) as m}<p>{m.sourceId} · {m.sourceProductCode} → {m.productName} · {m.unitPricePaise===null?'No paid price':'₹'+(m.unitPricePaise/100).toFixed(2)} · {m.sourceChannel.toUpperCase()} · {m.fullyPaid?'Fully paid':'Not fully paid'} · {m.sourceUnit} → {m.matchedUnit||'unmatched unit'} · {m.historyOnly?'History only':m.priceEligible?'Price eligible':'No price suggestion'}</p>{/each}</details>
 {#if previews.some(p=>p.issues.length)}<button type="button" disabled={busy} onclick={excludeProblemGroups}>Exclude unresolved customer groups &amp; review remaining</button>{/if}
 <button type="button" onclick={commit} disabled={busy||!ready}>Confirm historical import</button>
 {/if}
 {#if message}<p role="status">{message}</p>{/if}{#if error}<p class="error" role="alert">{error}</p>{/if}
</details>
<style>.import-box{border:1px solid #dfe6df;border-radius:10px;padding:12px;margin-bottom:12px;display:grid;gap:8px;font-size:13px;overflow-wrap:anywhere}.import-box summary{cursor:pointer;font-weight:700}.import-box input{max-width:100%;margin:6px 0}.import-box p{margin:6px 0}.import-box button{border:1px solid #315d45;background:#315d45;color:white;padding:9px;border-radius:7px;min-height:40px;margin:4px 0}.import-box button:disabled{opacity:.5}.error{color:#a52c25}</style>
