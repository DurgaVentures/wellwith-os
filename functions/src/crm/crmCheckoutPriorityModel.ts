/** Read-model classification only. Evidence must be independently verified
 * by the server against current signed claim/run/accepted context before
 * calling this model; this is not a client input or lifecycle mutation. */
export type CheckoutLeadPriority=1|2|3|4|5;
export type VerifiedCheckoutJourneyEvidence={kind:'confirm'|'address'|'order_now'|'information';eventAtMs:number;eventId:string;runId:string};
export type VerifiedCheckoutTerminal={kind:'paid_order'|'confirmed_cod'|'cancelled'|'expired';eventAtMs:number;runId:string};
export type CheckoutPriorityReason='Payment pending'|'Confirmed order · unpaid'|'Address submitted'|'Order Now selected'|'Product information selected'|'Fresh enquiry';
export type CheckoutPriorityView={priority:CheckoutLeadPriority;reason:CheckoutPriorityReason;eventAtMs:number|null};
const priorities:Record<VerifiedCheckoutJourneyEvidence['kind'],CheckoutLeadPriority>={confirm:1,address:2,order_now:3,information:4};
export function classifyCheckoutJourney(input:{currentRunId:string|null;evidence:readonly VerifiedCheckoutJourneyEvidence[];terminal?:VerifiedCheckoutTerminal|null;paymentPending?:boolean;blocked:boolean;now:number;expiresAtMs:number|null}):CheckoutPriorityView|null{
 if(input.blocked)return null;
 const terminal=input.terminal;
 if(input.currentRunId&&terminal&&terminal.runId===input.currentRunId&&Number.isSafeInteger(terminal.eventAtMs)&&terminal.eventAtMs<=input.now&&['paid_order','confirmed_cod'].includes(terminal.kind))return null;
 const validRun=!!input.currentRunId&&Number.isSafeInteger(input.expiresAtMs)&&Number(input.expiresAtMs)>input.now;
 if(!validRun)return {priority:5,reason:'Fresh enquiry',eventAtMs:null};
 const evidence=input.evidence.filter(e=>e.runId===input.currentRunId&&Number.isSafeInteger(e.eventAtMs)&&e.eventAtMs<=input.now&&e.eventAtMs>0);
 if(terminal&&terminal.runId===input.currentRunId&&Number.isSafeInteger(terminal.eventAtMs)&&terminal.eventAtMs<=input.now){
  if(terminal.kind==='paid_order'||terminal.kind==='confirmed_cod')return null;
  // Later signed engagement starts another intent; an old expired/cancelled
  // confirmation is not proof of an unpaid current payment.
  for(let i=evidence.length-1;i>=0;i--)if(evidence[i].eventAtMs<=terminal.eventAtMs)evidence.splice(i,1);
 }
 const chosen=[...evidence].sort((a,b)=>priorities[a.kind]-priorities[b.kind]||b.eventAtMs-a.eventAtMs||a.eventId.localeCompare(b.eventId))[0];
 if(!chosen)return {priority:5,reason:'Fresh enquiry',eventAtMs:null};
 const priority=priorities[chosen.kind],reason:CheckoutPriorityReason=chosen.kind==='confirm'?(input.paymentPending?'Payment pending':'Confirmed order · unpaid'):chosen.kind==='address'?'Address submitted':chosen.kind==='order_now'?'Order Now selected':'Product information selected';
 return {priority,reason,eventAtMs:chosen.eventAtMs};
}
export type PriorityQueueCandidate={id:string;priority:CheckoutLeadPriority;dueTier:0|1|2|3;dueAtMs:number;createdAtMs:number;manualPriority?:'low'|'normal'|'high'};
export function compareCheckoutPriorityQueue(a:PriorityQueueCandidate,b:PriorityQueueCandidate){
 const manual=(x:PriorityQueueCandidate)=>x.manualPriority==='high'?0:x.manualPriority==='low'?2:1;
 return a.priority-b.priority||a.dueTier-b.dueTier||a.dueAtMs-b.dueAtMs||manual(a)-manual(b)||a.createdAtMs-b.createdAtMs||a.id.localeCompare(b.id);
}
