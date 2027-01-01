import {createHash} from 'node:crypto';
import { getFirestore, FieldValue, type DocumentSnapshot,type Firestore,type Transaction } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import { attendanceReminderDue, authorizedSiteNames, indiaAttendanceClock, type AttendanceLocation } from './attendanceSites.js';
import {assignedExhibitionAttendanceSite,matchEventAttendanceSite} from './exhibitionAttendanceSites.js';

const REGION = 'asia-south1';
async function ownEventDrawerControls(db:Firestore,tx:Transaction,uid:string){
 const rows=await tx.get(db.collection('cashierShifts').where('cashierUid','==',uid).where('status','==','open').limit(101));
 if(rows.size>100)throw new HttpsError('failed-precondition','Drawer history exceeds safe attendance review. Contact Accounts.');
 const active=rows.docs.filter(d=>d.get('status')==='open'&&typeof d.get('eventId')==='string'&&d.get('eventId'));
 const controls=await Promise.all(active.map(d=>tx.get(db.doc('exhibitionCashierControls/'+d.get('eventId')))));
 const result=active.map((d,i)=>({drawer:d,control:controls[i]}));if(result.some(({drawer,control})=>control.get('status')!=='open'||control.get('eventId')!==drawer.get('eventId')||control.get('activeShiftId')!==drawer.id))throw new HttpsError('failed-precondition','An exhibition drawer control is inconsistent. Contact Accounts.');return result;
}
const SERVICE_ACCOUNT = 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const ACTIVE_STAFF_ROLES = new Set(['super_admin', 'owner', 'manager', 'cashier', 'inventory_manager', 'accounts', 'dispatch', 'hr', 'marketing', 'telecaller']);
const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
type Action = 'check_in' | 'check_out' | 'start_lunch' | 'end_lunch' | 'get_today_status' | 'get_counter_status';

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function validateLocation(value: unknown): AttendanceLocation | null {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new HttpsError('invalid-argument', 'Invalid GPS location.');
  const loc = value as Record<string, unknown>;
  const {latitude, longitude, accuracy}=loc;
  if (typeof latitude!=='number'||!Number.isFinite(latitude)||latitude < -90||latitude > 90 ||
      typeof longitude!=='number'||!Number.isFinite(longitude)||longitude < -180||longitude > 180 ||
      typeof accuracy!=='number'||!Number.isFinite(accuracy)||accuracy < 0||accuracy > 100) {
    throw new HttpsError('invalid-argument', 'GPS accuracy is insufficient. Move to an open area and try again.');
  }
  return { latitude, longitude, accuracy };
}
function requireActiveIdentity(userSnap: DocumentSnapshot,staffSnap: DocumentSnapshot) {
  const user = userSnap.data(), staff=staffSnap.data();
  if (!userSnap.exists || user?.status !== 'active' || !ACTIVE_STAFF_ROLES.has(String(user.role)) || !staffSnap.exists || staff?.status !== 'active') {
    throw new HttpsError('permission-denied', 'Your active login is not linked to an active employee record.');
  }
  const employeeId=String(staff.employeeId ?? ''), employeeName=String(staff.employeeName ?? 'Staff');
  if (!employeeId||employeeId.includes('/')) throw new HttpsError('failed-precondition','Your employee profile is incomplete. Contact HR.');
  return { staff, employeeId, employeeName, gpsRequired:staff.gpsRequired!==false };
}

