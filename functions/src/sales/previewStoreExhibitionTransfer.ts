import {getFirestore,type Firestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const allowedRoles=new Set(['super_admin','owner','manager']);
const allowed=(p:any)=>p?.status==='active'&&allowedRoles.has(p.role);
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const validDate=(v:unknown):v is string=>{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
 const d=new Date(v+'T00:00:00Z');return Number.isFinite(d.valueOf())&&d.toISOString().slice(0,10)===v;
};
function indiaToday(){const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day;}
function fy(v:string){const year=Number(v.slice(0,4)),month=Number(v.slice(5,7));return month>=4?year+'-'+String(year+1).slice(-2):(year-1)+'-'+String(year).slice(-2);}
function fail(message:string):never{throw new HttpsError('failed-precondition',message);}
const MAX_BATCH=25;
// Review-only financial preview. No function registration or write operation.
// Cashier is excluded: the current direct browser transfer requires finance-only
// return/credit-note lookups, which cashier is not allowed to read by Rules.
export async function previewTransfer(db:Firestore,uid:string|undefined,input:any,today=indiaToday()){
 if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 if(!validId(uid))throw new HttpsError('permission-denied','Management access required.');
 const profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Management access required.');
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='saleIds'||!Array.isArray(input.saleIds)||input.saleIds.length<1||input.saleIds.length>MAX_BATCH||!input.saleIds.every(validId)||new Set(input.saleIds).size!==input.saleIds.length)throw new HttpsError('invalid-argument','Select one to 25 distinct completed Store invoices.');
 if(!validDate(today))fail('Unable to resolve the current India date.');
 return db.runTransaction(async tx=>{
  const [actor,settings,events]=await Promise.all([tx.get(profileRef),tx.get(db.collection('businessSettings').doc('invoice')),tx.get(db.collection('exhibitionEvents').where('status','==','active').limit(101))]);
  if(!allowed(actor.data()))throw new HttpsError('permission-denied','Management access required.');
  if(events.size>100)fail('Too many active exhibition records. Review configuration.');
  const cfg=settings.data()??{},eligible=events.docs.filter(s=>{const e=s.data();return validDate(e.startDate)&&validDate(e.endDate)&&e.startDate<=today&&e.endDate>=today;});
  if(events.docs.some(s=>!validDate(s.data().startDate)||!validDate(s.data().endDate)||s.data().startDate>s.data().endDate))fail('An active exhibition has invalid dates. Review configuration.');
  if(eligible.length>1)fail('More than one exhibition is active today.');
  let event:any;
  if(eligible.length===1){const e=eligible[0].data();event={id:eligible[0].id,name:e.eventName,venue:e.venue,city:e.city,state:e.state,pincode:e.pincode,startDate:e.startDate,endDate:e.endDate};}
  else {const e=cfg.activeExhibition;if(!e||e.enabled!==true||!validDate(e.startDate)||!validDate(e.endDate)||e.startDate>today||e.endDate<today)fail('No active exhibition is configured for today.');event={id:'settings_active_exhibition',name:e.name,venue:e.venue,city:e.city,state:e.state,pincode:e.pincode,startDate:e.startDate,endDate:e.endDate};}
  if(typeof event.name!=='string'||!event.name.trim()||typeof event.state!=='string'||!event.state.trim())fail('The active exhibition is missing name or state.');
  const prefix=cfg.exhibitionInvoicePrefix??'EX-';if(typeof prefix!=='string'||!/^[-A-Za-z0-9]{1,20}$/.test(prefix))fail('Invoice prefix requires review.');
  const sales=await Promise.all(input.saleIds.map((id:string)=>tx.get(db.collection('sales').doc(id))));
  const ordered=sales.map(s=>{const value=s.data();if(!value||value.channel!=='store'||value.status!=='completed'||typeof value.invoiceNo!=='string'||!value.invoiceNo.trim()||!validDate(value.saleDate))fail('A selected invoice no longer qualifies. Refresh the Sales Register.');return {id:s.id,invoiceNo:value.invoiceNo,saleDate:value.saleDate,current:value};}).sort((a,b)=>a.saleDate.localeCompare(b.saleDate)||a.id.localeCompare(b.id));
  const years=[...new Set(ordered.map(x=>fy(x.saleDate)))];if(years.length!==1)fail('Selected invoices span financial years. Use separate batches.');
  const financialYear=years[0],sequenceId='exhibition_'+financialYear.replace('-','_'),sequence=await tx.get(db.collection('invoiceSequences').doc(sequenceId));
  const seq=sequence.data(),lastNumber=seq?.lastNumber??0;
  if(sequence.exists&&(seq?.series!=='exhibition'||seq?.financialYear!==financialYear||seq?.lastNumber===undefined)||!Number.isSafeInteger(lastNumber)||lastNumber<0||lastNumber+ordered.length>999999)fail('Exhibition invoice sequence requires review.');
  // Reject inconsistent sequence metadata or an existing candidate invoice number;
  // an eventual transfer commit must repeat these checks transactionally.
  const max=await tx.get(db.collection('sales').where('invoiceSequenceId','==',sequenceId).orderBy('invoiceSequenceNumber','desc').limit(1));
  if(!max.empty&&(!Number.isSafeInteger(max.docs[0].data().invoiceSequenceNumber)||max.docs[0].data().invoiceSequenceNumber>lastNumber))fail('Existing Exhibition invoice numbers exceed the sequence. Review before transfer.');
  const proposals=[];
  for(let i=0;i<ordered.length;i++){
   const sale=ordered[i];const c=sale.current;
   if(c.lastCreditNoteId||c.lastSalesReturnId||Number(c.creditNoteAmount??0)>0)fail('An invoice has return or credit-note history. Manual review is required.');
   // Presence only; do not expose payment or return data.
   const affected=await Promise.all(['salesReturns','customerCreditNotes','customerReceipts','salesReturnProgress'].map(name=>tx.get(db.collection(name).where('saleId','==',sale.id).limit(1))));
   if(affected.some(q=>!q.empty))fail('An invoice has payment receipt, return or credit-note history. Manual review is required.');
   const newInvoiceNo=prefix+financialYear+'/'+String(lastNumber+i+1).padStart(6,'0');
   const collision=await tx.get(db.collection('sales').where('invoiceNo','==',newInvoiceNo).limit(1));
   if(!collision.empty)fail('An intended Exhibition invoice number already exists. Review the sequence.');
   proposals.push({saleId:sale.id,invoiceNo:sale.invoiceNo,newInvoiceNo});
  }
  return {financialYear,sequenceId,lastNumber,prefix,exhibition:{id:event.id,name:event.name,venue:String(event.venue??''),city:String(event.city??''),state:event.state,pincode:String(event.pincode??''),startDate:event.startDate,endDate:event.endDate},proposals,readOnly:true};
 },{readOnly:true});
}
export const previewStoreExhibitionTransfer=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},request=>previewTransfer(getFirestore(),request.auth?.uid,request.data));
