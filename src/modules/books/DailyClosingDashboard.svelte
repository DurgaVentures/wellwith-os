<script lang="ts">
 import {isAutomaticallyClosed,counterReviewStatusLabel,counterReviewReasonLabels} from '../../../functions/src/pos/automaticCounterClose';
 import { untrack } from 'svelte';
 import type { CounterClosingSummary } from '../../../functions/src/pos/closingPayments';
 import {closedAt,closedRows,currentDrawer,drawerScopeRows,expenseFlags,indiaDate,openedAt,paiseLabel,rupeePaise,savedSummary,timestampLabel,validSummary,type ClosingData} from './dailyClosingView';

 let {data,readSummary,refreshBooks}:{data:ClosingData;readSummary:(uid:string,shiftId:string)=>Promise<unknown>;refreshBooks:()=>void}=$props();
 let historyDate=$state(indiaDate(Date.now()));
 let received=$state<{summary:CounterClosingSummary;uid:string;shiftId:string;loadedAt:number}|null>(null),loading=$state(false),failed=$state(false);
 let generation=0;
 const drawer=$derived(currentDrawer(data));
 const openId=$derived(drawer.state==='open'?drawer.shift.id:'');
 const summary=$derived(received&&received.uid===data.viewerUid&&received.shiftId===openId&&received.loadedAt===data.loadedAt?received.summary:null);
 const rows=$derived(closedRows(data,historyDate));
 const storeShifts=$derived(drawerScopeRows(data.shifts));
 const undated=$derived(storeShifts.filter(s=>(s.status==='pending_review'||s.status==='reviewed'||s.status==='auto_closed')&&closedAt(s)===null).length);
 const pendingAll=$derived(storeShifts.filter(s=>s.status==='pending_review').length);
 const automatedAll=$derived(storeShifts.filter(s=>isAutomaticallyClosed(s.id,s)).length);
 async function checkCurrent(){
   const id=openId,uid=data.viewerUid,loadedAt=data.loadedAt,request=++generation;
   received=null;failed=false;loading=!!id;
   if(!id)return;
   try{
     const result=await readSummary(uid,id);
     if(request!==generation||data.viewerUid!==uid||openId!==id||data.loadedAt!==loadedAt)return;
     if(!validSummary(result,id))throw new Error('Summary evidence unavailable');
     received={summary:result,uid,shiftId:id,loadedAt};
   }catch{
     if(request===generation&&data.viewerUid===uid&&openId===id&&data.loadedAt===loadedAt)failed=true;
   }finally{
     if(request===generation)loading=false;
   }
 }
 $effect(()=>{
   // Re-read once when the authorized Books snapshot or active drawer changes;
   // no timer, background polling, or live reconciliation action.
   data.viewerUid;data.loadedAt;openId;
   untrack(()=>void checkCurrent());
   return ()=>{generation++;};
 });
