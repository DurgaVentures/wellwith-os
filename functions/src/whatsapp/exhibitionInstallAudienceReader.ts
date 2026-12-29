/** Read-only Firestore adapter, NOT registered. The release gate prevents any
 * production reads. Rehearsal requires exact isolated emulator; no writes or
 * sends. The primary result is counts only, never phone/name/export. */
import {getApps} from 'firebase-admin/app';
import {getFirestore,type Firestore,type Transaction,type DocumentSnapshot} from 'firebase-admin/firestore';
import {createHash} from 'node:crypto';
import {HttpsError} from 'firebase-functions/v2/https';
import {EXHIBITION_INSTALL_AUDIENCE_PREVIEW_ENABLED,LEGACY_POS_EVENT_ID,rehearseReadExhibitionInstallAudience,type AudiencePreviewReader,type EventSnapshot,type RosterRow,type SuppressionEvidence} from './exhibitionInstallAudiencePreviewPlan.js';
import {STORE_COMMUNICATION_COLLECTION,preferenceMobile,preferenceMobileHash,validStorePreference,parseStoreChoices} from '../customerStore/communicationPreferenceModel.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const rev=(s:DocumentSnapshot)=>s.updateTime?hash(s.id+':'+s.updateTime.seconds+':'+s.updateTime.nanoseconds):'';
const owner=(v:any)=>v?.status==='active'&&['owner','super_admin'].includes(v.role);
const ident=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const exactLine=(v:string)=>/^[1-9]\d{0,63}$/.test(v);
const MAX_HISTORY_NUMBERS=50,MAX_HISTORY_ROWS=100;
const safe=(v:unknown)=>typeof v==='string'?v:'';
const event=(s:DocumentSnapshot):EventSnapshot=>{const d=s.data()??{};return {id:s.id,eventName:safe(d.eventName),venue:safe(d.venue),city:safe(d.city),startDate:safe(d.startDate),endDate:safe(d.endDate),revision:rev(s)};};
const mobile=(v:unknown)=>preferenceMobile(v);
function row(source:RosterRow['source'],d:any,id:string):RosterRow{
 if(source==='capture')return {source,eventId:safe(d.exhibitionId),customerId:safe(d.customerId),mobile:safe(d.mobile),mobileNormalized:safe(d.mobileNormalized),eventName:safe(d.exhibitionName),location:safe(d.exhibitionLocation),startDate:safe(d.exhibitionStartDate),endDate:safe(d.exhibitionEndDate),genericConsent:d.whatsappConsent===true,consentRecorded:!!d.whatsappConsentCapturedAt?.toMillis&&!!d.createdBy};
 if(source==='sale')return {source,eventId:safe(d.exhibitionId),customerId:safe(d.customerId),mobile:safe(d.customerMobile),eventName:safe(d.exhibitionName),venue:safe(d.exhibitionVenue),city:safe(d.exhibitionCity),startDate:safe(d.exhibitionStartDate),endDate:safe(d.exhibitionEndDate),status:safe(d.status),channel:safe(d.channel)};
 return {source,eventId:safe(d.acquisitionEventId),customerId:id,mobile:safe(d.mobile),mobileNormalized:safe(d.mobileNormalized),eventName:safe(d.acquisitionEventName),city:safe(d.acquisitionEventCity),status:safe(d.status)};
}
function makeReader(db:Firestore,tx:Transaction,line:string):AudiencePreviewReader{
 const collected:RosterRow[]=[];
 return {
  async readEvent(id){const s=await tx.get(db.doc('exhibitionEvents/'+id));return s.exists?event(s):null;},
  async readReviewedLegacyAlias(canonicalEventId){
   // No writer is implemented. Future protected explicit owner attestation
   // must bind both exact revisions; the synthetic constant alone is unsafe.
   const [proof,settings]=await Promise.all([tx.get(db.doc('whatsappExhibitionAudienceAliases/'+canonicalEventId)),tx.get(db.doc('businessSettings/invoice'))]),p=proof.data(),v=settings.data()?.activeExhibition;
   if(!p||p.schema!==1||p.samePhysicalRoster!==true||p.purpose!=='wa_install_marketing'||p.aliasEventId!==LEGACY_POS_EVENT_ID||p.canonicalEventId!==canonicalEventId||p.legacySettingsRevision!==rev(settings)||!ident(p.attestedBy)||typeof p.attestationDigest!=='string'||v?.enabled!==true)return null;
   const actor=await tx.get(db.doc('users/'+p.attestedBy));if(!owner(actor.data()))return null;
   return {source:'owner_reviewed_same_roster',canonicalEventId,canonicalRevision:safe(p.canonicalRevision),attestationDigest:p.attestationDigest,legacy:{id:LEGACY_POS_EVENT_ID,eventName:safe(v.name),venue:safe(v.venue),city:safe(v.city),startDate:safe(v.startDate),endDate:safe(v.endDate),revision:rev(settings)}};
  },
  async readSource(source,eventId,limit){
   const collection=source==='capture'?'exhibitionCaptures':source==='sale'?'sales':'customers',field=source==='acquisition'?'acquisitionEventId':'exhibitionId';
   const fields=source==='capture'?[field,'customerId','mobile','mobileNormalized','exhibitionName','exhibitionLocation','exhibitionStartDate','exhibitionEndDate','whatsappConsent','whatsappConsentCapturedAt','createdBy']:source==='sale'?[field,'customerId','customerMobile','exhibitionName','exhibitionVenue','exhibitionCity','exhibitionStartDate','exhibitionEndDate','status','channel']:[field,'mobile','mobileNormalized','acquisitionEventName','acquisitionEventCity','status'];
   const snap=await tx.get(db.collection(collection).where(field,'==',eventId).select(...fields).limit(limit));
   const rows=snap.docs.map(d=>row(source,d.data(),d.id));collected.push(...rows);return {rows,complete:snap.size<limit};
  },
  async readKnownSuppression(numbers){
   const out:SuppressionEvidence[]=[];if(!exactLine(line))return out;
   // Only this selected exact roster; never scan all WhatsApp/customer data.
   // For larger audiences defer historical reads explicitly instead of N+1
   // unbounded work. Known STOPs remain conservative suppressions.
   for(let offset=0;offset<numbers.length;offset+=50){
    const batch=numbers.slice(offset,offset+50),refs=batch.flatMap(n=>{const c=hash(line+':91'+n);return [db.doc('whatsappInvoiceStops/'+c),db.doc('whatsappAdStops/'+c)];}),stops=await tx.getAll(...refs);
    for(let j=0;j<batch.length;j++){const n=batch[j];let knownStop=stops[j*2].exists||stops[j*2+1].exists,recordedOffersDecline=false,historicalStop=false,storedHistoryScanned=false;
     // Recorded false can only suppress, never grant WhatsApp marketing.
     const ids=[...new Set(collected.filter(r=>mobile(r.mobile)===n&&ident(r.customerId)).map(r=>r.customerId as string))];
     if(ids.length===1){const [customer,pref]=await Promise.all([tx.get(db.doc('customers/'+ids[0])),tx.get(db.doc(STORE_COMMUNICATION_COLLECTION+'/'+ids[0]))]),c=customer.data(),p=pref.data();if(customer.exists&&mobile(c?.mobile)===n&&validStorePreference(p,ids[0])&&p?.mobileHash===preferenceMobileHash(n)&&parseStoreChoices(p.choices)?.whatsappOffers===false)recordedOffersDecline=true;}
     // For small rosters only, inspect the exact line/number's complete
     // bounded stored inbound history. Historical explicit STOP is respected
     // even if the old invoice/CTWA intake gate was OFF at the time.
     if(numbers.length<=MAX_HISTORY_NUMBERS){const c=hash(line+':91'+n),messages=await tx.get(db.collection('whatsappConversations/'+c+'/messages').where('direction','==','inbound').select('direction','phoneNumberId','waId','wamid','content').limit(MAX_HISTORY_ROWS+1));
      storedHistoryScanned=messages.size<=MAX_HISTORY_ROWS;for(const m of messages.docs){const v=m.data(),t=typeof v.content?.text==='string'?v.content.text.trim().toLowerCase():'';if(v.direction==='inbound'&&v.phoneNumberId===line&&v.waId==='91'+n&&typeof v.wamid==='string'&&m.id===hash(line+':'+v.wamid)&&['stop','unsubscribe','stop offers','stop marketing','stop invoices'].includes(t)){knownStop=true;historicalStop=true;}}
     }
     // Even a complete stored-chat scan cannot prove off-platform consent
     // withdrawals or missing prior webhook history. Never label verified.
     out.push({mobile:n,knownStop,recordedOffersDecline,historyComplete:false,storedHistoryScanned,historicalStop});
    }
   }return out;
  }
 };
}
const demoOnly=(db:Firestore)=>{const a=getApps().find(x=>x.name==='ex-install-preview-test'&&x.options.projectId==='demo-ex-install-preview');return !!a&&getFirestore(a)===db&&process.env.GCLOUD_PROJECT==='demo-ex-install-preview'&&process.env.FIRESTORE_EMULATOR_HOST==='127.0.0.1:18494';};
export async function inspectExhibitionInstallAudience(db:Firestore,uid:string,eventId:string,includeReviewedLegacyAlias:boolean,verifiedLine:string,demo=false){
 if(demo?!demoOnly(db):!EXHIBITION_INSTALL_AUDIENCE_PREVIEW_ENABLED)return {state:'review_required' as const,reason:'release_disabled',marketingEligible:0};
 const result=await db.runTransaction(async tx=>{const actor=await tx.get(db.doc('users/'+uid));if(!owner(actor.data()))throw new HttpsError('permission-denied','Only active Owner or Super Admin may preview this audience.');return rehearseReadExhibitionInstallAudience(makeReader(db,tx,verifiedLine),eventId,includeReviewedLegacyAlias);},{readOnly:true});
 const after=await db.doc('users/'+uid).get();if(!owner(after.data()))throw new HttpsError('permission-denied','Audience review access changed.');return result;
}
