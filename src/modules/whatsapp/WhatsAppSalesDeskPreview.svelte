<script lang="ts">
  type Details={name:string;alternateMobile:string;address:string;pincode:string;city:string;state:string};
  type Product={id:string;name:string;price:number;mrp:number};
  type Intent={requestId:string;items:Array<{productId:string;quantity:number}>;payment:'prepaid'|'cod';details:Details};
  let {mobile,initial,products,saveDetails,createOrder,back,preview=false}:{mobile:string;initial:Details;products:Product[];saveDetails:(details:Details)=>Promise<void>;createOrder:(intent:Intent)=>Promise<{orderId:string;status:string;total:number}>;back:()=>void;preview?:boolean}=$props();
  let details=$state<Details>({...initial}),saved=$state(JSON.stringify(initial)),saving=$state(false),creating=$state(false),openOrder=$state(false),detailsExpanded=$state(false);
  let selected=$state<Array<{productId:string;quantity:number}>>([]),search=$state(''),payment=$state<'prepaid'|'cod'>('prepaid');
  let pending=$state<Intent|null>(null),result=$state<{orderId:string;status:string;total:number}|null>(null),error=$state(''),notice=$state('');
  const valid=$derived(details.name.trim().length>=2&&details.address.trim().length>=8&&/^\d{6}$/.test(details.pincode)&&!!details.city.trim()&&!!details.state.trim()&&(!details.alternateMobile||/^\d{10}$/.test(details.alternateMobile)));
  const dirty=$derived(JSON.stringify(details)!==saved);
  const filtered=$derived(products.filter(p=>p.name.toLowerCase().includes(search.trim().toLowerCase())));
  const rows=$derived(selected.map(line=>({quantity:line.quantity,product:products.find(p=>p.id===line.productId)})).filter(line=>!!line.product));
  const subtotal=$derived(rows.reduce((n,r)=>n+(payment==='cod'?r.product!.mrp:r.product!.price)*r.quantity,0));
  const shipping=$derived(subtotal>=499||subtotal===0?0:30);
  const codFee=$derived(payment==='cod'?Math.round(subtotal*0.016*100)/100:0);
  const total=$derived(subtotal+shipping+codFee);
  const money=(n:number)=>'₹'+n.toLocaleString('en-IN',{maximumFractionDigits:2});
  function add(id:string){if(pending||creating||result)return;const line=selected.find(x=>x.productId===id);if(line){if(line.quantity<50)line.quantity++}else selected.push({productId:id,quantity:1});}
  function reduce(id:string){if(pending||creating)return;const line=selected.find(x=>x.productId===id);if(!line)return;if(line.quantity===1)selected=selected.filter(x=>x.productId!==id);else line.quantity--;}
  async function save(){
    if(!valid||saving||creating||pending)return;saving=true;error='';notice='';
    const copy={...details};
    try{await saveDetails(copy);saved=JSON.stringify(copy);notice='Customer details saved.';if(openOrder)detailsExpanded=false;}
    catch{error='Could not confirm the save. Try again.';}finally{saving=false;}
  }
  async function submit(){
    if(creating||result||(!pending&&(!valid||dirty||!rows.length)))return;
    const intent=pending??{requestId:crypto.randomUUID(),items:selected.map(x=>({...x})),payment,details:{...details}};
    pending=JSON.parse(JSON.stringify(intent));creating=true;error='';notice='';
    try{
      const confirmed=await createOrder(JSON.parse(JSON.stringify(intent)));
      if(!confirmed.orderId)throw Error('Unconfirmed');
      result=confirmed;pending=null;
    }catch{error='Order not confirmed. Retry the same request to avoid duplicate orders.';}
    finally{creating=false;}
  }
  function startAgain(){if(pending||creating)return;result=null;selected=[];payment='prepaid';search='';openOrder=true;notice='';}
