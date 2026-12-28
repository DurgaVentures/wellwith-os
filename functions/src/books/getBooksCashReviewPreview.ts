import {createHash} from 'node:crypto';
import {getFirestore,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {createBooksLedgerProjection,type Journal,type JournalLine,type Raw} from './operationalCashProjection.js';
import {validShiftId} from '../pos/cashierClosingSummary.js';
import {moneyPaise,canonicalTender,directPaidParts} from '../pos/closingPayments.js';

const permitted=new Set(['super_admin','owner','accounts']);
const collections=['sales','customerReceipts','supplierPayments','expenses','journalEntries'] as const;
const perCollection=1200,totalLimit=3000,maxBytes=6000000;
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const indiaDay=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
function timestamp(v:any):number|null{
 // A browser and server may parse an unqualified local datetime in different timezones.
 // Date-only values are business dates, not proof of an actual cash instant.
 const qualified=typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(v)&&validDay(v);
 const val=typeof v?.toMillis==='function'?v.toMillis():v instanceof Date?v.getTime():qualified?Date.parse(v):NaN;
 return Number.isFinite(val)?val:null;
}
function validDay(v:unknown):v is string{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}/.test(v))return false;
 const day=v.slice(0,10),n=Date.parse(day+'T00:00:00Z');
 return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===day;
}
// Fail closed rather than claiming every cash source is known based on a bounded partial read.
// This is preview-only. No receipt, drawer, control, ledger or financial writes.
export async function buildBooksCashReviewPreview(db:Firestore,tx:Transaction,uid:string,shiftId:string){
 const [profile,shiftSnap,control]=await tx.getAll(db.doc('users/'+uid),db.doc('cashierShifts/'+shiftId),db.doc('cashierShifts/active-control'));
 if(profile.get('status')!=='active'||!permitted.has(String(profile.get('role'))))throw new HttpsError('permission-denied','Finance Books access required.');
 const shift=shiftSnap.data();
 if(!shift||shift.status!=='pending_review'||!shiftSnap.updateTime)throw new HttpsError('failed-precondition','Select a pending closed drawer for review.');
 const opened=timestamp(shift.openedAt??shift.openedAtClient),closed=timestamp(shift.closedAt??shift.closedAtClient);
 if(opened===null||closed===null||closed<opened||moneyPaise(shift.openingCash)===null||moneyPaise(shift.closingCash)===null)throw new HttpsError('failed-precondition','Drawer count or timestamp window cannot be verified. Accounts review required.');
 const raw:Raw[][]=[],revisions:Array<[string,string,number,number]>=[];let records=0,bytes=0;
 for(const name of collections){
  const remaining=totalLimit-records;
  const page=await tx.get(db.collection(name).limit(Math.min(perCollection,remaining)+1));
  if(page.size>Math.min(perCollection,remaining))throw new HttpsError('resource-exhausted','Books review source scan exceeds its verified limit. No review calculated.');
  const rows=page.docs.map(d=>{const v=d.data();bytes+=Buffer.byteLength(JSON.stringify(v),'utf8');revisions.push([name,d.id,d.updateTime.seconds,d.updateTime.nanoseconds]);return{id:d.id,data:v};});
  records+=rows.length;
  if(bytes>maxBytes)throw new HttpsError('resource-exhausted','Books review source memory limit exceeded. No review calculated.');
  raw.push(rows);
 }
 const day=indiaDay(),projection=createBooksLedgerProjection(day);
 const built=projection.buildOperationalEntries({sales:raw[0],receipts:raw[1],supplierPayments:raw[2],expenses:raw[3],creditNotes:[],purchases:[],debitNotes:[],movements:[],batches:[]});
 const manual:Journal[]=raw[4].map(r=>{const v=r.data;const lines=Array.isArray(v.lines)?v.lines as JournalLine[]:[];return{id:r.id,entryNo:String(v.entryNo??r.id),date:String(v.entryDate??''),reference:String(v.reference??''),description:String(v.description??''),source:'Manual journal',lines,debitTotal:Number(v.totalDebit??0)||0,creditTotal:Number(v.totalCredit??0)||0,createdAt:v.createdAt,manual:true};}).filter(e=>e.lines.length>0);
 const entries=[...built.entries,...manual].sort((a,b)=>a.date.localeCompare(b.date)||a.entryNo.localeCompare(b.entryNo));
 // Do not silently clear invalid legacy timestamps/fallback dates or malformed manual cash lines.
 const invalidEvidence=new Set<string>();
 const sourceFields=['saleDate','receiptDate','paymentDate','expenseDate'] as const;
 const sourcePrefixes=['sale-','receipt-','supplier-payment-','expense-'];
 const sourceRows=new Map<string,{raw:Record<string,any>,field:string}>();
 for(let i=0;i<4;i++)for(const r of raw[i])sourceRows.set(sourcePrefixes[i]+r.id,{raw:r.data,field:sourceFields[i]});
 for(const r of raw[4])if(!Array.isArray(r.data.lines)||r.data.lines.some((l:any)=>!l||typeof l!=='object'||typeof l.accountCode!=='string'))invalidEvidence.add('manual-'+r.id);
 for(const e of entries){
  const cash=e.lines.filter(l=>l?.accountCode==='1000');
  if(!cash.length)continue;
  if(cash.some(l=>moneyPaise(l.debit)===null||moneyPaise(l.credit)===null)){invalidEvidence.add(e.id);continue;}
  if(!cash.some(l=>l.debit>0||l.credit>0))continue;
  const source=sourceRows.get(e.id),businessDate=e.manual?e.date:source?.raw[source.field];
  if(timestamp(e.createdAt)===null&&(!validDay(businessDate)||e.createdAt!=null))invalidEvidence.add(e.id);
 }
 // Preserve existing ledger totals, but flag payment evidence it could otherwise misclassify.
 const ambiguousTender=new Set<string>(),legacyOutsideWindow=new Set<string>();
 const dateMin=new Date(opened).toISOString().slice(0,10),dateMax=new Date(closed).toISOString().slice(0,10);
 const eligible=(v:Record<string,any>,field:string)=>{
  const at=timestamp(v.createdAt);
  if(at!==null)return at>=opened&&at<=closed;
  const business=v[field];
  return !validDay(business)||(business.slice(0,10)>=dateMin&&business.slice(0,10)<=dateMax);
 };
 for(let i=0;i<4;i++)for(const row of raw[i]){
  const v=row.data;
  if(!eligible(v,sourceFields[i]))continue;
  const mode=String(v.paymentMode??'').trim().toLowerCase();
  if(i===0){
   if(String(v.status??'completed')!=='completed'||Number(v.total??v.subtotal)<=0||['credit','cod'].includes(mode))continue;
   if(directPaidParts(v).issue)ambiguousTender.add('sale-'+row.id);
  }else{
   const amount=i===3?Number(v.paidAmount??v.totalAmount):Number(v.amount);
   if(amount>0&&!canonicalTender(v.paymentMode))ambiguousTender.add(sourcePrefixes[i]+row.id);
  }
 }
 for(const e of entries){
  const cash=e.lines.some(l=>l?.accountCode==='1000'&&(l.debit>0||l.credit>0));
  if(!cash||timestamp(e.createdAt)!==null)continue;
  const source=sourceRows.get(e.id),business=e.manual?e.date:source?.raw[source.field];
  if(validDay(business)&&(business.slice(0,10)<dateMin||business.slice(0,10)>dateMax))legacyOutsideWindow.add(e.id);
 }
 const invalidCashEvidence=invalidEvidence.size;
 const calc=projection.calculateShiftCash({openingCash:shift.openingCash,closingCash:shift.closingCash,openedAt:shift.openedAt,closedAt:shift.closedAt,openedAtClient:shift.openedAtClient,closedAtClient:shift.closedAtClient},entries);
 if(calc.variance===null||![calc.cashIn,calc.cashOut,calc.expectedCash,calc.variance].every(Number.isFinite))throw new HttpsError('failed-precondition','Books cash figures are not valid.');
 revisions.sort((a,b)=>a[0].localeCompare(b[0])||a[1].localeCompare(b[1]));
 const version=shiftSnap.updateTime.seconds+':'+shiftSnap.updateTime.nanoseconds;
 const controlVersion=control.updateTime?control.updateTime.seconds+':'+control.updateTime.nanoseconds:null;
 const blockers={unmatched:calc.unmatched,invalidCashEvidence,projectionWarnings:built.warnings.length,ambiguousTenderEvidence:ambiguousTender.size};
 const evidenceStatus=Object.values(blockers).some(Boolean)||legacyOutsideWindow.size?'uncertain':'no_detected_blockers';
 return {version:1,previewOnly:true,finalWriteEligible:false,evidenceStatus,shiftId,shiftVersion:version,controlVersion,openingCash:shift.openingCash,closingCash:shift.closingCash,calc,blockers,legacyOutsideBusinessWindow:legacyOutsideWindow.size,sourceRecordCount:records,scope:'all_source_books_cash_not_store_provenance',reviewDigest:hash([uid,shiftId,version,controlVersion,day,calc,blockers,legacyOutsideWindow.size,revisions])};
}
export const getBooksCashReviewPreview=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const d=request.data;if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='shiftId'||!validShiftId(d.shiftId))throw new HttpsError('invalid-argument','Select the pending Books drawer.');
 const db=getFirestore();return db.runTransaction(tx=>buildBooksCashReviewPreview(db,tx,uid,d.shiftId),{readOnly:true});
});
