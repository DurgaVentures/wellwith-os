/** Private typed reusable marketing review. No provider or database access. */
import {createHash} from 'node:crypto';
import {validOwnerFutureOfferGrant,OWNER_FUTURE_OFFERS_SOURCE,type OwnerFutureGrant,type OwnerFutureGrantReceipt} from './ownerFutureOffersAttestationModel.js';
import {OWNER_MANUAL_LIST_SOURCE,validManualListGrant,type ManualListGrant,type ManualListReceipt} from './ownerManualListAttestationModel.js';
export const REUSABLE_MARKETING_SCOPE='wellwith_reorder_offers_whatsapp_v1' as const;
// Reviewed release capability only. No scheduled sender, global enrollment or implicit grant.
// Every new campaign is review-only until the current Owner approves its exact scope.
export const REUSABLE_MARKETING_ENABLED=true;
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(x)&&!/^__.*__$/.test(x);
const phone=(x:unknown):x is string=>typeof x==='string'&&/^[6-9]\d{9}$/.test(x);
const metaId=(x:unknown):x is string=>typeof x==='string'&&/^\d{1,64}$/.test(x);
const date=(x:unknown):x is string=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const text=(x:unknown,max:number):x is string=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=max&&!/[\x00-\x1f\x7f{}]/.test(x);
const keys=(x:any,allowed:string[])=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>allowed.includes(k));
export type ListIdentity={customerId:string;mobile:string;customerRevision:string;sourceHeld:boolean};
export type ExhibitionBinding={id:string;revision:string;label:string;sourceDigest:string;sourcePath:string;sourceRevision:string};
export type PaperScope={sourceLocation:string;batchReference:string;captureStartDate:string;captureEndDate:string;exactScopeText:string;scope:typeof REUSABLE_MARKETING_SCOPE};
export type PaperGrant={source:'owner-attested-reusable-paper';scope:typeof REUSABLE_MARKETING_SCOPE;customerId:string;mobileHash:string;line:string;receiptId:string;scopeDigest:string;reviewedBy:string;grantDigest:string};
export type PaperGrantReceipt={source:'owner-attested-reusable-paper';scope:typeof REUSABLE_MARKETING_SCOPE;scopeDigest:string;paper:PaperScope;reviewedBy:string;receiptId:string;rosterDigest:string;reviewedCount:number;explicitFutureOffers:true;everyRowMatched:true;knownOfflineWithdrawalsReviewed:true;grantDigests:string[]};
export type Grant=PaperGrant|OwnerFutureGrant|ManualListGrant;
export type GrantReceipt=PaperGrantReceipt|OwnerFutureGrantReceipt|ManualListReceipt;
export type Suppression={customerId:string;mobile:string;knownStop:boolean;currentOfferDecline:boolean;knownWithdrawal:boolean;storedHistoryComplete:boolean;currentProfileEvidenceDigest:string};
export type Template={id:string;name:string;language:string;body:string;button:{label:string;url:string}|null;mapping:'none'|'exhibition_name';digest:string};
export const grantKey=(line:string,customerId:string,mobile:string)=>hash(['reusable-marketing-grant-v1',line,customerId,mobile,REUSABLE_MARKETING_SCOPE]);
export const mobileHash=(mobile:string)=>hash(['marketing-mobile-v1',mobile]);
const validIdentity=(r:ListIdentity)=>!!r&&id(r.customerId)&&phone(r.mobile)&&hex(r.customerRevision)&&typeof r.sourceHeld==='boolean';
const validEvent=(e:ExhibitionBinding)=>!!e&&id(e.id)&&hex(e.revision)&&text(e.label,120)&&hex(e.sourceDigest)&&hex(e.sourceRevision)&&/^(sales\/[^/]+|whatsappBroadcastCampaigns\/[a-f0-9]{64}\/recipients\/[a-f0-9]{64})$/.test(e.sourcePath);
const validSuppression=(s:Suppression,r:ListIdentity)=>!!s&&s.customerId===r.customerId&&s.mobile===r.mobile&&s.knownStop===false&&s.knownWithdrawal===false&&s.currentOfferDecline===false&&s.storedHistoryComplete===true&&hex(s.currentProfileEvidenceDigest);
const scopeDigest=(s:PaperScope)=>hash(['reusable-paper-v1',s.scope,s.sourceLocation,s.batchReference,s.captureStartDate,s.captureEndDate,s.exactScopeText]);
const digestGrant=(g:Omit<PaperGrant,'grantDigest'>)=>hash(['reusable-paper-grant-v1',g.source,g.scope,g.customerId,g.mobileHash,g.line,g.receiptId,g.scopeDigest,g.reviewedBy]);
const validPaper=(s:PaperScope)=>!!s&&keys(s,['sourceLocation','batchReference','captureStartDate','captureEndDate','exactScopeText','scope'])&&s.scope===REUSABLE_MARKETING_SCOPE&&text(s.sourceLocation,150)&&text(s.batchReference,100)&&date(s.captureStartDate)&&date(s.captureEndDate)&&s.captureStartDate<=s.captureEndDate&&text(s.exactScopeText,1000);
export function planReusablePaperScope(uid:string,line:string,requestId:string,paper:PaperScope,rows:ListIdentity[],suppression:Suppression[],confirmed:{explicitFutureOffers:boolean;everyRowMatched:boolean;knownOfflineWithdrawalsReviewed:boolean}){
 if(!id(uid)||!metaId(line)||!id(requestId)||!validPaper(paper)||!Array.isArray(rows)||!rows.length||rows.length>400||rows.some(r=>!validIdentity(r))||new Set(rows.map(r=>r.customerId)).size!==rows.length||new Set(rows.map(r=>r.mobile)).size!==rows.length||confirmed?.explicitFutureOffers!==true||confirmed.everyRowMatched!==true||confirmed.knownOfflineWithdrawalsReviewed!==true)throw Error('Exact reusable paper scope review required');
 const receiptId=hash(['reusable-paper-receipt-v1',uid,requestId]),sd=scopeDigest(paper),grants:Grant[]=[];let held=0;
 for(const r of rows){const matches=suppression.filter(s=>s.customerId===r.customerId&&s.mobile===r.mobile);if(r.sourceHeld||matches.length!==1||!validSuppression(matches[0],r)){held++;continue;}
  const grant={source:'owner-attested-reusable-paper' as const,scope:REUSABLE_MARKETING_SCOPE,customerId:r.customerId,mobileHash:mobileHash(r.mobile),line,receiptId,scopeDigest:sd,reviewedBy:uid};grants.push({...grant,grantDigest:digestGrant(grant)});}
 const grantDigests=grants.map(g=>g.grantDigest).sort(),rosterDigest=hash(['reusable-paper-roster-v1',rows.map(r=>[r.customerId,r.mobile,r.customerRevision,r.sourceHeld]).sort(),grantDigests,held]);
 const receipt:PaperGrantReceipt={source:'owner-attested-reusable-paper',scope:REUSABLE_MARKETING_SCOPE,scopeDigest:sd,paper,reviewedBy:uid,receiptId,rosterDigest,reviewedCount:grants.length,explicitFutureOffers:true,everyRowMatched:true,knownOfflineWithdrawalsReviewed:true,grantDigests};
 return {receipt,grants:grants.sort((a,b)=>a.customerId.localeCompare(b.customerId)),held,reviewDigest:hash(['reusable-paper-review-v1',receipt]),sendEnabled:false};
}
export function reusableGrantValid(grant:Grant|undefined,receipt:GrantReceipt|undefined,r:ListIdentity,line:string){
 if(grant?.source===OWNER_MANUAL_LIST_SOURCE)return receipt?.source===OWNER_MANUAL_LIST_SOURCE&&validManualListGrant(grant,receipt,r,line);
 if(grant?.source===OWNER_FUTURE_OFFERS_SOURCE)return receipt?.source===OWNER_FUTURE_OFFERS_SOURCE&&validOwnerFutureOfferGrant(grant,receipt,r,line);
 if(!grant||!receipt||receipt.source!=='owner-attested-reusable-paper'||!validIdentity(r)||!metaId(line)||grant.source!=='owner-attested-reusable-paper'||grant.scope!==REUSABLE_MARKETING_SCOPE||grant.customerId!==r.customerId||grant.mobileHash!==mobileHash(r.mobile)||grant.line!==line||!id(grant.reviewedBy)||!hex(grant.receiptId)||!hex(grant.grantDigest))return false;
 return digestGrant(grant)===grant.grantDigest&&receipt.source===grant.source&&receipt.scope===grant.scope&&receipt.receiptId===grant.receiptId&&receipt.reviewedBy===grant.reviewedBy&&validPaper(receipt.paper)&&scopeDigest(receipt.paper)===receipt.scopeDigest&&receipt.scopeDigest===grant.scopeDigest&&receipt.explicitFutureOffers===true&&receipt.everyRowMatched===true&&receipt.knownOfflineWithdrawalsReviewed===true&&hex(receipt.rosterDigest)&&Array.isArray(receipt.grantDigests)&&receipt.reviewedCount===receipt.grantDigests.length&&new Set(receipt.grantDigests).size===receipt.grantDigests.length&&receipt.grantDigests.includes(grant.grantDigest);
}
export function reusableTemplate(catalog:any,selectedId:unknown,mapping:unknown):Template|null{
 if(!metaId(selectedId)||!['none','exhibition_name'].includes(String(mapping))||!Array.isArray(catalog?.data)||catalog.data.length>100||catalog?.paging?.next)return null;
 const matches=catalog.data.filter((x:any)=>x?.id===selectedId);if(matches.length!==1)return null;const t=matches[0];
 if(!id(t.name)||!id(t.language)||t.status!=='APPROVED'||t.category!=='MARKETING'||t.parameter_format&&t.parameter_format!=='POSITIONAL'||catalog.data.filter((x:any)=>x?.name===t.name&&x.language===t.language).length!==1||!Array.isArray(t.components)||!['BODY','BODY,BUTTONS'].includes(t.components.map((p:any)=>p?.type).join(',')))return null;
 const b=t.components[0];if(!keys(b,['type','text','example'])||typeof b.text!=='string'||!b.text.trim()||b.text.length>1024||/[\x00-\x09\x0b-\x1f\x7f]/.test(b.text)||/(?:https?:\/\/|www\.)/i.test(b.text))return null;
 const tokens=[...b.text.matchAll(/\{\{(\d+)\}\}/g)].map(x=>x[1]),remaining=b.text.replace(/\{\{\d+\}\}/g,'');if(/[{}]/.test(remaining)||mapping==='none'&&tokens.length||mapping==='exhibition_name'&&(tokens.length!==1||tokens[0]!=='1'))return null;
 let button:Template['button']=null;if(t.components.length===2){const p=t.components[1];if(!keys(p,['type','buttons'])||!Array.isArray(p.buttons)||p.buttons.length!==1)return null;const q=p.buttons[0];if(!keys(q,['type','text','url'])||q.type!=='URL'||!text(q.text,25)||q.url!=='https://store.wellwithkarnataka.in/')return null;button={label:q.text,url:q.url};}
 const shape={id:t.id as string,name:t.name as string,language:t.language as string,body:b.text as string,button,mapping:mapping as Template['mapping']};return {...shape,digest:hash(['reusable-marketing-template-v1',shape])};
}
export function reusableRecipient(r:ListIdentity,line:string,grant:Grant|undefined,receipt:GrantReceipt|undefined,suppression:Suppression,template:Template,event:ExhibitionBinding|undefined){
 if(r.sourceHeld||!reusableGrantValid(grant,receipt,r,line)||!validSuppression(suppression,r))return null;
 if(template.mapping==='exhibition_name'&&(!event||!validEvent(event)))return null;
 return {kind:'list_marketing_v1' as const,customerId:r.customerId,mobile:r.mobile,customerRevision:r.customerRevision,grantDigest:grant!.grantDigest,receiptId:grant!.receiptId,scopeDigest:grant!.scopeDigest,suppressionDigest:suppression.currentProfileEvidenceDigest,...(template.mapping==='exhibition_name'?{event}:{}),parameters:template.mapping==='exhibition_name'?[event!.label]:[]};
}
