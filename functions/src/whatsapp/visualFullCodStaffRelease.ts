/** Dormant staff COD deployment. Only the exact registered loopback test
 * may exercise the additional branch; production acceptance remains prepaid. */
import type {Firestore} from 'firebase-admin/firestore';
import {assertVisualCheckoutDemoDb} from './visualCheckoutIntent.js';
export const VISUAL_FULL_COD_STAFF_RELEASE_ENABLED=false;
export function allowVisualFullCodStaffDemo(db:Firestore){
 if(process.env.GCLOUD_PROJECT!=='demo-visual-checkout-transport'||process.env.VISUAL_CHECKOUT_SYNTHETIC_COD_STAFF!=='1')return false;
 assertVisualCheckoutDemoDb(db);return true;
}
