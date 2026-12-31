/** Checkout runtime stays OFF outside one isolated registered transport suite. */
import {getApps} from 'firebase-admin/app';
import {getFirestore,type Firestore} from 'firebase-admin/firestore';
export const VISUAL_CHECKOUT_RUNTIME_RELEASE_ENABLED=false;
export function visualCheckoutRuntimeAvailable(db:Firestore){
 const app=getApps().find(a=>a.name==='[DEFAULT]');
 return VISUAL_CHECKOUT_RUNTIME_RELEASE_ENABLED||!!app&&app.options.projectId==='demo-visual-checkout-transport'&&process.env.GCLOUD_PROJECT==='demo-visual-checkout-transport'&&process.env.FUNCTIONS_EMULATOR==='true'&&process.env.FIRESTORE_EMULATOR_HOST==='127.0.0.1:8080'&&process.env.FIREBASE_AUTH_EMULATOR_HOST==='127.0.0.1:9099'&&getFirestore(app)===db;
}
