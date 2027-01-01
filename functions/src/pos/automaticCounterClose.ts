import { moneyPaise, type CounterClosingSummary } from './closingPayments.js';

export type CounterReviewReason='tender_difference'|'other_cash'|'unresolved_payment'|'cross_day'|'bank_or_cheque_unchecked'|'unclear_source_evidence'|'counter_correction';
export type AutomaticCounterReview={
 version:1; scope:'store_drawer_checks'|'exhibition_drawer_checks'; outcome:'balanced'|'review_required';
 reviewDigest:string; reasons:CounterReviewReason[]; unclearSourceCount:number|null; bankSettlementVerified:false;
};
type Variances={cashPaise:number;upiPaise:number;cardPaise:number};
const integer=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
export function automaticCounterReview(summary:CounterClosingSummary,variances:Variances,record:Record<string,any>):AutomaticCounterReview{
 const reasons:CounterReviewReason[]=[];
 if(Object.values(variances).some(v=>v!==0))reasons.push('tender_difference');
 if(summary.otherCashMovements!==0)reasons.push('other_cash');
 if(summary.unresolvedPayments!==0)reasons.push('unresolved_payment');
 if(summary.businessDayChanged!==false)reasons.push('cross_day');
 if(summary.shift.bank!==0)reasons.push('bank_or_cheque_unchecked');
 const extra=summary.automaticCloseEvidence,expenses=summary.expenseEvidence;
 const count=extra?.version===1&&integer(extra.unclearSourceCount)?extra.unclearSourceCount:null;
 if(count===null||count!==0||!expenses||expenses.totalCount!==summary.pettyCount||expenses.totalPaidPaise!==summary.pettyCashPaise||expenses.uncertainCount!==0||expenses.bySource?.legacy_unknown?.count!==0)
  reasons.push('unclear_source_evidence');
 if(record.counterExpenseCorrectionVersion!=null||record.lastManagerEventId!=null)reasons.push('counter_correction');
 return {version:1,scope:record.eventId?'exhibition_drawer_checks':'store_drawer_checks',outcome:reasons.length?'review_required':'balanced',reviewDigest:summary.reviewDigest,reasons,unclearSourceCount:count,bankSettlementVerified:false};
}
// A new server-only status is accepted only with its exact immutable proof, not
// an inferred ledger balance, human reviewer, or bank-settlement confirmation.
export function isAutomaticallyClosed(shiftId:string,record:Record<string,any>|null|undefined):boolean{
 if(!record||record.status!=='auto_closed'||record.counterExpenseCorrectionVersion!=null||record.lastManagerEventId!=null||record.reviewedBy!=null||record.reviewedAt!=null||typeof record.cashierUid!=='string'||!record.cashierUid||record.closedBy!==record.cashierUid||!record.closedAt)return false;
 const marker=record.automaticCounterReview,s=record.closingReconciliation,physical=moneyPaise(record.closingCash),opening=moneyPaise(record.openingCash);
 if(!marker||marker.version!==1||marker.scope!==(record.eventId?'exhibition_drawer_checks':'store_drawer_checks')||marker.outcome!=='balanced'||marker.bankSettlementVerified!==false||marker.unclearSourceCount!==0||!Array.isArray(marker.reasons)||marker.reasons.length!==0||typeof marker.reviewDigest!=='string'||!/^[a-f0-9]{64}$/.test(marker.reviewDigest))return false;
 const indiaDate=(ms:number)=>new Date(ms+19800000).toISOString().slice(0,10);
 return !!s&&s.version===1&&s.shiftId===shiftId&&s.reviewDigest===marker.reviewDigest&&integer(s.shiftStartedAt)&&integer(s.asOf)&&s.shiftStartedAt<=s.asOf&&s.asOf<8.64e15-19800000&&s.date===indiaDate(s.asOf)&&s.date===indiaDate(s.shiftStartedAt)&&s.businessDayChanged===false&&s.otherCashMovements===0&&s.unresolvedPayments===0&&
 physical!==null&&opening!==null&&s.openingCashPaise===opening&&s.observedCashPaise===physical&&s.expectedCashPaise===physical&&integer(s.shift?.cash)&&integer(s.shift?.upi)&&integer(s.shift?.card)&&s.shift?.bank===0&&integer(s.pettyCashPaise)&&
 opening+s.shift.cash-s.pettyCashPaise===physical&&s.observedUpiPaise===s.shift.upi&&s.observedCardPaise===s.shift.card&&s.variances?.cashPaise===0&&s.variances?.upiPaise===0&&s.variances?.cardPaise===0;
}

export function counterReviewStatusLabel(id:string,record:Record<string,any>):string{
 if(record.status==='auto_closed')return isAutomaticallyClosed(id,record)?'Automatically balanced':'Auto-close evidence unavailable';
 if(record.status==='reviewed')return 'Reviewed';
 if(record.status==='pending_review')return 'Awaiting review';
 if(record.status==='open')return 'Open';
 return 'Unverified status';
}
const reasonLabels:Record<CounterReviewReason,string>={
 tender_difference:'Cash / UPI / card difference',other_cash:'Other cash movements',unresolved_payment:'Unclear payment records',
 cross_day:'Cross-day drawer',bank_or_cheque_unchecked:'Bank or cheque not checked',unclear_source_evidence:'Unclear source evidence',counter_correction:'Audited counter correction'
};
export function counterReviewReasonLabels(record:Record<string,any>):string[]{
 const m=record.automaticCounterReview;
 if(record.status!=='pending_review'||m?.version!==1||m.scope!==(record.eventId?'exhibition_drawer_checks':'store_drawer_checks')||m.outcome!=='review_required'||!Array.isArray(m.reasons))return [];
 return [...new Set(m.reasons.filter((v:unknown):v is CounterReviewReason=>typeof v==='string'&&Object.hasOwn(reasonLabels,v)).map((v:CounterReviewReason)=>reasonLabels[v]))] as string[];
}
