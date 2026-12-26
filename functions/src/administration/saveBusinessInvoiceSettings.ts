import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner']);
const allowed=(u:any)=>u?.status==='active'&&roles.has(u.role);
const obj=(x:any)=>x&&typeof x==='object'&&!Array.isArray(x);
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const version=(v:any)=>v&&Number.isSafeInteger(v.seconds)&&Number.isSafeInteger(v.nanoseconds)&&v.nanoseconds>=0&&v.nanoseconds<1e9?{seconds:v.seconds,nanoseconds:v.nanoseconds}:null;
const keys={legalName:200,gstin:15,registrationType:20,address:1000,phone:40,email:150,stateCode:2,stateName:100,storeInvoicePrefix:12,b2bInvoicePrefix:12,onlineInvoicePrefix:12,exhibitionInvoicePrefix:12,invoiceFooter:500,printerConnection:20,printerPortLabel:100,defaultPaymentMode:30,currency:3,timeZone:30,financialYearStart:5};
const eventKeys={name:200,venue:300,city:150,state:150,pincode:6,startDate:10,endDate:10};
const payments=new Set(['Cash','UPI','Card','Bank transfer','Cheque','Credit']);
const prefixes=[['store','storeInvoicePrefix'],['b2b','b2bInvoicePrefix'],['online','onlineInvoicePrefix'],['exhibition','exhibitionInvoicePrefix']] as const;
const dateOk=(v:unknown)=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const d=new Date(v+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;};
function clean(input:any){
 const hasLegacy=Object.prototype.hasOwnProperty.call(input??{},'activeExhibition');
 if(!obj(input)||Object.keys(input).sort().join(',')!==[...Object.keys(keys),...(hasLegacy?['activeExhibition']:[]),'paymentMethods','printerBaudRate','printerPaperWidthMm'].sort().join(','))throw new HttpsError('invalid-argument','Invalid settings fields.');
 const v=Object.fromEntries(Object.entries(keys).map(([k,n])=>{if(typeof input[k]!=='string'||input[k].trim().length>n)throw new HttpsError('invalid-argument','Invalid '+k+'.');return [k,input[k].trim()];}));
 v.gstin=v.gstin.toUpperCase();
 if(!v.legalName||!v.address||!/^\d{2}$/.test(v.stateCode)||!['regular','composition','unregistered'].includes(v.registrationType)||(v.registrationType!=='unregistered'&&(!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v.gstin)||v.gstin.slice(0,2)!==v.stateCode))||(v.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)))throw new HttpsError('invalid-argument','Complete valid company identity and GST settings.');
 if(prefixes.some(([,k])=>!/^[A-Za-z0-9_-]{1,12}$/.test(v[k]))||new Set(prefixes.map(([,k])=>v[k].toUpperCase())).size!==4)throw new HttpsError('invalid-argument','Invoice prefixes must be unique and valid.');
 let legacy:Record<string,unknown>|undefined;
 if(hasLegacy){
 const e=input.activeExhibition;
 if(!obj(e)||Object.keys(e).sort().join(',')!==[...Object.keys(eventKeys),'enabled'].sort().join(',')||typeof e.enabled!=='boolean')throw new HttpsError('invalid-argument','Invalid exhibition settings.');
 const event=Object.fromEntries(Object.entries(eventKeys).map(([k,n])=>{if(typeof e[k]!=='string'||e[k].trim().length>n)throw new HttpsError('invalid-argument','Invalid exhibition '+k+'.');return [k,e[k].trim()];}));
 if((event.pincode&&!/^\d{6}$/.test(event.pincode))||(event.startDate&&!dateOk(event.startDate))||(event.endDate&&!dateOk(event.endDate))||(event.startDate&&event.endDate&&event.endDate<event.startDate)||(e.enabled&&(!event.name||!event.venue||!event.city||!event.state||!/^\d{6}$/.test(event.pincode)||!event.startDate||!event.endDate)))throw new HttpsError('invalid-argument','Complete valid exhibition details and dates.');
 legacy={...event,enabled:e.enabled};
 }
 if(!['serial','system'].includes(v.printerConnection)||![58,80].includes(input.printerPaperWidthMm)||![1200,2400,4800,9600,19200,38400,57600,115200].includes(input.printerBaudRate)||!Array.isArray(input.paymentMethods)||input.paymentMethods.length<1||input.paymentMethods.length>payments.size||!input.paymentMethods.every((x:any)=>payments.has(x))||new Set(input.paymentMethods).size!==input.paymentMethods.length||!input.paymentMethods.includes(v.defaultPaymentMode)||v.currency!=='INR'||v.timeZone!=='Asia/Kolkata'||!['04-01','01-01'].includes(v.financialYearStart))throw new HttpsError('invalid-argument','Invalid printer, payment or operating defaults.');
 return {...v,...(hasLegacy?{activeExhibition:legacy}:{}),printerBaudRate:input.printerBaudRate,printerPaperWidthMm:input.printerPaperWidthMm,paymentMethods:[...input.paymentMethods]} as Record<string,any>;
}
// Existing administration configuration only; no sequence mutation or renumbering.
export const saveBusinessInvoiceSettings=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','Owner or Super Admin access required.');
 const d=request.data,e=d?.expected;
 if(!obj(d)||Object.keys(d).sort().join(',')!=='config,expected,requestId'||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!obj(e)||Object.keys(e).sort().join(',')!=='exists,version'||typeof e.exists!=='boolean'||(e.exists?(e.version!==null&&!version(e.version)):e.version!==null))throw new HttpsError('invalid-argument','Review current settings first.');
 const value=clean(d.config),expected={exists:e.exists,version:version(e.version)},digest=hash({value,expected}),ref=db.collection('businessSettings').doc('invoice'),receipt=db.collection('businessInvoiceSettingsRequests').doc(hash(uid+':'+d.requestId.toLowerCase()));
 return db.runTransaction(async tx=>{
  const [profile,snap,prior]=await Promise.all([tx.get(actor),tx.get(ref),tx.get(receipt)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Owner or Super Admin access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Settings request already used.');return {saved:true,replayed:true};}
  const old=snap.data();
  if(snap.exists!==expected.exists||(old?.updatedAt!==undefined&&old?.updatedAt!==null&&!version(old.updatedAt))||JSON.stringify(version(old?.updatedAt))!==JSON.stringify(expected.version))throw new HttpsError('failed-precondition','Business settings changed. Refresh and review.');
  // The old Settings exhibition editor is retired. An exact completed legacy request still replays above.
  // Older clients may send the existing configuration, but cannot create/change it here.
  if(Object.prototype.hasOwnProperty.call(value,'activeExhibition')){
   const proposed=value.activeExhibition,stored=old?.activeExhibition;
   const equal=stored&&obj(stored)?proposed.enabled===(stored.enabled===true)&&Object.keys(eventKeys).every(k=>proposed[k]===String(stored[k]??(k==='state'?'Karnataka':'')).trim()):proposed.enabled===false&&Object.keys(eventKeys).filter(k=>k!=='state').every(k=>proposed[k]==='');
   if(!equal)throw new HttpsError('failed-precondition','Exhibition setup moved to Exhibition Management. Refresh settings and use the Events screen.');
  }
  // POS currently calculates April financial years; changing the UI preference alone cannot safely change invoice numbering.
  if(value.financialYearStart!==(old?.financialYearStart??'04-01'))throw new HttpsError('failed-precondition','Financial-year changes require separately reviewed invoice sequence migration.');
  const changedPrefixes=prefixes.filter(([,key])=>old?.[key]!==value[key]);
  if(changedPrefixes.length){
   const history=await tx.get(db.collection('sales').limit(5001));
   if(history.size>5000)throw new HttpsError('resource-exhausted','Prefix history is too large for safe validation.');
   for(const [channel,key] of changedPrefixes){
    const prefix=value[key].toUpperCase();
    if(history.docs.some(s=>String(s.data().invoiceNo??'').toUpperCase().startsWith(prefix)&&s.data().channel!==channel))throw new HttpsError('failed-precondition','Proposed prefix overlaps another channel’s historical numbers.');
   }
  }
  const stamp=FieldValue.serverTimestamp();
  const {activeExhibition:_legacy,...settings}=value;
  tx.set(ref,{...settings,updatedAt:stamp,updatedBy:uid},{merge:true});
  tx.create(receipt,{uid,digest,createdAt:stamp});
  return {saved:true,replayed:false};
 });
});
