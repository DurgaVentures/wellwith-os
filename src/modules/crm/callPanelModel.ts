/** Manual browser calling UI only: no telephony or provider detection. */
export type TimerPhase='running'|'paused'|'ended';
export type ManualTimer={phoneDialed:string;startedAtMs:number;endedAtMs:number|null;pausedAtMs:number|null;pausedMs:number;phase:TimerPhase};
export function dialNumber(primary:unknown,alternate:unknown){
 const normalize=(x:unknown)=>typeof x==='string'&&/^[+0-9 ()-]+$/.test(x.trim())?x.replace(/\D/g,'').replace(/^91(?=\d{10}$)|^0(?=\d{10}$)/,''):'';
 const n=[normalize(alternate),normalize(primary)].find(v=>/^[6-9]\d{9}$/.test(v));return n?'+91'+n:'';
}
export function beginManualTimer(phoneDialed:string,now=Date.now()):ManualTimer|null{
 if(!/^\+91[6-9]\d{9}$/.test(phoneDialed))return null;return {phoneDialed,startedAtMs:now,endedAtMs:null,pausedAtMs:null,pausedMs:0,phase:'running'};
}
export function elapsedManualSeconds(t:ManualTimer,now=Date.now()){return Math.max(0,Math.floor(((t.endedAtMs??t.pausedAtMs??now)-t.startedAtMs-t.pausedMs)/1000));}
export function pauseManualTimer(t:ManualTimer,now=Date.now()):ManualTimer{return t.phase==='running'?{...t,phase:'paused',pausedAtMs:Math.max(now,t.startedAtMs)}:t;}
export function resumeManualTimer(t:ManualTimer,now=Date.now()):ManualTimer{return t.phase==='paused'&&t.pausedAtMs!==null?{...t,phase:'running',pausedMs:t.pausedMs+Math.max(0,now-t.pausedAtMs),pausedAtMs:null}:t;}
export function endManualTimer(t:ManualTimer,now=Date.now()):ManualTimer{if(t.phase==='ended')return t;const resumed=resumeManualTimer(t,now);return {...resumed,phase:'ended',endedAtMs:Math.max(now,t.startedAtMs),pausedAtMs:null};}
export const durationLabel=(seconds:number)=>String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
export const indiaDay=(ms:number)=>new Date(ms+19800000).toISOString().slice(0,10);
export const timestampMs=(x:unknown)=>typeof (x as {toMillis?:unknown})?.toMillis==='function'?(x as {toMillis:()=>number}).toMillis():null;
type LeadQueueFields={id:string;stage:string;followUpDate:string;priority?:string;nextFollowUpAtMs?:number|null;followUpPrecision?:string|null;createdAt?:unknown};
export function callQueueRank(l:LeadQueueFields,now=Date.now()){
 if(!['new','contacted','follow_up'].includes(l.stage))return null;
 const day=indiaDay(now),date=l.followUpDate;
 if(date&&(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(Date.parse(date)).toISOString().slice(0,10)!==date))return null;
 const precise=l.followUpPrecision==='minute'&&typeof l.nextFollowUpAtMs==='number'&&Number.isFinite(l.nextFollowUpAtMs)&&indiaDay(l.nextFollowUpAtMs)===date?l.nextFollowUpAtMs:null;
 if(date&&date<day||precise!==null&&precise<now){const days=date<day?Math.floor((Date.parse(day)-Date.parse(date))/86400000):0,mins=precise!==null?Math.max(0,Math.floor((now-precise)/60000)):null;return {tier:0,label:mins!==null&&mins<1440?'Overdue '+Math.max(1,mins)+'m':'Overdue '+Math.max(1,days||Math.floor((mins??0)/1440))+'d',due:precise??Date.parse(date),autoEligible:true};}
 if(date===day){return {tier:1,label:precise!==null&&precise>now?'Due today · '+new Date(precise+19800000).toISOString().slice(11,16):'Due today',due:precise??Date.parse(day),autoEligible:precise===null||precise<=now};}
 if(!date&&l.stage==='new')return {tier:2,label:'New',due:timestampMs(l.createdAt)??0,autoEligible:true};
 return null;
}
export function prioritizedCallQueue<T extends LeadQueueFields>(leads:T[],now=Date.now()){
 const priority=(v?:string)=>v==='high'?0:v==='low'?2:1;
 const seen=new Set<string>();return leads.flatMap(lead=>{if(seen.has(lead.id))return [];seen.add(lead.id);const rank=callQueueRank(lead,now);return rank?[{lead,...rank}]:[];}).sort((a,b)=>a.tier-b.tier||a.due-b.due||priority(a.lead.priority)-priority(b.lead.priority)||a.lead.id.localeCompare(b.lead.id));
}
