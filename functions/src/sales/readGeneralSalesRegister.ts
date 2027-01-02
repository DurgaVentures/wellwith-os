import {FieldPath,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {requireStaffFeature} from '../administration/featureAccessPolicy.js';
import {GENERAL_SALES_FIELDS,GENERAL_SALES_MAX_PAGES,GENERAL_SALES_PAGE_SIZE,parseGeneralSalesInput,sanitizeGeneralSale,generalSalesCompletedTotals} from './generalSalesProjection.js';

/** Read only the chosen business day, sorted by immutable document identity.
 * Offset pages are bounded (500 records/day) and omit a cursor/identifier that
 * could expose a raw sale document ID. One explicit page request at a time; no
 * automatic polling. Mask excludes customer, items/cost, references and metadata.
 * New/changed data between pages may alter results; the UI labels this accordingly.
 */
export const readGeneralSalesRegister=onCall({
 cors:callableCors,region:'asia-south1',
 serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'
},async request=>{
 const uid=request.auth?.uid;
 if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 await requireStaffFeature(uid,'sales.general');
 const input=parseGeneralSalesInput(request.data);
 if(!input)throw new HttpsError('invalid-argument','Choose a valid business date and page.');
 const snapshot=await getFirestore().collection('sales')
  .where('saleDate','==',input.date).orderBy(FieldPath.documentId())
  .select(...GENERAL_SALES_FIELDS)
  .offset(input.page*GENERAL_SALES_PAGE_SIZE).limit(GENERAL_SALES_PAGE_SIZE+1).get();
 // A disabled feature or deactivated profile must also block a response that
 // raced a policy update while the query was running.
 const access=await requireStaffFeature(uid,'sales.general');
 const rows=snapshot.docs.slice(0,GENERAL_SALES_PAGE_SIZE).map(d=>sanitizeGeneralSale(d.data(),input.date));
 const hasMore=snapshot.size>GENERAL_SALES_PAGE_SIZE, next=input.page+1;
 return {
  date:input.date,page:input.page,
  rows,
  ...(access.features['sales.general_totals']?{totals:generalSalesCompletedTotals(rows)}:{}),
  nextPage:hasMore&&next<GENERAL_SALES_MAX_PAGES?next:null,
  capped:hasMore&&next>=GENERAL_SALES_MAX_PAGES,
  verifiedAt:new Date().toISOString()
 };
});
