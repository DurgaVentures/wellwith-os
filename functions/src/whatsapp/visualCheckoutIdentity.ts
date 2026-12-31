/** Reuse the audited legacy identity reader without changing its source or
 * fabricating Pulp/product fields. That reader only consumes these six fields;
 * the legacy blob is pinned by the reviewed release scope. */
import type {Firestore,Transaction} from 'firebase-admin/firestore';
import {readLinkIdentity,type LinkQuoteInput} from './paymentLinkQuote.js';
export type LinkIdentityInput=Pick<LinkQuoteInput,'accountId'|'phoneNumberId'|'waId'|'conversationId'|'leadId'|'customerId'>;
export function readVisualLinkIdentity(db:Firestore,tx:Transaction,input:LinkIdentityInput){
 return readLinkIdentity(db,tx,input as LinkQuoteInput);
}
