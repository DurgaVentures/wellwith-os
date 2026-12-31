/** Reviewed staff capability for existing exact visual full-COD orders.
 * Does not activate the workflow or create an order. All staff operations
 * still require active role, immutable signed receipt and exact unpaid terms. */
import {getApps} from 'firebase-admin/app';
import {getFirestore,type Firestore} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {assertVisualCheckoutDemoDb} from './visualCheckoutIntent.js';
import {verifyFullCodReceipt} from './visualFullCodModel.js';
export const VISUAL_FULL_COD_STAFF_RELEASE_ENABLED=true;
export function productionVisualFullCodStaffAllowed(env:NodeJS.ProcessEnv,projectId:string|undefined,defaultDbBound:boolean){
 return VISUAL_FULL_COD_STAFF_RELEASE_ENABLED&&defaultDbBound&&projectId==='wellwithosnew'&&env.GCLOUD_PROJECT==='wellwithosnew'&&(!env.GOOGLE_CLOUD_PROJECT||env.GOOGLE_CLOUD_PROJECT==='wellwithosnew')&&env.FUNCTIONS_EMULATOR!=='true'&&!env.FIRESTORE_EMULATOR_HOST&&!env.FIREBASE_AUTH_EMULATOR_HOST;
}
export function allowVisualFullCodStaff(db:Firestore){
 const app=getApps().find(x=>x.name==='[DEFAULT]');
 if(productionVisualFullCodStaffAllowed(process.env,app?.options.projectId??process.env.GCLOUD_PROJECT,!!app&&getFirestore(app)===db))return true;
 if(process.env.GCLOUD_PROJECT!=='demo-visual-checkout-transport'||process.env.VISUAL_CHECKOUT_SYNTHETIC_COD_STAFF!=='1')return false;
 assertVisualCheckoutDemoDb(db);return true;
}
export function verifyStaffFullCodReceipt(orderId:string,order:Record<string,any>,receipt:Record<string,any>|undefined){
 verifyFullCodReceipt(orderId,order,receipt);
 const v=order.visualCheckout;
 if(!receipt||typeof v?.signedQuoteDigest!=='string'||!/^[a-f0-9]{64}$/.test(v.signedQuoteDigest)||receipt.signedQuoteDigest!==v.signedQuoteDigest||receipt.adoptionReceiptId!==v.adoptionReceiptId||v.adoptionReceiptId!==undefined&&(typeof v.adoptionReceiptId!=='string'||!/^[a-f0-9]{64}$/.test(v.adoptionReceiptId)))throw new HttpsError('failed-precondition','Signed COD quote or identity receipt does not match.');
 return true;
}
