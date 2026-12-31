/** Isolated new-customer adoption after exact signed contextual confirmation.
 * No credentials, login, consent, payment, invoice, order or provider action.
 * The existing visual outbox remains sole dispatcher; later canonical quote
 * reservation must independently reconcile these immutable provisional terms. */
import {FieldValue,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {createHash} from 'node:crypto';
import {assertVisualCheckoutDemoDb} from './visualCheckoutIntent.js';
import {inspectVisualCheckoutSignedContext,type VisualCheckoutConfirmation} from './visualCheckoutSignedProof.js';
import type {PrivateOwnerAuthReader} from './privateOwnerPilotProof.js';
import {provisionalNewCheckoutQuote,type NewCheckoutTerms} from './visualCheckoutIdentityAcquisition.js';
import {checkoutDigest} from './visualCheckoutQuote.js';
import {readLinkIdentity,revision,failLink} from './paymentLinkQuote.js';
import {readVisualRuntimeManifest,VISUAL_CHECKOUT_RUNTIME_CAPABILITY} from './automationWorkflowPublication.js';
import {createWhatsAppCrmLead} from './crmLeadWorkflow.js';
const hash=(x:string)=>createHash('sha256').update(x).digest('hex');
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(v);
/** Deterministic context identity prevents a new WAMID using the same accepted
 * quote from creating another canonical customer or CRM lead. */
const adoptionId=(c:VisualCheckoutConfirmation)=>checkoutDigest(['visual-new-adoption-v1',c.scope,c.workflowId,c.version,c.epoch,c.runId,c.conversationId,c.outboundWamid,c.quoteDigest]);
type AdoptionResult={customerId:string;leadId:string;receiptId:string;terms:NewCheckoutTerms;replayed:boolean};
export async function adoptVisualCheckoutCustomerInTransaction(db:Firestore,tx:Transaction,c:VisualCheckoutConfirmation,now:number,mode:'prepaid'|'cod',auth:PrivateOwnerAuthReader):Promise<AdoptionResult>{
 assertVisualCheckoutDemoDb(db);
 const context=await inspectVisualCheckoutSignedContext(db,tx,c,now,mode,auth);
 if(context.identityKind!=='new_unclaimed'||context.reviewedOffer!==undefined)failLink('A standard fresh customer identity review is required.');
 const receiptId=adoptionId(c),receiptRef=db.doc('automationVisualCheckoutIdentityReceipts/'+receiptId),pubRef=db.doc('automationWorkflows/'+c.workflowId+'/versions/published-'+c.version);
 const [prior,pub]=await Promise.all([tx.get(receiptRef),tx.get(pubRef)]);
 const manifest=readVisualRuntimeManifest(pub.get('graph'),pub.get('capability'),pub.get('videoAssets'),c.scope,pub.get('formAssets'),pub.get('productPrice'));
 if(pub.get('capability')!==VISUAL_CHECKOUT_RUNTIME_CAPABILITY||pub.get('digest')!==c.graphDigest||pub.get('runtimeDigest')!==c.runtimeDigest||!manifest||manifest.runtimeDigest!==c.runtimeDigest||!manifest.productPrice||manifest.productPrice.productId!==context.productId)failLink('Exact published product price proof is unavailable.');
 const fingerprint=checkoutDigest(['visual-new-adoption-proof-v1',c,context.identityPlanDigest,context.proposedCustomerId,context.existingLeadId,context.addressDigest,context.productId,context.quantity,mode]);
 if(prior.exists){
  const p=prior.data();
  if(!p||p.fingerprint!==fingerprint||p.customerId!==context.proposedCustomerId||!id(p.leadId)||p.quoteDigest!==c.quoteDigest||p.addressDigest!==context.addressDigest||p.identityPlanDigest!==context.identityPlanDigest||!p.terms||p.terms.paymentMode!==mode||p.terms.productId!==context.productId||p.terms.quantity!==context.quantity)failLink('Customer adoption receipt changed.');
  await readLinkIdentity(db,tx,{accountId:c.scope.accountId,phoneNumberId:c.scope.phoneNumberId,waId:c.waId,conversationId:c.conversationId,customerId:p.customerId,leadId:p.leadId});
  return {customerId:p.customerId,leadId:p.leadId,receiptId,terms:p.terms,replayed:true};
 }
 const provisional=await provisionalNewCheckoutQuote(db,tx,{scope:c.scope,conversationId:c.conversationId,waId:c.waId,address:context.signedAddress,addressDigest:context.addressDigest,config:{productId:context.productId,paymentMode:mode,quantitySource:'address_form'},productPrice:manifest.productPrice});
 if(provisional.identity.kind!=='new_unclaimed'||!provisional.terms||provisional.quoteDigest!==c.quoteDigest||provisional.identity.identityPlanDigest!==context.identityPlanDigest||provisional.identity.proposedCustomerId!==context.proposedCustomerId||provisional.identity.existingLeadId!==context.existingLeadId)failLink('Fresh customer identity or reviewed total changed. Obtain a new review.');
 const identity=provisional.identity,n=c.waId.slice(-10),a=context.signedAddress,customerRef=db.doc('customers/'+identity.proposedCustomerId),linkRef=db.doc('whatsappWorkflowLeadLinks/'+hash(n)),actorUid=context.ownerUid,stamp=FieldValue.serverTimestamp();
 if(identity.proposedCustomerId!=='online_'+n||!id(actorUid))failLink('Canonical customer identity unavailable.');
 const existing=identity.existingLeadId?await tx.get(db.doc('leads/'+identity.existingLeadId)):null;
 if(identity.existingLeadId&&(!existing?.exists||revision(existing)!==identity.leadRevision||existing.get('customerId')&&String(existing.get('customerId')).trim()||existing.get('whatsappConversationId')!==c.conversationId))failLink('Existing lead changed.');
 // All identity and quote reads are complete. Canonical lead helper reuses
 // numbering and link creation; it performs its final reads before writes.
 let leadId:string;
 if(existing?.exists){
  leadId=existing.id;if(!identity.leadLinkExists)tx.create(linkRef,{leadId,createdAt:stamp});
  const fields:Record<string,unknown>={customerId:customerRef.id,updatedAt:stamp,updatedBy:actorUid};
  if(!String(existing.get('name')??'').trim()||existing.get('name')==='WhatsApp enquiry')fields.name=a.name;
  for(const key of ['address','city','state','pincode'] as const)if(!String(existing.get(key)??'').trim())fields[key]=a[key];
  tx.update(existing.ref,fields);
 }else{
  // This branch is only a synthetic rehearsal. A real customer-facing visual
  // graph must execute its existing CRM intake prefix before ordering, and
  // an actual owner-only test never fabricates a lead or a customer.
  const lead=await createWhatsAppCrmLead(db,tx,{actorUid,conversationId:c.conversationId,mobile:n,name:a.name,customerId:customerRef.id,details:{address:a.address,city:a.city,state:a.state,pincode:a.pincode,alternateMobile:''}});leadId=lead.leadId;
 }
 tx.create(customerRef,{name:a.name,mobile:n,mobileNormalized:n,type:'retail',email:'',gstin:'',billingAddress:'',shippingAddress:a.address,city:a.city,state:a.state,stateCode:'',pincode:a.pincode,notes:'',alternateMobile:'',status:'active',acquisitionChannel:'online',crmSegmentChannel:'online',acquisitionSource:'whatsapp_visual_confirmed',lastPurchaseChannel:'',totalOrders:0,createdAt:stamp,createdBy:actorUid,updatedAt:stamp,updatedBy:actorUid});
 tx.create(db.doc('customerMasterAudit/visual_'+receiptId),{customerId:customerRef.id,action:'visualCheckoutConfirmedCustomer',conversationId:c.conversationId,messageId:c.messageId,leadId,createdAt:stamp,createdBy:actorUid});
 tx.create(receiptRef,{schema:1,fingerprint,customerId:customerRef.id,leadId,quoteDigest:c.quoteDigest,addressDigest:context.addressDigest,identityPlanDigest:identity.identityPlanDigest,terms:provisional.terms,confirmationMessageId:c.messageId,addressEventId:c.addressEventId,workflowId:c.workflowId,runId:c.runId,createdAt:stamp});
 return {customerId:customerRef.id,leadId,receiptId,terms:provisional.terms,replayed:false};
}
/** Later complete payment adapter compares every amount and product identity
 * to signed provisional terms, not just rounded total. Any change requires a
 * new contextual review; no returning-price entitlement is inferred. */
export function canonicalQuoteMatchesNewTerms(terms:NewCheckoutTerms,quote:Record<string,any>){
 const line=Array.isArray(quote.lines)&&quote.lines.length===1?quote.lines[0]:null;
 return !!terms&&!!line&&quote.paymentMode===terms.paymentMode&&quote.currency==='INR'&&line.productId===terms.productId&&line.sku===terms.sku&&line.name===terms.name&&line.productRevision===terms.productRevision&&line.quantity===terms.quantity&&line.unitPaise===terms.unitPaise&&line.linePaise===terms.subtotalPaise&&line.gstRate===terms.gstRate&&line.hsn===terms.hsn&&quote.subtotalPaise===terms.subtotalPaise&&quote.shippingPaise===terms.shippingPaise&&quote.totalPaise===terms.totalPaise&&(terms.paymentMode==='cod'?quote.advancePaise===0&&quote.collectiblePaise===terms.collectiblePaise:line.pricingBasis==='product_master_online_price');
}
