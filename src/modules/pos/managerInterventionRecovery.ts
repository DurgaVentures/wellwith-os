export type ManagerKind='emergency_close'|'cash_count_correction';
export type ManagerPreview={eventId?:string;action:'preview';kind:ManagerKind;shiftId:string;closingCash:number;reason:string};
export type ManagerCommit={eventId?:string;action:'commit';kind:ManagerKind;shiftId:string;closingCash:number;reason:string;requestId:string;reviewDigest:string};
export type ManagerPending={uid:string;payload:ManagerCommit};
export type ManagerReview={ready:boolean;shiftId:string;kind:ManagerKind;closingCash:number;previousClosingCash:number|null;openingCash:number;reviewDigest:string;financeReviewOutstanding:boolean;electronicReviewRequired:boolean};
export type ManagerResult={saved:boolean;shiftId:string;eventId:string;status:string;financeReviewOutstanding:boolean;electronicReviewRequired:boolean};
const key=(uid:string,eventId='')=>'wellwith-manager-drawer-v1:'+uid+(eventId?':exhibition:'+eventId:'');
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function restoreManager(uid:string,eventId=''):ManagerPending|null{
 const raw=sessionStorage.getItem(key(uid,eventId));if(!raw)return null;
 const p=JSON.parse(raw) as ManagerPending,d=p?.payload;
 if(p?.uid!==uid||!d||(d.eventId??'')!==eventId||d.action!=='commit'||!['emergency_close','cash_count_correction'].includes(d.kind)||typeof d.shiftId!=='string'||!uuid.test(d.requestId)||!/^[a-f0-9]{64}$/.test(d.reviewDigest)||typeof d.closingCash!=='number'||!Number.isFinite(d.closingCash)||typeof d.reason!=='string')throw Error('Invalid manager recovery marker');
 return p;
}
export function storeManager(p:ManagerPending){if(restoreManager(p.uid,p.payload.eventId??''))throw Error('Resolve the existing saved manager action first.');sessionStorage.setItem(key(p.uid,p.payload.eventId??''),JSON.stringify(p));}
export function clearManager(p:ManagerPending){const stored=restoreManager(p.uid,p.payload.eventId??'');if(stored?.payload.requestId!==p.payload.requestId)throw Error('Manager recovery marker changed.');sessionStorage.removeItem(key(p.uid,p.payload.eventId??''));}
export function managerNotApplied(e:unknown){return (e as {details?:{notApplied?:boolean}})?.details?.notApplied===true;}
export function managerConfirm(review:ManagerReview,d:ManagerPreview,fmt:(n:number)=>string){
 if(!review.ready||review.shiftId!==d.shiftId||review.kind!==d.kind||review.closingCash!==d.closingCash||!review.financeReviewOutstanding||!review.electronicReviewRequired||!/^[a-f0-9]{64}$/.test(review.reviewDigest))throw Error('Unverified manager preview.');
 return window.confirm((d.kind==='emergency_close'?'Emergency close this other cashier’s drawer?':'Correct the pending physical cash count?')+'\nOpening: '+fmt(review.openingCash)+'\nPrevious closing count: '+(review.previousClosingCash===null?'Not recorded':fmt(review.previousClosingCash))+'\nCounted cash: '+fmt(review.closingCash)+'\nReason: '+d.reason+'\nOnly physical cash is recorded. UPI/card checks and final Finance reconciliation remain outstanding; original tender evidence stays unchanged.');
}
export function managerCommit(uid:string,d:ManagerPreview,review:ManagerReview):ManagerPending{return {uid,payload:{...d,action:'commit',requestId:crypto.randomUUID(),reviewDigest:review.reviewDigest}};}
export function managerNotice(kind:ManagerKind){return kind==='emergency_close'?'Emergency physical cash count recorded. Pending Review · UPI/card and final Finance reconciliation outstanding.':'Audited physical count correction saved. Original tender evidence retained; final Finance reconciliation remains outstanding.';}
