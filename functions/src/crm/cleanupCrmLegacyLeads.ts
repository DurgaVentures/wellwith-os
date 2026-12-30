import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,type Firestore,type QueryDocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';

const APPROVED=Object.freeze({'Exhibition':286,'POS Store':31,'POS Exhibition':368});
const RUN='whatsapp-only-2026-12-30';
const BATCH=25;
const EVIDENCE=['whatsappWorkflowLeadLinks','whatsappWorkflowRuns','whatsappSalesDeskProfileReceipts'];
type Policy={counts:Readonly<Record<string,number>>;minWhatsapp:number;runId:string;batchSize:number};
const policy:Policy={counts:APPROVED,minWhatsapp:58,runId:RUN,batchSize:BATCH};
type Target={id:string;source:string;version:Timestamp};
type Plan={counts:Record<string,number>;whatsapp:number;other:number;protected:number;targets:Target[];valid:boolean;digest:string};
const active=(p:FirebaseFirestore.DocumentData|undefined)=>p?.role==='super_admin'&&p.status==='active';
const stamp=()=>FieldValue.serverTimestamp();
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const evidence=(d:FirebaseFirestore.DocumentData)=>!!(d.whatsappConversationId||d.createdByAutomation==='whatsapp_crm_lead');
const denied=()=>new HttpsError('permission-denied','Active Super Admin access is required.');
const scopeError=()=>new HttpsError('failed-precondition','The reviewed source counts or records changed. Refresh the preview; no new cleanup was started.');
const targetToken=(t:Target)=>[t.id,t.source,t.version.seconds,t.version.nanoseconds];
function publicPlan(p:Plan){return {state:'preview',counts:p.counts,whatsapp:p.whatsapp,other:p.other,protected:p.protected,eligible:p.targets.length,scopeMatches:p.valid,digest:p.digest};}
function publicRun(d:FirebaseFirestore.DocumentData){return {state:d.state,counts:d.counts,whatsapp:d.whatsapp,other:d.other,protected:d.protected,eligible:d.eligible,processed:d.cursor,archived:d.archived,held:d.held,changed:d.changed};}
async function plan(db:Firestore,p:Policy):Promise<Plan>{
 const snapshot=await db.collection('leads').limit(1001).get();
 if(snapshot.size>1000)throw new HttpsError('failed-precondition','Lead roster exceeds the reviewed cleanup limit.');
 const counts:Record<string,number>=Object.fromEntries(Object.keys(p.counts).map(k=>[k,0]));
 let whatsapp=0,other=0;const candidates:QueryDocumentSnapshot[]=[];
 for(const doc of snapshot.docs){const source=doc.data().source;if(source==='WhatsApp')whatsapp++;else if(typeof source==='string'&&Object.hasOwn(p.counts,source)){counts[source]++;candidates.push(doc);}else other++;}
 const linked=new Set<string>();
 // Query only candidate lead IDs; retain every workflow or Sales Desk linked record.
 for(let start=0;start<candidates.length;start+=25){const ids=candidates.slice(start,start+25).map(x=>x.id);const rs=await Promise.all(EVIDENCE.map(c=>db.collection(c).where('leadId','in',ids).select('leadId').get()));for(const q of rs)for(const d of q.docs){const id=d.data().leadId;if(typeof id==='string')linked.add(id);}}
 const sorted=candidates.sort((a,b)=>a.id.localeCompare(b.id));
 const targets=sorted.filter(d=>!linked.has(d.id)&&!evidence(d.data())).map(d=>({id:d.id,source:String(d.data().source),version:d.updateTime}));
 const valid=other===0&&whatsapp>=p.minWhatsapp&&Object.keys(p.counts).every(k=>counts[k]===p.counts[k]);
 const digest=hash(JSON.stringify({counts,whatsapp,other,all:sorted.map(d=>[d.id,d.data().source,d.updateTime.seconds,d.updateTime.nanoseconds]),targets:targets.map(targetToken)}));
 return {counts,whatsapp,other,protected:candidates.length-targets.length,targets,valid,digest};
}
export const cleanupActions=new Set(['cleanupPreview','cleanupStart','cleanupBatch','cleanupVerify']);
/** Only the registered Super Admin callable invokes this with the fixed production policy. The test policy is injectable for isolated emulator fixtures only. */
export async function handleCrmLegacyCleanup(db:Firestore,uid:string,d:unknown,p:Policy=policy){
 if(!d||typeof d!=='object'||Array.isArray(d))throw new HttpsError('invalid-argument','Invalid cleanup request.');
 const input=d as Record<string,unknown>,action=input.action;
 if(typeof action!=='string'||!cleanupActions.has(action))throw new HttpsError('invalid-argument','Unknown cleanup action.');
 const keys=Object.keys(input).sort().join(',');
 if(action==='cleanupStart'?keys!=='action,digest'||typeof input.digest!=='string'||!/^[a-f0-9]{64}$/.test(input.digest):keys!=='action')throw new HttpsError('invalid-argument','Unexpected cleanup fields.');
 const actor=db.doc('users/'+uid),archive=db.collection('crmLeadCleanupArchive').doc(p.runId);
 if(!active((await actor.get()).data()))throw denied();
 if(action==='cleanupPreview'){
  const current=await archive.get();if(current.exists)return publicRun(current.data()!);
  return publicPlan(await plan(db,p));
 }
 if(action==='cleanupStart'){
  const existing=await archive.get();if(existing.exists){const v=existing.data()!;if(v.digest===input.digest)return publicRun(v);throw new HttpsError('already-exists','An approved one-time cleanup already exists. Refresh its progress.');}
  const reviewed=await plan(db,p);
  if(!reviewed.valid||reviewed.digest!==input.digest)throw scopeError();
  return db.runTransaction(async tx=>{
   const [profile,prior]=await Promise.all([tx.get(actor),tx.get(archive)]);if(!active(profile.data()))throw denied();
   if(prior.exists){const v=prior.data()!;if(v.digest===input.digest)return publicRun(v);throw new HttpsError('already-exists','Cleanup already started.');}
   const record={state:reviewed.targets.length?'running':'complete',digest:reviewed.digest,counts:reviewed.counts,whatsapp:reviewed.whatsapp,other:reviewed.other,protected:reviewed.protected,eligible:reviewed.targets.length,targets:reviewed.targets,cursor:0,archived:0,held:0,changed:0,startedBy:uid,startedAt:stamp(),updatedAt:stamp()};
   tx.create(archive,record);return publicRun(record);
  });
 }
 if(action==='cleanupBatch')return db.runTransaction(async tx=>{
  const [profile,run]=await Promise.all([tx.get(actor),tx.get(archive)]);if(!active(profile.data()))throw denied();
  if(!run.exists)throw new HttpsError('failed-precondition','Preview and explicitly start cleanup first.');
  const v=run.data()!;
  if(v.state==='complete')return publicRun(v);
  if(v.state!=='running'||!Array.isArray(v.targets)||!Number.isSafeInteger(v.cursor)||v.cursor<0||v.cursor>v.targets.length||v.eligible!==v.targets.length)throw new HttpsError('failed-precondition','Cleanup archive requires review.');
  const targets=(v.targets as Target[]).slice(v.cursor,v.cursor+p.batchSize);
  if(targets.length===0)throw new HttpsError('failed-precondition','Cleanup cursor requires review.');
  const scans=await Promise.all(targets.map(async t=>{
   if(typeof t.id!=='string'||!t.id||t.id.includes('/')||!Object.hasOwn(p.counts,t.source)||!(t.version instanceof Timestamp))throw new HttpsError('failed-precondition','Invalid private cleanup manifest.');
   const ref=db.collection('leads').doc(t.id),doc=await tx.get(ref),data=doc.data();
   if(!doc.exists||!data||data.source!==t.source||!doc.updateTime?.isEqual(t.version))return {kind:'changed' as const,ref};
   if(evidence(data))return {kind:'held' as const,ref};
   const references=await Promise.all(EVIDENCE.map(c=>tx.get(db.collection(c).where('leadId','==',t.id).limit(1))));
   if(references.some(q=>!q.empty))return {kind:'held' as const,ref};
   return {kind:'archived' as const,ref,doc,data};
  }));
  const next={cursor:v.cursor+targets.length,archived:v.archived,held:v.held,changed:v.changed,state:'running',updatedAt:stamp(),updatedBy:uid};
  // Firestore transaction commits each copy, source deletion and progress together, or none of them.
  for(const s of scans){if(s.kind==='archived'){
   tx.create(archive.collection('records').doc(s.ref.id),{originalPath:s.ref.path,originalUpdateTime:s.doc.updateTime,archivedAt:stamp(),archivedBy:uid,source:s.data.source,data:s.data});
   tx.delete(s.ref);next.archived++;
  }else if(s.kind==='held')next.held++;else next.changed++;}
  if(next.cursor===v.targets.length)next.state='complete';
  tx.update(archive,next);return publicRun({...v,...next});
 });
 // Verify from live documents, not the caller's local counters. Parent records are archived; lead child collections remain in place.
 const run=await archive.get();if(!run.exists||run.data()?.state!=='complete')throw new HttpsError('failed-precondition','Finish the reviewed run before verifying.');
 const v=run.data()!;
 const [leads,records]=await Promise.all([db.collection('leads').limit(1001).get(),archive.collection('records').get()]);
 const live=new Set(leads.docs.map(x=>x.id)),backupsMatch=records.size===v.archived&&records.docs.every(x=>!live.has(x.id)&&Object.hasOwn(p.counts,x.data().data?.source)&&x.data().originalPath==='leads/'+x.id);
 const whatsappNow=leads.docs.filter(x=>x.data().source==='WhatsApp').length;
 return {...publicRun(v),verified:backupsMatch&&leads.size<=1000&&whatsappNow>=v.whatsapp,backups:records.size,whatsappNow,remainingNonWhatsapp:leads.size-whatsappNow,totalNow:leads.size};
}
