import {FieldPath,getFirestore,type Query} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {requireStaffFeature} from '../administration/featureAccessPolicy.js';
import {GENERAL_SALES_FIELDS,GENERAL_SALES_LIST_FIELDS,GENERAL_SALES_SUMMARY_FIELDS,GENERAL_SALES_SUMMARY_MAX_ROWS,GENERAL_SALES_MAX_PAGES,GENERAL_SALES_PAGE_SIZE,parseGeneralRegisterRequest,sanitizeGeneralSale,sanitizeGeneralDetailedSale,matchesGeneralRegisterFilters,summarizeGeneralSales,generalSalesCompletedTotals,generalListScope} from './generalSalesProjection.js';

/** One permission-gated projection for the existing register. No raw row IDs,
 * private search, customer details, costs, payment references or writes.
 * Offset list pages are bounded at 500 examined records; summary queries at
 * 3000 source rows / 366 days. Incomplete summary results are withheld rather than
 * presenting partial totals as verified. Queries never rely on new compound indexes.
 */
export const readGeneralSalesRegister=onCall({
 cors:callableCors,region:'asia-south1',
 serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'
},async request=>{
 const uid=request.auth?.uid;
 if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const initialAccess=await requireStaffFeature(uid,'sales.general');
 const input=parseGeneralRegisterRequest(request.data);
 if(!input)throw new HttpsError('invalid-argument','Choose valid register filters, dates (maximum 366 days) and page.');
 const collection=getFirestore().collection('sales');
 if('action' in input&&input.action==='summary'){
  if(!initialAccess.features['sales.general_totals'])throw new HttpsError('permission-denied','Sales totals are not available for this account.');
  const snapshot=await collection.where('saleDate','>=',input.from).where('saleDate','<=',input.to).orderBy('saleDate','asc')
   .select(...GENERAL_SALES_SUMMARY_FIELDS).limit(GENERAL_SALES_SUMMARY_MAX_ROWS+1).get();
  const access=await requireStaffFeature(uid,'sales.general');
  if(!access.features['sales.general_totals'])throw new HttpsError('permission-denied','Sales totals are not available for this account.');
  const complete=snapshot.size<=GENERAL_SALES_SUMMARY_MAX_ROWS;
  return {from:input.from,to:input.to,complete,examined:Math.min(snapshot.size,GENERAL_SALES_SUMMARY_MAX_ROWS),
   summaryByChannel:complete?summarizeGeneralSales(snapshot.docs.map(d=>d.data()),{from:input.from,to:input.to}):null,
   verifiedAt:new Date().toISOString()};
 }
 if('action' in input&&input.action==='list'){
  const scope=generalListScope(input);
  const q:Query=scope.scopeFrom?collection.where('saleDate','>=',scope.scopeFrom).where('saleDate','<=',scope.scopeTo).orderBy('saleDate','desc'):collection.orderBy('createdAt','desc');
  const snapshot=await q.select(...GENERAL_SALES_LIST_FIELDS)
   .offset(input.page*GENERAL_SALES_PAGE_SIZE).limit(GENERAL_SALES_PAGE_SIZE+1).get();
  const access=await requireStaffFeature(uid,'sales.general');
  const examined=Math.min(snapshot.size,GENERAL_SALES_PAGE_SIZE);
  const rows=snapshot.docs.slice(0,GENERAL_SALES_PAGE_SIZE).map(d=>sanitizeGeneralDetailedSale(d.data())).filter(row=>matchesGeneralRegisterFilters(row,input));
  const hasMore=snapshot.size>GENERAL_SALES_PAGE_SIZE,next=input.page+1;
  return {from:input.from,to:input.to,...scope,page:input.page,rows,examined,
   ...(access.features['sales.general_totals']?{totals:generalSalesCompletedTotals(rows)}:{}),
   nextPage:hasMore&&next<GENERAL_SALES_MAX_PAGES?next:null,
   capped:hasMore&&next>=GENERAL_SALES_MAX_PAGES,verifiedAt:new Date().toISOString()};
 }
 // Legacy selected-day page transport remains available during UI migration.
 const snapshot=await collection.where('saleDate','==',input.date).orderBy(FieldPath.documentId())
  .select(...GENERAL_SALES_FIELDS).offset(input.page*GENERAL_SALES_PAGE_SIZE).limit(GENERAL_SALES_PAGE_SIZE+1).get();
 const access=await requireStaffFeature(uid,'sales.general');
 const rows=snapshot.docs.slice(0,GENERAL_SALES_PAGE_SIZE).map(d=>sanitizeGeneralSale(d.data(),input.date));
 const hasMore=snapshot.size>GENERAL_SALES_PAGE_SIZE,next=input.page+1;
 return {date:input.date,page:input.page,rows,
  ...(access.features['sales.general_totals']?{totals:generalSalesCompletedTotals(rows)}:{}),
  nextPage:hasMore&&next<GENERAL_SALES_MAX_PAGES?next:null,capped:hasMore&&next>=GENERAL_SALES_MAX_PAGES,verifiedAt:new Date().toISOString()};
});
