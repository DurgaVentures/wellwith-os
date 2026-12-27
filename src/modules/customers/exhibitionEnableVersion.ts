/** Version token for the existing upcoming exhibition activation action.
 * The server independently requires a real Firestore Timestamp and rejects
 * closure records, past dates and non-matching state.
 */
export function exhibitionEnableVersion(event:{status:string;updatedAt?:unknown;createdAt?:unknown}):string{
 const version=(value:unknown)=>{
  if(!value||typeof value!=='object')return '';
  const stamp=value as {seconds?:unknown;nanoseconds?:unknown};
  return Number.isSafeInteger(stamp.seconds)&&Number.isInteger(stamp.nanoseconds)&&Number(stamp.nanoseconds)>=0&&Number(stamp.nanoseconds)<1e9?String(stamp.seconds)+':'+String(stamp.nanoseconds):'';
 };
 const updated=version(event.updatedAt);if(updated)return updated;
 const created=version(event.createdAt);
 return event.updatedAt===undefined&&['draft','planned','upcoming'].includes(event.status)&&created?'created:'+created:'';
}

/** Route only clearly versioned, in-range, not-yet-active events. Keep other
 * legacy actions on their existing path; never retry a failed callable there.
 */
export function currentExhibitionActivationEligible(event:{status:string;eventName?:unknown;venue?:unknown;city?:unknown;startDate:string;endDate:string;updatedAt?:unknown;createdAt?:unknown;isPosConfig?:boolean;stockReconciliation?:unknown;closedAt?:unknown;closedBy?:unknown;dailySalesTarget?:unknown},today:string):boolean{
 const date=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
 const canonicalText=(value:unknown,max:number)=>typeof value==='string'&&value.trim().length>0&&value.trim().length<=max;
 const v=exhibitionEnableVersion(event),target=event.dailySalesTarget;
 return canonicalText(event.eventName,200)&&canonicalText(event.venue,300)&&canonicalText(event.city,150)&&!event.isPosConfig&&['draft','planned','upcoming'].includes(event.status)&&!!v&&!v.startsWith('created:')&&date(today)&&date(event.startDate)&&date(event.endDate)&&event.startDate<=today&&today<=event.endDate&&event.stockReconciliation===undefined&&event.closedAt===undefined&&event.closedBy===undefined&&(target===undefined||(typeof target==='number'&&Number.isFinite(target)&&target>=0&&target<=100000000));
}

/** Match the callable's business-date boundary without changing legacy display. */
export function indiaExhibitionDateKey(now:Date=new Date()):string{
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
 const pick=(key:string)=>parts.find(p=>p.type===key)?.value??'';
 return pick('year')+'-'+pick('month')+'-'+pick('day');
}
