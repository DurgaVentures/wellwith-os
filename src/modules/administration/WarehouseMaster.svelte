<script lang="ts">
  import { collection, doc, getDocs, setDoc, serverTimestamp } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';

  type Warehouse = { id:string; name:string; type:string; status:string; eventId:string; venue:string; city:string; state:string; pincode:string; startDate:string; endDate:string };
  let rows = $state<Warehouse[]>([]);
  let loading = $state(true);
  let syncing = $state(false);
  let error = $state('');
  let notice = $state('');

  async function load() {
    if (!db || !auth?.currentUser) { error='Sign in to manage warehouse locations.'; loading=false; return; }
    loading=true; error=''; notice='';
    try {
      const snap=await getDocs(collection(db,'warehouseLocations'));
      rows=snap.docs.map(d=>{const v=d.data();return{id:d.id,name:String(v.name??''),type:String(v.type??''),status:String(v.status??'inactive'),eventId:String(v.eventId??''),venue:String(v.venue??''),city:String(v.city??''),state:String(v.state??''),pincode:String(v.pincode??''),startDate:String(v.startDate??''),endDate:String(v.endDate??'')};}).sort((a,b)=>a.type.localeCompare(b.type)||a.name.localeCompare(b.name));
    } catch(e) { error=e instanceof Error?e.message:'Unable to load warehouse locations.'; }
    finally { loading=false; }
  }

  async function saveBaseLocations() {
    if(!db||!auth?.currentUser)return;
    syncing=true;error='';notice='';
    try {
      for(const item of [{id:'store',type:'store',name:'Store Warehouse'},{id:'online',type:'online',name:'Online Warehouse'}]) {
        const existing=rows.find(r=>r.id===item.id);
        await setDoc(doc(db,'warehouseLocations',item.id),{
          ...item,status:existing?.status??'active',eventId:'',venue:'',city:'',state:'',pincode:'',startDate:'',endDate:'',
          ...(existing?{}:{createdAt:serverTimestamp(),createdBy:auth.currentUser.uid}),updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid
        },{merge:true});
      }
      await load();notice='Store and Online warehouse records are ready.';
    } catch(e){error=e instanceof Error?e.message:'Unable to initialize standard warehouses.';}
    finally{syncing=false;}
  }

  async function syncExhibitions() {
    if(!db||!auth?.currentUser)return;
    syncing=true;error='';notice='';
    try {
      const snap=await getDocs(collection(db,'exhibitionEvents'));
      const events=snap.docs.map(d=>({id:d.id,data:d.data()}));
      for(const event of events) {
        const v=event.data, id='exhibition_'+event.id, existing=rows.find(r=>r.id===id);
        await setDoc(doc(db,'warehouseLocations',id),{
          type:'exhibition',name:String(v.eventName??'Exhibition'),status:String(v.status??'active')==='active'?'active':'inactive',
          eventId:event.id,venue:String(v.venue??''),city:String(v.city??''),state:String(v.state??''),pincode:String(v.pincode??''),
          startDate:String(v.startDate??''),endDate:String(v.endDate??''),
          ...(existing?{}:{createdAt:serverTimestamp(),createdBy:auth.currentUser.uid}),updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid
        },{merge:true});
      }
      await load();notice=`Synchronized ${events.length} exhibition location(s). Existing stock has not been moved.`;
    } catch(e){error=e instanceof Error?e.message:'Unable to synchronize exhibition locations.';}
    finally{syncing=false;}
  }

  async function setStatus(row:Warehouse,status:string) {
    if(!db||!auth?.currentUser||!['active','inactive'].includes(status))return;
    syncing=true;error='';notice='';
    try {
      await setDoc(doc(db,'warehouseLocations',row.id),{status,updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid},{merge:true});
      await load();notice=`${row.name} marked ${status}.`;
    } catch(e){error=e instanceof Error?e.message:'Unable to update warehouse status.';}
    finally{syncing=false;}
  }

  load();
</script>

<section class="panel">
  <div class="section-head">
    <div><h2>Warehouse master</h2><p>Canonical locations used by Inventory, POS and stock transfers. Stage 1 creates the location identity only; it does not move or reclassify existing stock.</p></div>
    <span class="status-chip">Stage 1</span>
  </div>
  {#if error}<div class="message error">{error}</div>{/if}
  {#if notice}<div class="message success">{notice}</div>{/if}
  <div class="head-actions" style="margin-bottom:14px">
    <button class="secondary" onclick={load} disabled={loading||syncing}>Refresh</button>
    <button class="secondary" onclick={saveBaseLocations} disabled={loading||syncing}>Initialize Store & Online</button>
    <button class="primary" onclick={syncExhibitions} disabled={loading||syncing}>Sync exhibition locations</button>
  </div>
  {#if loading}
    <p class="muted">Loading warehouse master…</p>
  {:else if rows.length===0}
    <div class="info-note">No warehouse records exist yet. Initialize Store & Online, then synchronize any existing exhibition events.</div>
  {:else}
    <div class="table-wrap"><table>
      <thead><tr><th>Warehouse</th><th>Type</th><th>Linked event / location</th><th>Status</th><th>Action</th></tr></thead>
      <tbody>
        {#each rows as row (row.id)}
          <tr>
            <td><strong>{row.name}</strong><small>{row.id}</small></td>
            <td>{row.type.replaceAll('_',' ')}</td>
            <td>{row.type==='exhibition'?[row.venue,row.city,row.state].filter(Boolean).join(', ')||'Event details not set':'Permanent location'}</td>
            <td><span class="status-chip">{row.status}</span></td>
            <td>{#if row.id!=='store'&&row.id!=='online'}<button class="secondary" onclick={()=>setStatus(row,row.status==='active'?'inactive':'active')} disabled={syncing}>{row.status==='active'?'Deactivate':'Activate'}</button>{:else}<span class="muted">Permanent</span>{/if}</td>
          </tr>
        {/each}
      </tbody>
    </table></div>
  {/if}
  <div class="info-note"><b>Data safety:</b> warehouse IDs are stable. Exhibition locations are linked to existing exhibition event IDs. Deactivation does not delete batches or alter historical movements. Existing unassigned stock remains unassigned until a separate reconciliation and migration stage.</div>
</section>
