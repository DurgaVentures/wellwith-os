/** Read-only server evidence review for Call Now. Browser never receives
 * claims, addresses, tokens, provider identifiers, or payment data. */
import {createHash} from 'node:crypto';
import {Timestamp,type Firestore,type Transaction,type DocumentData} from 'firebase-admin/firestore';
import {exactAssignmentChat} from '../whatsapp/crmAssignmentIdentity.js';
import {CUSTOMER_CHECKOUT_EXECUTION_SCOPE,customerActivationPath,customerCheckoutScopeKey,customerActivationMatchesHead,exactCustomerCheckoutActivation} from '../whatsapp/visualCheckoutCustomerExecution.js';
import {readVisualRuntimeManifest,VISUAL_CHECKOUT_RUNTIME_CAPABILITY} from '../whatsapp/automationWorkflowPublication.js';
import {interactivePorts} from '../whatsapp/automationInteractiveModel.js';
import {validVisualCheckoutConfirmation} from '../whatsapp/visualCheckoutSignedProof.js';
import {checkoutDigest} from '../whatsapp/visualCheckoutQuote.js';
import {classifyCheckoutJourney,type VerifiedCheckoutJourneyEvidence,type VerifiedCheckoutTerminal,type CheckoutPriorityView} from './crmCheckoutPriorityModel.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const id=(x:unknown):x is string=>typeof x==='string'&&x.length>0&&x.length<=150&&!x.includes('/')&&x!=='.'&&x!=='..'&&!/^__.*__$/.test(x);
const pos=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0;
const wamid=(x:unknown):x is string=>typeof x==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(x);
const sameScope=(a:any,b:any)=>a?.accountId===b?.accountId&&a?.phoneNumberId===b?.phoneNumberId;
const time=(x:unknown)=>x instanceof Timestamp?x.toMillis():null;
const stops=['automationVisualWorkflowStops','whatsappLinearWorkflowStops','whatsappAdStops','whatsappInvoiceStops','whatsappOrderServiceStops','whatsappPrivateGraphPilotStops'];
type Review={view:CheckoutPriorityView|null;held:boolean;linked:boolean;reason?:string};
const fallback={priority:5,reason:'Fresh enquiry',eventAtMs:null} as const;
const held=(linked:boolean,reason:string):Review=>({view:fallback,held:true,linked,reason});
/** Caller already enforces role scope. Recheck canonical lead↔conversation
 * identity, STOP and exact active current journey inside same read snapshot. */
