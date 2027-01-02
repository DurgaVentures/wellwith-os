<script lang="ts">
 import { onMount } from 'svelte';
 import {dashboardDisplayReadCache} from '../../services/firebase/displayReadCache';
 import type {VerifiedStaffSession} from '../../services/firebase/verifiedStaffSession';
 import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
 import { db } from '../../services/firebase/client';
 import CashierShiftPanel from '../pos/CashierShiftPanel.svelte';
 import CounterHandoverExceptions from '../hr/CounterHandoverExceptions.svelte';
 import type {ModuleKey} from '../../permissions/rbac';
 import type {dailyActionsFor,workspaceGroupsFor} from '../../app/workspaceNavigation';
 type HomeAction='menu'|ModuleKey;
 let {canViewSales=false,canViewCrm=false,canViewInventory=false,canViewCustomerLedger=false,canViewReports=false,canViewDispatch=false,canViewDispatchWorkspace=false,canViewPurchases=false,canViewHr=false,canViewInventoryAudit=false,canViewBooks=false,canViewWhatsApp=false,canViewPos=false,canViewCustomers=false,canViewProducts=false,canViewSupplierLedger=false,canViewExpenses=false,canViewAppOrders=false,canViewSettings=false,currentName='',roleLabel='',verifiedSession=undefined,dailyActions=[],workspaceGroups=[],onNavigate,showLegacyDashboard=true}:{
  canViewSales?:boolean;canViewCrm?:boolean;canViewInventory?:boolean;canViewCustomerLedger?:boolean;canViewReports?:boolean;canViewDispatch?:boolean;canViewDispatchWorkspace?:boolean;canViewPurchases?:boolean;canViewHr?:boolean;canViewInventoryAudit?:boolean;canViewBooks?:boolean;canViewWhatsApp?:boolean;canViewPos?:boolean;canViewCustomers?:boolean;canViewProducts?:boolean;canViewSupplierLedger?:boolean;canViewExpenses?:boolean;canViewAppOrders?:boolean;canViewSettings?:boolean;currentName?:string;roleLabel?:string;verifiedSession?:VerifiedStaffSession|null;dailyActions?:ReturnType<typeof dailyActionsFor>;workspaceGroups?:ReturnType<typeof workspaceGroupsFor>;onNavigate?:(key:HomeAction)=>void;showLegacyDashboard?:boolean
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
  <div class="command-brand"><span class="brand-tile">W</span><div><strong>WELLWITH OS</strong><small>{date} · {roleLabel||'Workspace'}</small></div></div>
  <div class="header-actions"><span class="network-pill" class:offline={!online}><i></i>{online?'Online':'Offline'}</span><button class="profile-tile" aria-label="Account and all modules" onclick={()=>go('menu')}>{currentName?currentName.charAt(0).toUpperCase():'W'}</button></div>
 </header>
 <div class="welcome-line"><div><p>COMMAND CENTRE</p><h1>{currentName?'Hello, '+currentName.split(' ')[0]:'Your workspace'}</h1></div><button class="refresh-button" disabled={refreshing} onclick={()=>loadSummary(true)} aria-label="Refresh dashboard">↻</button></div>
 {#if canViewPos}<CounterHandoverExceptions {roleLabel}/><section class="cashier-compact" aria-label="Cashier shift management"><CashierShiftPanel /></section>{/if}
 <div class="command-section-head"><h2>Daily actions</h2><span>{quick.length} shortcuts</span></div>
 <section aria-label="Quick actions" class="action-strip">
  {#each quick as action,index}<button class:featured={index===0} onclick={()=>go(action.action)}><span aria-hidden="true">{action.icon}</span><b>{action.label}</b></button>{/each}
 </section>
 <section class="modules-section" aria-label="All modules"><div class="command-section-head"><h2>Workspaces</h2><button class="text-link" onclick={()=>go('menu')}>All modules ›</button></div>
  <div class="workspace-grid">{#each groups as group}<details class="module-group"><summary><span class="workspace-card-title"><i aria-hidden="true">{group.icon}</i><span class="workspace-name">{group.title}</span></span><span class="workspace-count">{group.items.length}<i aria-hidden="true">⌄</i></span></summary><div class="module-links">{#each group.items as item}<button onclick={()=>go(item.action)}><span>{item.icon}</span>{item.label}<i>›</i></button>{/each}</div></details>{/each}</div>
 </section>
 {#if overview.length||refreshing}
 <section class="overview-section" aria-label="Today overview">
  <div class="command-section-head"><h2>At a glance</h2><span>{refreshing?'Updating…':loadedAt?(reusedSummary?'Last checked ':'Updated ')+loadedAt:''}</span></div>
  {#if refreshing}<div class="metric-grid"><div class="metric-card skeleton" aria-label="Loading metrics"></div><div class="metric-card skeleton"></div></div>{:else}<div class="metric-grid">{#each overview as metric}<button class="metric-card" onclick={()=>go(metric.action)}><span class="metric-label">{metric.label}<i>{metric.icon}</i></span><strong>{metric.value}</strong><small>{metric.note}</small></button>{/each}</div>{/if}
 </section>{/if}
 {#if attention.length||visibleCards.some(c=>c.action==='whatsappInbox'||c.action==='books')}
 <section class="attention-section" aria-label="Needs attention">
  <div class="command-section-head"><h2>Needs attention</h2><span>{attention.length?attention.length+' work areas':'Check work queues'}</span></div>
  <div class="attention-list">{#each visibleCards.filter(c=>attention.includes(c)||['whatsappInbox','books'].includes(c.action)) as item}<button onclick={()=>go(item.action)}><span class="attention-icon">{item.icon}</span><span class="attention-copy"><b>{item.label}</b><small>{item.note}</small></span><strong>{item.value}</strong><span class="chevron" aria-hidden="true">›</span></button>{/each}</div>
 </section>{/if}
 <p class="command-footnote">Network status reflects device connectivity. Dashboard figures are read-only, bounded summaries; open the relevant workspace for full records.</p>
</div>
<style>
 .command-centre{width:100%;max-width:1060px;box-sizing:border-box;margin:0 auto;padding:14px 18px 24px;color:#19352a;min-width:0}
 .command-header{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:4px 0 15px;border-bottom:1px solid #dce8df}
 .command-brand,.header-actions{display:flex;align-items:center;gap:10px;min-width:0}.command-brand>div{min-width:0}.command-brand strong{display:block;font-weight:850;font-size:15px;letter-spacing:.04em;white-space:nowrap}.command-brand small{display:block;font-size:10px;color:#65776c;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .brand-tile,.profile-tile{width:36px;height:36px;flex:0 0 36px;border-radius:12px;display:grid;place-items:center;font-weight:850;background:#244f3d;color:#fff;font-size:18px}.profile-tile{background:#e4eee7;color:#224b37;border:0;cursor:pointer}
 .network-pill{display:flex;align-items:center;gap:5px;font-size:10px;font-weight:750;background:#e4f2e7;color:#256344;border-radius:999px;padding:6px 8px;white-space:nowrap}.network-pill i{width:7px;height:7px;border-radius:50%;background:#2f8a57}.network-pill.offline{background:#fff0e5;color:#984821}.offline i{background:#ad5e2b}
 .welcome-line{display:flex;align-items:center;justify-content:space-between;margin:18px 0 13px;gap:14px}.welcome-line p{margin:0;font-size:9px;color:#698375;letter-spacing:.13em;font-weight:800}.welcome-line h1{font-size:26px!important;line-height:1.17;letter-spacing:-.045em;margin:3px 0 0!important;font-weight:850}.refresh-button{border:1px solid #dce8df;color:#23523b;background:white;border-radius:10px;min-width:38px;min-height:38px;font-size:22px;cursor:pointer}
 .action-strip{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px;margin:0 0 22px}.action-strip button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;min-width:0;min-height:76px;border:1px solid #dce8df;background:#fff;color:#2b4938;border-radius:13px;cursor:pointer;padding:8px 2px}.action-strip button.featured{background:#24543e;color:white;border-color:#24543e}.action-strip button span{font-size:23px;line-height:1.15;display:grid;place-items:center;background:#edf4ed;width:36px;height:34px;border-radius:10px}.action-strip button.featured span{background:#3b6a52}.action-strip b{font-size:11px;white-space:nowrap;text-overflow:ellipsis;max-width:100%;overflow:hidden}
 .overview-section,.attention-section,.cashier-compact,.modules-section{margin:0 0 18px;min-width:0}.command-section-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 8px}.command-section-head h2{font-size:15px;margin:0;letter-spacing:-.025em;font-weight:800}.command-section-head>span{font-size:10px;color:#738477;text-align:right}
 .metric-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px}.metric-card{display:flex;flex-direction:column;gap:7px;text-align:left;min-width:0;min-height:95px;border:1px solid #dce8df;border-radius:13px;padding:12px;background:#fff;color:#1d3e2e;cursor:pointer;box-shadow:0 2px 8px #1a42270a}.metric-label{display:flex;align-items:center;justify-content:space-between;gap:4px;color:#64796a;font-size:11px;font-weight:650}.metric-label i{font-size:16px;font-style:normal;color:#397454}.metric-card strong{font-size:22px;font-weight:850;line-height:1.05;letter-spacing:-.04em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.metric-card small{font-size:9px;color:#718376;line-height:1.3}.metric-card.skeleton{background:linear-gradient(110deg,#eef3ee,#fff,#eef3ee)}
 .attention-list,.module-group{background:white;border:1px solid #dce8df;border-radius:12px;overflow:hidden}.attention-list button{border:0;border-bottom:1px solid #edf1ed;background:none;width:100%;display:flex;align-items:center;gap:9px;padding:10px;text-align:left;color:#23402f;cursor:pointer;min-height:48px}.attention-list button:last-child{border-bottom:0}.attention-icon{background:#edf4ed;border-radius:9px;display:grid;place-items:center;width:30px;height:30px;font-size:17px;color:#397454;flex:0 0 auto}.attention-copy{flex:1;min-width:0;display:grid;gap:2px}.attention-copy b{font-size:12px}.attention-copy small{font-size:10px;color:#718376}.attention-list strong{font-size:17px;white-space:nowrap}.chevron{color:#87998a;font-size:18px}
 .cashier-compact :global(.shift-panel){margin:0;box-shadow:none;border-radius:12px;border:1px solid #dce8df}
 .module-group{margin-bottom:6px}.module-group summary{list-style:none;display:flex;justify-content:space-between;align-items:center;gap:9px;padding:12px;font-weight:750;font-size:12px;cursor:pointer;min-height:42px;box-sizing:border-box}.module-group summary::-webkit-details-marker{display:none}.module-group summary span{color:#718376;font-size:11px;font-weight:600}.module-group summary i{font-style:normal;padding-left:8px}.module-links{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));border-top:1px solid #edf1ed;padding:5px 8px;gap:4px}.module-links button{display:flex;align-items:center;gap:7px;border:0;background:#f5f8f4;border-radius:8px;padding:9px;text-align:left;font-size:11px;font-weight:700;color:#294b39;min-height:42px;cursor:pointer}.module-links button span{color:#397454;font-size:16px}.module-links button i{margin-left:auto;font-size:15px;font-style:normal;color:#789383}.text-link{background:none;border:0;color:#316746;font-size:11px;font-weight:750;padding:4px;cursor:pointer}.command-footnote{font-size:9px;color:#78877a;line-height:1.5;margin:0 0 12px}
 button:focus-visible,summary:focus-visible{outline:2px solid #4c8862;outline-offset:2px}button:disabled{opacity:.6;cursor:wait}
 @media(max-width:760px){.command-centre{padding:5px 6px 24px}.command-header{padding:2px 0 10px}.welcome-line{margin:12px 0 10px}.welcome-line h1{font-size:22px!important}.action-strip{margin-bottom:16px;gap:6px}.action-strip button{min-height:65px;gap:4px;padding:6px 1px}.metric-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}.metric-card{min-height:80px;padding:10px;gap:5px}.metric-card strong{font-size:19px}.command-section-head h2{font-size:14px}.overview-section,.attention-section,.cashier-compact,.modules-section{margin-bottom:14px}.command-brand strong{font-size:13px}.command-brand small{font-size:9px}.brand-tile,.profile-tile{width:32px;height:32px;flex-basis:32px}.header-actions,.command-brand{gap:7px}}
 @media(max-width:350px){.action-strip b{font-size:9px}.metric-card strong{font-size:17px}.network-pill{font-size:9px;padding:4px 6px}}
 /* Compact workspace board: use actual available width, retain every action and metric note. */
 .command-centre{max-width:1440px;padding:12px 16px 20px}
 .command-header{padding-bottom:10px}
 .welcome-line{margin:12px 0 10px}
 .action-strip{gap:8px;margin-bottom:14px}
 .action-strip button{flex-direction:row;justify-content:flex-start;gap:9px;padding:9px 10px;min-height:56px;text-align:left}
 .action-strip button span{width:34px;height:34px;flex:0 0 34px}
 .action-strip b{font-size:12px;white-space:normal;overflow-wrap:anywhere}
 .metric-grid{grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
 .metric-card{min-height:86px;padding:10px;gap:6px}
 .metric-card strong{font-size:clamp(17px,2.1vw,25px)}
 .metric-card small{font-size:10px}
 .metric-label{min-width:0;line-height:1.3}
 .command-section-head h2{font-size:15px}
 .attention-list button{padding:8px 10px;min-height:45px}
 .module-links button{white-space:normal;overflow-wrap:anywhere;min-width:0}
 .command-footnote{font-size:10px}
 @media(max-width:1000px){.metric-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.action-strip button{flex-direction:column;justify-content:center;gap:4px;text-align:center;padding:6px 4px;min-height:58px}.action-strip b{font-size:10px}}
 @media(max-width:760px){.command-centre{padding:4px 5px 20px}.command-header{padding-bottom:8px}.welcome-line{margin:10px 0 8px}.overview-section,.attention-section,.cashier-compact,.modules-section{margin-bottom:12px}.action-strip{gap:5px;margin-bottom:12px}.action-strip button span{width:28px;height:28px;flex-basis:28px;font-size:19px}.metric-card{padding:9px;min-height:78px}.metric-card small{font-size:9px}.command-section-head{margin-bottom:6px}.module-group summary{min-height:40px;padding:9px}}

 /* Home layout only: reserve the label column instead of inheriting the
    shell's break-anywhere rule. Keep all actions and exact role policy. */
 .command-centre{color:#292524}
 .command-brand strong,.welcome-line h1{color:#292524}
 .brand-tile{background:#292524}.profile-tile{background:#fff7ed;color:#9a3412}
 .welcome-line p,.text-link{color:#c2410c}
 .welcome-line{margin:9px 0;gap:8px}
 .welcome-line>div{min-width:0}
 .welcome-line h1{font-size:1.5rem!important;line-height:1.2;overflow-wrap:normal;word-break:normal}
 .refresh-button{flex:none;min-width:44px;min-height:44px}
 .action-strip{grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin-bottom:13px}
 .action-strip button{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;justify-content:stretch;gap:7px;min-height:54px;border-color:#e7e5e4;color:#292524;background:white;padding:8px 10px;text-align:left}
 .action-strip button span{background:#fff7ed;color:#c2410c;width:30px;height:30px;flex:none;font-size:20px}
 .action-strip button.featured{background:#c2410c;color:white;border-color:#c2410c}.action-strip button.featured span{background:#ffffff29;color:white}
 .action-strip b{font-size:.8125rem;line-height:1.25;white-space:normal;overflow-wrap:normal;word-break:normal;hyphens:none;overflow:visible;text-overflow:clip;min-width:0;max-width:none}
 .workspace-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;align-items:start}
 .module-group{border-color:#e7e5e4;margin-bottom:0;min-width:0}
 .module-group summary{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;min-height:56px;padding:8px;gap:5px}
 .module-group summary .workspace-card-title{color:#292524;font-size:.8125rem;font-weight:750;display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:6px;min-width:0}
 .module-group summary .workspace-name{color:inherit;font:inherit;line-height:1.25;white-space:normal;overflow-wrap:normal;word-break:normal;hyphens:none}
 .workspace-card-title i{display:grid;place-items:center;width:28px;height:28px;padding:0;border-radius:8px;background:#fff7ed;color:#c2410c;font-size:18px}
 .module-group summary .workspace-count{display:flex;align-items:center;gap:3px;white-space:nowrap;overflow-wrap:normal;font-size:.6875rem;flex:none}
 .workspace-count i{padding:0;font-size:.875rem}
 .module-group[open] .workspace-count i{transform:rotate(180deg)}
 .module-links{grid-template-columns:1fr}.module-links button{background:#fff7ed;color:#292524;white-space:normal;overflow-wrap:normal;word-break:normal;min-height:44px}
 .module-links button span,.module-links button i{color:#c2410c;flex:none}
 .cashier-compact{margin-bottom:12px}
 .cashier-compact :global(.shift-heading){display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:center;gap:8px;min-height:58px;padding:8px 12px}
 .cashier-compact :global(.shift-heading > span:first-child){min-width:0;gap:3px;overflow-wrap:normal;word-break:normal}
 .cashier-compact :global(.shift-heading b){font-size:.875rem;line-height:1.2;overflow-wrap:normal}
 .cashier-compact :global(.shift-heading small){font-size:.75rem;line-height:1.25;overflow-wrap:normal}
 .cashier-compact :global(.shift-state){padding:4px 7px;font-size:.625rem;white-space:nowrap}
 .cashier-compact :global(.shift-chevron){width:25px;height:25px;flex:none;font-size:18px}
 @media(max-width:760px){
  .command-centre{padding:0 3px 16px}
  .command-header{padding-top:0;padding-bottom:7px}
  .welcome-line{margin:5px 0 6px}
  .welcome-line h1{font-size:1.25rem!important}
  .welcome-line p{font-size:.625rem}
  .command-section-head{margin-bottom:5px}
  .cashier-compact{margin-bottom:8px}
 }
 @media(max-width:650px){
  /* 2 columns at normal phone text sizes; allow 1 at large text/zoom
     rather than clipping a word or a control. */
  .action-strip,.workspace-grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,max(8.5rem,calc((100% - 6px)/2))),1fr));gap:6px}
  .action-strip{margin-bottom:12px}
  .action-strip button{min-height:48px;padding:6px 7px;gap:6px}
  .action-strip button span{width:26px;height:26px;font-size:18px}
  .action-strip b{font-size:.8125rem}
  .module-group summary{min-height:52px;padding:6px;gap:4px}
  .module-group summary .workspace-card-title{font-size:.8125rem;gap:5px}
  .workspace-card-title i{width:24px;height:24px;font-size:16px}
  .module-group summary .workspace-count{gap:2px}
  .cashier-compact :global(.shift-heading){padding:6px 8px;column-gap:5px;row-gap:2px;min-height:56px}
  .cashier-compact :global(.shift-heading > span:first-child){display:contents}
  .cashier-compact :global(.shift-heading b){grid-column:1;grid-row:1;font-size:.8125rem}
  .cashier-compact :global(.shift-heading small){grid-column:1/-1;grid-row:2}
  .cashier-compact :global(.shift-state){grid-column:2;grid-row:1}
  .cashier-compact :global(.shift-chevron){grid-column:3;grid-row:1}
 }
</style>
