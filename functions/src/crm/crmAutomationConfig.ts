/** Private configuration reader for future CRM automation. Absent/malformed
 * settings fail closed. No automatic migration of existing leads. */
import {Timestamp,type DocumentData} from 'firebase-admin/firestore';
import {CRM_AUTOMATION_DEFAULTS,followUpAnchor} from './crmTelecallingSchema.js';
export const CRM_AUTOMATION_SETTINGS='crmAutomationRuntime/settings';
export const CRM_INDEX_REVISION='crm-telecalling-index-v1';
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
export function crmAutomationConfig(d:DocumentData|undefined){
 const ready=d?.indexRevision===CRM_INDEX_REVISION&&d?.verifiedIndexesAt instanceof Timestamp;
 const stale=Number(d?.staleSlaMinutes??CRM_AUTOMATION_DEFAULTS.staleSlaMinutes),reorder=Number(d?.reorderDays??CRM_AUTOMATION_DEFAULTS.reorderDays);
 const ids=Array.isArray(d?.reorderEligibleProductIds)&&d!.reorderEligibleProductIds.length<=100&&d!.reorderEligibleProductIds.every(id)?[...new Set<string>(d!.reorderEligibleProductIds)]:[];
 return {ready,roundRobinWorkloadEnabled:ready&&d?.roundRobinWorkloadEnabled===true&&d?.roundRobinWorkloadEnabledAt instanceof Timestamp,staleEnabled:ready&&d?.staleReassignmentEnabled===true&&d?.staleEnabledAt instanceof Timestamp,overdueEnabled:ready&&d?.overdueAlertsEnabled===true&&d?.overdueEnabledAt instanceof Timestamp,reorderEnabled:ready&&d?.reorderFollowUpsEnabled===true&&d?.reorderEnabledAt instanceof Timestamp,staleSlaMinutes:Number.isSafeInteger(stale)&&stale>=10&&stale<=240?stale:CRM_AUTOMATION_DEFAULTS.staleSlaMinutes,reorderDays:Number.isSafeInteger(reorder)&&reorder>=25&&reorder<=30?reorder:CRM_AUTOMATION_DEFAULTS.reorderDays,maxReassignments:CRM_AUTOMATION_DEFAULTS.maxAutoReassignments,eligibleProductIds:ids,staleEnabledAt:d?.staleEnabledAt,overdueEnabledAt:d?.overdueEnabledAt,reorderEnabledAt:d?.reorderEnabledAt};
}
export function newRoundRobinFields(now:number,settings:DocumentData|undefined,unworked:boolean,assignedUid:string,assignmentVersion:string){
 const c=crmAutomationConfig(settings);
 return {assignmentSource:'round_robin',automaticAssignedToUid:assignedUid,automaticAssignmentHistoryId:assignmentVersion,assignedAt:Timestamp.fromMillis(now),reassignCount:0,staleReviewAt:c.staleEnabled&&unworked&&now>=c.staleEnabledAt.toMillis()?Timestamp.fromMillis(now+c.staleSlaMinutes*60000):null};
}
export function dateOnlyFollowUpFields(date:string){const anchor=followUpAnchor(date);return {nextFollowUpAt:Timestamp.fromMillis(anchor.queueAtMs),followUpPrecision:'date',followUpAlertDueAt:Timestamp.fromMillis(anchor.alertDueAtMs)};}
