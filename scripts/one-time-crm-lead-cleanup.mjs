import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(resolve(process.cwd(), 'functions/package.json'));
const APPROVED = Object.freeze({'Exhibition':286,'POS Store':31,'POS Exhibition':368});
const RUN = 'whatsapp-only-2026-12-30';
export function classify(docs) {
  const counts = Object.fromEntries(Object.keys(APPROVED).map(k=>[k,0]));
  const candidates=[], keep=[]; let other=0;
  for(const doc of docs) {
    const source=doc.data()?.source;
    if(source==='WhatsApp') keep.push(doc);
    else if(Object.hasOwn(APPROVED,source)) {counts[source]++; candidates.push(doc);}
    else other++;
  }
  const valid=other===0&&keep.length>=58&&Object.entries(APPROVED).every(([k,v])=>counts[k]===v);
  return {counts,candidates,keep,other,valid};
}
export function whatsappEvidence(data) {
  return !!(data?.whatsappConversationId || data?.createdByAutomation==='whatsapp_crm_lead');
}
export async function archiveOne(db, archive, original, stamp) {
  return db.runTransaction(async tx=>{
    const cur=await tx.get(original.ref);
    if(!cur.exists || !cur.updateTime?.isEqual(original.updateTime)) return 'changed';
    const data=cur.data();
    if(!Object.hasOwn(APPROVED,data.source)||whatsappEvidence(data)) return 'protected';
    const [links,runs]=await Promise.all([
      tx.get(db.collection('whatsappWorkflowLeadLinks').where('leadId','==',original.id).limit(1)),
      tx.get(db.collection('whatsappWorkflowRuns').where('leadId','==',original.id).limit(1))
    ]);
    if(!links.empty||!runs.empty) return 'protected';
    // The exact parent document is copied before its removal, atomically.
    // Child collections remain at their original paths; restoring the parent restores their context.
    tx.create(archive.collection('records').doc(original.id), {
      originalPath:original.ref.path, originalUpdateTime:cur.updateTime,
      archivedAt:stamp(), source:data.source, data
    });
    tx.delete(original.ref);
    return 'archived';
  });
}
export async function cleanup(db, stamp) {
  const archive=db.collection('crmLeadCleanupArchive').doc(RUN);
  console.log('Cleanup phase: checking existing archive lock');
  const prior=await archive.get();
  if(prior.exists) {console.log('Cleanup stopped: existing archive lock.');throw new Error('A cleanup audit already exists; refusing repeat execution.');}
  console.log('Cleanup phase: reading lead source counts');
  const before=classify((await db.collection('leads').get()).docs);
  console.log('Scope matches approved snapshot: '+before.valid);
  if(!before.valid) throw new Error('Live source counts differ from the approved scope; no records removed.');
  // One-time lock; reruns cannot expand the authorized scope or overwrite the backup.
  console.log('Cleanup phase: creating one-time private archive lock');
  await archive.create({status:'running',approvedCounts:APPROVED,whatsappBefore:before.keep.length,startedAt:stamp()});
  console.log('Cleanup phase: atomic lead archive and removal');
  const totals={archived:0,protected:0,changed:0,errors:0};
  let cursor=0;
  await Promise.all(Array.from({length:8},async()=>{
    while(cursor<before.candidates.length){
      const doc=before.candidates[cursor++];
      try {totals[await archiveOne(db,archive,doc,stamp)]++;}
      catch { totals.errors++; }
    }
  }));
  const [after,backups]=await Promise.all([db.collection('leads').get(),archive.collection('records').get()]);
  const remaining=classify(after.docs), liveIds=new Set(after.docs.map(d=>d.id));
  const missingWhatsApp=before.keep.filter(d=>!liveIds.has(d.id)).length;
  const allBackupsMatch=backups.docs.every(d=>!liveIds.has(d.id)&&Object.hasOwn(APPROVED,d.data()?.data?.source));
  const verified=backups.size===totals.archived&&allBackupsMatch&&missingWhatsApp===0;
  const result={...totals,verified,remainingNonWhatsApp:remaining.candidates.length+remaining.other,whatsappAfter:remaining.keep.length,backups:backups.size};
  await archive.update({status:verified&&totals.errors===0?'completed':'review_required',...result,finishedAt:stamp()});
  if(!verified||totals.errors) throw new Error('Cleanup needs review; the private archive contains the exact results.');
  return result;
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const apply=process.argv[2]==='--apply-approved-2026-12-30';
  if(!apply||process.argv.length!==3||process.env.GITHUB_REF!=='refs/heads/main'||process.env.GITHUB_EVENT_NAME!=='push'||process.env.GITHUB_REPOSITORY!=='DurgaVentures/wellwith-os'||process.env.FIRESTORE_EMULATOR_HOST||process.env.GCLOUD_PROJECT!=='wellwithosnew'){
    console.error('Refusing to run outside the approved main-branch production workflow.'); process.exitCode=1;
  }else{
    try {
      const {initializeApp,applicationDefault,deleteApp}=require('firebase-admin/app');
      const {getFirestore,FieldValue}=require('firebase-admin/firestore');
      const app=initializeApp({credential:applicationDefault(),projectId:'wellwithosnew'});
      try { const result=await cleanup(getFirestore(app),()=>FieldValue.serverTimestamp()); console.log(JSON.stringify(result)); }
      finally {await deleteApp(app);}
    } catch(e) {console.error('CRM cleanup stopped or requires review. Error category: '+(typeof e?.code==='number'?e.code:typeof e?.code==='string'&&/^[a-zA-Z0-9_-]{1,50}$/.test(e.code)?e.code:'precondition_or_runtime')+'. No customer-level data has been logged.');process.exitCode=1;}
  }
}
