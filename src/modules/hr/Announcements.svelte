<script lang="ts">
  import HrPagedRows from "./HrPagedRows.svelte";
  import "./HrVisualWorkspace.css";
  import { onMount, tick } from 'svelte';
  import { auth, db, functions } from '../../services/firebase/client';
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { canAccessModule, type AppRole } from '../../permissions/rbac';
  import { collection, doc, getDoc, getDocFromServer, getDocs, query, where } from 'firebase/firestore';

  import { httpsCallable } from 'firebase/functions';

  type Category = 'General' | 'Important' | 'Policy Update' | 'Event' | 'Urgent';
  type Notice = { id: string; recordType: 'announcement'; title: string; body: string; category: Category; priority: 'normal' | 'high'; status: 'published'|'archived'|'draft'; archivedAt?: any; archivedBy?: string; archiveReason?: string; archiveReceiptId?: string; expiryDate: string; readBy?: string[]; createdAt?: any; createdBy?: string; updatedAt?: any };
  type Receipt = { staffUid: string; staffName: string; announcementId: string; readAt?: any };
  type ArchivePayload={action:'archive';noticeId:string;expectedUpdatedAt:number|null;requestId:string;reason:string};
  type ArchiveAttempt={uid:string;payload:ArchivePayload};
  const archiveStorageKey=(uid:string)=>'wellwith:announcements:archive:'+uid;
  const versionOf=(value:any):number|null=>value?.toMillis?.()??null;
  const validArchiveAttempt=(a:any,uid:string):a is ArchiveAttempt=>a?.uid===uid&&a.payload?.action==='archive'&&Object.keys(a.payload).sort().join(',')==='action,expectedUpdatedAt,noticeId,reason,requestId'&&typeof a.payload.noticeId==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(a.payload.noticeId)&&typeof a.payload.requestId==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(a.payload.requestId)&&(a.payload.expectedUpdatedAt===null||Number.isFinite(a.payload.expectedUpdatedAt)&&a.payload.expectedUpdatedAt>=0)&&typeof a.payload.reason==='string'&&a.payload.reason.length<=500;
  const categories: Category[] = ['General', 'Important', 'Policy Update', 'Event', 'Urgent'];
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const dateLabel = (value: string) => { const [y,m,d] = value.split('-').map(Number); return new Date(y,m-1,d).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'}); };
  let role = $state<AppRole|null>(null), notices = $state<Notice[]>([]), receipts = $state<Record<string, Receipt[]>>({});
  let loading = $state(true), saving = $state(false), error = $state(''), notice = $state(''), currentStaffName = $state('Team member');
  let showForm = $state(false), editingId = $state(''), selectedId = $state('');
  let editingVersion:number|null = null, publishRequestId='', pendingPublishPayload='';
  let publishUnknown=$state(false);
  let archiveTarget=$state<Notice|null>(null),archiveReason=$state(''),archivePending=$state<ArchiveAttempt|null>(null),archiveRecoveryBlocked=$state(false),announcementView=$state<'active'|'archived'>('active'),staffNames=$state<Record<string,string>>({});
  let archiveAccount='';
  const archiveBlocked=$derived(!!archivePending||archiveRecoveryBlocked);
  const archiveDateLabel=(value:any)=>{const d=value?.toDate?.();return d instanceof Date&&!Number.isNaN(d.valueOf())?new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Kolkata'}).format(d):'Date unavailable';};
  let title = $state(''), body = $state(''), category = $state<Category>('General'), priority = $state<'normal'|'high'>('normal'), expiryDate = $state('');
  const canManage = $derived(role === 'super_admin' || role === 'owner' || role === 'hr');
  const visibleNotices = $derived(notices.filter(n => n.status==='published' && n.expiryDate >= today()).sort((a,b) => (a.priority === 'high' ? 0 : 1) - (b.priority === 'high' ? 0 : 1) || (Number(b.createdAt?.seconds ?? 0) - Number(a.createdAt?.seconds ?? 0))));
  const archivedNotices=$derived(notices.filter(n=>n.status==='archived').sort((a,b)=>(versionOf(b.archivedAt)??0)-(versionOf(a.archivedAt)??0)));
  function clearMessages(){ error=''; notice=''; }
  function resetForm(){ if(publishUnknown){error='Check or retry the unconfirmed publication before closing.';return;} showForm=false; editingId=''; editingVersion=null;publishRequestId='';pendingPublishPayload=''; title=''; body=''; category='General'; priority='normal'; expiryDate=''; }
  function openNew(){ if(saving||publishUnknown||archiveBlocked||archiveTarget)return; clearMessages(); editingId=''; editingVersion=null;publishRequestId=crypto.randomUUID();pendingPublishPayload=''; title=''; body=''; category='General'; priority='normal'; expiryDate=today(); showForm=true; }
  function openEdit(n: Notice){ if(saving||publishUnknown||archiveBlocked||archiveTarget)return; clearMessages(); editingId=n.id;editingVersion=n.updatedAt?.toMillis?.()??null; title=n.title; body=n.body; category=n.category; priority=n.priority; expiryDate=n.expiryDate; showForm=true; }
  async function load(){
    const account=auth?.currentUser?.uid;loading=true; error='';
    try {
      if(!db || !auth?.currentUser) throw new Error('Sign in with your WELLWITH OS account first.');
      const profile=await getDoc(doc(db,'users',auth.currentUser.uid));
      if(auth?.currentUser?.uid!==account)return;
      if(!profile.exists() || profile.data().status!=='active' || !canAccessModule(profile.data().role,'announcements')) throw new Error('Your account is not authorised to view announcements.');
      role=profile.data().role as AppRole;
      currentStaffName=String(profile.data().displayName ?? profile.data().name ?? auth.currentUser.email ?? 'Team member');
      const firestore=db;
      const base=collection(firestore,'announcements');
      const q=canManage ? query(base,where('recordType','==','announcement')) : query(base,where('recordType','==','announcement'),where('status','==','published'));
      const snap=await getDocs(q);
      if(auth?.currentUser?.uid!==account)return;
      notices=snap.docs.map(d=>({id:d.id,...d.data()} as Notice)).sort((a,b)=>b.expiryDate.localeCompare(a.expiryDate));
      const names: Record<string,string> = {};
      if(canManage){
        const users=await getDocs(query(collection(firestore,'users'),where('status','==','active'),where('role','in',['super_admin','owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller'])));
        if(auth?.currentUser?.uid!==account)return;
        users.docs.forEach(d=>{names[d.id]=String(d.data().displayName ?? d.data().name ?? d.id);});
      }
      const next: Record<string,Receipt[]> = {};
      notices.forEach(n=>{next[n.id]=(Array.isArray(n.readBy)?n.readBy.filter(uid=>typeof uid==='string'):[]).map(uid=>({staffUid:uid,staffName:names[uid] ?? uid,announcementId:n.id}));});
      receipts=next;staffNames=names;
    } catch(e) { if(auth?.currentUser?.uid===account){error=e instanceof Error?e.message:'Unable to load announcements.'; notices=[];role=null;staffNames={};} }
    finally { if(auth?.currentUser?.uid===account)loading=false; }
  }
  async function saveNotice(){
    clearMessages();
    if(!functions || !auth?.currentUser || !canManage || saving || archiveBlocked) return;
    if(!title.trim() || title.trim().length>120){error='Enter a title between 1 and 120 characters.';return;}
    if(!body.trim() || body.trim().length>3000){error='Enter notice text between 1 and 3,000 characters.';return;}
    if(!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate) || expiryDate<today()){error='Choose an expiry date today or later.';return;}
    saving=true;
    try {
      const payload={title:title.trim(),body:body.trim(),category,priority,expiryDate};
      const call=httpsCallable(functions,'manageAnnouncements');
      if(editingId){await call({action:'update',noticeId:editingId,expectedUpdatedAt:editingVersion,notice:payload});notice='Announcement updated.';}
      else {
        if(!publishRequestId)publishRequestId=crypto.randomUUID();
        const serialized=JSON.stringify(payload);
        if(publishUnknown&&pendingPublishPayload!==serialized){error='Restore the unchanged notice or check the previous publish outcome.';return;}
        pendingPublishPayload=serialized;
        const result=await call({action:'create',requestId:publishRequestId,notice:payload});
        if(!(result.data as {id?:string})?.id)throw new Error('Publication not confirmed.');
        publishUnknown=false;notice='Announcement published to all employees.';
      }
      resetForm();await load();
    } catch(e){const code=String((e as {code?:string})?.code??'');if(!editingId&&(!/invalid-argument|permission-denied|unauthenticated|failed-precondition/.test(code)||publishUnknown))publishUnknown=true;else pendingPublishPayload='';error=e instanceof Error?e.message:'Unable to save announcement.';if(publishUnknown)error+=' Check the previous publication or retry unchanged to prevent duplicate notices.';}
    finally{saving=false;}
  }
  async function checkPublication(){
    if(!db||!auth?.currentUser||!publishUnknown||!publishRequestId||saving)return;
    saving=true;
    try{
      const uid=auth.currentUser.uid,bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(uid+':'+publishRequestId.toLowerCase()));
      const id=Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
      const snap=await getDocFromServer(doc(db,'announcements',id));
      if(auth?.currentUser?.uid!==uid)return;
      if(snap.exists()&&snap.data().createdBy===uid&&snap.data().recordType==='announcement'){publishUnknown=false;resetForm();notice='Announcement was already published; no duplicate was created.';await load();}
      else error='No publication confirmed yet. Retry the unchanged notice using the same request.';
    }catch(e){error=e instanceof Error?e.message:'Unable to check previous publication.';}finally{saving=false;}
  }
  async function markRead(n: Notice){
    const user=auth?.currentUser;
    if(!functions || !user || saving || n.status!=='published' || (n.readBy ?? []).includes(user.uid)) return;
    saving=true;clearMessages();
    try{
      await httpsCallable(functions,'manageAnnouncements')({action:'acknowledge',noticeId:n.id});
      if(auth?.currentUser?.uid!==user.uid)return;
      const readBy=[...(n.readBy ?? []),user.uid];
      notices=notices.map(item=>item.id===n.id?{...item,readBy}:item);
      receipts={...receipts,[n.id]:[...(receipts[n.id]??[]),{staffUid:user.uid,staffName:currentStaffName,announcementId:n.id}]};
      notice='Your acknowledgement has been recorded.';
    }catch(e){error=e instanceof Error?e.message:'Unable to record acknowledgement.';}
    finally{saving=false;}
  }
  function restoreArchive(uid:string){
    archivePending=null;archiveTarget=null;archiveReason='';archiveRecoveryBlocked=false;announcementView='active';
    if(!uid)return;
    try{const raw=sessionStorage.getItem(archiveStorageKey(uid));if(raw){const attempt=JSON.parse(raw);if(!validArchiveAttempt(attempt,uid))throw Error('Invalid archive recovery');archivePending=attempt;}}
    catch{archiveRecoveryBlocked=true;}
  }
  function openArchive(n:Notice){
    if(!canManage||saving||publishUnknown||archiveBlocked||n.status!=='published')return;
    clearMessages();archiveTarget=n;archiveReason='';void tick().then(()=>{if(archiveTarget?.id===n.id){const field=document.querySelector<HTMLTextAreaElement>('.archive-confirm textarea');field?.scrollIntoView({block:'center'});field?.focus();}});
  }
  function clearArchive(attempt:ArchiveAttempt){
    if(auth?.currentUser?.uid!==attempt.uid)return false;
    try{sessionStorage.removeItem(archiveStorageKey(attempt.uid));archivePending=null;archiveTarget=null;archiveReason='';archiveRecoveryBlocked=false;return true;}
    catch{error='Archive outcome recorded but local recovery could not be cleared. Retry the same request.';return false;}
  }
  async function completeArchive(attempt:ArchiveAttempt,message:string){
    if(!clearArchive(attempt))return;
    announcementView='archived';await load();if(auth?.currentUser?.uid===attempt.uid)notice=message;
  }
  async function beginArchive(){
    const uid=auth?.currentUser?.uid,n=archiveTarget;
    if(!uid||!n||!functions||!canManage||saving||archiveBlocked||publishUnknown||n.status!=='published')return;
    const expectedUpdatedAt=versionOf(n.updatedAt),reason=archiveReason.trim();
    if(reason.length>500||(expectedUpdatedAt!==null&&!Number.isFinite(expectedUpdatedAt))||(expectedUpdatedAt===null&&n.updatedAt!=null)){error='Check the archive reason and notice revision; refresh if necessary.';return;}
    const attempt:ArchiveAttempt={uid,payload:{action:'archive',noticeId:n.id,expectedUpdatedAt,requestId:crypto.randomUUID(),reason}};
    try{sessionStorage.setItem(archiveStorageKey(uid),JSON.stringify(attempt));archivePending=attempt;archiveTarget=null;}
    catch{archiveRecoveryBlocked=true;error='Archive was not sent: recovery storage is unavailable.';return;}
    await submitArchive(true);
  }
  async function submitArchive(firstAttempt=false){
    const attempt=archivePending? $state.snapshot(archivePending):null;
    if(!attempt||!functions||!canManage||saving||archiveRecoveryBlocked||auth?.currentUser?.uid!==attempt.uid)return;
    clearMessages();saving=true;
    try{
      const result=(await httpsCallable<ArchivePayload,{id:string;archived:boolean;replayed:boolean}>(functions,'manageAnnouncements')(attempt.payload)).data;
      if(auth?.currentUser?.uid!==attempt.uid)return;
      if(result?.id!==attempt.payload.noticeId||result.archived!==true)throw Error('Archive not confirmed.');
      await completeArchive(attempt,result.replayed?'Announcement already archived. Original record retained.':'Announcement archived. Original record and acknowledgements retained.');
    }catch(e){
      if(auth?.currentUser?.uid!==attempt.uid)return;
      const code=String((e as {code?:string})?.code??'');
      if(firstAttempt&&/^(functions\/)?(invalid-argument|permission-denied|unauthenticated|failed-precondition|already-exists|not-found)$/.test(code))clearArchive(attempt);
      error=(e instanceof Error?e.message:'Archive not confirmed.')+(archivePending?' Check the outcome or retry the exact saved request.':'');
    }finally{if(auth?.currentUser?.uid===attempt.uid)saving=false;}
  }
  async function checkArchive(){
    const attempt=archivePending? $state.snapshot(archivePending):null;
    if(!attempt||!db||!canManage||saving||auth?.currentUser?.uid!==attempt.uid)return;
    saving=true;clearMessages();
    try{
      const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(attempt.uid+':'+attempt.payload.requestId.toLowerCase()));
      const receiptId=Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
      const snapshot=await getDocFromServer(doc(db,'announcements',attempt.payload.noticeId));
      if(auth?.currentUser?.uid!==attempt.uid)return;
      if(!snapshot.exists()){error='Notice is missing. Archive history cannot be confirmed; contact an administrator.';return;}
      const v=snapshot.data();
      if(v.status==='archived'&&v.archiveReceiptId===receiptId&&v.archivedBy===attempt.uid&&v.archiveReason===attempt.payload.reason){await completeArchive(attempt,'Archive confirmed. Original record and acknowledgements retained.');return;}
      if(v.status==='archived'){await completeArchive(attempt,'This notice was archived by another request. Your request was not applied.');return;}
      if(v.status==='published'&&versionOf(v.updatedAt)!==attempt.payload.expectedUpdatedAt){if(clearArchive(attempt)){await load();error='Notice revision changed. Review the latest notice before archiving.';}return;}
      error='No archive confirmed yet. Retry the exact saved request.';
    }catch(e){if(auth?.currentUser?.uid===attempt.uid)error=e instanceof Error?e.message:'Unable to verify the saved archive.';}
    finally{if(auth?.currentUser?.uid===attempt.uid)saving=false;}
  }
  onMount(()=>{ if(auth) return observeComponentAuth(auth,()=>{const uid=auth?.currentUser?.uid??'';if(uid!==archiveAccount){archiveAccount=uid;role=null;notices=[];receipts={};staffNames={};saving=false;restoreArchive(uid);}void load();}); else {loading=false;error='Firebase Authentication is not configured.';} });
