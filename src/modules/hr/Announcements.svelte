<script lang="ts">
  import { onMount } from 'svelte';
  import { auth, db } from '../../services/firebase/client';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { canAccessModule, type AppRole } from '../../permissions/rbac';
  import { addDoc, arrayUnion, collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';

  type Category = 'General' | 'Important' | 'Policy Update' | 'Event' | 'Urgent';
  type Notice = { id: string; recordType: 'announcement'; title: string; body: string; category: Category; priority: 'normal' | 'high'; status: 'published'; expiryDate: string; readBy?: string[]; createdAt?: any; createdBy?: string; updatedAt?: any };
  type Receipt = { staffUid: string; staffName: string; announcementId: string; readAt?: any };
  const categories: Category[] = ['General', 'Important', 'Policy Update', 'Event', 'Urgent'];
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const dateLabel = (value: string) => { const [y,m,d] = value.split('-').map(Number); return new Date(y,m-1,d).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'}); };
  let role = $state<AppRole|null>(null), notices = $state<Notice[]>([]), receipts = $state<Record<string, Receipt[]>>({});
  let loading = $state(true), saving = $state(false), error = $state(''), notice = $state(''), currentStaffName = $state('Team member');
  let showForm = $state(false), editingId = $state(''), selectedId = $state('');
  let title = $state(''), body = $state(''), category = $state<Category>('General'), priority = $state<'normal'|'high'>('normal'), expiryDate = $state('');
  const canManage = $derived(role === 'super_admin' || role === 'owner' || role === 'hr');
  const visibleNotices = $derived(notices.filter(n => n.expiryDate >= today()).sort((a,b) => (a.priority === 'high' ? 0 : 1) - (b.priority === 'high' ? 0 : 1) || (Number(b.createdAt?.seconds ?? 0) - Number(a.createdAt?.seconds ?? 0))));
  function clearMessages(){ error=''; notice=''; }
  function resetForm(){ showForm=false; editingId=''; title=''; body=''; category='General'; priority='normal'; expiryDate=''; }
  function openNew(){ clearMessages(); editingId=''; title=''; body=''; category='General'; priority='normal'; expiryDate=today(); showForm=true; }
  function openEdit(n: Notice){ clearMessages(); editingId=n.id; title=n.title; body=n.body; category=n.category; priority=n.priority; expiryDate=n.expiryDate; showForm=true; }
  async function load(){
    loading=true; error='';
    try {
      if(!db || !auth?.currentUser) throw new Error('Sign in with your WELLWITH OS account first.');
      const profile=await getDoc(doc(db,'users',auth.currentUser.uid));
      if(!profile.exists() || profile.data().status!=='active' || !canAccessModule(profile.data().role,'announcements')) throw new Error('Your account is not authorised to view announcements.');
      role=profile.data().role as AppRole;
      currentStaffName=String(profile.data().displayName ?? profile.data().name ?? auth.currentUser.email ?? 'Team member');
      const firestore=db;
      const base=collection(firestore,'announcements');
      const q=canManage ? query(base,where('recordType','==','announcement')) : query(base,where('recordType','==','announcement'),where('status','==','published'));
      const snap=await getDocs(q);
      notices=snap.docs.map(d=>({id:d.id,...d.data()} as Notice)).sort((a,b)=>b.expiryDate.localeCompare(a.expiryDate));
      const names: Record<string,string> = {};
      if(canManage){
        const users=await getDocs(query(collection(firestore,'users'),where('status','==','active'),where('role','in',['owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller'])));
        users.docs.forEach(d=>{names[d.id]=String(d.data().displayName ?? d.data().name ?? d.id);});
      }
      const next: Record<string,Receipt[]> = {};
      notices.forEach(n=>{next[n.id]=(n.readBy ?? []).map(uid=>({staffUid:uid,staffName:names[uid] ?? uid,announcementId:n.id}));});
      receipts=next;
    } catch(e) { error=e instanceof Error?e.message:'Unable to load announcements.'; notices=[]; }
    finally { loading=false; }
  }
  async function saveNotice(){
    clearMessages();
    if(!db || !auth?.currentUser || !canManage || saving) return;
    if(!title.trim() || title.trim().length>120){error='Enter a title between 1 and 120 characters.';return;}
    if(!body.trim() || body.trim().length>3000){error='Enter notice text between 1 and 3,000 characters.';return;}
    if(!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate) || expiryDate<today()){error='Choose an expiry date today or later.';return;}
    saving=true;
    try {
      const payload={title:title.trim(),body:body.trim(),category,priority,status:'published' as const,expiryDate,updatedAt:serverTimestamp(),updatedBy:auth.currentUser.uid};
      if(editingId){await updateDoc(doc(db,'announcements',editingId),payload);notice='Announcement updated.';}
      else {await addDoc(collection(db,'announcements'),{recordType:'announcement',...payload,readBy:[],createdBy:auth.currentUser.uid,createdAt:serverTimestamp()});notice='Announcement published to all employees.';}
      resetForm();await load();
    } catch(e){error=e instanceof Error?e.message:'Unable to save announcement.';}
    finally{saving=false;}
  }
  async function markRead(n: Notice){
    const firestore=db;
    const user=auth?.currentUser;
    if(!firestore || !user || saving || (n.readBy ?? []).includes(user.uid)) return;
    saving=true;clearMessages();
    try{
      await updateDoc(doc(firestore,'announcements',n.id),{readBy:arrayUnion(user.uid)});
      const readBy=[...(n.readBy ?? []),user.uid];
      notices=notices.map(item=>item.id===n.id?{...item,readBy}:item);
      receipts={...receipts,[n.id]:[...(receipts[n.id]??[]),{staffUid:user.uid,staffName:currentStaffName,announcementId:n.id}]};
      notice='Your acknowledgement has been recorded.';
    }catch(e){error=e instanceof Error?e.message:'Unable to record acknowledgement.';}
    finally{saving=false;}
  }
  async function removeNotice(n: Notice){
    if(!db || !canManage || saving || !window.confirm(`Delete “${n.title}” from announcements?`)) return;
    saving=true;clearMessages();
    try{await deleteDoc(doc(db,'announcements',n.id));notice='Announcement deleted.';await load();}
    catch(e){error=e instanceof Error?e.message:'Unable to delete announcement.';}
    finally{saving=false;}
  }
  onMount(()=>{ if(auth) observeComponentAuth(auth,()=>{void load();}); else {loading=false;error='Firebase Authentication is not configured.';} });
</script>

<section class="announcements">
  <header class="page-head"><div><p class="eyebrow">WELLWITH TEAM</p><h1>Announcements</h1><p class="sub">Important updates from your management team.</p></div><div class="head-actions"><button class="refresh" onclick={()=>void load()} disabled={loading} aria-label="Refresh announcements">↻</button>{#if canManage}<button class="add" onclick={openNew}>+ New notice</button>{/if}</div></header>
  {#if error}<div class="alert error" role="alert">{error}</div>{/if}{#if notice}<div class="alert success" role="status">{notice}</div>{/if}
  {#if canManage && showForm}
    <section class="panel"><div class="panel-title"><div><h2>{editingId?'Edit announcement':'Create announcement'}</h2><p>Published notices are visible to all active employees.</p></div><button class="close" onclick={resetForm} aria-label="Close form">×</button></div>
      <form onsubmit={(e)=>{e.preventDefault();void saveNotice();}}>
        <label>Title<input bind:value={title} maxlength="120" placeholder="e.g. Store timing update" required /></label>
        <label>Message<textarea bind:value={body} rows="5" maxlength="3000" placeholder="Write the announcement for your team…" required></textarea></label>
        <div class="form-grid"><label>Category<select bind:value={category}>{#each categories as c}<option value={c}>{c}</option>{/each}</select></label><label>Priority<select bind:value={priority}><option value="normal">Normal</option><option value="high">Important — pin to top</option></select></label></div>
        <label>Visible until<input type="date" bind:value={expiryDate} min={today()} required /></label>
        <div class="form-actions"><button type="button" class="cancel" onclick={resetForm}>Cancel</button><button type="submit" class="primary" disabled={saving}>{saving?'Publishing…':editingId?'Save changes':'Publish notice'}</button></div>
      </form>
    </section>
  {/if}
  {#if loading}<section class="panel loading">Loading announcements…</section>
  {:else if visibleNotices.length===0}<section class="panel empty"><strong>No current announcements</strong><span>New updates from management will appear here.</span></section>
  {:else}
    <div class="notice-list">{#each visibleNotices as n}
      <article class="panel notice-card" class:urgent={n.priority==='high'}>
        <div class="notice-top"><span class="category" class:urgent-tag={n.priority==='high'}>{n.category}</span>{#if n.priority==='high'}<span class="priority">Pinned</span>{/if}</div>
        <h2>{n.title}</h2><p class="message">{n.body}</p>
        <div class="notice-meta"><span>Visible until {dateLabel(n.expiryDate)}</span>{#if canManage}<span>{receipts[n.id]?.length??0} read</span>{:else if auth?.currentUser}<span>{(n.readBy ?? []).includes(auth?.currentUser?.uid ?? '')?'Acknowledged':'Please acknowledge this notice'}</span>{/if}</div>
        {#if !canManage && auth?.currentUser && !(n.readBy ?? []).includes(auth?.currentUser?.uid ?? '')}<button class="ack" onclick={()=>void markRead(n)} disabled={saving}>Mark as read</button>{/if}
        {#if canManage && (receipts[n.id]?.length??0)>0}<div class="read-list"><span>Read by</span>{#each receipts[n.id] as receipt}<span>{receipt.staffName || receipt.staffUid}</span>{/each}</div>{/if}
        {#if canManage}<div class="admin-actions"><button onclick={()=>openEdit(n)}>Edit</button><button class="delete" onclick={()=>void removeNotice(n)} disabled={saving}>Delete</button></div>{/if}
      </article>
    {/each}</div>
  {/if}
</section>
<style>
.announcements{--ink:#183b2b;--green:#245b40;--muted:#78877e;--line:#e6ece7;display:grid;gap:14px;max-width:780px;margin:0 auto;padding:4px 0 30px;color:var(--ink)}.page-head{display:flex;justify-content:space-between;align-items:center;gap:12px}.eyebrow{font-size:9px;letter-spacing:.16em;font-weight:850;color:#89968e;margin:0 0 5px}.page-head h1{font-size:clamp(25px,6vw,32px);letter-spacing:-.04em;margin:0}.sub{font-size:12px;color:var(--muted);margin:5px 0 0}.head-actions{display:flex;gap:7px}.refresh,.close{border:1px solid var(--line);border-radius:11px;background:#fff;color:var(--green);font:inherit}.refresh{width:38px;height:38px;font-size:21px}.add,.primary,.ack{border:0;border-radius:11px;background:#245b40;color:#fff;padding:11px 13px;font:inherit;font-size:11px;font-weight:800}.panel{padding:17px;border:1px solid var(--line);border-radius:18px;background:#fff;box-shadow:0 5px 18px rgba(28,56,38,.035)}.panel-title{display:flex;justify-content:space-between;align-items:center;margin-bottom:14px}.panel-title h2{font-size:16px;margin:0}.panel-title p{font-size:10px;color:var(--muted);margin:4px 0 0}.close{width:30px;height:30px;font-size:19px}.notice-list{display:grid;gap:11px}.notice-card{display:grid;gap:10px}.notice-card.urgent{border-color:#d6e7d8;background:linear-gradient(135deg,#fff 0%,#f7fbf7 100%)}.notice-top,.notice-meta{display:flex;align-items:center;justify-content:space-between;gap:8px}.category{font-size:9px;font-weight:800;color:#466b50;background:#eff5ef;padding:5px 8px;border-radius:20px}.urgent-tag{background:#e6f1e7;color:#245b40}.priority{font-size:9px;font-weight:850;color:#245b40}.notice-card h2{font-size:16px;margin:0;letter-spacing:-.02em}.message{white-space:pre-wrap;font-size:12px;line-height:1.65;color:#52645a;margin:0}.notice-meta{font-size:10px;color:var(--muted);flex-wrap:wrap}.ack{justify-self:start}.read-list{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:10px;color:var(--muted)}.read-list span:not(:first-child){background:#eff5ef;color:#365c42;border-radius:20px;padding:4px 8px}.admin-actions{display:flex;gap:7px;border-top:1px solid var(--line);padding-top:10px}.admin-actions button,.cancel{border:1px solid var(--line);border-radius:9px;padding:8px 11px;background:#f6f8f6;color:#365c42;font:inherit;font-size:10px;font-weight:750}.admin-actions .delete{color:#a43e2e;background:#fff0ed;border-color:#f5ded8}.form-panel form,form{display:grid;gap:12px}label{display:grid;gap:6px;font-size:11px;font-weight:750;color:#53665a}input,select,textarea{width:100%;box-sizing:border-box;border:1px solid #dfe7e0;border-radius:10px;padding:10px 11px;background:#fff;color:var(--ink);font:inherit;font-size:12px;min-width:0}textarea{resize:vertical}.form-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.form-actions{display:flex;justify-content:flex-end;gap:7px}.empty{display:grid;gap:5px;color:var(--muted);font-size:11px}.empty strong{color:var(--ink);font-size:14px}.loading{font-size:11px;color:var(--muted)}.alert{padding:11px 13px;border-radius:12px;font-size:11px}.alert.error{background:#fff0ed;color:#a43e2e}.alert.success{background:#edf6ee;color:#2f6946}@media(max-width:480px){.page-head{align-items:flex-start}.add{padding:10px;font-size:10px}.panel{padding:14px}.form-grid{grid-template-columns:1fr}}
</style>