</script>
<section class="sales-desk" aria-label="WhatsApp sales desk">
  <header class="desk-header"><button class="back" aria-label="Back to chat" onclick={back} disabled={!!pending||creating}>←</button><div><small>WELLWITH OS · WHATSAPP</small><h1>Sales Desk</h1></div>{#if preview}<span class="badge">Design preview</span>{/if}</header>
  <div class="card">
    {#if openOrder&&!detailsExpanded}
      <div class="card-heading"><div><h2>{details.name}</h2><p>{mobile} · Linked CRM profile</p></div><button class="mini-edit" disabled={creating||!!pending||!!result} onclick={()=>detailsExpanded=true}>Edit</button></div><p class="address-summary">{details.address}, {details.city}, {details.state} {details.pincode}</p>
    {:else}
    <div class="card-heading"><div><h2>Customer details</h2><p>Linked CRM profile</p></div><span class="chip">{dirty?'Unsaved':'✓ Saved'}</span></div>
    <fieldset disabled={saving||creating||!!pending||!!result}>
      <label>Name<input bind:value={details.name} placeholder="Customer name" maxlength="100"/></label>
      <label>WhatsApp number<input value={mobile} readonly aria-label="WhatsApp number"/><small>Verified conversation number · locked</small></label>
      <label>Alternate number<input bind:value={details.alternateMobile} placeholder="Optional" inputmode="numeric" maxlength="10"/></label>
      <label>Address<textarea bind:value={details.address} rows="2" placeholder="House, street, locality" maxlength="400"></textarea></label>
      <div class="field-grid"><label>PIN code<input bind:value={details.pincode} inputmode="numeric" maxlength="6"/></label><label>City<input bind:value={details.city} maxlength="70"/></label></div>
      <label>State<select bind:value={details.state}><option value="">Select state</option><option>Karnataka</option><option>Kerala</option><option>Tamil Nadu</option><option>Goa</option><option>Andhra Pradesh</option><option>Maharashtra</option><option>Telangana</option><option>Other</option></select></label>
    </fieldset>
    <button class="secondary wide" disabled={!valid||!dirty||saving||!!pending||!!result} onclick={()=>void save()}>{saving?'Saving…':'Save to CRM'}</button>
    {#if openOrder&&!dirty}<button class="secondary wide" onclick={()=>detailsExpanded=false} disabled={saving||creating||!!pending}>Done editing</button>{/if}
    {/if}
  </div>
  {#if notice}<p role="status" class="success">{notice}</p>{/if}
  {#if error}<p role="alert" class="error">{error}</p>{/if}
  {#if result}
    <div class="card success-card"><h2>Order created</h2><p>{result.orderId} · {result.status}</p><strong>{money(result.total)}</strong><button class="primary wide" onclick={startAgain}>＋ Start another order</button></div>
  {:else if !openOrder}
    <button class="primary wide" disabled={!valid||dirty} onclick={()=>openOrder=true}>＋ Create order</button>
  {:else}
  <div class="card">
    <div class="card-heading"><div><h2>Order details</h2><p>New order · linked to this customer</p></div><span class="chip">Draft</span></div>
    <fieldset disabled={creating||!!pending}>
      <label>Find product<input type="search" bind:value={search} placeholder="Search catalogue"/></label>
      <div class="catalogue">{#each filtered as product (product.id)}<div class="product"><div><strong>{product.name}</strong><small>{money(payment==='cod'?product.mrp:product.price)}</small></div><button class="add" type="button" onclick={()=>add(product.id)} aria-label={'Add '+product.name}>＋</button></div>{/each}</div>
      {#if rows.length}<div class="cart"><h3>Selected products</h3>{#each rows as row (row.product!.id)}<div class="product"><div><strong>{row.product!.name}</strong><small>{money((payment==='cod'?row.product!.mrp:row.product!.price)*row.quantity)}</small></div><div class="quantity"><button type="button" aria-label={'Remove one '+row.product!.name} onclick={()=>reduce(row.product!.id)}>−</button><span>{row.quantity}</span><button type="button" aria-label={'Add one '+row.product!.name} onclick={()=>add(row.product!.id)}>＋</button></div></div>{/each}</div>{/if}
      <label>Payment method<select bind:value={payment}><option value="prepaid">Prepaid · customer price</option><option value="cod">Cash on delivery · MRP</option></select></label>
    </fieldset>
    <div class="totals"><div><span>Subtotal</span><b>{money(subtotal)}</b></div><div><span>Delivery (estimate)</span><b>{money(shipping)}</b></div>{#if payment==='cod'}<div><span>COD fee (estimate)</span><b>{money(codFee)}</b></div>{/if}<div class="grand"><span>Order total (estimate)</span><b>{money(total)}</b></div><small>Final amount is verified on the server before creating the order.</small></div>
    <button class="primary wide" disabled={creating||(!pending&&(!valid||dirty||!rows.length))} onclick={()=>void submit()}>{creating?'Creating…':pending?'Retry same order':'Create order · '+money(total)}</button>
    <small class="muted">Each new order gets its own ID. Retrying never creates a duplicate.</small>
  </div>
  {/if}
</section>
<style>
.sales-desk{max-width:480px;margin:0 auto;padding:12px;display:grid;gap:12px;font:14px/1.45 system-ui;color:#203b2b;background:#f3f6f1;box-sizing:border-box}.sales-desk *{box-sizing:border-box}.mini-edit{border:1px solid #dce5da;border-radius:8px;background:#f8fbf7;color:#315c3b;padding:7px 12px;min-height:36px}.card .address-summary{margin:0;font-size:13px}.desk-header{display:flex;align-items:center;gap:10px}.desk-header div{flex:1}.desk-header small{font-size:10px;letter-spacing:.07em;font-weight:700;color:#54705b}.desk-header h1{font-size:21px;margin:0}.back,.add{min-width:40px;height:40px;border:1px solid #d5e1d4;background:#fff;border-radius:10px;color:#315a39;font-size:22px}.badge,.chip{white-space:nowrap;border-radius:999px;background:#e4efe4;color:#275738;padding:5px 8px;font-size:10px;font-weight:700}.card{background:white;border:1px solid #dce6da;border-radius:16px;padding:14px;display:grid;gap:12px}.card-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}.card h2,.card h3{margin:0;font-size:16px}.card h3{font-size:13px}.card p{margin:2px 0;color:#64786b;font-size:12px}.sales-desk fieldset{margin:0;padding:0;border:0;display:grid;gap:9px;min-width:0}.sales-desk label{display:grid;gap:4px;font-size:12px;font-weight:650;min-width:0}.sales-desk label small,.muted,.totals small{font-size:11px;color:#68796c;font-weight:400}.sales-desk input,.sales-desk textarea,.sales-desk select{width:100%;min-height:43px;min-width:0;border:1px solid #dce4d9;border-radius:9px;padding:9px 10px;background:#fafcf9;color:#21382b;font:16px system-ui}.sales-desk input[readonly]{background:#eef3ed;color:#4c6653}.field-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}.primary,.secondary{cursor:pointer;border-radius:10px;padding:10px 14px;min-height:44px;border:0;font:600 14px system-ui}.primary{background:#315c3b;color:white}.secondary{border:1px solid #cddccd;color:#345c3d;background:#f8fbf7}.wide{width:100%}button:disabled{opacity:.5;cursor:not-allowed}.catalogue,.cart{display:grid;gap:4px}.catalogue{max-height:180px;overflow:auto}.product{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 0;border-bottom:1px solid #e8ede6}.product>div:first-child{display:grid;gap:2px;min-width:0}.product strong{font-size:13px}.product small{font-size:11px;color:#627765}.quantity{display:flex;align-items:center;gap:8px}.quantity button{height:32px;min-width:32px;background:#eef4ec;border:1px solid #dce5da;border-radius:8px}.totals{display:grid;gap:5px;background:#f7faf5;padding:10px;border-radius:10px}.totals>div{display:flex;justify-content:space-between}.grand{border-top:1px solid #dce6da;padding-top:8px;font-size:15px}.success,.error{margin:0;padding:10px;border-radius:10px;font-size:13px}.success,.success-card{background:#e8f4e9}.error{background:#ffefeb;color:#853927}.success-card>strong{font-size:24px}
</style>
