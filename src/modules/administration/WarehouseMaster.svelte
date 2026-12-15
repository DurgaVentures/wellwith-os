<script lang="ts">
  import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';

  type Warehouse = { id:string; name:string; type:string; status:string; location:string };
  const masterRef=()=>doc(db!,'businessSettings','warehouseLocations');
  let rows = $state<Warehouse[]>([]);
  let loading = $state(true);
  let syncing = $state(false);
  let error = $state('');
  let notice = $state('');

  async function load() {
    if (!db || !auth?.currentUser) { error='Sign in to manage warehouse locations.'; loading=false; return; }
    loading=true; error=''; notice='';
    try {
      const snap=await getDoc(masterRef());
      const locations=snap.exists()&&snap.data().locations&&typeof snap.data().locations==='object'?snap.data().locations as Record<string,Record<string,unknown>>:{};
      rows=Object.entries(locations).map(([id,v])=>({id,name:String(v.name??''),type:String(v.type??''),status:String(v.status??'inactive'),location:String(v.location??'')})).sort((a,b)=>a.type.localeCompare(b.type)||a.name.localeCompare(b.name));
    } catch(e) { error=e instanceof Error?e.message:'Unable to load warehouse locations.'; }
    finally { loading=false; }
  }

  async function initializeWarehouses() {
    if(!db||!auth?.currentUser)return;
    syncing=true;error='';notice='';
    try {
      const snap=await getDoc(masterRef());
      const locations=snap.exists()&&snap.data().locations&&typeof snap.data().locations==='object'?{...snap.data().locations as Record<string,Record<string,unknown>>}:{};
      const legacyExhibitionIds=Object.keys(locations).filter(id=>id.startsWith('exhibition_')&&id!=='exhibition');
      const existingExhibition=locations.exhibition??{};
      locations.store={...locations.store,id:'store',type:'store',name:'Store Warehouse',status:String(locations.store?.status??'active'),eventId:'',location:''};
      locations.online={...locations.online,id:'online',type:'online',name:'Online Orders Warehouse',status:String(locations.online?.status??'active'),eventId:'',location:''};
      locations.exhibition={...existingExhibition,id:'exhibition',type:'exhibition',name:'Exhibition Warehouse',status:String(existingExhibition.status??'active'),eventId:'',location:'Shared stock pool for all exhibition events'};
      for(const id of legacyExhibitionIds) delete locations[id];
      // Replace the dedicated warehouse master document so deleted event keys are actually removed.
      // merge:true recursively retained omitted nested map keys, which is why old event warehouses remained visible.
      await setDoc(masterRef(),{locations,updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid});
      await load();
      notice=legacyExhibitionIds.length
        ? `Shared Exhibition Warehouse created. Consolidated ${legacyExhibitionIds.length} old event-specific location record(s). No stock quantities were moved or changed.`
        : 'Store, Exhibition and Online Orders warehouses are ready.';
    } catch(e){error=e instanceof Error?e.message:'Unable to initialize standard warehouses.';}
    finally{syncing=false;}
  }

  async function setStatus(row:Warehouse,status:string) {
    if(!db||!auth?.currentUser||!['active','inactive'].includes(status))return;
    syncing=true;error='';notice='';
    try {
      const snap=await getDoc(masterRef());
      if(!snap.exists())throw new Error('Initialize the warehouse master first.');
      const current=snap.data().locations as Record<string,Record<string,unknown>>;
      const locations={...current,[row.id]:{...current[row.id],status}};
      await setDoc(masterRef(),{locations,updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid},{merge:true});
      await load();notice=`${row.name} marked ${status}.`;
    } catch(e){error=e instanceof Error?e.message:'Unable to update warehouse status.';}
    finally{syncing=false;}
  }

  load();
</script>

<section class="panel">
  <div class="section-head">
    <div><h2>Warehouse master</h2><p>Three permanent stock locations. Exhibition stock is shared by the exhibition team across all events; event names remain in exhibition sales and performance reports, not as separate warehouses.</p></div>
    <span class="status-chip">Stage 1</span>
  </div>
  {#if error}<div class="message error">{error}</div>{/if}
  {#if notice}<div class="message success">{notice}</div>{/if}
  <div class="head-actions" style="margin-bottom:14px">
    <button class="secondary" onclick={load} disabled={loading||syncing}>Refresh</button>
    <button class="primary" onclick={initializeWarehouses} disabled={loading||syncing}>Initialize / Update Warehouses</button>
  </div>
  {#if loading}
    <p class="muted">Loading warehouse master…</p>
  {:else if rows.length===0}
    <div class="info-note">No warehouse records exist yet. Initialize the three permanent warehouses.</div>
  {:else}
    <div class="warehouse-list">
      {#each rows as row (row.id)}
        <article class="warehouse-card">
          <div class="warehouse-card-top">
            <div class="warehouse-name"><strong>{row.name}</strong><small>{row.id}</small></div>
            <span class="status-chip">{row.status}</span>
          </div>
          <div class="warehouse-meta"><span class="warehouse-label">Type</span><span>{row.type.replaceAll('_',' ')}</span></div>
          <div class="warehouse-meta"><span class="warehouse-label">Purpose</span><span>{row.id==='exhibition'?'Shared stock pool for Bangalore Exhibition, Swadeshi Mela and all future events':row.id==='store'?'Physical store stock':'Stock reserved for online orders'}</span></div>
          {#if row.id!=='store'&&row.id!=='online'}
            <div class="warehouse-actions"><button class="secondary" onclick={()=>setStatus(row,row.status==='active'?'inactive':'active')} disabled={syncing}>{row.status==='active'?'Deactivate':'Activate'}</button></div>
          {/if}
        </article>
      {/each}
    </div>
  {/if}
  <div class="info-note"><b>Stock handling:</b> this setup only defines warehouse identities. It does not create, move, duplicate or reclassify stock. Event-wise quantities and sales remain attached to their exhibition event for performance reporting. Unsold exhibition stock can remain in the shared Exhibition Warehouse and carry forward to the next event.</div>
</section>

<style>
  .warehouse-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:12px;width:100%;min-width:0}
  .warehouse-card{min-width:0;border:1px solid var(--border-color,#dce5df);border-radius:14px;padding:14px;background:var(--card-background,#fff);display:flex;flex-direction:column;gap:10px}
  .warehouse-card-top{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}
  .warehouse-name{min-width:0;display:flex;flex-direction:column;gap:3px}
  .warehouse-name strong{overflow-wrap:anywhere}
  .warehouse-name small{font-size:11px;color:var(--text-muted,#718078);overflow-wrap:anywhere}
  .warehouse-meta{display:grid;grid-template-columns:64px minmax(0,1fr);gap:8px;font-size:13px;line-height:1.4;min-width:0}
  .warehouse-meta span:last-child{overflow-wrap:anywhere}
  .warehouse-label{color:var(--text-muted,#718078);font-weight:600}
  .warehouse-actions{display:flex;justify-content:flex-end}
  @media(max-width:600px){.warehouse-list{grid-template-columns:minmax(0,1fr)}.warehouse-card{padding:12px}}
</style>
