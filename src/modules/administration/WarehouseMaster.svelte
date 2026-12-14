<script lang="ts">
  import { collection, doc, getDoc, getDocs, setDoc, serverTimestamp } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';

  type Warehouse = { id:string; name:string; type:string; status:string; eventId:string; location:string };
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
      rows=Object.entries(locations).map(([id,v])=>({id,name:String(v.name??''),type:String(v.type??''),status:String(v.status??'inactive'),eventId:String(v.eventId??''),location:String(v.location??'')})).sort((a,b)=>a.type.localeCompare(b.type)||a.name.localeCompare(b.name));
    } catch(e) { error=e instanceof Error?e.message:'Unable to load warehouse locations.'; }
    finally { loading=false; }
  }

  async function saveBaseLocations() {
    if(!db||!auth?.currentUser)return;
    syncing=true;error='';notice='';
    try {
      const snap=await getDoc(masterRef());
      const locations=snap.exists()&&snap.data().locations&&typeof snap.data().locations==='object'?{...snap.data().locations as Record<string,Record<string,unknown>>}:{};
      for(const item of [{id:'store',type:'store',name:'Store Warehouse'},{id:'online',type:'online',name:'Online Warehouse'}]) {
        const existing=locations[item.id]??{};
        locations[item.id]={...existing,...item,status:String(existing.status??'active'),eventId:'',location:String(existing.location??'')};
      }
      await setDoc(masterRef(),{locations,updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid},{merge:true});
      await load();notice='Store and Online warehouse records are ready.';
    } catch(e){error=e instanceof Error?e.message:'Unable to initialize standard warehouses.';}
    finally{syncing=false;}
  }

  async function syncExhibitions() {
    if(!db||!auth?.currentUser)return;
    syncing=true;error='';notice='';
    try {
      const [eventsSnap,masterSnap]=await Promise.all([getDocs(collection(db,'exhibitionEvents')),getDoc(masterRef())]);
      const locations=masterSnap.exists()&&masterSnap.data().locations&&typeof masterSnap.data().locations==='object'?{...masterSnap.data().locations as Record<string,Record<string,unknown>>}:{};
      const events=eventsSnap.docs;
      for(const event of events) {
        const v=event.data(),id='exhibition_'+event.id,existing=locations[id]??{};
        locations[id]={...existing,type:'exhibition',name:String(v.eventName??'Exhibition'),status:String(v.status??'active')==='active'?'active':'inactive',eventId:event.id,location:[v.venue,v.city,v.state].filter(Boolean).map(String).join(', ')};
      }
      await setDoc(masterRef(),{locations,updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid},{merge:true});
      await load();notice=`Synchronized ${events.length} exhibition location(s). Existing stock has not been moved.`;
    } catch(e){error=e instanceof Error?e.message:'Unable to synchronize exhibition locations.';}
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
            <td>{row.type==='exhibition'?row.location||'Event details not set':'Permanent location'}</td>
            <td><span class="status-chip">{row.status}</span></td>
            <td>{#if row.id!=='store'&&row.id!=='online'}<button class="secondary" onclick={()=>setStatus(row,row.status==='active'?'inactive':'active')} disabled={syncing}>{row.status==='active'?'Deactivate':'Activate'}</button>{:else}<span class="muted">Permanent</span>{/if}</td>
          </tr>
        {/each}
      </tbody>
    </table></div>
  {/if}
  <div class="info-note"><b>Data safety:</b> warehouse IDs are stable. Exhibition locations are linked to existing exhibition event IDs. Deactivation does not delete batches or alter historical movements. Existing unassigned stock remains unassigned until a separate reconciliation and migration stage.</div>
</section>
