import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['accounts','owner','super_admin']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
// Exact Books chart of accounts. Client only submits account codes, never names/types.
export const chartOfAccounts = new Map<string,{name:string;type:string}>([
  ["1000",{name:"Cash in Hand",type:"Asset"}],
  ["1010",{name:"Bank – UPI",type:"Asset"}],
  ["1020",{name:"Bank – Transfers / Cheques",type:"Asset"}],
  ["1030",{name:"Card Settlement Clearing",type:"Asset"}],
  ["1100",{name:"Accounts Receivable",type:"Asset"}],
  ["1200",{name:"Inventory / Goods in Transit",type:"Asset"}],
  ["1300",{name:"Input GST Recoverable",type:"Asset"}],
  ["1500",{name:"Fixed Assets",type:"Asset"}],
  ["2000",{name:"Accounts Payable",type:"Liability"}],
  ["2100",{name:"Output GST Payable",type:"Liability"}],
  ["2200",{name:"Customer Credits / Advances",type:"Liability"}],
  ["3000",{name:"Owner's Capital",type:"Equity"}],
  ["3100",{name:"Retained Earnings",type:"Equity"}],
  ["4000",{name:"Sales Revenue",type:"Income"}],
  ["4050",{name:"Sales Returns",type:"Income"}],
  ["5000",{name:"Cost of Goods Sold",type:"Expense"}],
  ["6000",{name:"Rent Expense",type:"Expense"}],
  ["6010",{name:"Salaries & Wages",type:"Expense"}],
  ["6020",{name:"Electricity Expense",type:"Expense"}],
  ["6030",{name:"Internet & Telephone",type:"Expense"}],
  ["6040",{name:"Marketing & Advertising",type:"Expense"}],
  ["6050",{name:"Travel & Conveyance",type:"Expense"}],
  ["6060",{name:"Fuel Expense",type:"Expense"}],
  ["6070",{name:"Repairs & Maintenance",type:"Expense"}],
  ["6080",{name:"Office Supplies",type:"Expense"}],
  ["6090",{name:"Professional Fees",type:"Expense"}],
  ["6100",{name:"Bank Charges",type:"Expense"}],
  ["6110",{name:"Courier & Delivery",type:"Expense"}],
  ["6120",{name:"Software & Subscriptions",type:"Expense"}],
  ["6130",{name:"Staff Welfare",type:"Expense"}],
  ["6140",{name:"Insurance Expense",type:"Expense"}],
  ["6190",{name:"Other Operating Expenses",type:"Expense"}]
]);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const date=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(new Date(v+'T00:00:00Z').valueOf())&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const str=(v:unknown,n:number)=>typeof v==='string'&&v.trim().length<=n;
function cents(v:unknown){if(typeof v!=='number'||!Number.isFinite(v)||v<0||!Number.isSafeInteger(Math.round(v*100))||Math.abs(v*100-Math.round(v*100))>0.00001)throw new HttpsError('invalid-argument','Journal amounts must be valid nonnegative whole paise.');return Math.round(v*100);}
// Posts one immutable balanced manual journal, without cash controls or operational source mutations.
// Existing Books-authorized routine journal migration; no payment initiation or operational mutations.
export const recordJournalEntry=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Accounts, Owner or Super Admin access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='description,entryDate,lines,reference,requestId'||!date(d.entryDate)||!str(d.description,2000)||!d.description.trim()||!str(d.reference,120)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!Array.isArray(d.lines)||d.lines.length<2||d.lines.length>100)throw new HttpsError('invalid-argument','Check journal date, narration, reference and lines.');
 let debit=0,credit=0;
 const lines=d.lines.map((l:any)=>{
  if(!l||typeof l!=='object'||Array.isArray(l)||Object.keys(l).sort().join(',')!=='accountCode,credit,debit,memo'||typeof l.accountCode!=='string'||!chartOfAccounts.has(l.accountCode)||!str(l.memo,1000))throw new HttpsError('invalid-argument','Select a valid account for each line.');
  const dr=cents(l.debit),cr=cents(l.credit);if(dr>0&&cr>0)throw new HttpsError('invalid-argument','A journal line cannot contain both debit and credit.');
  debit+=dr;credit+=cr;if(!Number.isSafeInteger(debit)||!Number.isSafeInteger(credit))throw new HttpsError('invalid-argument','Journal total outside supported range.');
  const a=chartOfAccounts.get(l.accountCode)!;
  return {accountCode:l.accountCode,accountName:a.name,accountType:a.type,debit:dr/100,credit:cr/100,memo:l.memo.trim()};
 }).filter((l:any)=>l.debit>0||l.credit>0);
 if(lines.length<2||debit<=0||credit!==debit)throw new HttpsError('invalid-argument','Journal requires two nonzero lines and exactly equal positive debits and credits.');
 const description=d.description.trim(),reference=d.reference.trim(),id=hash(uid+':'+d.requestId.toLowerCase()),digest=hash(JSON.stringify({entryDate:d.entryDate,description,reference,lines}));
 const entries=db.collection('journalEntries'),ref=entries.doc('manual-journal-'+id),requests=db.collection('journalEntryRequests').doc(id),entryNo='JV-'+d.entryDate.replace(/-/g,'')+'-'+id.slice(0,5).toUpperCase();
 return db.runTransaction(async tx=>{
  const [profile,prior,current,numberMatch]=await Promise.all([tx.get(profileRef),tx.get(requests),tx.get(ref),tx.get(entries.where('entryNo','==',entryNo).limit(1))]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Accounts, Owner or Super Admin access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Journal request already used.');return {saved:true,id:p.entryId,entryNo:p.entryNo,replayed:true};}
  if(current.exists||!numberMatch.empty)throw new HttpsError('already-exists','Journal number already recorded. Review the register.');
  const stamp=FieldValue.serverTimestamp();
  tx.create(ref,{entryNo,entryDate:d.entryDate,reference,description,source:'manual',lines,totalDebit:debit/100,totalCredit:credit/100,status:'posted',createdAt:stamp,createdBy:uid});
  tx.create(requests,{uid,digest,entryId:ref.id,entryNo,createdAt:stamp});
  return {saved:true,id:ref.id,entryNo,replayed:false};
 });
 });
