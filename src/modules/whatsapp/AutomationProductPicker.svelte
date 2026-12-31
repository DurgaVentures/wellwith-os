<script lang="ts">
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 type Product={id:string;name:string;sku:string};
 let {productId,actorUid,accessReady,onChange}:{productId:string;actorUid:string;accessReady:boolean;onChange:(id:string)=>void}=$props();
 let rows=$state<Product[]>([]),afterId=$state<string|null>(null),loaded=$state(false),loading=$state(false),error=$state(''),search=$state('');
 let filtered=$derived(rows.filter(p=>(p.name+' '+p.sku).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())));
 async function load(restart:boolean){if(loading||!accessReady||auth?.currentUser?.uid!==actorUid||!functions||!restart&&!afterId)return;loading=true;error='';try{
 const result=await httpsCallable(functions,'manageAutomationWorkflowDrafts')({action:'listCheckoutProducts',afterId:restart?null:afterId});
 if(!accessReady||auth?.currentUser?.uid!==actorUid)return;
 const d=result.data as {products:Product[];nextAfterId:string|null};if(!Array.isArray(d?.products)||d.products.length>100||d.nextAfterId!==null&&typeof d.nextAfterId!=='string')throw Error('Catalogue malformed');
 const valid=d.products.filter(p=>typeof p?.id==='string'&&typeof p?.name==='string'&&typeof p?.sku==='string');
 rows=restart?valid:[...rows,...valid.filter(p=>!rows.some(x=>x.id===p.id))];afterId=d.nextAfterId;loaded=true;
 }catch{error='Could not load Product Master. Try again.';}finally{loading=false;}}
</script>
<section class="product-picker" aria-label="Choose Product Master item">
 <button disabled={loading||!accessReady} onclick={()=>void load(true)}>{loading?'Loading…':'Load active products'}</button>
 {#if loaded}<label>Search Product Master<input value={search} oninput={e=>search=e.currentTarget.value} placeholder="Name or SKU"/></label>{/if}
 <label>Product Master item<select value={productId} onchange={e=>onChange(e.currentTarget.value)}><option value="">Select product</option>{#if productId&&!filtered.some(x=>x.id===productId)}<option value={productId}>Saved product reference</option>{/if}{#each filtered as item}<option value={item.id}>{item.name} · {item.sku}</option>{/each}</select></label>
 {#if loaded&&afterId}<button disabled={loading||!accessReady} onclick={()=>void load(false)}>Load next products</button>{/if}
 {#if loaded&&!filtered.length}<p>No matching active products in loaded results.</p>{/if}
 {#if error}<p role="alert">{error}</p>{/if}
</section>
<style>.product-picker,.product-picker label{display:grid;gap:6px;min-width:0;font-size:12px}.product-picker :is(input,select,button){box-sizing:border-box;width:100%;min-width:0;min-height:40px;padding:8px;border:1px solid #fed7aa;border-radius:8px;background:white;color:#292524;font:inherit}.product-picker button{background:#fff7ed}</style>