/** Narrow wwv_ route for existing signed Razorpay webhook. Legacy order and
 * INR1 paths remain byte-identical. Current customer intents only, exact
 * signed account and current provider evidence; no create/send on capture. */
import type {Firestore} from 'firebase-admin/firestore';
import {validVisualCheckoutReference,razorpayVisualCheckoutLinkProvider} from './visualCheckoutProvider.js';
import {assertVisualCheckoutDemoDb,rehearseVisualCheckoutCapture,customerVisualCheckoutFinancialDb,visualCheckoutKeyBindingDigest} from './visualCheckoutIntent.js';
export const VISUAL_CHECKOUT_CAPTURE_RELEASE_ENABLED=true;
type Row=Record<string,any>;
/** Provider evidence is injected only in exact registered loopback emulator.
 * An absent/foreign fixture fails closed; no production provider fetch. */
function syntheticProvider(db:Firestore,reference:string){
 const denied=async()=>{throw Error('Capture cannot create or send');};
 const read=async(kind:'link'|'payment'|'order',id:string)=>{const p=(await db.doc('automationVisualCheckoutSyntheticProviderProofs/'+reference).get()).data(),v=p?.[kind];if(!p||p.schema!==1||p.reference!==reference||!v||v.id!==id)throw Error('Synthetic capture evidence unavailable');return v;};
 return {create:denied,recover:denied,send:denied,link:(id:string)=>read('link',id),payment:(id:string)=>read('payment',id),order:(id:string)=>read('order',id)};
}
export function isVisualCheckoutPaymentEvent(event:Row){return event?.event==='payment_link.paid'&&validVisualCheckoutReference(event?.payload?.payment_link?.entity?.reference_id);}
export async function handleVisualCheckoutPaymentEvent(db:Firestore,event:Row,raw:Buffer,signature:string,webhookSecret:string,eventId:string,now=Date.now(),credentials?:{keyId:string;keySecret:string;fetcher:typeof fetch}){
 const reference=event?.payload?.payment_link?.entity?.reference_id;
 if(event?.event!=='payment_link.paid'||!validVisualCheckoutReference(reference))return null;
 if(VISUAL_CHECKOUT_CAPTURE_RELEASE_ENABLED&&customerVisualCheckoutFinancialDb(db)){
  const intent=(await db.doc('automationVisualCheckoutIntents/'+reference).get()).data();
  if(!intent||intent.confirmation?.executionScope!=='customer_checkout_live')return 'ignored';
  if(!credentials||!credentials.keySecret||!visualCheckoutKeyBindingDigest(credentials.keyId)||visualCheckoutKeyBindingDigest(credentials.keyId)!==intent.keyBindingDigest)return 'provider_unavailable';
  const provider=razorpayVisualCheckoutLinkProvider(credentials.keyId,credentials.keySecret,credentials.fetcher),denied=async()=>{throw Error('Capture cannot create or send');};
  return rehearseVisualCheckoutCapture(db,reference,raw,signature,webhookSecret,eventId,{create:denied,recover:denied,send:denied,link:provider.link,payment:provider.payment,order:provider.order},now,credentials.keyId);
 }
 if(process.env.GCLOUD_PROJECT!=='demo-visual-checkout-transport'||process.env.VISUAL_CHECKOUT_SYNTHETIC_CAPTURE!=='1')return 'ignored';
 assertVisualCheckoutDemoDb(db);
 return rehearseVisualCheckoutCapture(db,reference,raw,signature,webhookSecret,eventId,syntheticProvider(db,reference),now);
}
