import assert from 'node:assert/strict';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { randomUUID,createHash } from 'node:crypto';
import { attendanceReminderDue, indiaAttendanceClock, authorizedSiteNames, matchAttendanceSite } from '../lib/hr/attendanceSites.js';

const projectId = process.env.GCLOUD_PROJECT || 'wellwithosnew';
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
const app = initializeApp({ projectId }, 'staff-attendance-emulator-test');
const auth = getAuth(app);
const db = getFirestore(app);
const endpoint = `http://127.0.0.1:5001/${projectId}/asia-south1/recordStaffAttendance`;
const apiKey = 'fake-api-key';
const date = indiaAttendanceClock().date;
const day = date.replaceAll('-', '');
const suffix = Date.now();
const uid = `attendance-staff-${suffix}`;
const otherUid = `attendance-other-${suffix}`;
const badUid = `attendance-inactive-${suffix}`;
const hrUid=`attendance-hr-${suffix}`;
const exemptUid=`attendance-exempt-${suffix}`;
const docs = [];
const users = [];

async function tokenFor(id) {
  const token = await auth.createCustomToken(id);
  const response = await fetch(`http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, returnSecureToken: true })
  });
  const body = await response.json();
  assert.equal(response.ok, true, JSON.stringify(body));
  return body.idToken;
}
async function call(action, token, extra = {}) {
  return fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ data: { action, date, ...extra } })
  });
}
async function status(token, extra={}) {
  return fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:JSON.stringify({data:{action:'get_today_status',...extra}})});
}
async function changeSite(token,data) {
  return fetch(`http://127.0.0.1:5001/${projectId}/asia-south1/manageHrRecords`,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:JSON.stringify({data})});
}
async function rejected(response, label) {
  const body = await response.json();
  assert.equal(response.ok, false, `${label}: expected rejection, got ${JSON.stringify(body)}`);
  assert.ok(body.error?.status, `${label}: missing callable error status`);
}
async function identity(id, role = 'cashier', status = 'active', profile = true) {
  await auth.createUser({ uid: id, email: `${id}@example.test`, password: 'test-password-123' });
  users.push(id);
  await db.collection('users').doc(id).set({ uid: id, role, status });
  docs.push(['users', id]);
  if (profile) {
    await db.collection('staffAttendanceProfiles').doc(id).set({
      employeeId: `EMP-${id}`, employeeName: id, status: 'active',
      gpsRequired: true, lunchAllowanceMinutes: 45
    });
    docs.push(['staffAttendanceProfiles', id]);
  }
}
try {
  await db.collection('attendanceSettings').doc('store').set({
    latitude: 12.9716, longitude: 77.5946, radiusMeters: 150
  });
  docs.push(['attendanceSettings', 'store']);
  await identity(uid);
  await identity(otherUid, 'manager');
  await identity(badUid, 'cashier', 'inactive');
  await identity(hrUid,'hr');
  await identity(exemptUid,'cashier');
  await db.doc(`staffAttendanceProfiles/${exemptUid}`).update({gpsRequired:false});
  const staffToken = await tokenFor(uid);
  const otherToken = await tokenFor(otherUid);
  const inactiveToken = await tokenFor(badUid);
  const hrToken=await tokenFor(hrUid);
  const exemptToken=await tokenFor(exemptUid);
  const near = { latitude: 12.9716, longitude: 77.5946, accuracy: 20 };

  await rejected(await call('check_in', null, { location: near }), 'unauthenticated');
  await rejected(await call('check_in', inactiveToken, { location: near }), 'inactive user');
  await rejected(await call('unknown', staffToken, { location: near }), 'invalid action');
  await rejected(await call('check_in', staffToken, { date: '2026-02-30', location: near }), 'invalid date');
  await rejected(await call('check_in', staffToken, {date:'2000-01-01',location:near}), 'backdated valid date');
  await rejected(await call('check_in', staffToken, {location:{latitude:null,longitude:0,accuracy:10}}),'non-numeric supplied GPS');
  await rejected(await status(null),'unauthenticated status');
  await rejected(await status(inactiveToken),'inactive status');
  await rejected(await status(staffToken,{staffUid:otherUid}),'status scope injection');
  const initialStatus=await (await status(staffToken)).json();
  assert.equal(initialStatus.result?.date,date);
  assert.deepEqual(initialStatus.result?.siteNames,['Store']);
  assert.equal(initialStatus.result?.status,'not_started');
  assert.equal(initialStatus.result?.latitude,undefined);
  const clock={date:'2026-12-28',time:'08:00',weekday:1};
  assert.equal(attendanceReminderDue(clock,false,undefined,false,false),true);
  assert.equal(attendanceReminderDue(clock,true,undefined,false,false),false);
  assert.equal(attendanceReminderDue(clock,false,undefined,true,false),false);
  assert.equal(attendanceReminderDue(clock,false,undefined,false,true),false);
  assert.equal(attendanceReminderDue(clock,false,{effectiveFrom:'2026-12-27',weeklyOffDays:[1]},false,false),false);
  assert.equal(attendanceReminderDue(clock,false,{effectiveFrom:'2026-12-29',weeklyOffDays:[1]},false,false),true);
  assert.equal(attendanceReminderDue({...clock,weekday:0},false,undefined,false,false),false);
  assert.equal(attendanceReminderDue({...clock,weekday:0},false,{effectiveFrom:'2026-12-27',weeklyOffDays:[1]},false,false),true);
  assert.equal(attendanceReminderDue({...clock,time:'12:00'},false,undefined,false,false),false);
  assert.equal(indiaAttendanceClock(new Date('2026-12-26T20:00:00Z')).date,'2026-12-27');
  const site={enabled:true,siteName:'Temporary Exhibition',latitude:12.9816,longitude:77.6046,radiusMeters:100,activeFrom:'2026-12-01',activeThrough:'2026-12-02'};
  assert.deepEqual(authorizedSiteNames(undefined,site,'2026-12-02'),['Temporary Exhibition']);
  assert.deepEqual(authorizedSiteNames(undefined,site,'2026-12-03'),[]);
  assert.throws(()=>matchAttendanceSite({latitude:site.latitude,longitude:site.longitude,accuracy:10},undefined,site,'2026-12-03'));
  assert.equal(matchAttendanceSite({latitude:site.latitude,longitude:site.longitude,accuracy:10},undefined,site,'2026-12-02').siteId,'exhibition');
  await rejected(await call('check_in', staffToken), 'missing GPS');
  await rejected(await call('check_in', staffToken, { location: { latitude: 91, longitude: 0, accuracy: 10 } }), 'invalid coordinates');
  await rejected(await call('check_in', staffToken, { location: { ...near, accuracy: 101 } }), 'poor GPS accuracy');
  await rejected(await call('check_in', staffToken, { location: { latitude: 13.2, longitude: 77.6, accuracy: 10 } }), 'outside geofence');

  const responses = await Promise.all([
    call('check_in', staffToken, { location: near }),
    call('check_in', staffToken, { location: near })
  ]);
  const bodies = await Promise.all(responses.map(r => r.json()));
  assert.equal(responses.filter(r => r.ok).length, 1, 'concurrent check-in must create exactly one session');
  assert.equal(responses.filter(r => !r.ok).length, 1, 'duplicate concurrent check-in must fail');
  const shiftId = `${uid}_${day}`;
  const shift = db.collection('staffShiftSessions').doc(shiftId);
  docs.push(['staffShiftSessions', shiftId]);
  assert.equal((await shift.get()).data()?.status, 'checked_in');
  assert.equal((await shift.get()).data()?.staffUid, uid);
  assert.equal((await shift.get()).data()?.employeeId, `EMP-${uid}`);
  await rejected(await call('check_out', otherToken, { location: near }), 'other user without own shift');
  await rejected(await call('check_in', staffToken, { location: near }), 'duplicate check-in');
  assert.equal((await shift.get()).data()?.checkInSite?.siteId,'store');
  const exhibition={latitude:12.9816,longitude:77.6046,accuracy:18};
  await rejected(await call('check_out',staffToken,{location:exhibition}),'unconfigured exhibition');
  const request={action:'saveExhibitionAttendanceSite',requestId:randomUUID(),expectedVersion:null,enabled:true,siteName:'Synthetic Exhibition',latitude:exhibition.latitude,longitude:exhibition.longitude,radiusMeters:100,activeFrom:date,activeThrough:date};
  await rejected(await changeSite(staffToken,request),'cashier cannot authorize worksite');
  await rejected(await changeSite(otherToken,request),'manager cannot authorize worksite GPS');
  const result=await changeSite(hrToken,request);assert.equal(result.ok,true,JSON.stringify(await result.json()));
  docs.push(['attendanceSettings','exhibition'],['attendanceSettings/exhibition/changes',request.requestId]);
  const receipt=await db.doc(`attendanceSettings/exhibition/changes/${request.requestId}`).get();
  assert.equal(receipt.get('updatedBy'),hrUid);assert.equal(receipt.get('after.siteName'),'Synthetic Exhibition');
  const replay=await changeSite(hrToken,request);assert.equal((await replay.json()).result.replayed,true);
  await rejected(await changeSite(hrToken,{...request,siteName:'Different name'}),'reused request ID');
  await rejected(await changeSite(hrToken,{...request,requestId:randomUUID()}),'stale config version');
  const runningStatus=await (await status(staffToken)).json();assert.equal(runningStatus.result?.shouldRemind,false);assert.deepEqual(runningStatus.result?.siteNames,['Store','Synthetic Exhibition']);
  // The caller owns the one Store drawer. A newer client requires a physical close or an explicit exception; an unrelated employee is unaffected.
  const drawerId='synthetic-attendance-drawer-'+suffix,drawerRef=db.doc('cashierShifts/'+drawerId),controlRef=db.doc('cashierShifts/active-control');
  const beforeControl=await db.doc('cashierShifts/active-control').get();assert.equal(beforeControl.exists,false);
  const noControl=await call('get_counter_status',staffToken,{date:undefined});assert.equal((await noControl.json()).result.counterState,'unavailable');
  await drawerRef.set({cashierUid:uid,cashierName:'Synthetic cashier',status:'open',openingCash:100});
  await controlRef.set({status:'open',activeShiftId:drawerId,lastClosedShiftId:null});docs.push(['cashierShifts',drawerId],['cashierShifts','active-control']);
  const counterStatus=async token=>fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({data:{action:'get_counter_status'}})});
  const own=(await (await counterStatus(staffToken)).json()).result;assert.equal(own.ownDrawerShiftId,drawerId);assert.equal(own.manager,false);assert.deepEqual(own.exceptions,[]);
  const foreign=(await (await counterStatus(exemptToken)).json()).result;assert.equal(foreign.ownDrawerShiftId,null);assert.deepEqual(foreign.exceptions,[]);
  await rejected(await counterStatus(null),'unauth counter status');
  const protocol={counterProtocolVersion:1,requestId:randomUUID(),counterException:null,location:exhibition};
  const blocked=await call('check_out',staffToken,protocol);assert.equal(blocked.ok,false);const blockedBody=await blocked.json();assert.equal(blockedBody.error.details.handoverRequired,true);assert.equal((await shift.get()).get('status'),'checked_in');
  await rejected(await call('check_out',staffToken,{...protocol,counterException:{drawerShiftId:'wrong-drawer',reason:'Synthetic cross-site reason'}}),'wrong drawer');
  await rejected(await call('check_out',staffToken,{...protocol,counterException:{drawerShiftId:drawerId,reason:'short'}}),'missing detailed reason');
  const accepted={...protocol,requestId:randomUUID(),counterException:{drawerShiftId:drawerId,reason:'Transferred to Exhibition today; manager must count Store cash.'}};
  const checkout = await call('check_out', staffToken, accepted);
  const exceptionId=shift.id;docs.push(['staffCounterHandoverExceptions',exceptionId],['staffAttendancePunchRequests',exceptionId]);

  const checkoutBody = await checkout.json();
  assert.equal(checkout.ok, true, JSON.stringify(checkoutBody));
  assert.equal(checkoutBody.result?.status, 'completed');
  assert.equal(checkoutBody.result.counterExceptionRecorded,true);
  const audit=await db.doc('staffCounterHandoverExceptions/'+exceptionId).get();assert.equal(audit.get('drawerShiftId'),drawerId);assert.equal(audit.get('staffUid'),uid);assert.equal(audit.get('reason'),accepted.counterException.reason);assert.equal(audit.get('checkOutSiteName'),'Synthetic Exhibition');assert.equal(audit.get('statusAtPunchOut'),'open');
  assert.equal((await drawerRef.get()).get('openingCash'),100);assert.equal((await drawerRef.get()).get('status'),'open');assert.equal((await controlRef.get()).get('activeShiftId'),drawerId);
  const beforeReplay=(await shift.get()).get('checkOutAt');const retry=await call('check_out',staffToken,accepted);assert.equal(retry.ok,true);assert.equal((await retry.json()).result.replayed,true);assert.ok((await shift.get()).get('checkOutAt').isEqual(beforeReplay));
  await rejected(await call('check_out',staffToken,{...accepted,counterException:{...accepted.counterException,reason:'Different synthetic reason'}}),'changed retry');
  const yesterday=new Date(Date.parse(date+'T00:00:00Z')-86400000).toISOString().slice(0,10),pastId=uid+'_'+yesterday.replaceAll('-','');
  const pastShift=db.doc('staffShiftSessions/'+pastId),pastReceipt=db.doc('staffAttendancePunchRequests/'+pastId),pastAt=new Date(yesterday+'T12:00:00Z');
  const pastDigest=createHash('sha256').update(JSON.stringify([uid,yesterday,exhibition,[drawerId,accepted.counterException.reason]])).digest('hex');
  docs.push(['staffShiftSessions',pastId],['staffAttendancePunchRequests',pastId]);
  await pastShift.set({date:yesterday,staffUid:uid,employeeId:uid,status:'completed',checkOutAt:pastAt});await pastReceipt.set({version:1,staffUid:uid,requestId:accepted.requestId,digest:pastDigest,siteName:'Synthetic Exhibition',counterExceptionRecorded:true,counterState:'open'});
  const priorDay=await call('check_out',staffToken,{...accepted,date:yesterday});assert.equal(priorDay.ok,true);assert.equal((await priorDay.json()).result.replayed,true);assert.equal((await pastShift.get()).get('checkOutAt').toMillis(),pastAt.getTime());
  await rejected(await call('check_out',staffToken,{...accepted,date:yesterday,requestId:randomUUID()}),'changed historical retry');
  await rejected(await call('check_out',exemptToken,{...protocol,date:yesterday,counterException:null}),'new historical punch denied');
  assert.equal((await db.doc('staffShiftSessions/'+exemptUid+'_'+yesterday.replaceAll('-','')).get()).exists,false);
  await rejected(await call('check_out',exemptToken,{date:yesterday}),'legacy historical punch denied');

  const view=(await (await counterStatus(otherToken)).json()).result;assert.equal(view.manager,true);assert.equal(view.exceptions.length,1);assert.equal(view.exceptions[0].reason,accepted.counterException.reason);
  assert.deepEqual((await (await counterStatus(exemptToken)).json()).result.exceptions,[]);

  const completedShift=(await shift.get()).data();
  assert.equal(completedShift?.status,'completed');
  assert.equal(completedShift?.checkInSite?.siteId,'store');assert.equal(completedShift?.checkOutSite?.siteId,'exhibition');
  assert.deepEqual(completedShift?.checkInLocation,near);assert.deepEqual(completedShift?.checkOutLocation,exhibition);
  const completedStatus=await (await status(staffToken)).json();assert.equal(completedStatus.result.shouldRemind,false);
  const otherShiftId=`${otherUid}_${day}`;
  const exhibitionIn=await call('check_in',otherToken,{location:exhibition});assert.equal(exhibitionIn.ok,true);docs.push(['staffShiftSessions',otherShiftId]);
  const config=await db.doc('attendanceSettings/exhibition').get();const stamp=config.get('updatedAt');
  const disable={...request,requestId:randomUUID(),expectedVersion:`${stamp.seconds}:${stamp.nanoseconds}`,enabled:false};
  const disableResult=await changeSite(hrToken,disable);assert.equal(disableResult.ok,true);docs.push(['attendanceSettings/exhibition/changes',disable.requestId]);
  await rejected(await call('check_out',otherToken,{location:exhibition}),'disabled site cannot check out');
  const reverse=await call('check_out',otherToken,{location:near,counterProtocolVersion:1,requestId:randomUUID(),counterException:null});assert.equal(reverse.ok,true);docs.push(['staffAttendancePunchRequests',otherShiftId]);
  const reverseDoc=(await db.doc(`staffShiftSessions/${otherShiftId}`).get()).data();assert.equal(reverseDoc.checkInSite.siteId,'exhibition');assert.equal(reverseDoc.checkOutSite.siteId,'store');
  await drawerRef.update({status:'pending_review'});await controlRef.set({status:'closed',activeShiftId:null,lastClosedShiftId:drawerId});
  assert.deepEqual((await (await counterStatus(otherToken)).json()).result.exceptions,[]);assert.equal((await db.doc('staffCounterHandoverExceptions/'+exceptionId).get()).exists,true);
  const exemptShiftId=`${exemptUid}_${day}`;docs.push(['staffShiftSessions',exemptShiftId]);
  assert.equal((await call('check_in',exemptToken)).ok,true);assert.equal((await call('check_out',exemptToken)).ok,true);assert.equal((await db.doc(`staffShiftSessions/${exemptShiftId}`).get()).get('checkOutSite'),null);
  await rejected(await call('check_out', staffToken, { location: near }), 'duplicate checkout');

  const lunchId = `${uid}_${day}`;
  const lunch = db.collection('staffLunchSessions').doc(lunchId);
  docs.push(['staffLunchSessions', lunchId]);
  const start = await call('start_lunch', staffToken);
  const startBody = await start.json();
  assert.equal(start.ok, true, JSON.stringify(startBody));
  assert.equal(startBody.result?.status, 'on_break');
  assert.equal((await lunch.get()).data()?.allowanceMinutes, 45);
  await rejected(await call('start_lunch', staffToken), 'duplicate lunch start');
  await rejected(await call('end_lunch', otherToken), 'other user ending lunch');
  const end = await call('end_lunch', staffToken);
  const endBody = await end.json();
  assert.equal(end.ok, true, JSON.stringify(endBody));
  assert.equal(endBody.result?.status, 'completed');
  assert.equal((await lunch.get()).data()?.status, 'completed');
  await rejected(await call('end_lunch', staffToken), 'duplicate lunch end');

  const forgedId = `${otherUid}_${day}`;
  await db.collection('staffShiftSessions').doc(forgedId).set({
    staffUid: uid, employeeId: 'forged', date, status: 'checked_in'
  });
  docs.push(['staffShiftSessions', forgedId]);
  await rejected(await call('check_out', otherToken, { location: near }), 'mismatched session owner');
  console.log('PASS: attendance callable auth/profile checks, action/date validation, GPS/geofence, authorized cross-site Store→Exhibition and Exhibition→Store, disabled-site denial, versioned configuration/receipt, atomic duplicate prevention, reminder guards, GPS exemption, lunch transitions, and ownership checks.');
} finally {
  for (const [collection, id] of docs.reverse()) await db.collection(collection).doc(id).delete().catch(() => undefined);
  for (const id of users) await auth.deleteUser(id).catch(() => undefined);
  await app.delete();
}
