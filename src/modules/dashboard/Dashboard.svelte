<script lang="ts">
 import { onMount } from 'svelte';
 import WorkspaceIcon from '../../components/WorkspaceIcon.svelte';
 import {dashboardDisplayReadCache} from '../../services/firebase/displayReadCache';
 import type {VerifiedStaffSession} from '../../services/firebase/verifiedStaffSession';
 import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
 import { db } from '../../services/firebase/client';
 import CashierShiftPanel from '../pos/CashierShiftPanel.svelte';
 import CounterHandoverExceptions from '../hr/CounterHandoverExceptions.svelte';
 import type {ModuleKey} from '../../permissions/rbac';
 import type {dailyActionsFor,workspaceGroupsFor} from '../../app/workspaceNavigation';
 type HomeAction='menu'|ModuleKey;
 let {canViewSales=false,canViewCrm=false,canViewInventory=false,canViewCustomerLedger=false,canViewReports=false,canViewDispatch=false,canViewDispatchWorkspace=false,canViewPurchases=false,canViewHr=false,canViewInventoryAudit=false,canViewBooks=false,canViewWhatsApp=false,canViewPos=false,canViewCustomers=false,canViewProducts=false,canViewSupplierLedger=false,canViewExpenses=false,canViewAppOrders=false,canViewSettings=false,currentName='',roleLabel='',verifiedSession=undefined,dailyActions=[],workspaceGroups=[],onNavigate,onDuesNavigate,showLegacyDashboard=true}:{
  canViewSales?:boolean;canViewCrm?:boolean;canViewInventory?:boolean;canViewCustomerLedger?:boolean;canViewReports?:boolean;canViewDispatch?:boolean;canViewDispatchWorkspace?:boolean;canViewPurchases?:boolean;canViewHr?:boolean;canViewInventoryAudit?:boolean;canViewBooks?:boolean;canViewWhatsApp?:boolean;canViewPos?:boolean;canViewCustomers?:boolean;canViewProducts?:boolean;canViewSupplierLedger?:boolean;canViewExpenses?:boolean;canViewAppOrders?:boolean;canViewSettings?:boolean;currentName?:string;roleLabel?:string;verifiedSession?:VerifiedStaffSession|null;dailyActions?:ReturnType<typeof dailyActionsFor>;workspaceGroups?:ReturnType<typeof workspaceGroupsFor>;onNavigate?:(key:HomeAction)=>void;onDuesNavigate?:()=>void;showLegacyDashboard?:boolean
 }=$props();
 type Card={label:string;value:string;note:string;action:HomeAction;icon:string;count?:number;partial?:boolean};
 type Quick={label:string;icon:string;action:HomeAction};
 const fmt=(v:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(v);
 const dateLabel=()=>new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',weekday:'short',day:'numeric',month:'short'}).format(new Date());
 const dateKey=()=>{const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value]));return parts.year+'-'+parts.month+'-'+parts.day;};
 const nonnegative=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?Math.max(0,v):0;
 const go=(key:HomeAction)=>onNavigate?.(key);
 let online=$state(typeof navigator!=='undefined'?navigator.onLine:true);
 let refreshing=$state(false),loadedAt=$state(''),reusedSummary=$state(false),cards=$state<Card[]>([]),generation=0;
 let date=$state(dateLabel());
 const quick=$derived(dailyActions.map(item=>({label:item.label,icon:item.icon,action:item.key})));
 const groups=$derived(workspaceGroups.map(group=>({title:group.label,icon:group.icon,items:group.items.map(item=>({label:item.label,icon:group.icon,action:item.key}))})));
 const attention=$derived(cards.filter(c=>c.count!==undefined&&c.count>0&&['whatsappInbox','inventory','fulfilment','books'].includes(c.action)));
 function metricEligible(card:Card){return card.action==='sales'?canViewSales:card.action==='customerLedger'?canViewSales&&canViewCustomerLedger:card.action==='fulfilment'?canViewDispatch:card.action==='inventory'?canViewInventory&&canViewInventoryAudit:card.action==='whatsappInbox'?canViewWhatsApp:card.action==='books'?canViewBooks:false;}
 const visibleCards=$derived(cards.filter(metricEligible));
 const overview=$derived(visibleCards.filter(c=>c.action!=='whatsappInbox'&&c.action!=='books').slice(0,4));
 async function loadSummary(force=false){
  const version=++generation;if(!db)return;
  // AppShell supplies null until server confirmation, or when access is lost.
  if(!online||verifiedSession===null){cards=[];loadedAt='';refreshing=false;reusedSummary=false;return;}
  const day=dateKey(),capabilities=[canViewSales,canViewDispatch,canViewCustomerLedger,canViewInventory,canViewInventoryAudit,canViewWhatsApp,canViewBooks];
  const key=online?dashboardDisplayReadCache.key(verifiedSession??null,day,capabilities):null;
  if(force)dashboardDisplayReadCache.clear();
  const revision=dashboardDisplayReadCache.revision(),cached=force?null:dashboardDisplayReadCache.get(key);
  date=dateLabel();reusedSummary=!!cached;
  if(cached){cards=cached.cards as Card[];loadedAt=cached.loadedAt;refreshing=false;return;}
  refreshing=true;loadedAt='';cards=[];
  let confirmed=true;
  const checked=<T extends {metadata?:{fromCache:boolean;hasPendingWrites:boolean}}>(snapshot:T)=>{if(snapshot.metadata?.fromCache!==false||snapshot.metadata?.hasPendingWrites!==false)confirmed=false;return snapshot;};
  const jobs:Promise<Card>[]=[];
  const firestore=db;
  const safe=(label:string,action:HomeAction,icon:string,fn:()=>Promise<Card>)=>jobs.push(fn().catch(()=>{confirmed=false;return {label,action,icon,value:'—',note:'Unavailable · open module'};}));
  if(canViewSales)safe('Sales today','sales','₹',async()=>{
   const snapshot=checked(await getDocs(query(collection(firestore,'sales'),where('saleDate','==',dateKey()),limit(201))));
   const sales=snapshot.docs.filter(d=>String(d.data().status??'').toLowerCase()==='completed');
   const sum=sales.reduce((n,d)=>n+nonnegative(d.data().total??d.data().subtotal),0);
   const partial=snapshot.size>=201;
   return {label:'Sales today',action:'sales',icon:'₹',value:fmt(sum),note:partial?'Sample · first 201 records':sales.length+' completed invoices',partial};
  });
  if(canViewDispatch)safe('Open dispatch','fulfilment','⇢',async()=>{
   const snapshot=checked(await getDocs(query(collection(firestore,'dispatchOrders'),limit(201))));
   const count=snapshot.docs.filter(d=>!['delivered','completed','cancelled','returned'].includes(String(d.data().status??'pending').toLowerCase())).length;
   const partial=snapshot.size>=201;
   return {label:'Open dispatch',action:'fulfilment',icon:'⇢',value:String(count)+(partial?'+':''),note:partial?'Sample · open queue':'Needs fulfilment',count,partial};
  });
  if(canViewSales&&canViewCustomerLedger)safe('Recorded dues','customerLedger','₹',async()=>{
   const snapshot=checked(await getDocs(query(collection(firestore,'sales'),where('balanceDue','>',0),limit(201))));
   const dues=snapshot.docs.filter(d=>String(d.data().status??'').toLowerCase()==='completed');
   const total=dues.reduce((n,d)=>n+nonnegative(d.data().balanceDue),0);
   const partial=snapshot.size>=201;
   return {label:'Recorded dues',action:'customerLedger',icon:'₹',value:fmt(total),note:partial?'Sample · first 201 records':'Recorded positive balances',partial};
  });
  if(canViewInventory&&canViewInventoryAudit)safe('Low-stock products','inventory','◇',async()=>{
   const [products,batches]=await Promise.all([getDocs(query(collection(firestore,'products'),limit(501))),getDocs(query(collection(firestore,'inventoryBatches'),where('remainingQty','>',0),limit(501)))]);
   checked(products);checked(batches);const totals=new Map<string,number>();const today=dateKey();
   for(const d of batches.docs){const b=d.data();if(b.status==='active'&&(!b.expiryDate||String(b.expiryDate)>=today)){const id=String(b.productId??'');totals.set(id,(totals.get(id)??0)+nonnegative(b.remainingQty));}}
   const count=products.docs.filter(d=>{const p=d.data(),reorder=nonnegative(p.reorderLevel);return p.status==='active'&&reorder>0&&(totals.get(d.id)??0)<=reorder;}).length;
   const partial=products.size>=501||batches.size>=501;
   // Incomplete batch sampling can undercount stock: never label it as a definite low-stock count.
   return {label:'Low-stock products',action:'inventory',icon:'◇',value:partial?'—':String(count),note:partial?'Stock sample incomplete · review':'At or below reorder level',count:partial?undefined:count,partial};
  });
  if(canViewWhatsApp)safe('Unread conversations','whatsappInbox','◉',async()=>{
   const snapshot=checked(await getDocs(query(collection(firestore,'whatsappConversations'),orderBy('updatedAt','desc'),limit(75))));
   const count=snapshot.docs.filter(d=>nonnegative(d.data().unreadCount)>0&&d.data().archived!==true).length;
   return {label:'Unread conversations',action:'whatsappInbox',icon:'◉',value:String(count)+(snapshot.size>=75?'+':''),note:snapshot.size>=75?'Recent 75 conversations':'Open WhatsApp inbox',count,partial:snapshot.size>=75};
  });
  if(canViewBooks)safe('Cash shifts to review','books','▣',async()=>{
   const snapshot=checked(await getDocs(query(collection(firestore,'cashierShifts'),where('status','==','pending_review'),limit(101))));
   return {label:'Cash shifts to review',action:'books',icon:'▣',value:String(snapshot.size)+(snapshot.size>=101?'+':''),note:'Awaiting reconciliation',count:snapshot.size,partial:snapshot.size>=101};
  });
  const result=await Promise.all(jobs);
  if(version!==generation)return;
  cards=result;refreshing=false;loadedAt=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'}).format(new Date());
  if(confirmed&&online&&day===dateKey()&&key===dashboardDisplayReadCache.key(verifiedSession??null,day,capabilities))dashboardDisplayReadCache.put(key,{cards:result,loadedAt},revision);
 }
 $effect(()=>{void [canViewSales,canViewDispatch,canViewCustomerLedger,canViewInventory,canViewInventoryAudit,canViewWhatsApp,canViewBooks,currentName,roleLabel,verifiedSession,online];void loadSummary();return()=>{generation++;};});
 onMount(()=>{const update=()=>online=navigator.onLine;window.addEventListener('online',update);window.addEventListener('offline',update);return()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update);};});
