<script lang="ts">
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 import {CHECKOUT_QUOTE_KIND,parseCheckoutQuote,parseCheckoutConfirm} from '../../../functions/src/whatsapp/automationCheckoutModel';
 type Product={id:string;name:string;sku:string};
 let {kind,config,actorUid,accessReady,onChange}:{kind:string;config:Record<string,unknown>;actorUid:string;accessReady:boolean;onChange:(c:Record<string,unknown>)=>void}=$props();
 let rows=$state<Product[]>([]),afterId=$state<string|null>(null),loaded=$state(false),loading=$state(false),error=$state(''),search=$state('');
 let quote=$derived(kind===CHECKOUT_QUOTE_KIND),parsed=$derived(quote?parseCheckoutQuote(config):parseCheckoutConfirm(config)),filtered=$derived(rows.filter(p=>(p.name+' '+p.sku).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())));
 async function load(restart:boolean){if(loading||!accessReady||auth?.currentUser?.uid!==actorUid||!functions||!restart&&!afterId)return;loading=true;error='';try{
 const result=await httpsCallable(functions,'manageAutomationWorkflowDrafts')({action:'listCheckoutProducts',afterId:restart?null:afterId});
 if(!accessReady||auth?.currentUser?.uid!==actorUid)return;
 const d=result.data as {products:Product[];nextAfterId:string|null};if(!Array.isArray(d?.products)||d.products.length>100||d.nextAfterId!==null&&typeof d.nextAfterId!=='string')throw Error('Catalogue malformed');
 const valid=d.products.filter(p=>typeof p?.id==='string'&&typeof p?.name==='string'&&typeof p?.sku==='string');
 rows=restart?valid:[...rows,...valid.filter(p=>!rows.some(x=>x.id===p.id))];afterId=d.nextAfterId;loaded=true;
 }catch{error='Could not load Product Master. Try again.';}finally{loading=false;}}
</script>
<section class="checkout-editor" aria-label="Visual checkout editor">
 <p class="notice">Authoring and synthetic preview only. No payment link or order is created until the verified checkout runtime is released separately.</p>
 {#if !parsed}<p role="alert">Reset invalid checkout configuration.</p>{:else}
 <label>Payment mode<select value={parsed.paymentMode} onchange={e=>onChange({...config,paymentMode:e.currentTarget.value})}><option value="prepaid">Online payment (prepaid)</option><option value="cod">Cash on delivery (full amount)</option></select></label>
 {#if quote}
 <button disabled={loading||!accessReady} onclick={()=>void load(true)}>{loading?'Loading…':'Load active products'}</button>
 {#if loaded}<label>Search Product Master<input value={search} oninput={e=>search=e.currentTarget.value} placeholder="Name or SKU"/></label>{/if}
 <label>Product Master item<select value={String(config.productId??'')} onchange={e=>onChange({...config,productId:e.currentTarget.value})}><option value="">Select product</option>{#if config.productId&&!filtered.some(x=>x.id===config.productId)}<option value={String(config.productId)}>Saved product reference</option>{/if}{#each filtered as item}<option value={item.id}>{item.name} · {item.sku}</option>{/each}</select></label>
 {#if loaded&&afterId}<button disabled={loading||!accessReady} onclick={()=>void load(false)}>Load next products</button>{/if}
 {#if loaded&&!filtered.length}<p>No matching active products in loaded results.</p>{/if}
 {#if error}<p role="alert">{error}</p>{/if}
 <p>Quantity comes from the signed delivery address form. The final amount is calculated by the server from live Product Master and verified pricing; it cannot be typed here.</p>
 <div class="sample"><strong>Order review preview</strong><span>{rows.find(p=>p.id===config.productId)?.name??'Selected product'} × confirmed quantity</span><span>{parsed.paymentMode==='prepaid'?'Pay now: live verified total':'Pay now: ₹0 · Collect live MRP total on delivery'}</span><span>Confirmed address · private</span><span class="sample-button">Confirm Order</span><span class="sample-button">Edit Address</span><span class="sample-button">Main Menu</span></div>
 {:else}<p>{parsed.paymentMode==='prepaid'?'Confirm the reviewed quote, then use the existing secure Razorpay checkout.':'Confirm the reviewed quote, then create one unpaid COD order. No payment link or advance.'}</p><p>Connect this node only from the matching Confirm Order output.</p>{/if}
 {/if}
</section>
<style>.checkout-editor{display:grid;gap:9px;min-width:0;font-size:12px}.notice{padding:8px;border-radius:8px;background:#fff7ed;color:#9a3412}.checkout-editor :is(label,.sample){display:grid;gap:5px}.checkout-editor :is(input,select,button){box-sizing:border-box;width:100%;min-width:0;min-height:40px;padding:8px;border:1px solid #fed7aa;border-radius:8px;background:white;color:#292524;font:inherit}.checkout-editor button{background:#fff7ed}.sample{border:1px solid #fed7aa;border-radius:10px;padding:10px;background:#fafaf9}.sample-button{text-align:center;padding:7px;border-radius:5px;background:white;color:#c2410c}</style>