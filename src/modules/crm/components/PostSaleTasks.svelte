<script lang="ts">
  import { onMount } from 'svelte';
  import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
  import { auth, db, functions } from '../../../services/firebase/client';
  import { httpsCallable } from 'firebase/functions';
  type Task={id:string;saleId:string;invoiceNo:string;customerId:string;customerName:string;customerMobile:string;sourceChannel:string;dueAt:any;deliveredAt?:any;status:string;assignedToUid:string;assignedToName:string;productSummary:string;saleTotal:number;lastCallOutcome?:string;lastCallNotes?:string;callHistory?:any[]};
  let tasks=$state<Task[]>([]),loading=$state(true),saving=$state(false),error=$state(''),notice=$state(''),role=$state(''),uid='',selected=$state<Task|null>(null),outcome=$state('answered'),notes=$state(''),callback=$state(''),filter=$state('open'),callHistory=$state<any[]>([]);
  type CallPayload={saleId:string;requestId:string;outcome:string;notes:string;callbackAtMs:number|null};
  const pending=new Map<string,{uid:string;payload:CallPayload;callback:string}>();
  let locked=$state(false);
  let isManager=$derived(['super_admin','owner','manager','marketing'].includes(role));
  const money=(n:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(Number(n||0));
  function ms(v:any){return v?.toMillis?.()??(typeof v?.seconds==='number'?v.seconds*1000:0)}
  function dateLabel(v:any){return ms(v)?new Date(ms(v)).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}):'—'}
  function overdue(t:Task){return t.status!=='completed'&&ms(t.dueAt)>0&&ms(t.dueAt)<Date.now()}
  const visible=$derived(tasks.filter(t=>filter==='all'||(filter==='open'?t.status!=='completed':filter==='overdue'?overdue(t):t.status==='completed')).sort((a,b)=>ms(a.dueAt)-ms(b.dueAt)));
  const openCount=$derived(tasks.filter(t=>t.status!=='completed').length),overdueCount=$derived(tasks.filter(overdue).length);
  async function load(){
    if(!db||!auth?.currentUser){error='Sign in to view post-sale tasks.';loading=false;return}
    loading=true;error='';
    try{uid=auth.currentUser.uid;const p=await getDoc(doc(db,'users',uid));if(!p.exists()||p.data().status!=='active')throw new Error('An active staff profile is required.');role=String(p.data().role??'');
      const manager=['super_admin','owner','manager','marketing'].includes(role);
      const q=manager?query(collection(db,'sales'),where('crmFollowUp.status','in',['pending','in_progress','completed'])):query(collection(db,'sales'),where('crmFollowUp.assignedToUid','==',uid));
      const s=await getDocs(q);tasks=s.docs.flatMap(d=>{const v=d.data(),f=v.crmFollowUp;if(!f||typeof f!=='object')return[];return[{id:d.id,saleId:d.id,invoiceNo:String(v.invoiceNo??''),customerId:String(v.customerId??''),customerName:String(v.customerName??''),customerMobile:String(v.customerMobile??''),sourceChannel:String(f.sourceChannel??v.channel??''),dueAt:f.dueAt,deliveredAt:f.deliveredAt,status:String(f.status??'pending'),assignedToUid:String(f.assignedToUid??''),assignedToName:String(f.assignedToName??''),productSummary:String(f.productSummary??''),saleTotal:Number(f.saleTotal??v.total??0),lastCallOutcome:String(f.lastCallOutcome??''),lastCallNotes:String(f.lastCallNotes??''),callHistory:Array.isArray(f.callHistory)?f.callHistory:[]}]}).sort((a,b)=>ms(a.dueAt)-ms(b.dueAt));
    }catch(e){error=e instanceof Error?e.message:'Unable to load tasks.'}finally{loading=false}
  }
  async function openLog(t:Task){
    selected=t;outcome='answered';notes='';callback='';error='';notice='';locked=false;
    callHistory=[...(t.callHistory??[])].reverse();
    const p=pending.get(t.saleId);
    if(p&&p.uid===uid){outcome=p.payload.outcome;notes=p.payload.notes;callback=p.callback;locked=true;error='Earlier save was not confirmed. Retry unchanged to avoid a duplicate call.';}
    else if(p)pending.delete(t.saleId);
  }
  async function saveLog(){
    if(!functions||!selected||saving)return;
    const saleId=selected.saleId,operator=uid,old=pending.get(saleId);
    const missed=['no_answer','busy','switched_off'].includes(outcome);
    if(!missed&&notes.trim().length<2){error='Add a short note about the conversation.';return}
    if(notes.length>12000){error='Call notes cannot exceed 12,000 characters.';return}
    if(outcome==='callback'&&!callback){error='Select the callback date and time.';return}
    const callbackAtMs=callback?new Date(callback).getTime():null;
    if(!old&&callbackAtMs!==null&&(!Number.isFinite(callbackAtMs)||callbackAtMs<=Date.now())){error='Callback time must be in the future.';return}
    const payload:CallPayload=old?.uid===operator?old.payload:{saleId,requestId:crypto.randomUUID(),outcome,notes:notes.trim(),callbackAtMs};
    pending.set(saleId,{uid:operator,payload,callback});saving=true;error='';
    try{
      const result=await httpsCallable<CallPayload,{logged:boolean;completed:boolean}>(functions,'recordPostSaleCall')(payload);
      if(!result.data.logged)throw new Error('Call outcome not confirmed.');
      pending.delete(saleId);locked=false;if(uid!==operator)return;
      notice=result.data.completed?'Call logged and task completed.':payload.outcome==='callback'?'Callback scheduled.':'Call attempt recorded; task remains open.';
      selected=null;await load();
    }catch(e){
      const code=String((e as {code?:string})?.code??'');
      const definite=!old&&/invalid-argument|permission-denied|unauthenticated/.test(code);
      if(definite){pending.delete(saleId);locked=false;}else locked=true;
      error=e instanceof Error?e.message:'Unable to save call outcome.';
      if(locked)error+=' Retry unchanged to avoid a duplicate call.';
    }finally{saving=false}
  }
  onMount(()=>{ if(auth) return auth.onAuthStateChanged(()=>{void load()}); loading=false; });
