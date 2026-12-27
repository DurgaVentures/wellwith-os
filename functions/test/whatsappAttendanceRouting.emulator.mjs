import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
initializeApp({projectId:'demo-wa-present-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
const {manageWhatsAppCrmLeadWorkflow:workflow,processIncomingCrmLead,createWhatsAppCrmLead,runtimePath}=await import('../lib/whatsapp/crmLeadWorkflow.js');
const {manageWhatsAppWorkflowDrafts:drafts}=await import('../lib/whatsapp/workflowDrafts.js');
const {indiaAttendanceClock}=await import('../lib/hr/attendanceSites.js');
const hash=v=>createHash('sha256').update(v).digest('hex'),phone='synthetic-phone-present';
const date=()=>indiaAttendanceClock().date,suffix=()=>date().replaceAll('-','');
const punch=()=>Timestamp.now();
const make=async(uid,{role='telecaller',active=true,linked=true,shift=true,checkedOut=false,day=date(),shiftEmployee=uid,lunch=false,gpsExempt=false,malformed=false,employee=uid}={})=>{
 await db.doc('users/'+uid).set({role,status:active?'active':'inactive',displayName:uid});
 await db.doc('staffAttendanceProfiles/'+uid).set({status:linked?'active':'inactive',employeeId:employee,gpsRequired:!gpsExempt});
 if(shift)await db.doc('staffShiftSessions/'+uid+'_'+suffix()).set({date:day,staffUid:uid,employeeId:shiftEmployee,status:checkedOut?'completed':'checked_in',checkInAt:malformed?'bad':punch(),...(checkedOut?{checkOutAt:punch()}:{}),...(gpsExempt?{}:{checkInSite:{siteName:'Synthetic store'},checkInLocation:{latitude:12,longitude:74,accuracy:10}})});
 if(lunch)await db.doc('staffLunchSessions/'+uid+'_'+suffix()).set({date:day,staffUid:uid,employeeId:employee,status:'on_break',lunchStartedAt:punch()});
};
const proof=(uid)=>db.doc('staffShiftSessions/'+uid+'_'+suffix());
async function incoming(mobile,kind='text',dir='inbound',provider=phone){const waId='91'+mobile,conversationId=hash(provider+':'+waId),wamid=randomUUID(),messageId=hash(provider+':'+wamid);await db.doc('whatsappConversations/'+conversationId).set({waId,phoneNumberId:provider,customerName:'Synthetic enquiry'});await db.doc('whatsappConversations/'+conversationId+'/messages/'+messageId).set({waId,wamid,phoneNumberId:provider,type:kind,direction:dir,createdAt:Timestamp.fromMillis(Date.now()+10)});return {conversationId,messageId};}
const processLead=m=>processIncomingCrmLead(db,m.conversationId,m.messageId,phone);
const leadFor=async mobile=>(await db.collection('leads').where('mobile','==',mobile).get()).docs[0];
const call=(uid,data)=>workflow.run({auth:{uid},data});
const draftId=randomUUID(),definition={name:'Synthetic present routing',trigger:{kind:'message_received',match:'',template:''},requireConsent:false,steps:[{kind:'create_crm_lead',value:'default',language:''}]};
await make('owner',{role:'owner',shift:false});await make('manager',{role:'manager',shift:false});
await make('absent',{shift:false});await make('ended',{checkedOut:true});await make('inactive',{active:false});await make('unlinked',{linked:false});await make('oldDay',{day:'2025-01-01'});await make('wrongEmployee',{shiftEmployee:'other'});await make('onLunch',{lunch:true});await make('invalidStamp',{malformed:true});await make('a-present',{gpsExempt:true});await make('b-present');await make('duplicate1',{employee:'shared',shiftEmployee:'shared'});await make('duplicate2',{employee:'shared',shiftEmployee:'shared'});
await db.doc('businessSettings/crmAssignment').set({enabled:true,defaultAssigneeUid:'absent'});
await drafts.run({auth:{uid:'owner'},data:{action:'save',id:draftId,revision:0,definition}});
const normal={action:'enable',draftId,draftRevision:1,expectedVersion:0,requestId:randomUUID()};
test('legacy enabled without mode remains unchanged, owner-only attendance mode is explicit and version-bound',async()=>{
 await call('owner',normal);const mobile='9100000001';assert.equal((await processLead(await incoming(mobile))).result,'created_assigned');let l=(await leadFor(mobile)).data();assert.equal(l.assignedToUid,'absent');assert.equal(l.followUpDate,'');
 await call('owner',{action:'disable',expectedVersion:1,requestId:randomUUID()});const enable={...normal,expectedVersion:2,requestId:randomUUID(),routingMode:'present_round_robin'};
 await assert.rejects(call('manager',enable),{code:'permission-denied'});await assert.rejects(call('a-present',enable),{code:'permission-denied'});await assert.rejects(call('owner',{...enable,routingMode:'invalid'}),{code:'invalid-argument'});
 assert.equal((await call('owner',enable)).routingMode,'present_round_robin');assert.equal((await call('owner',enable)).replayed,true);await assert.rejects(call('owner',{...enable,routingMode:undefined}),{code:'already-exists'});
});
test('two present callers rotate atomically, trusted GPS-exempt eligible, all other candidates excluded',async()=>{
 const a=await incoming('9100000002'),b=await incoming('9100000003');await Promise.all([processLead(a),processLead(b),processLead(a)]);
 const leadA=await leadFor('9100000002'),leadB=await leadFor('9100000003');assert.deepEqual([leadA.data().assignedToUid,leadB.data().assignedToUid].sort(),['a-present','b-present']);
 for(const lead of [leadA,leadB]){assert.equal(lead.data().followUpDate,date());assert.equal(lead.data().stage,'new');const history=await lead.ref.collection('assignmentHistory').get();assert.equal(history.size,1);assert.equal(lead.data().lastAssignmentHistoryId,history.docs[0].id);assert.equal(history.docs[0].get('newAssignedToUid'),lead.data().assignedToUid);}
 const repeated=await processLead(a);assert.equal(repeated.replayed,true);assert.equal((await leadA.ref.collection('assignmentHistory').get()).size,1);
 assert.equal((await db.doc(runtimePath).get()).get('routingCursorUid'),'b-present');
});
test('existing owned and terminal leads never mutate; unowned open reused and due date only fills empty',async()=>{
 const owned=db.doc('leads/owned'),closed=db.doc('leads/closed'),open=db.doc('leads/open'),scheduled=db.doc('leads/scheduled'),ambiguous=db.doc('leads/legacyOwner');
 await owned.set({leadNo:'LEGACY-OWNED',mobile:'9100000004',stage:'new',assignedToUid:'absent',followUpDate:''});await closed.set({leadNo:'LEGACY-CLOSED',mobile:'9100000005',stage:'converted',assignedToUid:'',followUpDate:''});await open.set({leadNo:'LEGACY-OPEN',mobile:'9100000006',stage:'contacted',assignedToUid:'',followUpDate:''});await scheduled.set({leadNo:'LEGACY-SCHEDULED',mobile:'9100000007',stage:'follow_up',assignedToUid:'',followUpDate:'2099-01-01'});await ambiguous.set({leadNo:'LEGACY-AMBG',mobile:'9100000008',stage:'new',assignedToUid:'',assignedTo:'Legacy owner',followUpDate:''});
 for(const ref of [owned,closed,ambiguous]){const original=await ref.get();assert.equal((await processLead(await incoming(original.get('mobile')))).result,'existing_lead');assert.deepEqual((await ref.get()).data(),original.data());assert.equal((await ref.collection('assignmentHistory').get()).size,0);}
 await processLead(await incoming('9100000006'));assert.equal((await open.get()).get('assignedToUid'),'a-present');assert.equal((await open.get()).get('stage'),'contacted');assert.equal((await open.get()).get('followUpDate'),date());
 await processLead(await incoming('9100000007'));assert.equal((await scheduled.get()).get('assignedToUid'),'b-present');assert.equal((await scheduled.get()).get('followUpDate'),'2099-01-01');
 assert.equal((await open.collection('assignmentHistory').get()).size,1);
});
test('when nobody is eligible, no default assignment or fabricated presence; due today, no assignment audit',async()=>{
 await proof('a-present').update({status:'completed',checkOutAt:punch()});await db.doc('staffLunchSessions/b-present_'+suffix()).set({staffUid:'b-present',employeeId:'b-present',date:date(),status:'on_break',lunchStartedAt:punch()});
 const mobile='9100000009';assert.equal((await processLead(await incoming(mobile))).result,'created_unassigned');const l=await leadFor(mobile);assert.equal(l.get('assignedToUid'),'');assert.equal(l.get('followUpDate'),date());assert.equal((await l.ref.collection('assignmentHistory').get()).size,0);
 const manual=await db.runTransaction(tx=>createWhatsAppCrmLead(db,tx,{actorUid:'absent',conversationId:'synthetic-manual',mobile:'9100000010',name:'Synthetic manual',customerId:'',assignedSelf:'absent',details:{address:'Synthetic',city:'Synthetic',state:'Karnataka',pincode:'575001',alternateMobile:''}}));assert.equal(manual.assignedToUid,'absent');assert.equal((await db.doc('leads/'+manual.leadId).get()).get('followUpDate'),'');
});
test('bounded pool fail closed; wrong phone/outbound ignored; disabling keeps previous state inert',async()=>{
 await Promise.all(Array.from({length:51},(_,i)=>db.doc('users/extra'+i).set({role:'telecaller',status:'active'})));
 const mobile='9100000011',m=await incoming(mobile);assert.equal((await processLead(m)).result,'created_unassigned');const receipt=await db.doc('whatsappWorkflowRuns/'+hash(m.conversationId+':'+m.messageId)).get();assert.equal(receipt.get('routingReason'),'pool_limit');assert.equal((await leadFor(mobile)).get('assignedToUid'),'');
 assert.equal((await processLead(await incoming('9100000012','text','outbound'))).result,'ignored');assert.equal((await processLead(await incoming('9100000013','text','inbound','wrong-phone'))).result,'ignored');
 await call('owner',{action:'disable',expectedVersion:3,requestId:randomUUID()});assert.equal((await processLead(await incoming('9100000014'))).result,'ignored');
 assert.equal((await db.collection('customers').get()).size,0);assert.equal((await db.collection('sales').get()).size,0);
});

test('owner policy toggle preserves live recipe, before/after audit, optimistic version and exact replay',async()=>{
 const runtime=db.doc(runtimePath),initial=(await runtime.get()).data();
 assert.equal(initial.enabled,false);
 const enable={...normal,expectedVersion:initial.version,requestId:randomUUID()};
 await call('owner',enable);
 const before=(await runtime.get()).data(),change={action:'setRoutingMode',expectedVersion:before.version,requestId:randomUUID(),routingMode:'present_round_robin'};
 for(const uid of ['manager','a-present','inactive'])await assert.rejects(call(uid,change),{code:'permission-denied'});
 await assert.rejects(call('owner',{...change,draftId}),{code:'invalid-argument'});
 await assert.rejects(call('owner',{...change,routingMode:'unknown'}),{code:'invalid-argument'});
 await assert.rejects(call('owner',{...change,expectedVersion:before.version-1}),{code:'aborted'});
 const two=await Promise.all([call('owner',change),call('owner',change)]);
 assert.equal(two.filter(r=>r.replayed).length,1);for(const result of two){assert.equal(result.routingMode,'present_round_robin');assert.equal(result.applied.routingMode,'present_round_robin');assert.equal(result.applied.version,before.version+1);}
 const after=(await runtime.get()).data();
 for(const k of ['enabled','draftId','draftRevision','enabledBy','enabledAt'])assert.deepEqual(after[k],before[k]);
 const receipt=(await db.collection('whatsappWorkflowActivationReceipts').doc(hash('owner:'+change.requestId)).get()).data();
 assert.equal(receipt.action,'setRoutingMode');assert.equal(receipt.actorUid,'owner');assert.equal(receipt.before.routingMode,'legacy_default');assert.equal(receipt.after.routingMode,'present_round_robin');assert.equal(receipt.after.version,after.version);assert.ok(receipt.createdAt);
 await assert.rejects(call('owner',{...change,routingMode:'legacy_default'}),{code:'already-exists'});
 await assert.rejects(call('owner',{...change,requestId:randomUUID(),expectedVersion:after.version}),{code:'failed-precondition'});
 const off={action:'setRoutingMode',expectedVersion:after.version,requestId:randomUUID(),routingMode:'legacy_default'};
 await runtime.update({routingCursorDay:date(),routingCursorUid:'a-present'});
 const disabled=await call('owner',off);assert.equal(disabled.enabled,true);assert.equal(disabled.applied.routingMode,'legacy_default');
 const live=(await runtime.get()).data();assert.equal(live.routingMode,undefined);assert.equal(live.routingCursorDay,undefined);assert.equal(live.routingCursorUid,undefined);assert.equal(live.enabled,true);
 const replay=await call('owner',change);assert.equal(replay.replayed,true);assert.equal(replay.applied.routingMode,'present_round_robin');assert.equal(replay.routingMode,undefined);assert.equal(replay.version,live.version);
});
test('policy and disable race is atomic; invalid active revision fails closed, inactive workflow cannot toggle',async()=>{
 const runtime=db.doc(runtimePath),before=(await runtime.get()).data();
 const change={action:'setRoutingMode',routingMode:'present_round_robin',expectedVersion:before.version,requestId:randomUUID()};
 await runtime.update({draftRevision:999});
 await assert.rejects(call('owner',change),{code:'failed-precondition'});
 await runtime.update({draftRevision:before.draftRevision});
 const disable={action:'disable',expectedVersion:before.version,requestId:randomUUID()};
 const results=await Promise.allSettled([call('owner',change),call('owner',disable)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected'&&r.reason.code==='aborted').length,1);
 let state=(await runtime.get()).data();assert.equal(state.version,before.version+1);
 if(state.enabled){await call('owner',{action:'disable',expectedVersion:state.version,requestId:randomUUID()});state=(await runtime.get()).data();}
 await assert.rejects(call('owner',{...change,expectedVersion:state.version,requestId:randomUUID()}),{code:'failed-precondition'});
});

test('active second owner cannot toggle stale/missing/malformed original enabler; explicit disable and re-enable recovers without silent reassignment',async()=>{
 const ref=db.doc(runtimePath),original=db.doc('users/owner');
 const initial=(await ref.get()).data();assert.equal(initial.enabled,false);
 await make('second-owner',{role:'owner',shift:false});
 await call('owner',{...normal,expectedVersion:initial.version,requestId:randomUUID()});
 const enabled=(await ref.get()).data();assert.equal(enabled.enabledBy,'owner');
 const blocked=async()=>{
  const before=(await ref.get()).data();
  const request={action:'setRoutingMode',expectedVersion:before.version,requestId:randomUUID(),routingMode:'present_round_robin'};
  await assert.rejects(call('second-owner',request),e=>e.code==='failed-precondition'&&/Active workflow owner needs review/.test(e.message));
  assert.deepEqual((await ref.get()).data(),before);
  assert.equal((await db.collection('whatsappWorkflowActivationReceipts').doc(hash('second-owner:'+request.requestId)).get()).exists,false);
 };
 await original.update({status:'inactive'});await blocked();
 await original.delete();await blocked();
 await original.set({status:'active',role:'manager'});await blocked();
 await original.set({status:'active',role:'owner'});
 await ref.update({enabledBy:'malformed/id'});await blocked();
 await ref.update({enabledBy:'owner',enabledAt:'not-a-timestamp'});await blocked();
 await ref.update({enabledAt:Timestamp.fromMillis(Date.now()+3600000)});await blocked();
 await ref.update({enabledAt:enabled.enabledAt});
 await original.update({status:'inactive'});
 // Disable is still permitted for an active owner so the stale configuration is recoverable.
 await call('second-owner',{action:'disable',expectedVersion:enabled.version,requestId:randomUUID()});
 const recovered=await call('second-owner',{...normal,expectedVersion:enabled.version+1,requestId:randomUUID(),routingMode:'present_round_robin'});
 assert.equal(recovered.routingMode,'present_round_robin');assert.equal((await ref.get()).data().enabledBy,'second-owner');
});

test('IST day changed during attendance evaluation fails closed for pool cap, no candidates and otherwise valid old-day evidence',async()=>{
 const {selectPresentTelecaller}=await import('../lib/whatsapp/attendanceRouting.js');
 const previous=new Date(Date.now()-24*60*60*1000),previousDay=indiaAttendanceClock(previous).date;
 assert.notEqual(previousDay,date());
 const decision=()=>db.runTransaction(tx=>selectPresentTelecaller(db,tx,{},previous));
 const expected={day:date(),uid:'',name:'',reason:'day_changed'};
 // Existing synthetic over-limit pool exercises the early-return path.
 assert.deepEqual(await decision(),expected);
 const users=await db.collection('users').where('role','==','telecaller').where('status','==','active').get();
 // All fixture-only accounts are deactivated to exercise the early empty path.
 await Promise.all(users.docs.map(d=>d.ref.update({status:'inactive'})));assert.deepEqual(await decision(),expected);
 // Even a valid previous-day candidate must not be selected after IST date changes.
 const uid='a-present';await db.doc('users/'+uid).update({status:'active'});
 await db.doc('staffShiftSessions/'+uid+'_'+previousDay.replaceAll('-','')).set({date:previousDay,staffUid:uid,employeeId:uid,status:'checked_in',checkInAt:Timestamp.fromMillis(previous.getTime()-1)});
 assert.deepEqual(await decision(),expected);
});

test('old-day selected route is revalidated after numbering reads before new lead writes, unassigned and current-day due without stale audit',async()=>{
 const priorDay=indiaAttendanceClock(new Date(Date.now()-24*60*60*1000)).date,nowDay=date();
 assert.notEqual(priorDay,nowDay);
 const staleRouting={day:priorDay,uid:'a-present',name:'Synthetic checked-in yesterday',reason:'assigned'};
 const before=(await db.doc(runtimePath).get()).data();
 const runId=hash('synthetic late numbering read');
 const created=await db.runTransaction(tx=>createWhatsAppCrmLead(db,tx,{actorUid:'second-owner',conversationId:'synthetic-late-create',mobile:'9100000015',name:'Synthetic late creation',customerId:'',attendanceRouting:staleRouting,attendanceRoutingRunId:runId}));
 assert.deepEqual(created.attendanceRouting,{day:nowDay,uid:'',name:'',reason:'day_changed'});
 assert.equal(created.assignedToUid,'');
 const ref=db.doc('leads/'+created.leadId),doc=(await ref.get()).data();assert.equal(doc.assignedToUid,'');assert.equal(doc.assignedTo,'');assert.equal(doc.followUpDate,nowDay);assert.equal(doc.lastAssignmentHistoryId,undefined);
 assert.equal((await ref.collection('assignmentHistory').get()).size,0);
 assert.deepEqual((await db.doc(runtimePath).get()).data(),before);
});