</script>

<section class="announcements hr-visual">
  <header class="page-head">
    <div><p class="eyebrow">PEOPLE OPERATIONS <span>•</span> TEAM COMMUNICATION</p><h1>Announcements</h1><p class="sub">Company updates, important notices and team acknowledgements.</p></div>
    <div class="head-actions"><button class="refresh" onclick={()=>void load()} disabled={loading||saving} aria-label="Refresh announcements">↻</button>{#if canManage&&announcementView==='active'}<button class="add" onclick={openNew} disabled={saving||publishUnknown||archiveBlocked||!!archiveTarget}>+ New notice</button>{/if}</div>
  </header>
  {#if error}<div class="alert error" role="alert">{error}</div>{/if}{#if notice}<div class="alert success" role="status">{notice}</div>{/if}
  {#if canManage}
    <section class="overview">
      <article class="metric"><span class="metric-icon blue">▤</span><div><strong>{visibleNotices.length}</strong><span>Active notices</span></div></article>
      <article class="metric"><span class="metric-icon green">✓</span><div><strong>{visibleNotices.reduce((n,x)=>n+(Array.isArray(x.readBy)?x.readBy.length:0),0)}</strong><span>Recorded acknowledgements</span></div></article>
      <article class="metric"><span class="metric-icon amber">!</span><div><strong>{visibleNotices.filter(n=>n.priority==='high').length}</strong><span>Important notices</span></div></article>
    </section>
  {/if}
  {#if canManage}
    <nav class="announcement-tabs" aria-label="Announcement status"><button class:active={announcementView==='active'} aria-pressed={announcementView==='active'} onclick={()=>announcementView='active'} disabled={saving||!!archiveTarget}>Active <span>{visibleNotices.length}</span></button><button class:active={announcementView==='archived'} aria-pressed={announcementView==='archived'} onclick={()=>announcementView='archived'} disabled={saving||!!archiveTarget}>Archived <span>{archivedNotices.length}</span></button></nav>
  {/if}
  {#if canManage&&archiveRecoveryBlocked}<div class="alert error" role="alert">Archive recovery storage is unavailable. No new archive may be submitted.</div>{/if}
  {#if canManage&&archivePending}<section class="panel archive-recovery" aria-label="Unconfirmed archive"><strong>Archive confirmation pending</strong><p>The exact request is saved. Verify its outcome before changing another notice.</p><div class="form-actions"><button class="secondary" onclick={()=>void checkArchive()} disabled={saving}>Check outcome</button><button class="primary" onclick={()=>void submitArchive()} disabled={saving||archiveRecoveryBlocked}>Retry same archive</button></div></section>{/if}
  {#if canManage&&archiveTarget}<section class="panel editor archive-confirm" aria-label="Confirm announcement archive"><div class="section-head"><div><h2>Archive notice?</h2><p>{archiveTarget.title}</p></div></div><p class="archive-explain">Employees will no longer see this notice. The original notice and all acknowledgements remain in history.</p><label>Archive reason (optional)<textarea rows="2" maxlength="500" bind:value={archiveReason} placeholder="e.g. Replaced by updated store hours" disabled={saving}></textarea></label><div class="form-actions"><button class="secondary" onclick={()=>{archiveTarget=null;archiveReason='';}} disabled={saving}>Cancel</button><button class="primary" onclick={()=>void beginArchive()} disabled={saving||archiveBlocked}>Confirm archive</button></div></section>{/if}
  {#if canManage && showForm && announcementView==='active' && !archiveTarget}
    <section class="panel editor">
      <div class="section-head"><div><h2>{editingId?'Edit announcement':'Create announcement'}</h2><p>Published notices are visible to eligible employees.</p></div><button class="icon-button" onclick={resetForm} aria-label="Close editor">×</button></div>
      <form onsubmit={(e)=>{e.preventDefault();void saveNotice();}}>
        <label>Announcement title<input bind:value={title} maxlength="120" placeholder="e.g. Updated store operating hours" required /></label>
        <label>Message<textarea bind:value={body} rows="5" maxlength="3000" placeholder="Write the update for your team…" required></textarea><small>{body.length}/3000 characters</small></label>
        <div class="form-grid"><label>Category<select bind:value={category}>{#each categories as c}<option value={c}>{c}</option>{/each}</select></label><label>Priority<select bind:value={priority}><option value="normal">Normal</option><option value="high">Important — pin to top</option></select></label></div>
        <label>Visible until<input type="date" bind:value={expiryDate} min={today()} required /></label>
        {#if publishUnknown}<button type="button" class="secondary" onclick={checkPublication} disabled={saving}>Check previous publication</button>{/if}<div class="form-actions"><button type="button" class="secondary" onclick={resetForm} disabled={saving||publishUnknown}>Cancel</button><button type="submit" class="primary" disabled={saving||archiveBlocked}>{saving?'Publishing…':editingId?'Save changes':'Publish announcement'}</button></div>
      </form>
    </section>
  {/if}
  {#if loading}
    <section class="panel loading">Loading announcements…</section>
  {:else if canManage&&announcementView==='archived'}
    <div class="notice-heading"><div><h2>Archived notices</h2><p>Retained for management review. No restore or deletion action is available here.</p></div></div>
    {#if !archivedNotices.length}<section class="panel empty"><strong>No archived announcements</strong></section>{:else}
      <div class="notice-list archived-list"><HrPagedRows items={archivedNotices} pageSize={8} label="Archived notices">{#snippet children(pageRows)}{#each pageRows as n(n.id)}<article class="panel notice-card archived-card"><div class="notice-top"><span class="category">{n.category}</span><span class="archived-badge">Archived</span></div><h3>{n.title}</h3><p class="notice-body">{n.body}</p><div class="notice-meta"><span>Archived {archiveDateLabel(n.archivedAt)}</span><span>By {staffNames[n.archivedBy??'']||n.archivedBy||'Unknown'}</span></div><p class="archive-explain"><b>Reason:</b> {n.archiveReason||'No reason provided'}</p><details class="read-details"><summary>Retained acknowledgements ({receipts[n.id]?.length??0})</summary><div class="read-list"><HrPagedRows items={receipts[n.id]??[]} pageSize={8} label="Retained acknowledgements">{#snippet children(people)}{#each people as receipt}<span>{receipt.staffName||receipt.staffUid}</span>{/each}{/snippet}</HrPagedRows></div></details></article>{/each}{/snippet}</HrPagedRows></div>
    {/if}
  {:else if visibleNotices.length===0}
    <section class="panel empty"><span class="empty-icon">✓</span><strong>No active announcements</strong><p>New updates from management will appear here.</p></section>
  {:else}
    <div class="notice-heading"><div><h2>{canManage?'Published notices':'Latest updates'}</h2><p>{visibleNotices.length} currently visible</p></div></div>
    <div class="notice-list">
      <HrPagedRows items={visibleNotices} pageSize={8} label="Records">{#snippet children(pageRows)}{#each pageRows as n (n.id)}
        <article class="panel notice-card" class:important={n.priority==='high'}>
          <div class="notice-top"><span class="category" class:urgent-tag={n.priority==='high'}>{n.category}</span>{#if n.priority==='high'}<span class="priority">★ Important</span>{/if}</div>
          <h3>{n.title}</h3><p class="notice-body">{n.body}</p>
          <div class="notice-meta"><span>Visible until {dateLabel(n.expiryDate)}</span>{#if canManage}<span>{receipts[n.id]?.length??0} acknowledgements</span>{:else if auth?.currentUser}<span>{(n.readBy??[]).includes(auth?.currentUser?.uid??'')?'Acknowledged':'Acknowledgement pending'}</span>{/if}</div>
          {#if !canManage && auth?.currentUser && !(n.readBy??[]).includes(auth?.currentUser?.uid??'')}
            <button class="ack" onclick={()=>void markRead(n)} disabled={saving}>✓ Mark as read</button>
          {/if}
          {#if canManage && (receipts[n.id]?.length??0)>0}
            <details class="read-details"><summary>View acknowledgement list ({receipts[n.id].length})</summary><div class="read-list"><HrPagedRows items={receipts[n.id]} pageSize={8} label="Records">{#snippet children(pageRows)}{#each pageRows as receipt}<span>{receipt.staffName||receipt.staffUid}</span>{/each}{/snippet}</HrPagedRows></div></details>
          {/if}
          {#if canManage}<div class="admin-actions"><button onclick={()=>openEdit(n)} disabled={saving||publishUnknown||archiveBlocked||!!archiveTarget}>Edit</button><button class="archive-action" onclick={()=>openArchive(n)} disabled={saving||publishUnknown||archiveBlocked||!!archiveTarget}>Archive</button></div>{/if}
        </article>
      {/each}{/snippet}</HrPagedRows>
    </div>
  {/if}
</section>
<style>
.announcements{--ink:#1d3929;--green:#245b40;--muted:#78877e;--line:#e5ece6;display:grid;gap:15px;max-width:980px;margin:0 auto;padding:4px 0 32px;color:var(--ink)}
.page-head{display:flex;justify-content:space-between;align-items:center;gap:14px;padding:4px 1px 7px}.eyebrow{font-size:9px;letter-spacing:.15em;font-weight:850;color:#89968e;margin:0 0 6px}.eyebrow span{color:#b7c4b9;padding:0 3px}.page-head h1{margin:0;color:#173b2b;font-size:clamp(24px,5vw,32px);letter-spacing:-.04em}.sub{font-size:12px;color:var(--muted);margin:6px 0 0;line-height:1.5}.head-actions{display:flex;gap:8px}.refresh,.icon-button{border:1px solid var(--line);border-radius:11px;background:#fff;color:var(--green);font:inherit}.refresh{width:39px;height:39px;font-size:21px}.add,.primary,.ack{border:0;border-radius:11px;background:#245b40;color:#fff;padding:11px 14px;font:inherit;font-size:11px;font-weight:800;cursor:pointer}.add{white-space:nowrap}.overview{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.metric{display:flex;align-items:center;gap:11px;min-width:0;padding:14px;border:1px solid var(--line);border-radius:15px;background:linear-gradient(145deg,#fff,#fbfdfb)}.metric-icon{display:grid;place-items:center;width:36px;height:36px;flex:0 0 36px;border-radius:12px;background:#edf3fa;color:#4b7098;font-size:17px}.metric-icon.green{background:#edf5ee;color:#286044}.metric-icon.amber{background:#f7f2e8;color:#95783f}.metric div{display:grid;gap:3px;min-width:0}.metric strong{font-size:21px;line-height:1.1;letter-spacing:-.04em}.metric div span{font-size:10px;color:var(--muted)}
.panel{padding:18px;border:1px solid var(--line);border-radius:17px;background:#fff;box-shadow:0 5px 18px rgba(28,56,38,.035)}.editor{display:grid;gap:12px}.section-head{display:flex;justify-content:space-between;align-items:center;gap:12px}.section-head h2,.notice-heading h2{font-size:16px;margin:0;color:#20392a}.section-head p,.notice-heading p{font-size:11px;color:var(--muted);margin:5px 0 0}.icon-button{width:32px;height:32px;font-size:19px}.editor form{display:grid;gap:12px}.editor label{display:grid;gap:6px;font-size:11px;font-weight:750;color:#53665a}.editor input,.editor select,.editor textarea{width:100%;box-sizing:border-box;min-width:0;border:1px solid #dfe7e0;border-radius:10px;padding:10px 11px;background:#fff;color:var(--ink);font:inherit;font-size:12px}.editor textarea{resize:vertical}.editor label small{font-size:9px;color:var(--muted);font-weight:500;text-align:right}.form-grid{display:grid;grid-template-columns:1fr 1fr;gap:11px}.form-actions{display:flex;justify-content:flex-end;gap:8px}.secondary{border:1px solid var(--line);border-radius:10px;padding:10px 13px;background:#fff;color:#53665a;font:inherit;font-size:11px;font-weight:750}.primary:disabled,.ack:disabled,.refresh:disabled{opacity:.5}
.notice-heading{display:flex;justify-content:space-between;align-items:end}.notice-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.notice-card{display:grid;align-content:start;gap:11px;min-width:0}.notice-card.important{border-color:#d5e5d7;background:linear-gradient(145deg,#fff,#f8fbf8)}.notice-top,.notice-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}.category{font-size:9px;font-weight:800;color:#466b50;background:#eff5ef;padding:5px 9px;border-radius:20px}.urgent-tag{background:#e6f1e7;color:#245b40}.priority{font-size:9px;font-weight:850;color:#356c46}.notice-card h3{font-size:16px;line-height:1.35;letter-spacing:-.02em;margin:0;color:#20392a}.notice-body{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;line-height:1.65;color:#52645a;margin:0}.notice-meta{font-size:10px;color:var(--muted);padding-top:9px;border-top:1px solid #edf1ed}.ack{justify-self:start}.read-details{font-size:10px;color:#47634e}.read-details summary{cursor:pointer;font-weight:750}.read-list{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.read-list span{background:#eff5ef;color:#365c42;border-radius:20px;padding:5px 8px}.admin-actions{display:flex;gap:7px;border-top:1px solid var(--line);padding-top:10px}.admin-actions button{border:1px solid var(--line);border-radius:9px;padding:8px 11px;background:#f6f8f6;color:#365c42;font:inherit;font-size:10px;font-weight:750}.empty{display:grid;justify-items:center;text-align:center;padding:32px 15px;color:var(--muted)}.empty-icon{display:grid;place-items:center;width:40px;height:40px;border-radius:13px;background:#edf5ee;color:#286044;font-size:18px;margin-bottom:9px}.empty strong{font-size:13px;color:#314b39}.empty p,.loading{font-size:11px;color:var(--muted);margin:5px 0 0}.alert{padding:11px 13px;border-radius:11px;font-size:11px}.alert.error{background:#fff0ed;color:#a43e2e}.alert.success{background:#edf6ee;color:#2f6946}
@media(max-width:700px){.notice-list{grid-template-columns:1fr}}@media(max-width:480px){.page-head{align-items:flex-start}.add{padding:10px;font-size:10px}.panel{padding:14px}.overview{grid-template-columns:1fr}.metric{padding:11px}.form-grid{grid-template-columns:1fr}.refresh{width:35px;height:35px}}
.announcement-tabs{display:flex;gap:8px;flex-wrap:wrap}.announcement-tabs button{min-height:42px;padding:9px 12px;border:1px solid var(--line);border-radius:11px;background:white;color:var(--green);font:inherit;font-weight:750}.announcement-tabs button.active{background:#e5f1e9;border-color:#8db79d}.announcement-tabs span{margin-left:6px;color:#597267}.archive-recovery{display:grid;gap:8px}.archive-recovery p,.archive-explain{font-size:12px;line-height:1.45;color:#53665a;overflow-wrap:anywhere;margin:0}.archive-action{min-height:40px}.archived-badge{padding:5px 9px;border-radius:20px;background:#f0f2ee;color:#65746a;font-size:11px;font-weight:700}.archive-confirm textarea{min-height:66px}.archive-confirm .form-actions,.archive-recovery .form-actions{flex-wrap:wrap}
</style>