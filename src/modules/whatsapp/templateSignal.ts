import { doc, onSnapshot, type Firestore } from 'firebase/firestore';

/**
 * Subscribe only to the server-written singleton invalidation marker.
 * The callable remains the canonical authenticated template catalog source.
 * A server snapshot with an observed webhook revision confirms event sync;
 * cached-only snapshots or a missing marker never claim live connectivity.
 */
export function watchTemplateSignal(db:Firestore, onEvent:()=>void, onHealth:(live:boolean)=>void, onDisconnect:()=>void):()=>void {
  let revision = 0;
  return onSnapshot(doc(db,'whatsappTemplateSync','catalog'),{includeMetadataChanges:true},snapshot=>{
    if (snapshot.metadata.fromCache) { onHealth(false); return; }
    const next=Number(snapshot.data()?.revision ?? 0);
    const verified=Number.isSafeInteger(next)&&next>0;
    onHealth(verified);
    if (verified && next!==revision) { revision=next;onEvent(); }
  },()=>{onHealth(false);onDisconnect();});
}

