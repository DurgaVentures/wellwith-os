/** Narrow wwv_ route for existing signed Razorpay webhook. Legacy order and
 * INR1 paths remain byte-identical. No production release/credentials/network. */
import type {Firestore} from 'firebase-admin/firestore';
import {validVisualCheckoutReference} from './visualCheckoutProvider.js';
import {assertVisualCheckoutDemoDb,rehearseVisualCheckoutCapture} from './visualCheckoutIntent.js';
export const VISUAL_CHECKOUT_CAPTURE_RELEASE_ENABLED=false;
type Row=Record<string,any>;
/** Provider evidence is injected only in exact registered loopback emulator.
 * An absent/foreign fixture fails closed; no production provider fetch. */
function syntheticProvider(db:Firestore,reference:string){
 const denied=async()=>{throw Error('Capture cannot create or send');};
 const read=async(kind:'link'|'payment'|'order',id:string)=>{const p=(await db.doc('automationVisualCheckoutSyntheticProviderProofs/'+reference).get()).data(),v=p?.[kind];if(!p||p.schema!==1||p.reference!==reference||!v||v.id!==id)throw Error('Synthetic capture evidence unavailable');return v;};
 return {create:denied,recover:denied,send:denied,link:(id:string)=>read('link',id),payment:(id:string)=>read('payment',id),order:(id:string)=>read('order',id)};
}
export function isVisualCheckoutPaymentEvent(event:Row){return event?.event==='payment_link.paid'&&validVisualCheckoutReference(event?.payload?.payment_link?.entity?.reference_id);}
export async function handleVisualCheckoutPaymentEvent(db:Firestore,event:Row,raw:Buffer,signature:string,webhookSecret:string,eventId:string,now=Date.now()){
 const reference=event?.payload?.payment_link?.entity?.reference_id;
 if(event?.event!=='payment_link.paid'||!validVisualCheckoutReference(reference))return null;
 // No enabled production path exists in this release. Real wwv_ traffic is
 // not currently enrolled; later capture rollout needs explicit merchant key
 // binding and reviewed production activation, separate from send pauses.
 if(process.env.GCLOUD_PROJECT!=='demo-visual-checkout-transport'||process.env.VISUAL_CHECKOUT_SYNTHETIC_CAPTURE!=='1')return 'ignored';
 assertVisualCheckoutDemoDb(db);
 return rehearseVisualCheckoutCapture(db,reference,raw,signature,webhookSecret,eventId,syntheticProvider(db,reference),now);
}
