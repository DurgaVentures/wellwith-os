/** Proposed CRM telecalling schema v1. Pure contract; no runtime registration,
 * database reads/writes, provider calls, scheduling or activation here.
 * Firestore Timestamp values serialize as seconds + nanoseconds.
 */
export const CRM_TELECALLING_SCHEMA_VERSION=1 as const;
export const CRM_OPEN_STAGES=['new','contacted','follow_up'] as const;
export const CRM_CALL_OUTCOMES=['answered','no_answer','busy','switched_off','interested','not_interested','callback'] as const;
export type CrmCallOutcome=typeof CRM_CALL_OUTCOMES[number];
export type CrmTimestamp={seconds:number;nanoseconds:number};
export type FollowUpPrecision='date'|'minute';
export type CrmFollowUpTime={followUpDate:string;nextFollowUpAt:CrmTimestamp|null;followUpPrecision:FollowUpPrecision|null;followUpAlertDueAt:CrmTimestamp|null};
/** The existing lead remains authoritative. No inferred assignments from
 * imported history, counters reset only by explicit reviewed workflow. */
export type CrmLeadAutomationFields=CrmFollowUpTime&{
 assignmentSource?:'round_robin';assignedAt?:CrmTimestamp;reassignCount?:number;
 staleReviewAt?:CrmTimestamp|null;autoReassignEscalatedAt?:CrmTimestamp|null;
 firstResponseAt?:CrmTimestamp|null;lastCallAt?:CrmTimestamp|null;
};
/** Existing activities.type='call', outcome, notes, createdBy, createdByName,
 * nextFollowUpDate, completedFollowUpDate and createdAt remain canonical.
 * UI 'result' means outcome; UI staffId means createdBy. */
export type ManualCallTiming={
 timingVersion:1;leadId:string;staffId:string;phoneDialed:string;
 startedAt:CrmTimestamp;endedAt:CrmTimestamp;
 measuredDurationSeconds:number;durationSeconds:number;talkDurationSeconds:number;
 durationSource:'manual_timer'|'manual_override';source:'manual_timer';connectedReported:boolean;
 provider:'manual';recordingUrl:null;
};
export type CrmCallDraft={
 sessionId:string;leadId:string;staffId:string;phoneDialed:string;
 startedAt:CrmTimestamp;endedAt:CrmTimestamp|null;
 pausedSeconds:number;phase:'running'|'paused'|'ended';
};
/** Distinct follow-up task, not a sale or customer-requested reorder order.
 * No copied price, payment, invoice or stock operation. */
export type CrmReorderFollowUp={
 sourceOrderId:string;customerId:string;leadId:string|null;assignedToUid:string|null;
 deliveredAt:CrmTimestamp;dueAt:CrmTimestamp;state:'open'|'completed'|'cancelled';
 items:Array<{productId:string;sku:string;quantity:number}>;
 sourceDeliveryRevision:string;createdAt:CrmTimestamp;updatedAt:CrmTimestamp;
};
export const CRM_AUTOMATION_DEFAULTS={staleSlaMinutes:30,maxAutoReassignments:3,overdueScanMinutes:15,staleScanMinutes:10,reorderDays:28} as const;
/** New config is proposed disabled. Existing present-round-robin selection and
 * cursor remain on the existing activated WhatsApp CRM workflow, not here. */
export type CrmAutomationConfig={
 staleReassignmentEnabled:boolean;overdueAlertsEnabled:boolean;reorderFollowUpsEnabled:boolean;
 introductionTemplateEnabled:boolean;postCallTemplatesEnabled:boolean;
 staleSlaMinutes:number;maxAutoReassignments:number;reorderDays:number;
 reorderEligibleProductIds:string[];
 introductionTemplateId:string|null;postCallTemplateIds:Record<string,string>;
};
export type CallerHourStats={attempts:number;connected:number;manualTalkSeconds:number;timedCalls:number;ordersClosed:number;grossInvoicedPaise:number};
export type CallerDailyStats={date:string;staffId:string;hours:Record<string,CallerHourStats>;updatedAt:CrmTimestamp};
/** Manual timer estimate only. Missed/busy/off results never contribute talk.
 * Future verified-provider duration is intentionally not represented here. */
export function manualTimingCounts(outcome:CrmCallOutcome,durationSeconds:number,connectedReported?:boolean){
 if(!CRM_CALL_OUTCOMES.includes(outcome)||!Number.isSafeInteger(durationSeconds)||durationSeconds<0||durationSeconds>24*60*60)throw Error('Invalid manual call duration');
 const missed=['no_answer','busy','switched_off'].includes(outcome);
 const connected=!missed&&(outcome==='callback'?connectedReported===true:connectedReported!==false);
 return {attempts:1,connected:connected?1:0,manualTalkSeconds:connected?durationSeconds:0,timedCalls:1};
}

/** Date-only records keep date precision, not an invented appointment. The
 * midnight anchor is for queue sorting; alert becomes overdue only at the
 * following IST midnight. A minute-specific follow-up alerts at its exact
 * due time. No migration or Firestore writes are performed here. */
export function followUpAnchor(date:string,time?:string){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Invalid follow-up date');
 const [y,m,d]=date.split('-').map(Number),mid=Date.UTC(y,m-1,d),day=new Date(mid);
 if(y<1900||y>9999||day.getUTCFullYear()!==y||day.getUTCMonth()!==m-1||day.getUTCDate()!==d)throw Error('Invalid follow-up date');
 if(time!==undefined&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw Error('Invalid follow-up time');
 const offset=19800000,start=mid-offset;
 if(time===undefined)return {followUpDate:date,precision:'date' as const,queueAtMs:start,alertDueAtMs:start+86400000};
 const [hh,mm]=time.split(':').map(Number),due=start+(hh*60+mm)*60000;
 return {followUpDate:date,precision:'minute' as const,queueAtMs:due,alertDueAtMs:due};
}