export async function inspectCheckoutPriority(db:Firestore,tx:Transaction,leadId:string,l:DocumentData,now:number):Promise<Review>{
 if(l.source!=='WhatsApp'||l.stage==='lost'||l.doNotCall===true||l.callOptOut===true||l.optedOut===true)return {view:null,held:false,linked:false};
 const cid=l.whatsappConversationId,mobile=l.mobile;
 if(!hex(cid)||typeof mobile!=='string'||!/^[6-9]\d{9}$/.test(mobile))return held(false,'missing_link');
 const [chat,link,session,...stopRows]=await Promise.all([tx.get(db.doc('whatsappConversations/'+cid)),tx.get(db.doc('whatsappWorkflowLeadLinks/'+hash(mobile))),tx.get(db.doc('automationVisualWorkflowSessions/'+cid)),...stops.map(x=>tx.get(db.doc(x+'/'+cid)))]);
 const c=chat.data(),s=session.data();
 if(!exactAssignmentChat(cid,c,mobile)||link.get('leadId')!==leadId||c?.crmAssignmentLeadId!==undefined&&c.crmAssignmentLeadId!==leadId||String(c?.assignedToUid??'')!==String(l.assignedToUid??''))return held(false,'assignment_identity');
 if(stopRows.some(x=>x.exists)||c?.doNotCall===true||c?.callOptOut===true)return {view:null,held:false,linked:true};
 if(!s)return {view:fallback,held:false,linked:true};
 if(s.executionScope!==CUSTOMER_CHECKOUT_EXECUTION_SCOPE||s.mode!=='visual_graph_v1'||s.schema!==2||!hex(s.runId)||!hex(s.customerActivationProofDigest)||!id(s.workflowId)||!pos(s.version)||!pos(s.epoch)||!pos(s.startedAtMs)||!pos(s.expiresAtMs)||s.conversationId!==cid||s.waIdHash!==hash(String(c!.waId))||s.scope?.phoneNumberId!==c!.phoneNumberId||s.scope?.accountId!=='1024692244044681'||s.ownerChallengeId!==undefined||s.ownerProofDigest!==undefined)return held(true,'session_identity');
 const scope=s.scope,sk=customerCheckoutScopeKey(scope);
 const [head,activation,run,pub]=await Promise.all([tx.get(db.doc('automationWorkflowRuntime/'+sk)),tx.get(db.doc(customerActivationPath(scope,s.epoch))),tx.get(db.doc(customerActivationPath(scope,s.epoch)+'/runs/'+s.runId)),tx.get(db.doc('automationWorkflows/'+s.workflowId+'/versions/published-'+s.version))]);
 const a=exactCustomerCheckoutActivation(activation.data(),scope),r=run.data(),v=pub.data(),matching=(x:any)=>!!x&&sameScope(x.scope,scope)&&x.conversationId===cid&&x.waIdHash===s.waIdHash&&x.workflowId===s.workflowId&&x.version===s.version&&x.epoch===s.epoch&&x.runId===s.runId&&x.runtimeDigest===s.runtimeDigest&&x.executionScope===CUSTOMER_CHECKOUT_EXECUTION_SCOPE&&x.customerActivationProofDigest===s.customerActivationProofDigest&&x.ownerChallengeId===undefined&&x.ownerProofDigest===undefined;
 if(!a||a.activationProofDigest!==s.customerActivationProofDigest||a.workflowId!==s.workflowId||a.version!==s.version||a.runtimeDigest!==s.runtimeDigest||a.graphDigest!==s.digest||s.startedAtMs<=a.enabledAtMs||!r||r.runId!==s.runId||r.workflowId!==s.workflowId||r.version!==s.version||r.epoch!==s.epoch||r.scopeKey!==sk||r.conversationId!==cid||r.waIdHash!==s.waIdHash||r.executionScope!==CUSTOMER_CHECKOUT_EXECUTION_SCOPE||r.customerActivationProofDigest!==a.activationProofDigest||!v||v.kind!=='published_review'||v.publicationVersion!==s.version||v.digest!==a.graphDigest||v.runtimeDigest!==a.runtimeDigest||v.capability!==VISUAL_CHECKOUT_RUNTIME_CAPABILITY)return held(true,'activation_identity');
 const manifest=readVisualRuntimeManifest(v.graph,v.capability,v.videoAssets,scope,v.formAssets,v.productPrice);
 if(!manifest||manifest.runtimeDigest!==a.runtimeDigest||hash(JSON.stringify(manifest.graph))!==a.graphDigest)return held(true,'manifest_identity');
 const current=customerActivationMatchesHead(a,head.data()),claims=await tx.get(db.collection('automationVisualWorkflowClaims').where('runId','==',s.runId).limit(65));
 if(claims.size>64)return held(true,'claim_limit');
 const evidence:VerifiedCheckoutJourneyEvidence[]=[],terminals:VerifiedCheckoutTerminal[]=[];let pending=false,review=false;
 for(const snap of claims.docs){const q=snap.data(),entry=q.entry;
  if(!matching(q)||q.schema!==2||q.mode!=='visual_graph_v1'||q.source!=='signed_whatsapp_webhook'||q.messageId!==snap.id||!hex(q.messageId)||!pos(q.eventAtMs)||q.eventAtMs<s.startedAtMs||q.eventAtMs>s.expiresAtMs||q.eventAtMs>now||entry?.mode!=='reply'||!id(entry.nodeId))continue;
  const proof=q.sourceEvidence;if(!proof||!wamid(proof.contextWamid))continue;
  const [message,bound]=await Promise.all([tx.get(db.doc('whatsappConversations/'+cid+'/messages/'+q.messageId)),tx.get(db.doc('whatsappLinearWorkflowAccepted/'+hash(scope.phoneNumberId+':'+proof.contextWamid)))]);
  const m=message.data(),b=bound.data();
  if(!m||m.direction!=='inbound'||m.waId!==c!.waId||m.phoneNumberId!==scope.phoneNumberId||!wamid(m.wamid)||hash(scope.phoneNumberId+':'+m.wamid)!==q.messageId||m.visualCustomerCheckoutEvidenceId!==q.messageId||m.visualWorkflowClaimId!==q.messageId||m.automationSuppressed===true||time(m.messageAt)!==q.eventAtMs||!matching(b)||b!.schema!==2||b!.mode!=='visual_graph_v1'||b!.nodeId!==entry.nodeId||b!.outboundWamid!==proof.contextWamid||!pos(b!.acceptedAtMs)||b!.acceptedAtMs>q.eventAtMs)continue;
  const node=manifest.graph.nodes.find(n=>n.id===entry.nodeId);if(!node)continue;
  const add=(kind:VerifiedCheckoutJourneyEvidence['kind'])=>evidence.push({kind,runId:s.runId,eventAtMs:q.eventAtMs,eventId:q.messageId});
  if(proof.kind==='address_form'&&node.data.kind==='whatsapp.address_form'&&entry.sourceHandle==='submitted'&&hex(proof.responseDigest)&&hex(proof.addressDigest)&&hex(proof.tokenHash)&&b!.tokenHash===proof.tokenHash&&m.content?.flowResponseDigest===proof.responseDigest){add('address');continue;}
  if(proof.kind!=='button'||!hex(proof.nonceHash)||!Array.isArray(b!.choices)||!b!.choices.some((x:any)=>x.nonceHash===proof.nonceHash&&'button:'+x.choiceId===entry.sourceHandle))continue;
  if(entry.sourceHandle==='button:confirm_order'&&b!.quoteReview&&hex(q.jobId)){
   const job=(await tx.get(db.doc('whatsappLinearWorkflowOutbox/'+q.jobId))).data(),confirmation=job?.checkoutConfirmation;
   if(!job||job.jobId!==q.jobId||job.state==='cancelled'||!matching({...job,waIdHash:hash(String(job.waId))})||job.messageId!==q.messageId||job.eventAtMs!==q.eventAtMs||job.entry?.sourceHandle!==entry.sourceHandle||!validVisualCheckoutConfirmation(confirmation)||confirmation.messageId!==q.messageId||confirmation.runId!==s.runId||confirmation.conversationId!==cid||confirmation.customerActivationProofDigest!==a.activationProofDigest||confirmation.outboundWamid!==proof.contextWamid||confirmation.quoteDigest!==b!.quoteReview.quoteDigest)continue;
   add('confirm');
   if(typeof job.checkoutReference==='string'&&/^wwv_[a-f0-9]{30}$/.test(job.checkoutReference)){
    const p=(await tx.get(db.doc('automationVisualCheckoutIntents/'+job.checkoutReference))).data();
    if(!p||p.reference!==job.checkoutReference||checkoutDigest(p.confirmation)!==checkoutDigest(confirmation)||p.customerActivation?.activationProofDigest!==a.activationProofDigest)review=true;
    else if(p.state==='captured'&&hex(p.captureReceiptId)){
     const orderId='wav_'+p.reference.slice(4),[order,receipt]=await Promise.all([tx.get(db.doc('customerStoreOrders/'+orderId)),tx.get(db.doc('whatsappPaymentLinkCaptureReceipts/'+p.captureReceiptId))]),o=order.data(),rc=receipt.data();
     if(o?.source==='whatsapp_visual_prepaid_checkout'&&o.visualCheckout?.leadId===leadId&&o.visualCheckout?.runId===s.runId&&o.visualCheckout?.reference===p.reference&&o.visualCheckout?.captureReceiptId===p.captureReceiptId&&o.visualCheckout?.confirmationMessageId===q.messageId&&o.payment?.status==='captured'&&o.payment.paymentId===p.paymentId&&rc?.source==='verified_visual_razorpay_checkout'&&rc.outcome==='capture_applied'&&rc.reference===p.reference&&rc.orderId===orderId&&rc.paymentId===p.paymentId&&pos(rc.capturedAtMs))terminals.push({kind:'paid_order',runId:s.runId,eventAtMs:rc.capturedAtMs});else review=true;
    }else if(p.state==='capture_review'||['create_unknown','send_unknown'].includes(p.state))review=true;
    else if(pos(p.expiresAtMs)&&p.expiresAtMs<=now)terminals.push({kind:'expired',runId:s.runId,eventAtMs:p.expiresAtMs});
    else if(['prepared','create_reserved','link_created','send_reserved','sent'].includes(p.state))pending=true;
   }else if(job.checkoutOutcome==='unpaid_cod_order'&&id(job.checkoutOrderId)){
    const o=(await tx.get(db.doc('customerStoreOrders/'+job.checkoutOrderId))).data(),d=o?.visualCheckout?.confirmationDigest;
    if(hex(d)){const rc=(await tx.get(db.doc('automationVisualCodConfirmationReceipts/'+d))).data();if(o?.source==='whatsapp_visual_full_cod_checkout'&&o.visualCheckout?.leadId===leadId&&o.visualCheckout?.runId===s.runId&&o.visualCheckout?.confirmationMessageId===q.messageId&&o.visualCheckout?.customerActivationProofDigest===a.activationProofDigest&&rc?.source==='signed_visual_cod_confirmation'&&rc.orderId===job.checkoutOrderId&&rc.confirmationMessageId===q.messageId&&rc.confirmationDigest===d)terminals.push({kind:'confirmed_cod',runId:s.runId,eventAtMs:time(rc.createdAt)??q.eventAtMs});else review=true;}else review=true;
   }
   continue;
  }
  if(node.data.kind!=='whatsapp.interactive')continue;
  const port=interactivePorts(node.data.config).find(x=>x.id===entry.sourceHandle),title=port?.label.trim().toLowerCase();
  if(title==='order now')add('order_now');else if(title==='benefits'||title==='how to use')add('information');
 }
 const terminal=terminals.sort((x,y)=>Number(['paid_order','confirmed_cod'].includes(y.kind))-Number(['paid_order','confirmed_cod'].includes(x.kind))||y.eventAtMs-x.eventAtMs)[0]??null;
 if(review&&!terminal)return held(true,'payment_review');
 return {view:classifyCheckoutJourney({currentRunId:s.runId,expiresAtMs:current?s.expiresAtMs:null,evidence,terminal,paymentPending:pending,blocked:false,now}),held:review,linked:true};
}