/** Server-authoritative, atomic staff shift and lunch transitions. */
export const recordStaffAttendance = onCall(
  { cors: callableCors, region: REGION, serviceAccount: SERVICE_ACCOUNT },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in with your staff account first.');
    const data = (request.data ?? {}) as Record<string, unknown>;
    const action = data.action as Action;
    if (!['check_in','check_out','start_lunch','end_lunch','get_today_status','get_counter_status'].includes(String(action)))
      throw new HttpsError('invalid-argument','Invalid attendance action or date.');
    const clock=indiaAttendanceClock();
    const db=getFirestore();
    const userRef=db.doc(`users/${uid}`), staffRef=db.doc(`staffAttendanceProfiles/${uid}`);
    const storeRef=db.doc('attendanceSettings/store'), exhibitionRef=db.doc('attendanceSettings/exhibition');
    const todayShiftRef=db.collection('staffShiftSessions').doc(`${uid}_${clock.date.replaceAll('-','')}`);
    const lunchRef=db.collection('staffLunchSessions').doc(`${uid}_${clock.date.replaceAll('-','')}`);

    const controlRef=db.doc('cashierShifts/active-control');
    const leaders=new Set(['super_admin','owner','manager','accounts']);
    const validDrawer=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='active-control'&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
    const isOpen=(c:Record<string,any>|undefined,drawer:Record<string,any>|undefined)=>c?.status==='open'&&drawer?.status==='open'&&typeof drawer.cashierUid==='string'&&Boolean(drawer.cashierUid);
    // Owner-only drawer status; leadership may see pending exceptions on the currently open Store drawer.
    if(action==='get_counter_status'){
      if(Object.keys(data).some(k=>k!=='action'))throw new HttpsError('invalid-argument','Choose your own counter status only.');
      return db.runTransaction(async tx=>{
        const [user,control]=await tx.getAll(userRef,controlRef),actor=user.data(),c=control.data();
        if(actor?.status!=='active'||!ACTIVE_STAFF_ROLES.has(String(actor.role)))throw new HttpsError('permission-denied','Active staff access required.');
        let id=validDrawer(c?.activeShiftId)&&c?.status==='open'?c.activeShiftId:null;
        let drawer=id?(await tx.get(db.doc('cashierShifts/'+id))).data():undefined;
        let open=isOpen(c,drawer),own=open&&drawer?.cashierUid===uid;
        const eventDrawers=await ownEventDrawerControls(db,tx,uid);
        if(eventDrawers.length+(own?1:0)>1)throw new HttpsError('failed-precondition','Close all but one open drawer before punching out.');
        if(!own&&eventDrawers.length){id=eventDrawers[0].drawer.id;drawer=eventDrawers[0].drawer.data();open=true;own=true;}
        const leader=leaders.has(String(actor.role));
        const consistentClosed=c?.status==='closed'&&c.activeShiftId===null;
        const pending=leader&&open&&id?await tx.get(db.collection('staffCounterHandoverExceptions').where('drawerShiftId','==',id).limit(21)):null;
        const exceptions=pending?.docs.filter(d=>d.get('staffUid')===drawer?.cashierUid).slice(0,20).map(d=>({date:d.get('date'),staffName:d.get('staffName'),reason:d.get('reason'),siteName:d.get('checkOutSiteName'),createdAt:d.get('createdAt')?.toMillis?.()??null}))??[];
        return {version:1,...(own&&drawer?.eventId?{eventId:drawer.eventId}:{}),ownDrawerShiftId:own?id:null,counterState:open?'open':consistentClosed?'closed':'unavailable',manager:leader,exceptions,more:!!pending&&pending.size>20};
      });
    }

    // Only the caller's own workday status is exposed. Other staff records and site coordinates are never returned.
    if (action==='get_today_status') {
      if (Object.keys(data).some(k=>k!=='action')) throw new HttpsError('invalid-argument','Choose your current attendance status only.');
      const [userSnap,staffSnap,storeSnap,exhibitionSnap,shiftSnap]=await db.getAll(userRef,staffRef,storeRef,exhibitionRef,todayShiftRef);
      const {employeeId,gpsRequired}=requireActiveIdentity(userSnap,staffSnap);
      let shouldRemind=false;
      if (!shiftSnap.exists&&clock.time >= '06:00'&&clock.time < '12:00') {
        const [scheduleSnap,holidays,leave]=await Promise.all([
          db.doc(`hrRecords/employeeSchedule_${employeeId}`).get(),
          db.collection('hrRecords').where('recordType','==','companyHoliday').where('date','==',clock.date).get(),
          db.collection('hrRecords').where('recordType','==','leaveRequest').where('staffUid','==',uid).where('status','==','approved').get()
        ]);
        const schedule=scheduleSnap.data();
        const approvedLeave=leave.docs.some(d=>d.get('employeeId')===employeeId&&validDate(d.get('startDate'))&&validDate(d.get('endDate'))&&d.get('startDate')<=clock.date&&d.get('endDate')>=clock.date);
        shouldRemind=attendanceReminderDue(clock,false,schedule?.recordType==='employeeSchedule'&&schedule.employeeId===employeeId?schedule:undefined,
          holidays.docs.some(d=>d.get('status')==='published'),approvedLeave);
      }
      return { date:clock.date, status:shiftSnap.exists?String(shiftSnap.get('status')):'not_started', shouldRemind,
        siteNames:authorizedSiteNames(storeSnap.data(),await assignedExhibitionAttendanceSite(db,uid,clock.date,exhibitionSnap.data()),clock.date), gpsRequired };
    }
    // Versioned client opt-in preserves legacy attendance; only exact completed receipts may replay across midnight.
    const versioned=action==='check_out'&&data.counterProtocolVersion===1;
    if(data.counterProtocolVersion!==undefined&&!versioned)throw new HttpsError('invalid-argument','Unsupported cash counter attendance protocol.');
    if(!validDate(data.date)||(!versioned&&data.date!==clock.date)||data.date>clock.date)
      throw new HttpsError('invalid-argument','Punches must use today’s India work date. Contact HR for a past attendance correction.',versioned?{notApplied:true}:undefined);
    const punchDate=data.date;
    const shiftRef=versioned?db.collection('staffShiftSessions').doc(`${uid}_${punchDate.replaceAll('-','')}`):todayShiftRef;
    const location=validateLocation(data.location);
    const requestId=versioned?data.requestId:null;
    const exception=versioned?data.counterException:null;
    if(versioned&&(typeof requestId!=='string'||!(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(requestId))||
      Object.keys(data).sort().join(',')!=='action,counterException,counterProtocolVersion,date,location,requestId'||
      (exception!=null&&(typeof exception!=='object'||Array.isArray(exception)||Object.keys(exception).sort().join(',')!=='drawerShiftId,reason'||!validDrawer((exception as any).drawerShiftId)||typeof (exception as any).reason!=='string'||(exception as any).reason.trim().length<12||(exception as any).reason.trim().length>1000))))
      throw new HttpsError('invalid-argument','Enter a detailed reason (at least 12 characters) and a valid counter reference.',{notApplied:true});
    const reason=exception==null?null:String((exception as any).reason).trim();
    const digest=versioned?createHash('sha256').update(JSON.stringify([uid,punchDate,location,exception==null?null:[(exception as any).drawerShiftId,reason]])).digest('hex'):null;
    const receiptRef=db.doc('staffAttendancePunchRequests/'+shiftRef.id);
    const exceptionRef=db.doc('staffCounterHandoverExceptions/'+shiftRef.id);
    return db.runTransaction(async tx => {
      const [userSnap,staffSnap]=await tx.getAll(userRef,staffRef);
      const {staff,employeeId,employeeName,gpsRequired}=requireActiveIdentity(userSnap,staffSnap);
      if (action === 'check_in' || action === 'check_out') {
        const snap=await tx.get(shiftRef);
        const prior=versioned?await tx.get(receiptRef):null;
        if(prior?.exists){
          if(prior.get('staffUid')!==uid||prior.get('requestId')!==requestId||prior.get('digest')!==digest)throw new HttpsError('already-exists','This attendance punch was already completed; refresh the workday.');
          if(snap.get('status')!=='completed'||snap.get('staffUid')!==uid||snap.get('date')!==punchDate||!snap.get('checkOutAt'))throw new HttpsError('failed-precondition','Attendance receipt requires HR review.');
          return {action,status:'completed',siteName:prior.get('siteName')??null,counterExceptionRecorded:prior.get('counterExceptionRecorded')===true,counterState:prior.get('counterState')??'unavailable',replayed:true};
        }
        if(versioned&&punchDate!==clock.date)throw new HttpsError('invalid-argument','No completed saved punch for that date. Contact HR for an attendance correction.',{notApplied:true});
        let site=null;
        if (gpsRequired) {
          if (!location) throw new HttpsError('failed-precondition','GPS location is required for this attendance action.',versioned?{notApplied:true}:undefined);
          const [storeSnap,exhibitionSnap]=await tx.getAll(storeRef,exhibitionRef);
          try{site=matchEventAttendanceSite(location,storeSnap.data(),await assignedExhibitionAttendanceSite(db,uid,clock.date,exhibitionSnap.data(),tx),clock.date);}
          catch(e){if(versioned&&e instanceof HttpsError)throw new HttpsError(e.code,e.message,{notApplied:true});throw e;}
        }
        if (action === 'check_in') {
          if (snap.exists) throw new HttpsError('already-exists','Attendance has already been started for today. Contact HR if a correction is needed.');
          tx.create(shiftRef,{ employeeId,staffUid:uid,employeeName,date:clock.date,status:'checked_in',checkInAt:FieldValue.serverTimestamp(),checkInLocation:location,checkInSite:site,createdAt:FieldValue.serverTimestamp() });
          return { action,status:'checked_in',siteName:site?.siteName??null };
        }
        if (!snap.exists || snap.data()?.status !== 'checked_in' || snap.data()?.staffUid !== uid || snap.data()?.employeeId!==employeeId) {
          throw new HttpsError('failed-precondition','No open check-in was found for today.',versioned?{notApplied:true}:undefined);
        }
        // The check-out is validated independently against a current authorized site, not the original site.
        // Revalidate real drawer ownership in the same attendance transaction; never adjust its cash.
        if(!versioned&&(await ownEventDrawerControls(db,tx,uid)).length)throw new HttpsError('failed-precondition','Refresh WELLWITH OS to close or record a handover for your open exhibition drawer.');
        let exceptionRecorded=false,counterState:'open'|'closed'|'unavailable'='unavailable';
        if(versioned){
          let control=await tx.get(controlRef),c=control.data(),id=validDrawer(c?.activeShiftId)&&c?.status==='open'?c.activeShiftId:null;
          let drawer=id?await tx.get(db.doc('cashierShifts/'+id)):null;
          let open=isOpen(c,drawer?.data()),own=open&&drawer?.get('cashierUid')===uid;
          const eventDrawers=await ownEventDrawerControls(db,tx,uid);
          if(eventDrawers.length+(own?1:0)>1)throw new HttpsError('failed-precondition','Close all but one open drawer before punching out.',{notApplied:true});
          if(!own&&eventDrawers.length){drawer=eventDrawers[0].drawer;control=eventDrawers[0].control;c=control.data();id=drawer.id;open=true;own=true;}
          counterState=open?'open':c?.status==='closed'&&c.activeShiftId===null?'closed':'unavailable';
          if(own&&(!exception||!reason||(exception as any).drawerShiftId!==id))
            throw new HttpsError('failed-precondition',drawer?.get('eventId')?'Your Exhibition drawer is still open. Close it or record a reason if you cannot.':'Your Store drawer is still open. Close it or record a reason if you cannot.',{notApplied:true,handoverRequired:true,drawerShiftId:id});
          if(!own&&exception)throw new HttpsError('failed-precondition','Drawer ownership or status changed. Refresh and review the current drawer before retrying attendance.',{notApplied:true});
          const existing=own?await tx.get(exceptionRef):null;
          if(existing?.exists)throw new HttpsError('failed-precondition','An exception already exists for this attendance. Contact HR.');
          if(indiaAttendanceClock().date!==punchDate)throw new HttpsError('invalid-argument','India work date changed during the check. Contact HR for the previous date.',{notApplied:true});
          if(own){
            tx.create(exceptionRef,{version:1,attendanceSessionId:shiftRef.id,date:clock.date,staffUid:uid,staffName:employeeName,employeeId,drawerShiftId:id,reason,statusAtPunchOut:'open',checkOutSiteName:site?.siteName??null,drawerVersion:drawer?.updateTime??null,controlVersion:control.updateTime??null,createdAt:FieldValue.serverTimestamp(),createdBy:uid});
            exceptionRecorded=true;
          }
          tx.create(receiptRef,{version:1,staffUid:uid,requestId,digest,siteName:site?.siteName??null,counterExceptionRecorded:exceptionRecorded,counterState,createdAt:FieldValue.serverTimestamp()});
        }
        tx.update(shiftRef,{ status:'completed',checkOutAt:FieldValue.serverTimestamp(),checkOutLocation:location,checkOutSite:site });
        return { action,status:'completed',siteName:site?.siteName??null,...(versioned?{counterExceptionRecorded:exceptionRecorded,counterState,replayed:false}:{}) };
      }
      const snap=await tx.get(lunchRef);
      if (action === 'start_lunch') {
        if (snap.exists) throw new HttpsError('already-exists','A lunch session is already recorded for today. Contact HR if it needs correction.');
        const allowance=Math.min(1440,Math.max(0,Number(staff.lunchAllowanceMinutes??60)));
        tx.create(lunchRef,{ employeeId,staffUid:uid,employeeName,date:clock.date,allowanceMinutes:allowance,lunchStartedAt:FieldValue.serverTimestamp(),startedBy:uid,status:'on_break',createdAt:FieldValue.serverTimestamp() });
        return { action,status:'on_break' };
      }
      if (!snap.exists || snap.data()?.status !== 'on_break' || snap.data()?.staffUid !== uid || snap.data()?.employeeId!==employeeId) {
        throw new HttpsError('failed-precondition','No active lunch break was found for your account.');
      }
      tx.update(lunchRef,{ lunchEndedAt:FieldValue.serverTimestamp(),endedBy:uid,status:'completed' });
      return { action,status:'completed' };
    });
  }
);
