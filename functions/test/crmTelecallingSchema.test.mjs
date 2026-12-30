import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {CRM_AUTOMATION_DEFAULTS,CRM_OPEN_STAGES,followUpAnchor,manualTimingCounts} from '../src/crm/crmTelecallingSchema.ts';
test('manual duration is not provider verification and missed outcomes contribute zero talk',()=>{
 for(const result of ['no_answer','busy','switched_off'])assert.deepEqual(manualTimingCounts(result,55,true),{attempts:1,connected:0,manualTalkSeconds:0,timedCalls:1});
 assert.deepEqual(manualTimingCounts('answered',55),{attempts:1,connected:1,manualTalkSeconds:55,timedCalls:1});
 assert.equal(manualTimingCounts('callback',55).connected,0);assert.equal(manualTimingCounts('callback',55,true).manualTalkSeconds,55);
 assert.throws(()=>manualTimingCounts('answered',-1));assert.throws(()=>manualTimingCounts('answered',86401));assert.throws(()=>manualTimingCounts('unknown',2));
 assert.deepEqual(CRM_OPEN_STAGES,['new','contacted','follow_up']);assert.deepEqual(CRM_AUTOMATION_DEFAULTS,{staleSlaMinutes:30,maxAutoReassignments:3,overdueScanMinutes:15,staleScanMinutes:10,reorderDays:28});
});
test('legacy date-only fallback and minute-precision anchors are explicitly different in IST',()=>{
 const dateOnly=followUpAnchor('2026-12-30');
 assert.equal(dateOnly.precision,'date');assert.equal(new Date(dateOnly.queueAtMs).toISOString(),'2026-12-29T18:30:00.000Z');assert.equal(new Date(dateOnly.alertDueAtMs).toISOString(),'2026-12-30T18:30:00.000Z');
 const timed=followUpAnchor('2026-12-30','15:45');assert.equal(timed.precision,'minute');assert.equal(new Date(timed.queueAtMs).toISOString(),'2026-12-30T10:15:00.000Z');assert.equal(timed.alertDueAtMs,timed.queueAtMs);
 assert.throws(()=>followUpAnchor('2026-02-30'));assert.throws(()=>followUpAnchor('2026-12-30','25:00'));assert.throws(()=>followUpAnchor('30-12-2026'));
});
test('exact approved composite index plan preserves existing seven and CRM ten plus one workflow authoring index',()=>{
 const d=JSON.parse(readFileSync(new URL('../../firestore.indexes.json',import.meta.url),'utf8'));
 const names=d.indexes.map(x=>[x.collectionGroup,x.queryScope,...x.fields.map(f=>f.fieldPath+':'+f.order)].join('|'));
 assert.equal(names.length,18);assert.equal(new Set(names).size,18);assert.deepEqual(d.fieldOverrides,[]);
 assert.deepEqual(names.slice(0,7),[
 'exhibitionCaptures|COLLECTION|createdBy:ASCENDING|createdAt:DESCENDING',
 'hrRecords|COLLECTION|recordType:ASCENDING|staffUid:ASCENDING',
 'hrRecords|COLLECTION|recordType:ASCENDING|employeeId:ASCENDING|testMode:ASCENDING',
 'hrRecords|COLLECTION|recordType:ASCENDING|status:ASCENDING|date:ASCENDING',
 'customerStoreCredentials|COLLECTION|enabled:ASCENDING|createdAt:DESCENDING|__name__:DESCENDING',
 'sales|COLLECTION|invoiceSequenceId:ASCENDING|invoiceSequenceNumber:ASCENDING',
 'customerReorderOrders|COLLECTION|channel:ASCENDING|createdAt:DESCENDING'
 ]);
 assert.deepEqual(names.slice(7,17),[
 'leads|COLLECTION|assignedToUid:ASCENDING|stage:ASCENDING|nextFollowUpAt:ASCENDING',
 'leads|COLLECTION|stage:ASCENDING|nextFollowUpAt:ASCENDING',
 'leads|COLLECTION|assignedToUid:ASCENDING|stage:ASCENDING|createdAt:ASCENDING',
 'leads|COLLECTION|stage:ASCENDING|createdAt:ASCENDING',
 'crmReorderFollowUps|COLLECTION|assignedToUid:ASCENDING|state:ASCENDING|dueAt:ASCENDING',
 'crmReorderFollowUps|COLLECTION|state:ASCENDING|dueAt:ASCENDING',
 'activities|COLLECTION_GROUP|type:ASCENDING|createdAt:ASCENDING',
 'activities|COLLECTION_GROUP|createdBy:ASCENDING|type:ASCENDING|createdAt:ASCENDING',
 'leads|COLLECTION|assignedToUid:ASCENDING|stage:ASCENDING|followUpDate:ASCENDING',
 'leads|COLLECTION|stage:ASCENDING|followUpDate:ASCENDING'
 ]);
 assert.deepEqual(names.slice(17),['automationWorkflows|COLLECTION|scopeKey:ASCENDING|updatedAt:DESCENDING']);
});