</script>
<section class="daily-closing" aria-label="Daily closing dashboard">
 <header class="closing-head"><div><h2>Daily closing</h2><p>Store cash drawer · read-only</p></div><button type="button" class="refresh-books" onclick={refreshBooks}>↻ Refresh records</button></header>
 <div class="closing-status"><span>Pending manager / Accounts review</span><strong>{pendingAll}</strong><small>Store drawer records · {automatedAll} automatically balanced</small></div>
 <p class="muted">Exhibition drawer settlement is shown in Exhibition Manager.</p>
 {#if data.scopeDiagnostics&&(data.scopeDiagnostics.unknownShifts||data.scopeDiagnostics.unknownExpenses)}<p role="alert" class="warning-box">Scope exceptions: {data.scopeDiagnostics.unknownShifts} drawer record(s) and {data.scopeDiagnostics.unknownExpenses} expense record(s) excluded from Store totals; not reassigned.</p>{/if}
 <article class="drawer-card" aria-label="Current Store drawer">
  <div class="card-head"><div><h3>Current Store drawer</h3>{#if drawer.state==='open'}<p>{drawer.shift.cashierName||'Cashier'} · Opened {timestampLabel(openedAt(drawer.shift))}</p>{:else}<p>Shared Store counter</p>{/if}</div><span class:warning={drawer.state!=='open'} class="badge">{drawer.state==='open'?'OPEN':drawer.state==='closed'?'CLOSED':'CHECK RECORDS'}</span></div>
  {#if drawer.state==='open'}
   {#if loading}<p role="status" class="muted">Loading current drawer summary…</p>{:else if failed}<p role="alert" class="warning-box">Current summary unavailable. Refresh records/check again; no balance is inferred.</p>{/if}
   <div class="metric-grid">
     <div><small>Opening cash</small><strong>{paiseLabel(summary?summary.openingCashPaise:rupeePaise(drawer.shift.openingCash))}</strong></div>
     <div class="highlight"><small>Expected cash*</small><strong>{paiseLabel(summary?.expectedCashPaise)}</strong></div>
     <div><small>Physical cash count</small><strong>Not submitted</strong></div>
     <div><small>Cash variance</small><strong>Not checked</strong></div>
   </div>
   {#if summary}
    <p class="muted">As of {timestampLabel(summary.asOf)} · {summary.date}{summary.businessDayChanged?' · Drawer spans India dates':''}</p>
    <div class="tender-grid">
      {#each [['Cash received',summary.shift.cash],['UPI recorded',summary.shift.upi],['Card recorded',summary.shift.card],['Linked petty paid',summary.pettyCashPaise]] as item}
        <div><small>{item[0]}</small><b>{paiseLabel(item[1])}</b></div>
      {/each}
    </div>
    <p class="muted">UPI/card checks are not submitted. Bank / other recorded: {paiseLabel(summary.shift.bank)}. Linked petty payments: {summary.pettyCount}.</p>
    <div class="flag-row"><span class:warning={summary.otherCashMovements>0}>{summary.otherCashMovements} other cash movements (company scope)</span><span class:warning={summary.unresolvedPayments>0}>{summary.unresolvedPayments} unclear payment records</span></div>
    <details><summary>Today's recorded Store collections · {summary.date}</summary><p>By actual India payment-record timestamps (not billed sales date). Cash {paiseLabel(summary.today.cash)} · UPI {paiseLabel(summary.today.upi)} · Card {paiseLabel(summary.today.card)} · Other {paiseLabel(summary.today.bank)}. Linked petty payments for this drawer are shown above.</p></details>
   {:else}<p class="muted">Recorded collections, linked petty and payment exceptions are unavailable until the current summary is verified.</p>{/if}
   <button type="button" class="refresh-summary" disabled={loading} onclick={checkCurrent}>↻ Check current drawer</button>
  {:else if drawer.state==='closed'}<p class="muted">No open drawer in the loaded control record. Select a date below for saved closing checks.</p>
  {:else}<p role="alert" class="warning-box">Current drawer state could not be verified from loaded records. Refresh before relying on this view.</p>{/if}
 </article>
 <div class="history-head"><div><h3>Saved closing checks</h3><p>Actual closing date · India time</p></div><label>Closing date<input type="date" bind:value={historyDate}/></label></div>
 {#if undated>0}<p class="warning-box">{undated} closed record(s) lack a reliable closing timestamp and cannot be assigned to a date.</p>{/if}
 {#each rows as shift (shift.id)}
  {@const saved=savedSummary(shift)}
  {@const flags=expenseFlags(data,shift.id)}
  <article class="drawer-card" aria-label={'Closing check for '+(shift.cashierName||'cashier')}>
   <div class="card-head"><div><h3>{shift.cashierName||'Cashier'}</h3><p>Opened {timestampLabel(openedAt(shift))}<br/>Closed {timestampLabel(closedAt(shift))}</p></div><span class:warning={shift.status==='pending_review'||(shift.status==='auto_closed'&&!isAutomaticallyClosed(shift.id,shift))} class="badge">{counterReviewStatusLabel(shift.id,shift)}</span></div>
   {#if isAutomaticallyClosed(shift.id,shift)}<p class="muted">Automatically balanced from original Store counter checks, not human Finance review or bank settlement.</p>{:else if shift.status==='auto_closed'}<p class="warning-box">Automatic-close evidence unavailable. Investigate the source record.</p>{/if}
   {#if counterReviewReasonLabels(shift).length}<p class="warning-box">Review required: {counterReviewReasonLabels(shift).join(' · ')}.</p>{/if}
   {#if saved}<p class="muted">Cashier submitted check · {saved.date} · {timestampLabel(saved.asOf)}{saved.businessDayChanged?' · Spans India dates':''}</p>{:else}<p class="warning-box">No verified complete cashier-submit snapshot. Electronic checks, paid petty and expected cash unavailable.</p>{/if}
   <div class="metric-grid">
    <div><small>Opening cash</small><strong>{paiseLabel(saved?saved.openingCashPaise:rupeePaise(shift.openingCash))}</strong></div>
    <div class="highlight"><small>Expected at submission*</small><strong>{paiseLabel(saved?.expectedCashPaise)}</strong></div>
    <div><small>{saved?'Original submitted cash':'Recorded cash count'}</small><strong>{paiseLabel(saved?saved.observedCashPaise:rupeePaise(shift.closingCash))}</strong></div>
    <div><small>Original submitted variance</small><strong class:warning={saved!==null&&saved.variances.cashPaise!==0}>{paiseLabel(saved?.variances.cashPaise)}</strong></div>
   </div>
   {#if saved&&rupeePaise(shift.closingCash)!==saved.observedCashPaise}
     <p class="warning-box">Current recorded cash count: {paiseLabel(rupeePaise(shift.closingCash))}. Different from original submission; see manager review. Original checks above are unchanged.</p>
   {:else if typeof shift.managerCorrectionReason==='string'&&shift.managerCorrectionReason}
     <p class="warning-box">Manager count correction recorded. Current recorded count: {paiseLabel(rupeePaise(shift.closingCash))}; original audited count {paiseLabel(rupeePaise(shift.managerCorrectionOldCash))}. See manager review.</p>
   {/if}
   {#if saved}
    <div class="electronic-grid">
      <div><small>UPI recorded / checked</small><b>{paiseLabel(saved.shift.upi)} / {paiseLabel(saved.observedUpiPaise)}</b><span>Difference {paiseLabel(saved.variances.upiPaise)}</span></div>
      <div><small>Card recorded / checked</small><b>{paiseLabel(saved.shift.card)} / {paiseLabel(saved.observedCardPaise)}</b><span>Difference {paiseLabel(saved.variances.cardPaise)}</span></div>
      <div><small>Linked petty paid</small><b>{paiseLabel(saved.pettyCashPaise)}</b><span>{saved.pettyCount} entries at submission</span></div>
    </div>
    <div class="flag-row"><span class:warning={saved.otherCashMovements>0}>{saved.otherCashMovements} other cash movements (company scope)</span><span class:warning={saved.unresolvedPayments>0}>{saved.unresolvedPayments} unclear payment records</span></div>
   {/if}
   <div class="flag-row"><span class:warning={flags.missing>0}>{flags.missing} receipt review needed</span><span class:warning={flags.pending>0}>{flags.pending} expense(s) pending</span><span class:warning={flags.rejected>0}>{flags.rejected} expense(s) rejected</span></div>
  </article>
 {:else}<p class="muted">No saved drawer closes with a reliable timestamp on this date.</p>{/each}
 <p class="footnote">*Expected cash is the existing Store drawer preview (opening + recorded Store cash − linked paid petty). Other cash movements are flagged, not assumed drawer payments. Each drawer session is separate; handover floats are not added together. UPI/card checks are cashier-entered collections, not bank settlements. For all-channel billed sales use Sales Register; detailed Books ledger review is separate.</p>
</section>
<style>
 .daily-closing{display:grid;gap:12px;min-width:0;margin:0 0 14px;border:1px solid #d9e5dc;background:#f6faf7;border-radius:14px;padding:13px;color:#223e2c;box-sizing:border-box}
 .closing-head,.card-head,.history-head{display:flex;justify-content:space-between;align-items:flex-start;gap:9px;min-width:0}
 .closing-head>div,.card-head>div,.history-head>div{min-width:0}
 h2,h3,p{margin:0}h2{font-size:20px;line-height:1.15;letter-spacing:-.035em}h3{font-size:14px;line-height:1.3}p{font-size:11px;line-height:1.45;overflow-wrap:anywhere}
 .closing-head p,.card-head p,.history-head p{color:#67796b;margin-top:4px}
 button{font:inherit;font-size:11px;font-weight:700;color:#315d45;background:#fff;border:1px solid #cadbcd;border-radius:9px;padding:9px 12px;min-height:40px;cursor:pointer;max-width:100%}button:disabled{opacity:.6;cursor:wait}
 .closing-status{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 8px;align-items:center;padding:10px 12px;border-radius:10px;background:#e9f1e9}
 .closing-status span{font-size:12px;font-weight:700}.closing-status strong{font-size:23px;grid-row:span 2}.closing-status small{font-size:10px;color:#64766a}
 .drawer-card{background:#fff;border:1px solid #dce7dd;border-radius:11px;padding:11px;display:grid;gap:10px;min-width:0}
 .badge{border-radius:6px;background:#e6f3e9;color:#2e6743;font-size:10px;font-weight:800;padding:6px 8px;max-width:45%;text-align:center;overflow-wrap:anywhere}
 .metric-grid,.tender-grid,.electronic-grid{display:grid;gap:7px;grid-template-columns:repeat(4,minmax(0,1fr));min-width:0}
 .metric-grid>div,.tender-grid>div,.electronic-grid>div{border:1px solid #e3eae3;background:#f7faf7;padding:9px;border-radius:8px;min-width:0}
 .metric-grid .highlight{background:#eaf2eb;border-color:#cbded0}
 small{font-size:10px}.metric-grid small,.tender-grid small,.electronic-grid small{display:block;color:#64756a}.metric-grid strong,.tender-grid b,.electronic-grid b{display:block;margin-top:5px;font-size:15px;line-height:1.25;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}.electronic-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.electronic-grid span{font-size:10px;color:#67796b;display:block;margin-top:4px}
 .history-head{align-items:center;margin-top:3px}.history-head label{display:grid;gap:4px;font-size:11px;font-weight:700;min-width:0}.history-head input{box-sizing:border-box;max-width:100%;width:clamp(116px,37vw,160px);font:inherit;font-size:12px;min-height:38px;border-radius:7px;border:1px solid #cadbcd;padding:5px 7px;background:#fff}
 .flag-row{display:flex;flex-wrap:wrap;gap:6px}.flag-row>span{padding:5px 7px;border-radius:6px;background:#edf2ed;font-size:10px;color:#536659;overflow-wrap:anywhere}.warning,.flag-row .warning{color:#8b4e16;background:#fff0d8}.warning-box{padding:9px;background:#fff0d8;border-radius:7px;color:#754b24}.metric-grid strong.warning{background:none;color:#9a4b11}.muted,.footnote{color:#64756a}.footnote{font-size:10px}
 details{border-top:1px solid #e8eee8;padding-top:8px;font-size:11px;color:#315d45}summary{font-weight:700;cursor:pointer}details p{margin-top:7px}.refresh-summary{justify-self:start}
 @media(max-width:700px){.daily-closing{padding:9px;gap:9px}.drawer-card{padding:9px;gap:8px}.metric-grid,.tender-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.electronic-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.electronic-grid>div:last-child{grid-column:1/-1}.metric-grid strong,.tender-grid b,.electronic-grid b{font-size:13px}.metric-grid>div,.tender-grid>div,.electronic-grid>div{padding:8px}h2{font-size:18px}}
 @media print{.daily-closing{display:none!important}}
</style>
