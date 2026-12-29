import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type Firestore} from 'firebase-admin/firestore';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const ID=/^[A-Za-z0-9_-]{1,150}$/,UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const DEFAULTS={store:'INV-',online:'ONL-',b2b:'B2B-',exhibition:'EX-'};
type Channel=keyof typeof DEFAULTS;
export function invoiceFinancialYearAt(now:Date=new Date()){const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit'}).formatToParts(now).map(p=>[p.type,p.value]));const start=Number(parts.year)-Number(Number(parts.month)<4);return start+'-'+String(start+1).slice(-2);}
const fail=(message:string)=>new HttpsError('failed-precondition',message);
export async function adjustExistingInvoiceSequence(db:Firestore,uid:string,role:unknown,raw:unknown){
 if(!uid||!ID.test(uid)||/^__.*__$/.test(uid))throw new HttpsError('unauthenticated','Staff login required.');
 if(role!=='super_admin')throw new HttpsError('permission-denied','Super Admin required.');
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).sort().join(',')!=='channel,expectedLast,financialYear,nextNumber,prefix,requestId')throw new HttpsError('invalid-argument','Enter the exact existing sequence and a forward next number.');
 const {requestId,channel,financialYear,prefix,expectedLast,nextNumber}=raw as Record<string,unknown>;
 if(typeof requestId!=='string'||!UUID.test(requestId)||typeof channel!=='string'||!Object.hasOwn(DEFAULTS,channel)||typeof financialYear!=='string'||!/^[0-9]{4}-[0-9]{2}$/.test(financialYear)||typeof prefix!=='string'||!/^[A-Za-z0-9_-]{1,12}$/.test(prefix)||typeof expectedLast!=='number'||!Number.isSafeInteger(expectedLast)||expectedLast<0||expectedLast>=999999||typeof nextNumber!=='number'||!Number.isSafeInteger(nextNumber)||nextNumber<=expectedLast||nextNumber>999999)throw new HttpsError('invalid-argument','Enter the exact existing sequence and a forward next number.');
 // Canonical existing counters only. The legacy initialization and reconciliation paths are untouched.
 const key=channel as Channel,sequenceId=key+'_'+financialYear.replace('-','_'),counter=db.doc('invoiceSequences/'+sequenceId),actor=db.doc('users/'+uid),settings=db.doc('businessSettings/invoice'),sales=db.collection('sales');
 const receipt=db.doc('invoiceSequenceAdjustmentReceipts/'+createHash('sha256').update(uid+':'+requestId.toLowerCase()).digest('hex'));
 const intent={channel:key,financialYear,prefix,expectedLast,nextNumber};
 const fingerprint=createHash('sha256').update(JSON.stringify(intent)).digest('hex');
 return db.runTransaction(async tx=>{
  const [a,r,s,c]=await Promise.all([tx.get(actor),tx.get(receipt),tx.get(settings),tx.get(counter)]);
  if(a.data()?.role!=='super_admin'||a.data()?.status!=='active')throw new HttpsError('permission-denied','Active Super Admin required.');
  if(r.exists){const prior=r.data();if(prior?.uid!==uid||prior.fingerprint!==fingerprint||prior.sequenceId!==sequenceId||prior.nextNumber!==nextNumber)throw fail('Request ID already used with different details.');return {sequenceId,nextNumber,replayed:true};}
  if(financialYear!==invoiceFinancialYearAt())throw fail('Financial year changed. Refresh and review.');
  // This endpoint deliberately cannot initialize, repair, reset, or renumber sequences.
  const state=c.data();if(!state||state.series!==key||state.financialYear!==financialYear||!Number.isSafeInteger(state.lastNumber)||state.lastNumber!==expectedLast)throw fail('Sequence missing, invalid or changed. Refresh or request reconciliation.');
  const cfg=s.data()??{},prefixes={...DEFAULTS};const seen=new Set<string>();
  for(const k of Object.keys(prefixes) as Channel[]){const v=cfg[k+'InvoicePrefix']??prefixes[k];if(typeof v!=='string'||!/^[A-Za-z0-9_-]{1,12}$/.test(v)||seen.has(v.toUpperCase()))throw fail('Invoice prefixes require review.');seen.add(v.toUpperCase());prefixes[k]=k==='b2b'&&v.toLowerCase()==='b2b-'?'B2B-':v;}
  if(prefixes[key]!==prefix)throw fail('Configured prefix changed. Refresh and review.');
  const series=prefix+financialYear+'/',candidate=series+String(expectedLast+1).padStart(6,'0');
  if(expectedLast>0){
   if(typeof state.lastInvoiceNo!=='string'||!state.lastInvoiceNo.startsWith(series)||!/^\d{6}$/.test(state.lastInvoiceNo.slice(series.length))||Number(state.lastInvoiceNo.slice(series.length))<1||Number(state.lastInvoiceNo.slice(series.length))>expectedLast||typeof state.lastSaleId!=='string'||(!ID.test(state.lastSaleId)||/^__.*__$/.test(state.lastSaleId)))throw fail('Previous invoice pointer requires reconciliation.');
   const previous=(await tx.get(sales.doc(state.lastSaleId))).data();if(!previous||previous.invoiceNo!==state.lastInvoiceNo||previous.channel!==key||previous.invoiceSequenceId!==sequenceId||previous.invoiceSequenceNumber!==Number(state.lastInvoiceNo.slice(series.length)))throw fail('Previous invoice pointer requires reconciliation.');
  }else if(state.lastInvoiceNo!==''||state.lastSaleId!=='')throw fail('Zero sequence contains a prior invoice pointer.');
  // Same documented candidate-and-later probes as atomic checkout. If lagging,
  // refuse rather than infer missing legacy numbering or skip over a conflict.
  const [printed,linked]=await Promise.all([
   tx.get(sales.where('invoiceNo','>=',candidate).where('invoiceNo','<=',series+'\uf8ff').limit(1).select('invoiceNo')),
   tx.get(sales.where('invoiceSequenceId','==',sequenceId).where('invoiceSequenceNumber','>=',expectedLast+1).limit(1).select('invoiceSequenceNumber'))
  ]);
  if(financialYear!==invoiceFinancialYearAt())throw fail('Financial year changed. Refresh and review.');
  if(!printed.empty||!linked.empty)throw fail('Existing sales conflict with the current counter. Reconciliation required.');
  if(nextNumber>expectedLast+1)tx.update(counter,{lastNumber:nextNumber-1,updatedAt:FieldValue.serverTimestamp(),updatedBy:uid,lastManualAdjustmentAt:FieldValue.serverTimestamp(),lastManualAdjustmentBy:uid,lastManualAdjustmentFrom:expectedLast+1,lastManualAdjustmentTo:nextNumber});
  tx.create(receipt,{uid,requestId,fingerprint,sequenceId,...intent,priorLastNumber:expectedLast,resultLastNumber:nextNumber-1,createdAt:FieldValue.serverTimestamp()});
  return {sequenceId,nextNumber,replayed:false};
 });
}
export const advanceExistingInvoiceSequence=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async req=>adjustExistingInvoiceSequence(getFirestore(),req.auth?.uid??'',req.auth?.token?.role,req.data??{}));