</script>
<section class="post-sale-workspace">
  {#if error}<p class="message error">{error}</p>{/if}{#if notice}<p class="message success">{notice}</p>{/if}
  <div class="task-stats"><div><span>Open tasks</span><strong>{openCount}</strong></div><div><span>Overdue</span><strong class:danger={overdueCount>0}>{overdueCount}</strong></div><div><span>Completed</span><strong>{tasks.filter(t=>t.status==='completed').length}</strong></div></div>
  <div class="task-toolbar"><p>One follow-up task per eligible invoice. Repeat purchases get separate tasks.</p><select bind:value={filter} aria-label="Filter tasks"><option value="open">Open tasks</option><option value="overdue">Overdue</option><option value="completed">Completed</option><option value="all">All tasks</option></select></div>
  {#if loading}<div class="empty">Loading tasks…</div>{:else if !visible.length}<div class="empty">No matching post-sale tasks.</div>{:else}
    <div class="task-list">{#each visible as t (t.id)}<article class="task-card"><div class="task-top"><div><span class="channel">{t.sourceChannel==='online'?'ONLINE DELIVERY':'EXHIBITION'}</span><h3>{t.customerName||'Customer'}</h3><a href={'tel:'+t.customerMobile}>{t.customerMobile}</a></div><span class:overdue={overdue(t)} class:completed={t.status==='completed'} class="status">{t.status==='completed'?'Completed':overdue(t)?'Overdue':'Pending'}</span></div>
      <div class="task-meta"><span>Invoice <strong>{t.invoiceNo}</strong></span><span>Due <strong>{dateLabel(t.dueAt)}</strong></span><span>Value <strong>{money(t.saleTotal)}</strong></span></div>
      {#if t.sourceChannel==='online'}<p class="sub">Delivered: {dateLabel(t.deliveredAt)}</p>{/if}{#if t.productSummary}<p class="sub">{t.productSummary}</p>{/if}{#if isManager}<p class="sub">Assigned to: {t.assignedToName||t.assignedToUid}</p>{/if}{#if t.lastCallOutcome}<p class="sub">Last call: {t.lastCallOutcome.replaceAll('_',' ')} · {t.lastCallNotes||'No notes'}</p>{/if}
      {#if t.status!=='completed'}<button class="primary" onclick={()=>openLog(t)}>Log call / outcome</button>{/if}</article>{/each}</div>
  {/if}
  {#if selected}<div class="backdrop"><section class="modal" role="dialog" aria-modal="true" aria-label="Log post-sale call"><header><div><small>POST-SALE CALL</small><h3>{selected.customerName}</h3><p>{selected.invoiceNo} · {selected.customerMobile}</p></div><button class="close" onclick={()=>selected=null} disabled={saving}>×</button></header>
    {#if callHistory.length}<div class="history"><strong>Previous call history</strong>{#each callHistory as h,i (h.id??i)}<p><b>{String(h.outcome??'call').replaceAll('_',' ')}</b> · {h.createdAt?.toDate?.().toLocaleString('en-IN')??'Time unavailable'}<br/>{h.notes||'No notes'}{#if h.callbackAt}<br/>Callback: {h.callbackAt.toDate?.().toLocaleString('en-IN')??'Scheduled'}{/if}</p>{/each}</div>{/if}
    {#if error}<p class="message error" role="alert">{error}</p>{/if}
    <label>Call outcome<select bind:value={outcome} disabled={saving||locked}><option value="answered">Answered – experience checked</option><option value="interested">Interested in repeat purchase</option><option value="not_interested">Not interested</option><option value="no_answer">No answer</option><option value="busy">Busy</option><option value="switched_off">Switched off</option><option value="callback">Customer requested callback</option></select></label>
    <label>Call notes {#if !['no_answer','busy','switched_off'].includes(outcome)}*{/if}<textarea bind:value={notes} rows="3" disabled={saving||locked} maxlength="12000" placeholder="Product experience, usage guidance, questions, saved contact number…"></textarea></label>
    {#if outcome==='callback'}<label>Callback date & time *<input type="datetime-local" bind:value={callback} disabled={saving||locked}/></label>{/if}
    <footer><button class="secondary" onclick={()=>selected=null} disabled={saving}>Cancel</button><button class="primary" onclick={saveLog} disabled={saving}>{saving?'Saving…':'Save call outcome'}</button></footer>
  </section></div>{/if}
</section>
<style>
.post-sale-workspace{display:grid;gap:14px}.task-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.task-stats>div{padding:14px;background:#fff;border:1px solid #e4ebe3;border-radius:12px;display:grid;gap:5px}.task-stats span,.task-toolbar p,.task-meta,.sub{font-size:12px;color:#68776d}.task-stats strong{font-size:23px;color:#264f3b}.task-stats strong.danger{color:#b42318}.task-toolbar{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.task-toolbar p{margin:0}.task-toolbar select,.modal select,.modal input,.modal textarea{padding:10px;border:1px solid #d9e2da;border-radius:8px;background:#fff;color:#26372c;max-width:100%}.task-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px}.task-card{background:#fff;border:1px solid #e1e9e2;border-radius:13px;padding:15px;display:grid;gap:11px}.task-top{display:flex;justify-content:space-between;gap:10px}.task-top h3{margin:5px 0 2px;font-size:17px}.task-top a{font-size:13px;color:#315d45}.channel,.status{font-size:10px;font-weight:800;color:#42634d}.status{border-radius:20px;padding:5px 8px;background:#edf4ed;height:max-content}.status.overdue{background:#fff0ed;color:#b42318}.status.completed{background:#e8f5ed;color:#26734d}.task-meta{display:flex;gap:12px;flex-wrap:wrap}.task-meta strong{color:#34463a}.sub{margin:0}.primary,.secondary{border:0;border-radius:8px;padding:10px 13px;font-weight:700;cursor:pointer}.primary{background:#285b45;color:#fff}.secondary{background:#edf2ed;color:#344b3a}.empty{padding:28px;text-align:center;background:#fff;border:1px dashed #cad8cb;border-radius:12px;color:#718075}.backdrop{position:fixed;inset:0;z-index:1000;background:#14251dcc;display:grid;place-items:center;padding:16px}.modal{width:min(100%,520px);background:#fff;border-radius:16px;padding:20px;display:grid;gap:14px;box-shadow:0 18px 55px #0003}.modal header,.modal footer{display:flex;justify-content:space-between;gap:10px}.modal h3{margin:3px 0}.modal p{font-size:12px;color:#68776d;margin:0}.modal small{font-size:10px;letter-spacing:.08em;color:#65816d}.history{padding:10px;background:#f5f8f4;border-radius:9px;max-height:150px;overflow:auto}.history strong{font-size:12px}.history p{margin:8px 0;font-size:11px;line-height:1.5}.modal label{display:grid;gap:6px;font-size:12px;font-weight:700;color:#415348}.modal footer{justify-content:flex-end}.close{border:0;background:#eef2ee;border-radius:50%;width:32px;height:32px;font-size:22px;cursor:pointer}.message{padding:10px 12px;border-radius:8px;margin:0;font-size:13px}.message.error{background:#fff0ed;color:#a12a20}.message.success{background:#edf7ef;color:#27623d}@media(max-width:560px){.task-stats{gap:6px}.task-stats>div{padding:10px}.task-stats strong{font-size:19px}.task-meta{display:grid;gap:5px}}
</style>