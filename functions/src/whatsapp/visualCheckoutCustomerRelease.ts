/** Customer checkout runtime availability is independently fenced. The actual
 * owner-only and legacy paths are not broadened. Synthetic broad transport
 * uses one exact default-app emulator only; production capability is available only on the exact default app; separate explicit activation required. */
import {getApps} from 'firebase-admin/app';
import {getFirestore,type Firestore} from 'firebase-admin/firestore';
export const VISUAL_CHECKOUT_CUSTOMER_RUNTIME_ENABLED=true;
export function visualCheckoutCustomerRuntimeAvailable(db:Firestore){
 const app=getApps().find(a=>a.name==='[DEFAULT]');if(!app||getFirestore(app)!==db)return false;
 const p=app.options.projectId;
 if(p==='demo-visual-checkout-customer-transport'&&process.env.GCLOUD_PROJECT===p&&process.env.FUNCTIONS_EMULATOR==='true'&&process.env.FIRESTORE_EMULATOR_HOST==='127.0.0.1:8080'&&process.env.FIREBASE_AUTH_EMULATOR_HOST==='127.0.0.1:9099')return true;
 return VISUAL_CHECKOUT_CUSTOMER_RUNTIME_ENABLED&&p==='wellwithosnew'&&process.env.GCLOUD_PROJECT===p&&(!process.env.GOOGLE_CLOUD_PROJECT||process.env.GOOGLE_CLOUD_PROJECT===p)&&process.env.FUNCTIONS_EMULATOR!=='true'&&!process.env.FIRESTORE_EMULATOR_HOST&&!process.env.FIREBASE_AUTH_EMULATOR_HOST;
}
