/** Read-only exact exhibition reorder preview. The historic app-link receipt
 * is attribution context only, never reusable marketing permission.
 * No campaign, grant, alias, order or provider message is written. */
import {createHash} from 'node:crypto';
import {type Firestore,type DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {readRecordedBroadcastScope} from './exhibitionBroadcastRecordedScope.js';
import {readPromisedDatedRoster} from './exhibitionBroadcastDatedMembers.js';
import {readCrmExhibitionRosterSnapshot,type RosterManifest} from './exhibitionBroadcastRosterReader.js';
import {readReusableExhibitionBindings} from './reusableBroadcastReader.js';
import {readPhysicalSuppression} from './exhibitionBroadcastPhysicalPaperReader.js';
import {reusableGrantValid,reusableRecipient,grantKey,type Grant,type GrantReceipt,type Template} from './reusableBroadcastModel.js';
import {reusablePriorDeliveryAllowed} from './reusableBroadcastQueue.js';
import type {Campaign,RecipientRecord} from './exhibitionBroadcastModel.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const rev=(d:DocumentSnapshot)=>d.updateTime?hash(d.id+':'+d.updateTime.seconds+':'+d.updateTime.nanoseconds):'';
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const normal=(v:unknown)=>typeof v==='string'&&/^[+0-9 ()-]+$/.test(v.trim())?v.replace(/\D/g,'').replace(/^91(?=\d{10}$)|^0(?=\d{10}$)/,''):'';
const owner=(d:any,claim:string)=>d?.status==='active'&&['owner','super_admin'].includes(claim)&&d.role===claim;
const body='ನಮಸ್ಕಾರ! ಹೊಸ ವರ್ಷದ ಶುಭಾಶಯಗಳು! 🌿 {{1}} ನಲ್ಲಿ ನಮ್ಮನ್ನು ಭೇಟಿ ಮಾಡಿದಕ್ಕಾಗಿ ಧನ್ಯವಾದಗಳು. Happy New Year! 🎉 Reorder through the WELLWITH Karnataka app or website. WELLWITH Karnataka ಆ್ಯಪ್ ಅಥವಾ ವೆಬ್‌ಸೈಟ್ ಮೂಲಕ ಮರುಆರ್ಡರ್ ಮಾಡಿ.';
export function exactExhibitionReorderTemplate(t:Template){
 return t.name==='wellwith_newyear_reorder_v2'&&t.language==='en'&&t.mapping==='exhibition_name'&&t.body.replace(/\s+/g,' ').trim()===body&&t.button?.label==='Shop & Reorder'&&t.button.url==='https://store.wellwithkarnataka.in/';
}
const off={sendEnabled:false,pricePromiseIncluded:false,bulkMarketingMessagesEnabled:false,transport:'none_preview_only' as const};
export async function reviewExhibitionReorder(db:Firestore,uid:string,claim:string,line:string,manifest:RosterManifest,template?:Template){
 if(template&&!exactExhibitionReorderTemplate(template)||!/^\d{1,64}$/.test(line))return {state:'review_required',reason:'exact_reorder_template_required',...off};
 const scope=await readRecordedBroadcastScope(db,uid,claim,manifest);
 return db.runTransaction(async tx=>{
  if(!owner((await tx.get(db.doc('users/'+uid))).data(),claim))throw new HttpsError('permission-denied','Owner authorization changed.');
  if(scope.state!=='recorded_scope'){
   const partial=await readCrmExhibitionRosterSnapshot(db,tx,uid,manifest);
   return {state:'review_required',reason:scope.reason,canonicalAttributed:partial.counts.state==='counts_only'?partial.counts.exactAssignedCustomers:null,partial:true,...off};
  }
  const r=await readPromisedDatedRoster(db,tx,uid,scope.physical);
  if(r.counts.state!=='counts_only'||scope.physical.aliasReview&&(!('alias' in r)||r.alias?.state!=='alias_counts_only'))return {state:'review_required',reason:'exact_legacy_event_review_required',...off};
  const selected=new Set(manifest.audience==='exhibitions_all'?r.events.map(e=>e.id):manifest.events.map(e=>e.id));
  const members=r.members.filter(m=>selected.has(m.eventId)),byId=new Map<string,typeof members>();
  for(const m of members){const bucket=byId.get(m.customerId)??[];bucket.push(m);byId.set(m.customerId,bucket);}
  if(byId.size>400)return {state:'review_required',reason:'bounded_audience_review_required',...off};
  const ids=[...byId.keys()].sort(),customers=ids.length?await tx.getAll(...ids.map(k=>db.doc('customers/'+k))):[];
  const identities:{customerId:string;mobile:string;customerRevision:string;sourceHeld:boolean}[]=[];let inactiveOrIdentityHeld=0;
  for(let i=0;i<ids.length;i++){const m=byId.get(ids[i])!,d=customers[i],mobile=normal(d.get('mobile'));if(!d.exists||d.get('status')!=='active'||!/^\d{10}$/.test(mobile)||m.some(x=>x.mobile!==mobile||!x.active)||d.get('mobileNormalized')&&normal(d.get('mobileNormalized'))!==mobile||!hex(rev(d))){inactiveOrIdentityHeld++;continue;}identities.push({customerId:d.id,mobile,customerRevision:rev(d),sourceHeld:false});}
  if(new Set(identities.map(i=>i.mobile)).size!==identities.length)return {state:'review_required',reason:'ambiguous_customer_roster',...off};
  const heads=await tx.get(db.collection('whatsappBroadcastCampaigns').orderBy('createdAt','desc').limit(25));
  const prior=heads.docs.find(d=>hex(d.id)&&d.get('templateName')==='wellwith_exhibition_app_install_v1'&&d.get('language')==='en'&&d.get('phoneNumberId')===line&&d.get('accountId')===WHATSAPP_BUSINESS_ACCOUNT_ID&&['approved','stopped'].includes(d.get('state'))&&d.get('createdBy')===uid);
  const priorRows=prior?await tx.get(prior.ref.collection('recipients').limit(401)):null;
  const priorExact=!!priorRows&&priorRows.size===prior?.get('count')&&priorRows.size<=400&&priorRows.docs.every(d=>hex(d.id)&&hex(d.get('recipientHash')));
  const priorByHash=new Map(priorExact?priorRows!.docs.map(d=>[d.get('recipientHash') as string,d]):[]),overlap=priorExact?{delivered:0,failed:0,pendingOrOther:0,notInPrior:0}:null;
  const currentEvents=await readReusableExhibitionBindings(db,tx,{identities,campaignId:undefined});
  const historicEvents=priorExact?await readReusableExhibitionBindings(db,tx,{identities,campaignId:prior!.id}):new Map();
  const grants=identities.length?await tx.getAll(...identities.map(i=>db.doc('whatsappReusableMarketingGrants/'+grantKey(line,i.customerId,i.mobile)))):[];
  const receiptIds=[...new Set(grants.map(g=>g.get('receiptId')).filter(hex))],receipts=receiptIds.length?await tx.getAll(...receiptIds.map(id=>db.doc('whatsappReusableMarketingScopeReceipts/'+id))):[],receiptMap=new Map(receipts.map(d=>[d.id,d.data() as GrantReceipt|undefined]));
  let permissionHeld=0,attributionHeld=0,priorDeliveryHeld=0,stopOrHistoryHeld=0,policyQualified=0;
  const previewCampaign={id:hash('exhibition-reorder-read-only:'+uid+':'+line),phoneNumberId:line} as Campaign;
  for(let i=0;i<identities.length;i+=20){const chunk=identities.slice(i,i+20);
   const checks=await Promise.all(chunk.map(async (identity,j)=>{
    const rh=hash('91'+identity.mobile),previous=priorByHash.get(rh);
    const exactPrevious=previous&&previous.get('customerId')===identity.customerId&&previous.get('mobile')===identity.mobile?previous:undefined;
    if(overlap){if(!exactPrevious)overlap.notInPrior++;else if(['delivered','read'].includes(exactPrevious.get('state')))overlap.delivered++;else if(['failed','undeliverable'].includes(exactPrevious.get('state')))overlap.failed++;else overlap.pendingOrOther++;}
    const event=currentEvents.get(identity.customerId)??historicEvents.get(identity.customerId),matched=event&&byId.get(identity.customerId)!.some(m=>m.eventId===event.id&&m.eventRevision===event.revision);
    const grant=grants[i+j].data() as Grant|undefined,receipt=grant?receiptMap.get(grant.receiptId):undefined;
    const permission=reusableGrantValid(grant,receipt,identity,line);
    // Check prior failures independently of grant, not only among eligible rows.
    const delivery=await reusablePriorDeliveryAllowed(db,tx,previewCampaign,{recipientHash:rh} as RecipientRecord);
    if(!delivery)priorDeliveryHeld++;
    if(!permission)permissionHeld++;
    if(!matched)attributionHeld++;
    if(!permission||!matched||!delivery)return false;
    const suppression=await readPhysicalSuppression(db,tx,identity,line);
    const candidate=template?!!reusableRecipient(identity,line,grant,receipt,suppression,template,event):suppression.customerId===identity.customerId&&suppression.mobile===identity.mobile&&suppression.knownStop===false&&suppression.knownWithdrawal===false&&suppression.currentOfferDecline===false&&suppression.storedHistoryComplete===true&&hex(suppression.currentProfileEvidenceDigest);
    if(!candidate)stopOrHistoryHeld++;
    return !!candidate;
   }));policyQualified+=checks.filter(Boolean).length;
  }
  return {state:'reorder_preview',scope:manifest.audience,events:r.events.filter(e=>selected.has(e.id)).map(e=>({name:e.eventName,startDate:e.startDate,endDate:e.endDate})),aliasVerified:!!scope.physical.aliasReview,attributedUnique:byId.size,activeUnique:identities.length,inactiveOrIdentityHeld,permissionHeld,attributionHeld,priorDeliveryHeld,stopOrHistoryHeld,policyQualified,heldAttributed:byId.size-policyQualified,sendEligible:0,overlap,globalUnattributed:manifest.audience==='exhibitions_all'?r.counts.eventAssignmentPending:null,templateApproved:!!template,...(template?{template:{name:template.name,language:template.language,body:template.body,button:template.button}}:{}),...off};
 },{readOnly:true});
}