</script>
<div class="command-centre">
 <header class="command-header">
  <div class="command-brand"><span class="brand-tile" aria-hidden="true">W</span><div><strong>WELLWITH OS</strong><small>{roleLabel||'Workspace'}</small></div></div>
  <div class="header-actions"><span class="network-pill" class:offline={!online}><i></i>{online?'Online':'Offline'}</span><button class="profile-tile" aria-label="Account and all modules" onclick={()=>go('menu')}>{currentName?currentName.charAt(0).toUpperCase():'W'}</button></div>
 </header>
 <div class="welcome-line">
  <div><h1>Dashboard</h1><p>{currentName?'Hello, '+currentName.split(' ')[0]+'. ':''}Here is what needs your attention.</p></div>
  <div class="dashboard-heading-actions">
   <span class="network-pill desktop-network" class:offline={!online}><i></i>{online?'Online':'Offline'}</span>
   <span class="dashboard-today"><WorkspaceIcon name="calendar" size={15}/>{date}</span>
   <button class="refresh-button" disabled={refreshing} onclick={()=>loadSummary(true)} aria-label="Refresh dashboard"><WorkspaceIcon name="refresh" size={19}/><span>Refresh</span></button>
  </div>
 </div>
 {#if canViewPos}<CounterHandoverExceptions {roleLabel}/><section class="cashier-compact" aria-label="Cashier shift management"><CashierShiftPanel /></section>{/if}
 {#if overview.length||refreshing}
 <section class="overview-section" aria-label="Today overview">
  <div class="command-section-head"><h2>At a glance</h2><span>{refreshing?'Updating…':loadedAt?(reusedSummary?'Last checked ':'Updated ')+loadedAt:''}</span></div>
  {#if refreshing}<div class="metric-grid"><div class="metric-card skeleton" aria-label="Loading metrics"></div><div class="metric-card skeleton"></div></div>{:else}<div class="metric-grid">{#each overview as metric}<button class="metric-card" onclick={()=>metric.action==='customerLedger'&&onDuesNavigate?onDuesNavigate():go(metric.action)}><span class="metric-label"><WorkspaceIcon name={metric.action} size={16}/>{metric.label}</span><strong>{metric.value}</strong><small>{metric.note}</small></button>{/each}</div>{/if}
 </section>{/if}
 <div class="command-section-head"><h2>Daily actions</h2><button class="text-link" onclick={()=>go('menu')}>All modules</button></div>
 <section aria-label="Quick actions" class="action-strip">
  {#each quick as action,index}<button class:featured={index===0} onclick={()=>go(action.action)}><span class="action-icon" aria-hidden="true"><WorkspaceIcon name={action.icon} size={20}/></span><b>{#each action.label.split(' ') as word,index}{#if index>0}{' '}{/if}<span class="action-word">{word}</span>{/each}</b><i class="action-chevron" aria-hidden="true"><WorkspaceIcon name="chevron" size={16}/></i></button>{/each}
 </section>
 <div class="operations-grid" class:no-attention={!attention.length&&!visibleCards.some(c=>c.action==='whatsappInbox'||c.action==='books')}>
 {#if attention.length||visibleCards.some(c=>c.action==='whatsappInbox'||c.action==='books')}
 <section class="attention-section operations-panel" aria-label="Needs attention">
  <div class="panel-heading"><div><h2>Needs attention</h2><p>{attention.length?attention.length+' work areas':'Check work queues'}</p></div></div>
  <div class="attention-list">{#each visibleCards.filter(c=>attention.includes(c)||['whatsappInbox','books'].includes(c.action)) as item}<button onclick={()=>go(item.action)}><span class="attention-icon" aria-hidden="true"><WorkspaceIcon name={item.action} size={18}/></span><span class="attention-copy"><b>{item.label}</b><small>{item.note}</small></span><strong class:attention-count={Number(item.count)>0}>{item.value}</strong><span class="chevron" aria-hidden="true"><WorkspaceIcon name="chevron" size={15}/></span></button>{/each}</div>
 </section>{/if}
 <section class="modules-section operations-panel" aria-label="All modules"><div class="panel-heading"><div><h2>Workspaces</h2><p>{groups.length} available workspaces</p></div><button class="text-link" onclick={()=>go('menu')}>Browse</button></div>
  <div class="workspace-grid">{#each groups as group}<details class="module-group"><summary><span class="workspace-card-title"><i aria-hidden="true"><WorkspaceIcon name={group.title} size={18}/></i><span class="workspace-name">{group.title}</span></span><span class="workspace-count"><span>{group.items.length} {group.items.length===1?'module':'modules'}</span><i aria-hidden="true"><WorkspaceIcon name="chevron" size={14}/></i></span></summary><div class="module-links">{#each group.items as item}<button onclick={()=>go(item.action)}><span class="module-link-icon" aria-hidden="true"><WorkspaceIcon name={item.icon} size={17}/></span><span class="module-link-label">{item.label}</span><i aria-hidden="true"><WorkspaceIcon name="chevron" size={15}/></i></button>{/each}</div></details>{/each}</div>
 </section>
 </div>
 <p class="command-footnote">Network status reflects device connectivity. Dashboard figures are read-only, bounded summaries; open the relevant workspace for full records.</p>
</div>
<style>
 .command-centre{--calm-ink:#25382d;--calm-muted:#52645a;--calm-sage:#34664c;--calm-green:#24563b;--calm-soft:#e6efe7;--calm-canvas:#f8faf7;--calm-line:#dfe7df;box-sizing:border-box;width:100%;max-width:1280px;margin:0 auto;padding:0 2px 20px;color:var(--calm-ink);min-width:0;font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;line-height:1.45}
 .command-centre button,.command-centre summary{font-family:inherit;cursor:pointer}
 .command-header{display:none;justify-content:space-between;align-items:center;gap:10px;padding:0 0 10px;border-bottom:1px solid var(--calm-line)}
 .command-brand,.header-actions{display:flex;align-items:center;gap:8px;min-width:0}.command-brand>div{min-width:0}.command-brand strong{display:block;font-weight:700;font-size:.875rem;white-space:nowrap;letter-spacing:.015em}.command-brand small{display:block;color:var(--calm-muted);font-size:.75rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .brand-tile,.profile-tile{width:32px;height:32px;flex:0 0 32px;border-radius:8px;display:grid;place-items:center;font-weight:650;background:var(--calm-sage);color:#fff;font-size:18px}.profile-tile{width:44px;height:44px;flex:0 0 44px;background:#dce9dc;color:var(--calm-green);border:0}
 .network-pill{display:flex;align-items:center;gap:5px;font-size:.75rem;font-weight:550;background:#e8f3e9;color:#315d45;border-radius:999px;padding:5px 7px;white-space:nowrap}.network-pill i{width:6px;height:6px;border-radius:50%;background:#387a50}.network-pill.offline{background:#fff0e5;color:#8a4420}.offline i{background:#ad5e2b}
 /* Desktop account/sign-out remains in AppShell and mobile uses its existing account control. */
 .desktop-network{display:none}@media(min-width:651px){.desktop-network{display:flex}}
 .welcome-line{display:flex;align-items:center;justify-content:space-between;margin:0 0 20px;gap:15px}.welcome-line>div{min-width:0}.welcome-line h1{font:650 1.75rem/1.2 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif!important;letter-spacing:-.035em;margin:0!important;overflow-wrap:normal;word-break:normal}.welcome-line p{font-size:.875rem;color:var(--calm-muted);margin:5px 0 0;line-height:1.4}
 .dashboard-heading-actions{display:flex;align-items:center;justify-content:flex-end;gap:9px;flex-shrink:0}.dashboard-today,.refresh-button{display:flex;align-items:center;justify-content:center;gap:7px;border:1px solid var(--calm-line);border-radius:7px;padding:7px 11px;font-size:.875rem;line-height:1.3;background:white;color:var(--calm-green);min-height:44px;text-align:center}.dashboard-today{color:var(--calm-muted);min-height:38px}.refresh-button{font-weight:550}.refresh-button:hover{border-color:#99b4a1;background:#f6faf5}
 .overview-section,.cashier-compact{margin:0 0 23px;min-width:0}
 .command-section-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0 0 10px}.command-section-head h2,.panel-heading h2{font:650 1.0625rem/1.3 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;margin:0;letter-spacing:-.01em;color:var(--calm-ink)}.command-section-head>span,.panel-heading p{font-size:.75rem;color:var(--calm-muted);text-align:right}.panel-heading p{text-align:left;margin:2px 0 0}
 .metric-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:11px;margin:0}.metric-card{display:flex;flex-direction:column;justify-content:center;gap:5px;text-align:left;min-width:0;min-height:104px;border:1px solid var(--calm-line);border-radius:10px;padding:13px 15px;background:#fff;color:var(--calm-ink);box-shadow:none}.metric-card:hover{border-color:#9bb7a1}.metric-label{display:flex;align-items:center;gap:6px;min-width:0;color:var(--calm-muted);font-size:.8125rem;font-weight:550;line-height:1.3}.metric-label :global(svg){color:#587963;flex:none}.metric-card strong{font:650 clamp(19px,2.1vw,26px)/1.25 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;margin:0!important;letter-spacing:-.035em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;color:var(--calm-ink)}.metric-card small{font-size:.75rem;line-height:1.3;color:var(--calm-muted)}.metric-card.skeleton{background:linear-gradient(110deg,#eef3ee,#fff,#eef3ee)}
 .action-strip{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;margin:0 0 24px}.action-strip button{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:10px;padding:11px 13px;min-height:62px;text-align:left;min-width:0;border:1px solid var(--calm-line);border-radius:10px;background:white;color:var(--calm-ink)}.action-strip button:hover{background:#f1f7f1;border-color:#a8c3b0}.action-strip button.featured{border-color:#bbd4c1;background:#f5faf5}.action-strip button .action-icon{width:34px;height:34px;display:grid;place-items:center;border-radius:7px;background:#edf4ee;color:#417252}.action-strip button.featured .action-icon{background:var(--calm-sage);color:white}.action-strip b{font-size:.875rem;line-height:1.3;font-weight:600;white-space:normal;overflow-wrap:normal;word-break:normal;hyphens:none;min-width:0}.action-chevron{color:#75877a;display:grid;place-items:center}
 .operations-grid{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:15px;align-items:start}.operations-grid.no-attention{grid-template-columns:minmax(0,1fr)}.operations-panel{background:white;border:1px solid var(--calm-line);border-radius:10px;min-width:0;overflow:hidden}.panel-heading{padding:14px 15px 12px;border-bottom:1px solid #ebf0eb;display:flex;align-items:center;justify-content:space-between;gap:10px}
 .attention-list button{border:0;border-bottom:1px solid #ebf0eb;background:none;width:100%;display:flex;align-items:center;gap:10px;padding:12px 14px;text-align:left;color:var(--calm-ink);min-height:62px}.attention-list button:last-child{border-bottom:0}.attention-list button:hover,.module-group summary:hover{background:#f6faf5}.attention-icon{background:#eef4ee;border-radius:7px;display:grid;place-items:center;width:32px;height:32px;color:#417252;flex:none}.attention-copy{flex:1;min-width:0;display:grid;gap:2px}.attention-copy b{font-size:.875rem;font-weight:600;line-height:1.25}.attention-copy small{font-size:.75rem;color:var(--calm-muted)}.attention-list strong{font-size:.8125rem;line-height:1.3;white-space:nowrap;background:var(--calm-soft);color:var(--calm-green);border-radius:5px;padding:4px 8px;font-weight:650;font-variant-numeric:tabular-nums}.attention-list strong.attention-count{color:#795018;background:#fff5e4}.chevron{color:#6c8071;flex:none;display:grid;place-items:center}
 .workspace-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:0}.module-group{border-bottom:1px solid #ebf0eb;min-width:0;overflow:hidden}.module-group:last-child{border:0}.module-group summary{list-style:none;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;padding:9px 14px;gap:8px;font-size:.875rem;min-height:44px;box-sizing:border-box}.module-group summary::-webkit-details-marker{display:none}.module-group summary .workspace-card-title{color:var(--calm-ink);font-weight:600;display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:9px;min-width:0}.module-group summary .workspace-name{color:inherit;font:inherit;line-height:1.3;white-space:normal;overflow-wrap:normal;word-break:normal;hyphens:none}.workspace-card-title i{color:var(--calm-sage);display:grid;place-items:center;width:22px;height:23px;flex:none}.workspace-count{display:flex;gap:6px;align-items:center;white-space:nowrap;color:var(--calm-muted);font-size:.75rem;font-weight:500}.workspace-count i{display:grid;place-items:center}.module-group[open] .workspace-count i{transform:rotate(90deg)}
 .module-links{display:grid;grid-template-columns:minmax(0,1fr);gap:3px;padding:5px 9px 8px 24px;background:#f5f8f4}.module-links button{display:flex;align-items:center;gap:8px;min-height:44px;border:0;background:transparent;border-radius:6px;padding:7px 8px;text-align:left;color:var(--calm-ink);font-size:.8125rem;font-weight:550;min-width:0;white-space:normal;overflow-wrap:normal;word-break:normal}.module-links button:hover{background:var(--calm-soft)}.module-link-icon{display:grid;place-items:center;color:var(--calm-sage);flex:none}.module-link-label{flex:1;min-width:0}.module-links button i{display:grid;place-items:center;color:#6b8371;flex:none}
 .action-word{display:inline-block;white-space:nowrap}
 .text-link{background:none;border:0;color:var(--calm-green);font-size:.8125rem;font-weight:650;padding:4px;cursor:pointer;min-height:44px;white-space:nowrap}.text-link:hover{text-decoration:underline}
 .cashier-compact :global(.shift-panel){margin:0!important;box-shadow:none!important;border-radius:10px;border:1px solid #d2e4d4;background:#e6efe7}.cashier-compact :global(.shift-heading){display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:center;gap:8px;min-height:60px;padding:10px 14px;background:#e6efe7;color:var(--calm-green);border-radius:10px}.cashier-compact :global(.shift-heading > span:first-child){min-width:0;gap:3px;overflow-wrap:normal;word-break:normal}.cashier-compact :global(.shift-heading b){font-size:.875rem;line-height:1.2;overflow-wrap:normal}.cashier-compact :global(.shift-heading small){font-size:.75rem;line-height:1.25;overflow-wrap:normal}.cashier-compact :global(.shift-state){padding:4px 7px;font-size:.6875rem;white-space:nowrap}.cashier-compact :global(.shift-chevron){width:27px;height:27px;flex:none;font-size:18px}
 .command-footnote{font-size:.75rem;color:var(--calm-muted);line-height:1.5;margin:22px 0 0}.command-centre button:focus-visible,.command-centre summary:focus-visible{outline:2px solid #34664c;outline-offset:2px}.command-centre button:disabled{opacity:.6;cursor:wait}
 @media(max-width:1050px){.desktop-network{display:flex}.metric-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.operations-grid{grid-template-columns:minmax(0,1fr)}.action-strip button{grid-template-columns:auto minmax(0,1fr)}.action-chevron{display:none}}
 @media(max-width:650px){
  .desktop-network{display:none}.command-centre{padding:0 3px 16px}.command-header{display:flex;padding:0 0 10px;margin:0 0 13px}.command-brand strong{font-size:.8125rem}.command-brand small{font-size:.75rem}.welcome-line{align-items:flex-start;margin-bottom:15px;gap:7px}.welcome-line h1{font-size:1.4375rem!important}.welcome-line p{font-size:.75rem}.dashboard-heading-actions{gap:5px;flex-wrap:wrap;max-width:45%;min-width:0}.dashboard-today{font-size:.75rem;min-height:32px;padding:5px 6px;white-space:nowrap}.refresh-button{padding:7px;min-width:44px;min-height:44px}.refresh-button span{display:none}.overview-section,.cashier-compact{margin-bottom:19px}.command-section-head{margin-bottom:8px}.command-section-head h2,.panel-heading h2{font-size:1rem}.metric-grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,max(8.5rem,calc((100% - 8px)/2))),1fr));gap:8px}.metric-card{padding:10px;min-height:90px;gap:5px}.metric-card strong{font-size:1.375rem;line-height:1.15}.metric-label{font-size:.75rem}.metric-card small{font-size:.75rem}.action-strip{grid-template-columns:repeat(auto-fit,minmax(min(100%,max(8.5rem,calc((100% - 8px)/2))),1fr));gap:8px;margin-bottom:20px}.action-strip button{gap:7px;min-height:54px;padding:8px;grid-template-columns:auto minmax(0,1fr)}.action-strip button .action-icon{width:29px;height:29px}.action-strip button .action-icon :global(svg){width:18px;height:18px}.action-strip b{font-size:.8125rem}.operations-grid{grid-template-columns:minmax(0,1fr);gap:12px}.panel-heading{padding:12px}.attention-list button{min-height:56px;padding:11px 12px;gap:8px}.attention-icon{width:28px;height:28px}.attention-copy b{font-size:.8125rem}.attention-list strong{padding:3px 6px}.module-group summary{min-height:44px;padding:8px 12px}.module-group summary .workspace-card-title{gap:7px}.workspace-count{gap:4px}.cashier-compact :global(.shift-heading){padding:7px 9px;column-gap:5px;row-gap:2px;min-height:56px}.cashier-compact :global(.shift-heading > span:first-child){display:contents}.cashier-compact :global(.shift-heading b){grid-column:1;grid-row:1;font-size:.8125rem}.cashier-compact :global(.shift-heading small){grid-column:1/-1;grid-row:2}.cashier-compact :global(.shift-state){grid-column:2;grid-row:1}.cashier-compact :global(.shift-chevron){grid-column:3;grid-row:1}.command-footnote{margin-top:17px}
 }
 @media(max-width:380px){.dashboard-today :global(svg){display:none}.workspace-count span{font-size:.6875rem}}
</style>
