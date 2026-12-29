/** Narrow read-only classification of the existing counter; server transaction remains authoritative.
 * Never infer legacy from a failed/denied/cache-only read. The caller must supply a verified reader. */
export const sequencePrefixes={store:'INV-',online:'ONL-',b2b:'B2B-',exhibition:'EX-'} as const;
export type InvoiceSeries=keyof typeof sequencePrefixes;
export type SequenceRow={channel:InvoiceSeries;financialYear:string;sequenceId:string;prefix:string;initialized:boolean;currentNext:number};
export type SequenceRequest={requestId:string;channel:InvoiceSeries;financialYear:string;prefix:string;expectedLast:number;nextNumber:number};
export type SequenceView={exists:boolean;data:Record<string,unknown>};
export type SequenceReader=(collection:string,id:string)=>Promise<SequenceView>;
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
export function sequenceFinancialYearAt(now=new Date()){
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit'}).formatToParts(now).map(p=>[p.type,p.value]));
 const start=Number(parts.year)-Number(Number(parts.month)<4);return start+'-'+String(start+1).slice(-2);
}
function scalar(v:unknown){if(v===undefined)return ['undefined'];if(v===null)return ['null'];if(['string','number','boolean'].includes(typeof v)&&!(typeof v==='number'&&!Number.isFinite(v)))return [typeof v,v];throw new Error('Malformed numbering evidence. Refresh and ask Super Admin to reconcile this series.');}
function prefixMap(s:Record<string,unknown>){
 const result:Record<InvoiceSeries,string>={...sequencePrefixes},seen=new Set<string>();
 for(const k of Object.keys(result) as InvoiceSeries[]){const raw=s[k+'InvoicePrefix']??result[k];if(typeof raw!=='string'||!/^[A-Za-z0-9_-]{1,12}$/.test(raw)||seen.has(raw.toUpperCase()))throw new Error('Saved invoice prefixes require review.');seen.add(raw.toUpperCase());result[k]=k==='b2b'&&raw.toLowerCase()==='b2b-'?'B2B-':raw;}
 return result;
}
export function verifiedPrefix(config:Record<string,unknown>,form:Record<string,unknown>,channel:InvoiceSeries){
 const saved=prefixMap(config),draft=prefixMap(form);
 if(Object.keys(saved).some(k=>saved[k as InvoiceSeries]!==draft[k as InvoiceSeries]))throw new Error('Save or discard changed invoice prefixes before reviewing numbering.');
 return saved[channel];
}
export type SequenceProof={kind:'canonical'|'legacy-missing'|'legacy-pointer';signature:string;expectedLast:number;prefix:string};
export async function inspectInvoiceSequence(read:SequenceReader,uid:string,row:SequenceRow,form:Record<string,unknown>,now=()=>new Date()):Promise<SequenceProof>{
 const [actor,settings,counter]=await Promise.all([read('users',uid),read('businessSettings','invoice'),read('invoiceSequences',row.sequenceId)]);
 if(!actor.exists||actor.data.status!=='active'||actor.data.role!=='super_admin')throw new Error('An active Super Admin account is required.');
 const fy=sequenceFinancialYearAt(now());
 if(row.financialYear!==fy||row.sequenceId!==row.channel+'_'+fy.replace('-','_'))throw new Error('The financial year changed. Refresh invoice sequences.');
 const prefix=verifiedPrefix(settings.data,form,row.channel);
 if(prefix!==row.prefix)throw new Error('Saved prefix changed. Refresh invoice sequences.');
 if(counter.exists!==row.initialized)throw new Error('Invoice sequence changed. Refresh and review.');
 if(!counter.exists){
  if(row.currentNext!==1)throw new Error('Missing invoice counter conflicts with the reviewed number. Refresh and review.');
  return {kind:'legacy-missing',signature:'missing',expectedLast:0,prefix};
 }
 const data=counter.data,n=data.lastNumber;
 if(data.series!==row.channel||data.financialYear!==fy||typeof n!=='number'||!Number.isSafeInteger(n)||n<0||n>=999999||n+1!==row.currentNext)throw new Error('The sequence changed or is not a valid existing counter. Refresh and review.');
 const priorNo=data.lastInvoiceNo,priorId=data.lastSaleId,series=prefix+fy+'/';
 let pointer:unknown[]=[],canonical=false;
 if(n===0)canonical=priorNo===''&&priorId==='';
 else if(typeof priorNo==='string'&&priorNo.startsWith(series)&&/^\d{6}$/.test(priorNo.slice(series.length))&&Number(priorNo.slice(series.length))>=1&&Number(priorNo.slice(series.length))<=n&&id(priorId)){
  // Existing authorized Super Admin read of one linked document only; retain only numbering fields.
  const prior=await read('sales',priorId);
  const expected=Number(priorNo.slice(series.length));
  pointer=[prior.exists,...['invoiceNo','channel','invoiceSequenceId','invoiceSequenceNumber'].map(k=>scalar(prior.data[k]))];
  canonical=prior.exists&&prior.data.invoiceNo===priorNo&&prior.data.channel===row.channel&&prior.data.invoiceSequenceId===row.sequenceId&&prior.data.invoiceSequenceNumber===expected;
 }
 if(sequenceFinancialYearAt(now())!==fy)throw new Error('The financial year changed. Refresh invoice sequences.');
 return {kind:canonical?'canonical':'legacy-pointer',signature:JSON.stringify([n,scalar(priorNo),scalar(priorId),pointer]),expectedLast:n,prefix};
}
export function validSequenceRequest(value:unknown):value is SequenceRequest{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='channel,expectedLast,financialYear,nextNumber,prefix,requestId')return false;
 const p=value as SequenceRequest;
 return typeof p.requestId==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(p.requestId)&&Object.hasOwn(sequencePrefixes,p.channel)&&typeof p.financialYear==='string'&&/^\d{4}-\d{2}$/.test(p.financialYear)&&typeof p.prefix==='string'&&/^[A-Za-z0-9_-]{1,12}$/.test(p.prefix)&&Number.isSafeInteger(p.expectedLast)&&p.expectedLast>=0&&p.expectedLast<999999&&Number.isSafeInteger(p.nextNumber)&&p.nextNumber>p.expectedLast&&p.nextNumber<=999999;
}
