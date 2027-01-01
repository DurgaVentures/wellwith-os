<script lang="ts">
  import { untrack, onDestroy } from 'svelte';
  import { httpsCallable } from 'firebase/functions';
  import { functions } from '../../services/firebase/client';
  import type { StaffSessionReader } from '../../services/firebase/verifiedStaffSession';
  let { readStaffSession }: { readStaffSession: StaffSessionReader } = $props();
  type Kind = 'discussions' | 'decisions' | 'tasks';
  type Status = 'open' | 'in_progress' | 'done';
  type Partner = { uid: string; name: string; role: 'owner' | 'super_admin' };
  type Entry = {
    id: string; kind: Kind; title: string; body: string; authorUid: string; authorName: string;
    createdAtMs: number; updatedAtMs: number; updatedByName: string; version: number;
    assigneeUid?: string; assigneeName?: string; dueDate?: string; status?: Status;
  };
  type Cursor = { updatedAtMs: number; id: string };
  type Page = { entries: Entry[]; members: Partner[]; nextCursor: Cursor | null };
  type Command =
    | { action: 'create'; requestId: string; kind: Kind; title: string; body: string; assigneeUid?: string; dueDate?: string }
    | { action: 'updateTask'; requestId: string; id: string; version: number; status: Status; assigneeUid: string; dueDate: string };
  const tabs: { key: Kind; label: string; icon: string }[] = [
    { key: 'discussions', label: 'Discussion', icon: '◉' },
    { key: 'decisions', label: 'Decisions', icon: '✓' },
    { key: 'tasks', label: 'Tasks', icon: '▤' },
  ];
  const headings: Record<Kind, string> = { discussions: 'Discussion & updates', decisions: 'Decision register', tasks: 'Assigned tasks' };
  const emptyCopy: Record<Kind, string> = {
    discussions: 'Start a discussion or share an update with your partners.',
    decisions: 'Record a decision so everyone has a clear reference.',
    tasks: 'Create a task with a verified partner and a due date.',
  };
  const statusLabels: Record<Status, string> = { open: 'Open', in_progress: 'In progress', done: 'Completed' };
  let kind = $state<Kind>('discussions');
  let uid = $state('');
  let entries = $state<Entry[]>([]);
  let members = $state<Partner[]>([]);
  let cursor = $state<Cursor | null>(null);
  let loading = $state(false), saving = $state(false), denied = $state(false);
  let error = $state(''), notice = $state('');
  let composing = $state(false);
  let title = $state(''), body = $state(''), assigneeUid = $state(''), dueDate = $state('');
  let editId = $state(''), editVersion = $state(0), editStatus = $state<Status>('open');
  let editAssignee = $state(''), editDue = $state('');
  let pending = $state.raw<Command | null>(null);
  let actorGeneration = 0, listGeneration = 0;
  const current = () => {
    const session = readStaffSession();
    return session && (session.role === 'owner' || session.role === 'super_admin') ? session : null;
  };
  const sameActor = (generation: number) => generation === actorGeneration && !!uid && current()?.uid === uid;
  const fmt = (ms: number) => new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric',
    hour: 'numeric', minute: '2-digit',
  }).format(ms);
  const fmtDate = (date: string) => new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric',
  }).format(new Date(date + 'T00:00:00Z'));
  const code = (e: unknown) => String((e as { code?: string })?.code ?? '').replace(/^functions\//, '');
  function resetCompose() { composing = false; title = ''; body = ''; assigneeUid = ''; dueDate = ''; }
  function resetEdit() { editId = ''; editVersion = 0; editStatus = 'open'; editAssignee = ''; editDue = ''; }
  function clearPrivate() {
    actorGeneration++; listGeneration++; entries = []; members = []; cursor = null;
    pending = null; resetCompose(); resetEdit(); loading = false; saving = false; notice = ''; error = '';
  }
  function failAccess() { clearPrivate(); denied = true; error = 'Your verified partner access is unavailable. Sign in or refresh your account.'; }
  $effect(() => {
    const session = readStaffSession();
    const next = session && (session.role === 'owner' || session.role === 'super_admin') ? session.uid : '';
    const nextRole = session?.role ?? '';
    untrack(() => {
      // Changing either the verified identity or its role discards all private data.
      if (next === uid && nextRole === lastRole) return;
      clearPrivate(); uid = next; lastRole = nextRole; denied = !next;
      kind = 'discussions';
      if (next) void load();
    });
  });
  let lastRole = '';
  onDestroy(() => { actorGeneration++; listGeneration++; });
  async function load(more = false) {
    if (!uid || !functions || !current() || loading || denied) return;
    const generation = actorGeneration, request = ++listGeneration, requested = kind;
    const previousCursor = more ? cursor : null;
    if (more && !previousCursor) return;
    loading = true; error = '';
    if (!more) { entries = []; cursor = null; members = []; }
    try {
      const call = httpsCallable<{ action: string; kind: Kind; cursor: Cursor | null }, Page>(functions, 'managePartnersWorkspace');
      const { data } = await call({ action: 'list', kind: requested, cursor: previousCursor });
      if (!sameActor(generation) || request !== listGeneration || kind !== requested) return;
      if (more) {
        const byId = new Map(entries.map(entry => [entry.id, entry]));
        for (const entry of data.entries) byId.set(entry.id, entry);
        entries = [...byId.values()];
      } else { entries = data.entries; members = data.members; }
      cursor = data.nextCursor;
    } catch (e) {
      if (!sameActor(generation) || request !== listGeneration) return;
      if (['permission-denied', 'unauthenticated'].includes(code(e))) failAccess();
      else error = 'Unable to read the private workspace. Check your connection and retry.';
    } finally { if (sameActor(generation) && request === listGeneration) loading = false; }
  }
  function selectTab(next: Kind) {
    if (next === kind || saving || pending) return;
    listGeneration++; loading = false; kind = next; resetCompose(); resetEdit(); notice = ''; void load();
  }
  function startCreate() { resetEdit(); resetCompose(); composing = true; notice = ''; }
  const canCreate = $derived(title.trim().length > 0 && (kind === 'tasks'
    ? !!dueDate && members.some(member => member.uid === assigneeUid)
    : body.trim().length > 0));
  function create(event: SubmitEvent) {
    event.preventDefault();
    if (!canCreate || pending || saving) return;
    const base = { action: 'create' as const, requestId: crypto.randomUUID(), kind, title: title.trim(), body: body.trim() };
    pending = kind === 'tasks' ? { ...base, assigneeUid, dueDate } : base;
    void submitPending();
  }
  function startEdit(entry: Entry) {
    resetCompose(); notice = '';
    editId = entry.id; editVersion = entry.version; editStatus = entry.status ?? 'open';
    editAssignee = entry.assigneeUid ?? ''; editDue = entry.dueDate ?? '';
  }
  const canEdit = $derived(!!editId && !!editDue && members.some(member => member.uid === editAssignee));
  function update(event: SubmitEvent) {
    event.preventDefault();
    if (!canEdit || pending || saving) return;
    pending = { action: 'updateTask', requestId: crypto.randomUUID(), id: editId, version: editVersion,
      status: editStatus, assigneeUid: editAssignee, dueDate: editDue };
    void submitPending();
  }
  async function submitPending() {
    if (!pending || saving || loading || !functions || !current()) return;
    const generation = actorGeneration, command = pending;
    saving = true; error = ''; notice = '';
    try {
      const call = httpsCallable<Command, { id: string; version: number; duplicate: boolean }>(functions, 'managePartnersWorkspace');
      await call(command);
      if (!sameActor(generation)) return;
      pending = null; resetCompose(); resetEdit(); notice = command.action === 'create' ? 'Saved to the private workspace.' : 'Task updated.';
      await load();
    } catch (e) {
      if (!sameActor(generation)) return;
      const reason = code(e);
      if (['permission-denied', 'unauthenticated'].includes(reason)) { failAccess(); return; }
      if (['invalid-argument', 'failed-precondition', 'already-exists', 'not-found', 'aborted'].includes(reason)) {
        pending = null;
        if (reason === 'aborted' || reason === 'not-found') { resetEdit(); await load(); }
        error = reason === 'aborted' ? 'This task changed. Its latest details are loaded; review and edit again.'
          : reason === 'failed-precondition' ? 'A record or partner needs review. Refresh before trying again.'
          : 'Unable to apply those details. Review and try again.';
      } else {
        error = 'The save could not be confirmed. Retry the same request to avoid duplicate records.';
      }
    } finally { if (sameActor(generation)) saving = false; }
  }
</script>

<section class="partners-workspace" aria-label="Partners Workspace">
  <header class="workspace-heading">
    <div><p class="eyebrow">PRIVATE LEADERSHIP WORKSPACE</p><h1>Partners Workspace</h1>
      <p class="subtitle">One place for company discussions, decisions and next steps.</p></div>
    <span class="security-badge">🔒 Partners only</span>
  </header>
  {#if !uid || denied}
    <div class="panel empty" role="status"><h2>Private workspace</h2><p>{error || 'Sign in with a verified Owner or Super Admin account.'}</p></div>
  {:else}
    <nav class="tabs" aria-label="Partners sections">
      {#each tabs as tab}
        <button type="button" disabled={saving || !!pending} class:selected={kind === tab.key} aria-current={kind === tab.key ? 'page' : undefined} onclick={() => selectTab(tab.key)}><span aria-hidden="true">{tab.icon}</span> {tab.label}</button>
      {/each}
    </nav>
    <div class="section-head">
      <div><h2>{headings[kind]}</h2><p class="muted">{entries.length} loaded{cursor ? ' · more available' : ''}</p></div>
      <div class="actions">
        <button class="secondary" type="button" disabled={loading || saving || !!pending} onclick={() => void load()}>Refresh</button>
        <button class="primary" type="button" disabled={loading || saving || !!pending || composing} onclick={startCreate}>{kind === 'tasks' ? '+ New task' : kind === 'decisions' ? '+ Decision' : '+ Post'}</button>
      </div>
    </div>
    {#if notice}<p class="notice" role="status">{notice}</p>{/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if pending && !saving}
      <div class="retry"><p>Save pending confirmation. Retrying uses the same request ID.</p><button class="primary" type="button" onclick={() => void submitPending()}>Retry same request</button></div>
    {/if}
    {#if composing}
      <form class="panel composer" onsubmit={create}>
        <h3>{kind === 'tasks' ? 'Create task' : kind === 'decisions' ? 'Record decision' : 'Share with partners'}</h3>
        <label>Title<input bind:value={title} maxlength="120" placeholder="Short, clear title" required disabled={saving || !!pending} /></label>
        <label>{kind === 'tasks' ? 'Details (optional)' : 'Details'}<textarea bind:value={body} maxlength="2400" rows="4" required={kind !== 'tasks'} placeholder="Add useful context" disabled={saving || !!pending}></textarea></label>
        {#if kind === 'tasks'}
          <div class="form-grid">
            <label>Assign to<select aria-label="Assign to" bind:value={assigneeUid} required disabled={saving || !!pending}><option value="">Choose verified partner</option>
              {#each members as member (member.uid)}<option value={member.uid}>{member.name}</option>{/each}
            </select></label>
            <label>Due date<input type="date" bind:value={dueDate} required disabled={saving || !!pending} /></label>
          </div>
          {#if !members.length}<p class="muted">No verified active partners are available to assign. Refresh your roster.</p>{/if}
        {/if}
        <div class="form-actions">
          <button type="button" class="secondary" disabled={saving || !!pending} onclick={resetCompose}>Cancel</button>
          <button type="submit" class="primary" disabled={!canCreate || loading || saving || !!pending}>{saving ? 'Saving…' : kind === 'tasks' ? 'Assign task' : kind === 'decisions' ? 'Save decision' : 'Publish post'}</button>
        </div>
      </form>
    {/if}
    {#if loading && !entries.length}
      <div class="panel empty" role="status">Loading private workspace…</div>
    {:else if !entries.length && !error}
      <div class="panel empty"><h3>{kind === 'tasks' ? 'No tasks yet' : kind === 'decisions' ? 'No decisions yet' : 'No posts yet'}</h3><p>{emptyCopy[kind]}</p></div>
    {:else}
      <div class="entry-list">
        {#each entries as entry (entry.id)}
          <article class="panel entry" aria-label={entry.title}>
            <header class="entry-heading"><div><h3>{entry.title}</h3><p class="byline">{entry.authorName} · {fmt(entry.createdAtMs)} IST</p></div>
              {#if entry.status}<span class="status" class:completed={entry.status === 'done'} class:in-progress={entry.status === 'in_progress'}>{statusLabels[entry.status]}</span>{/if}
            </header>
            {#if entry.body}<p class="entry-body">{entry.body}</p>{/if}
            {#if entry.kind === 'tasks'}
              <div class="task-meta"><span><strong>Assigned to</strong>{entry.assigneeName}</span><span><strong>Due</strong>{entry.dueDate ? fmtDate(entry.dueDate) : 'Not set'}</span></div>
              {#if entry.version > 1}<p class="byline">Updated by {entry.updatedByName} · {fmt(entry.updatedAtMs)} IST</p>{/if}
              {#if editId === entry.id}
                <form class="edit-form" onsubmit={update}>
                  <label>Status<select aria-label="Status" bind:value={editStatus} disabled={saving || !!pending}>
                    {#each Object.entries(statusLabels) as [value, label]}<option {value}>{label}</option>{/each}
                  </select></label>
                  <div class="form-grid">
                    <label>Assign to<select aria-label="Assign to" bind:value={editAssignee} required disabled={saving || !!pending}>
                      {#if !members.some(member => member.uid === editAssignee)}<option value={editAssignee} disabled>Choose an active partner</option>{/if}
                      {#each members as member (member.uid)}<option value={member.uid}>{member.name}</option>{/each}
                    </select></label>
                    <label>Due date<input type="date" bind:value={editDue} required disabled={saving || !!pending} /></label>
                  </div>
                  <div class="form-actions"><button class="secondary" type="button" disabled={saving || !!pending} onclick={resetEdit}>Cancel</button><button class="primary" type="submit" disabled={!canEdit || loading || saving || !!pending}>Save task</button></div>
                </form>
              {:else}
                <button class="secondary task-edit" type="button" disabled={loading || saving || !!pending} onclick={() => startEdit(entry)}>Edit task</button>
              {/if}
            {/if}
          </article>
        {/each}
      </div>
    {/if}
    {#if cursor}<button class="secondary load-more" type="button" disabled={loading || saving || !!pending} onclick={() => void load(true)}>{loading ? 'Loading…' : 'Load more'}</button>{/if}
    <footer>Available only to verified active Owner and Super Admin accounts. No WhatsApp messages are imported or sent.</footer>
  {/if}
</section>

<style>
  .partners-workspace{--ink:#292524;--muted:#78716c;--accent:#c2410c;--line:#e7e5e4;max-width:920px;margin:auto;color:var(--ink);display:grid;gap:14px;min-width:0}
  .workspace-heading{display:flex;gap:10px;justify-content:space-between;align-items:flex-start}
  h1,h2,h3,p{margin:0}h1{font-size:clamp(1.45rem,4vw,2.1rem);letter-spacing:-.04em}h2{font-size:1.13rem}h3{font-size:1rem}
  .eyebrow{font-size:.67rem;letter-spacing:.11em;font-weight:800;color:var(--accent);margin-bottom:4px}
  .subtitle,.muted,.byline,footer{color:var(--muted);font-size:.8rem;line-height:1.5}.subtitle{margin-top:4px}
  .security-badge{font-size:.74rem;color:#9a3412;background:#fff7ed;border:1px solid #fed7aa;border-radius:20px;padding:6px 9px;white-space:nowrap}
  .tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;padding:4px;background:#f5f5f4;border-radius:12px}
  button{min-height:42px;border-radius:9px;border:1px solid transparent;font:inherit;font-weight:700;cursor:pointer;line-height:1.15}
  button:disabled{cursor:not-allowed;opacity:.55}
  button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible{outline:3px solid #fed7aa;outline-offset:1px}
  .tabs button{background:transparent;color:#57534e;padding:8px 4px;font-size:.82rem}.tabs button.selected{background:#fff;color:#9a3412;box-shadow:0 1px 6px #29252412}
  .section-head,.entry-heading{display:flex;justify-content:space-between;gap:10px;align-items:flex-start;min-width:0}.actions,.form-actions{display:flex;gap:6px;flex-wrap:wrap}
  .primary{background:var(--accent);color:#fff;border-color:var(--accent);padding:8px 12px}.secondary{padding:8px 12px;border-color:var(--line);color:#44403c;background:#fff}
  .panel{background:white;border:1px solid var(--line);border-radius:14px;padding:14px;min-width:0;box-shadow:0 2px 10px #29252408}
  .composer,.entry,.entry-list,.edit-form{display:grid;gap:12px}.composer h3{color:#9a3412}.empty{text-align:center;padding:28px 12px;display:grid;gap:8px}.empty p{color:var(--muted);font-size:.85rem}
  label{display:grid;gap:4px;font-size:.85rem;font-weight:700;min-width:0}
  input,textarea,select{font:inherit;min-height:42px;border:1px solid #d6d3d1;border-radius:9px;padding:9px;color:var(--ink);background:#fff;width:100%;max-width:100%;box-sizing:border-box;min-width:0}
  textarea{resize:vertical}.form-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px}.form-actions{justify-content:flex-end}
  .entry-heading>div{min-width:0}.entry-heading h3,.entry-body,.byline{overflow-wrap:anywhere}.entry-body{white-space:pre-wrap;font-size:.94rem;line-height:1.55}
  .byline{margin-top:3px}.status{white-space:nowrap;border-radius:16px;padding:5px 8px;background:#fff7ed;color:#9a3412;font-size:.74rem;font-weight:800}
  .status.in-progress{background:#fef3c7;color:#92400e}.status.completed{background:#dcfce7;color:#166534}
  .task-meta{display:grid;grid-template-columns:1fr 1fr;gap:8px;background:#fafaf9;border-radius:9px;padding:9px;font-size:.86rem}
  .task-meta span{display:grid;gap:3px;min-width:0;overflow-wrap:anywhere}.task-meta strong{font-size:.73rem;color:var(--muted)}.task-edit{justify-self:start}
  .edit-form{border-top:1px solid var(--line);padding-top:12px}.notice,.error,.retry{border-radius:9px;padding:9px;font-size:.85rem}.notice{background:#dcfce7;color:#166534}.error{background:#fef2f2;color:#991b1b}.retry{background:#fff7ed;color:#9a3412;display:grid;gap:8px}
  .load-more{justify-self:center;margin:4px auto}footer{text-align:center;padding:5px 3px}
  @media(max-width:540px){.workspace-heading,.section-head{flex-wrap:wrap}.section-head .actions{margin-left:auto}.panel{padding:12px}.form-grid{grid-template-columns:1fr}.security-badge{font-size:.69rem}.tabs button{font-size:.78rem}}
</style>
