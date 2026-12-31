/** Shared New Year offer identity, independent of template/campaign. The
 * old per-template attempts remain authoritative for pre-migration samples.
 * Future writers MUST transaction-read all keys before creating the common
 * receipt; neither failed nor uncertain attempts are replayed. */
import {createHash} from 'node:crypto';
import type {Firestore,Transaction} from 'firebase-admin/firestore';
const h=(s:string)=>createHash('sha256').update(s).digest('hex');
const valid=(line:string,recipientHash:string)=>/^\d{1,64}$/.test(line)&&/^[a-f0-9]{64}$/.test(recipientHash);
export const NEW_YEAR_OFFER_TEMPLATES=['new_year_2027_exhibition_offer','new_year_2027_customer_offer'] as const;
export function newYearOfferRecipientKeys(line:string,recipientHash:string){
 if(!valid(line,recipientHash))throw Error('Exact line and recipient hash required.');
 return [h(line+':new_year_2027_offer_once:'+recipientHash),...NEW_YEAR_OFFER_TEMPLATES.map(t=>h(line+':'+t+':en:'+recipientHash))];
}
export async function newYearOfferRecipientAlreadyAttempted(db:Firestore,tx:Transaction,line:string,recipientHash:string){
 const keys=newYearOfferRecipientKeys(line,recipientHash),docs=await tx.getAll(...keys.map(x=>db.doc('whatsappBroadcastInvitationAttempts/'+x)));return docs.some(x=>x.exists);
}
