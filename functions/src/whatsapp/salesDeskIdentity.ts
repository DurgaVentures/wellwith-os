import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,type Firestore,type Transaction,type DocumentSnapshot,type DocumentData} from 'firebase-admin/firestore';

import {createWhatsAppCrmLead} from './crmLeadWorkflow.js';
import {indiaAttendanceClock} from '../hr/attendanceSites.js';
import type {PresentRoutingDecision} from './attendanceRouting.js';

const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const actorRoles=new Set(['owner','super_admin','manager','telecaller','cashier']);
const ownerRole=(r:string)=>r==='owner'||r==='super_admin';
// Read-only intersection of isWhatsAppStaff() and canReadLead() || isCashier().
// Never use this role list for Sales Desk profiles, quotations or writes.
const leadContextReadRoles=new Set(['owner','super_admin','manager','marketing','cashier','telecaller']);
const docId=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
const digest=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(s);
function fail(m:string):never{throw Error(m);}
function mobile(v:unknown):string {
 if(typeof v!=='string')return '';
 return /^(?:0|\+?91[ -]?)?([6-9]\d{9})$/.exec(v.trim())?.[1]??'';
}
const variants=(n:string)=>[n,'91'+n,'+91'+n,'0'+n,'+91 '+n,'+91-'+n,'91 '+n,'91-'+n];
const generic=(v:unknown)=>typeof v!=='string'||!v.trim()||/^(cash|walk[ -]?in( customer)?)$/i.test(v.trim());
type Details={name:string;address:string;pincode:string;city:string;state:string;alternateMobile:string};
const keys=['address','alternateMobile','city','name','pincode','state'] as const;
function fields(v:unknown):Details{
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).sort().join(',')!==keys.join(','))fail('Invalid customer details.');
 const d=v as Record<string,unknown>;
 const out:Record<string,string>={};
 const max={name:100,address:400,pincode:6,city:70,state:70,alternateMobile:10};
 for(const k of keys){const raw=d[k];if(typeof raw!=='string'||raw.trim().length>max[k]||/[\u0000-\u001f\u007f]/.test(raw))fail('Invalid customer details.');out[k]=raw.trim();}
 if(generic(out.name)||out.name.length<2)fail('Enter a verified customer name.');
 if(out.pincode&&!/^[1-9]\d{5}$/.test(out.pincode))fail('Invalid PIN code.');
 if(out.alternateMobile&&!/^[6-9]\d{9}$/.test(out.alternateMobile))fail('Invalid alternate mobile.');
 return out as Details;
}
function view(d:DocumentData):Details {
 return Object.fromEntries(keys.map(k=>[k,typeof d[k]==='string'?d[k].trim():''])) as Details;
}
function version(d:DocumentSnapshot):string{
 const t=d.updateTime;if(!t)fail('Lead version unavailable.');
 return hash(d.id+':'+t.seconds+':'+t.nanoseconds);
}
async function lookup(db:Firestore,tx:Transaction,n:string) {
 const queries=['leads','customers'].flatMap(collection=>['mobile','mobileNormalized','alternateMobile'].map(field=>({collection,q:db.collection(collection).where(field,'in',variants(n)).limit(2)})));
 const results=await Promise.all(queries.map(x=>tx.get(x.q)));
 const leadMatches=new Map<string,DocumentSnapshot>(),customerMatches=new Map<string,DocumentSnapshot>();
 results.forEach((result,i)=>result.docs.forEach(d=>(queries[i].collection==='leads'?leadMatches:customerMatches).set(d.id,d)));
 return {leads:leadMatches,customers:customerMatches};
}
async function readConversation(db:Firestore,tx:Transaction,uid:string,conversationId:string,readContext=false){
 if(!docId(uid)||!digest(conversationId))fail('Invalid Sales Desk request.');
 const [p,c]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.doc('whatsappConversations/'+conversationId))]);
 const profile=p.data(),conv=c.data();
 if(profile?.status!=='active'||!(readContext?leadContextReadRoles:actorRoles).has(profile.role))fail('Sales Desk access denied.');
 if(!conv||typeof conv.waId!=='string'||typeof conv.phoneNumberId!=='string'||hash(conv.phoneNumberId+':'+conv.waId)!==conversationId)fail('Conversation unavailable.');
 if(!ownerRole(profile.role)&&conv.assignedToUid!==uid)fail('Lead not in your assigned queue.');
 const number=mobile(conv.waId);
 if(!number||!(conv.waId===number||conv.waId==='91'+number))fail('Verify WhatsApp identity.');
 return {number,profile,conv};
}
async function resolveIdentity(db:Firestore,tx:Transaction,uid:string,conversationId:string,readContext=false){
 const {number,profile,conv}=await readConversation(db,tx,uid,conversationId,readContext);
 const matches=await lookup(db,tx,number);
 if(matches.customers.size>1)fail('Multiple customer records match this WhatsApp number. Review CRM before continuing.');
 if(matches.leads.size>1)fail('Multiple CRM leads match this WhatsApp number. Review CRM before continuing.');
 if(matches.leads.size===0)fail('No CRM lead is linked to this WhatsApp number.');
 const lead=[...matches.leads.values()][0],l=lead.data()!;
 if(l.source!=='WhatsApp'||!ownerRole(profile.role)&&l.assignedToUid!==uid)fail('Lead not in your assigned queue.');
 if(mobile(l.mobile)!==number)fail('Primary mobile identity needs review.');
 const customer=[...matches.customers.values()][0],customerData=customer?.data();
 if(l.customerId&&l.customerId!==customer?.id)fail('Customer link needs review.');
 if(customerData&&(customerData.status!=='active'||mobile(customerData.mobile)!==number||customerData.mobileNormalized!==number||generic(customerData.name)))fail('Customer identity needs review.');
 // A historical linkage to another lead blocks both editing and creating orders.
 if(customer){const byCustomer=await tx.get(db.collection('leads').where('customerId','==',customer.id).limit(2));
  if(byCustomer.docs.some(d=>d.id!==lead.id))fail('Customer lead link needs review.');}
 const workflowLink=await tx.get(db.doc('whatsappWorkflowLeadLinks/'+hash(number)));
 if(workflowLink.exists&&workflowLink.data()?.leadId!==lead.id||!ownerRole(profile.role)&&(!workflowLink.exists||l.whatsappConversationId!==conversationId||conv.crmAssignmentLeadId!==undefined&&conv.crmAssignmentLeadId!==lead.id))fail('WhatsApp lead link needs review.');
 return {lead,customer,number,role:profile.role,conv,workflowLink};
}
export async function resolveSalesDeskIdentity(db:Firestore,tx:Transaction,uid:string,conversationId:string){
 const {lead,customer,number,role}=await resolveIdentity(db,tx,uid,conversationId);
 return {lead,customer,number,role};
}

const contextStages=new Set(['new','contacted','follow_up','converted','lost']);
const contextOutcomes=new Set(['answered','no_answer','busy','switched_off','interested','not_interested','callback']);
/** Review-only, not registered with any callable. The caller must authenticate uid and supply the configured phone ID from server configuration, never request data.
 * No writes or expanded Sales Desk permissions. Do not disclose identity or denial reasons to the inbox. */
export async function readWhatsAppCrmLeadContext(db:Firestore,uid:string,conversationId:string,expectedPhoneId:string){
 if(!expectedPhoneId||typeof expectedPhoneId!=='string'||!digest(conversationId)||!docId(uid))return null;
 return db.runTransaction(async tx=>{
  try{
   const c=await resolveIdentity(db,tx,uid,conversationId,true);
   if(c.conv.phoneNumberId!==expectedPhoneId)return null;
   const l=c.lead.data()!;
   // Primary mobile + unique customer/lead identity alone is insufficient for a chat link.
   if(l.whatsappConversationId&&l.whatsappConversationId!==conversationId)return null;
   if(l.mobileNormalized!==undefined&&l.mobileNormalized!==''&&l.mobileNormalized!==c.number)return null;
   if(l.whatsappConversationId!==conversationId&&!c.workflowLink.exists)return null;
   const conversationLinks=await tx.get(db.collection('leads').where('whatsappConversationId','==',conversationId).limit(2));
   if(conversationLinks.docs.some(d=>d.id!==c.lead.id)||!docId(c.lead.id)||!contextStages.has(l.stage))return null;
   return {leadId:c.lead.id,stage:l.stage as string,lastCallOutcome:contextOutcomes.has(l.lastCallOutcome)?l.lastCallOutcome as string:null};
  }catch{ return null; }
 });
}

// A missing lead is a separate, actionable state, not an identity conflict.
async function missingLead(db:Firestore,tx:Transaction,uid:string,conversationId:string){
 const {number,profile,conv}=await readConversation(db,tx,uid,conversationId);
 // An outbound-only chat or an exhibition WhatsApp consent is not an enquiry.
 // The stored inbound message and provider identity must match this conversation.
 const inbound=await tx.get(db.collection('whatsappConversations/'+conversationId+'/messages').where('direction','==','inbound').limit(10));
 if(!inbound.docs.some(doc=>{const m=doc.data();return m.direction==='inbound'&&m.waId===conv.waId&&m.phoneNumberId===conv.phoneNumberId&&typeof m.wamid==='string'&&m.wamid.length>0&&doc.id===hash(conv.phoneNumberId+':'+m.wamid);}))fail('A verified incoming WhatsApp message is required before creating a lead.');
 const matches=await lookup(db,tx,number);
 if(matches.customers.size>1)fail('Multiple customer records match this WhatsApp number. Review CRM before continuing.');
 if(matches.leads.size>1)fail('Multiple CRM leads match this WhatsApp number. Review CRM before continuing.');
 if(matches.leads.size===1)fail('CRM lead now exists. Refresh before saving.');
 const customer=[...matches.customers.values()][0],c=customer?.data();
 if(c&&(c.status!=='active'||mobile(c.mobile)!==number||c.mobileNormalized!==number||generic(c.name)))fail('Customer identity needs review.');
 if(customer&&!(await tx.get(db.collection('leads').where('customerId','==',customer.id).limit(1))).empty)fail('Customer lead link needs review.');
 if((await tx.get(db.doc('whatsappWorkflowLeadLinks/'+hash(number)))).exists)fail('WhatsApp lead link needs review.');
 return {number,role:profile.role,customer,conv,profile};
}
export async function readSalesDeskIdentity(db:Firestore,uid:string,conversationId:string){
 return db.runTransaction(async tx=>{
  try{
   const c=await resolveSalesDeskIdentity(db,tx,uid,conversationId);
   return {leadId:c.lead.id,primaryMobile:c.number,version:version(c.lead),details:view(c.lead.data()!),orderReady:!!c.customer};
  }catch(e){
   if(!(e instanceof Error)||e.message!=='No CRM lead is linked to this WhatsApp number.')throw e;
   const m=await missingLead(db,tx,uid,conversationId);
   // No customer details disclosed to a telecaller before an assigned lead exists.
   return {leadId:'',primaryMobile:m.number,version:'',details:view({}),orderReady:false,missingLead:true};
  }
 });
}
/** Explicit staff action, same canonical CRM sequence/link as inbound workflow.
 * No customer master or order creation. A lost response can replay the receipt.
 */
export async function createSalesDeskLead(db:Firestore,uid:string,input:unknown){
 if(!docId(uid)||!input||typeof input!=='object'||Array.isArray(input))fail('Invalid Sales Desk request.');
 const d=input as Record<string,unknown>;
 if(Object.keys(d).sort().join(',')!=='conversationId,details,requestId'||!digest(d.conversationId)||!uuid(d.requestId))fail('Invalid Sales Desk request.');
 const details=fields(d.details),conversationId=d.conversationId,requestId=d.requestId.toLowerCase();
 const fingerprint=hash(JSON.stringify({action:'createProfile',conversationId,details}));
 return db.runTransaction(async tx=>{
  await readConversation(db,tx,uid,conversationId);
  const r=db.doc('whatsappSalesDeskProfileReceipts/'+hash(uid+':'+requestId));
  const receipt=await tx.get(r);
  if(receipt.exists){if(receipt.data()?.fingerprint!==fingerprint)fail('Request already used with different details.');
   const c=await resolveSalesDeskIdentity(db,tx,uid,conversationId);
   if(receipt.data()?.leadId!==c.lead.id)fail('CRM changed. Refresh before saving.');
   return {saved:true,replayed:true};}
  const m=await missingLead(db,tx,uid,conversationId);
  if(details.alternateMobile===m.number)fail('Alternate mobile must be different.');
  if(details.alternateMobile){const a=await lookup(db,tx,details.alternateMobile);if(a.leads.size||a.customers.size)fail('Alternate mobile is already linked to another record.');}
  const {name,...leadDetails}=details;
  const assignedUid=String(m.conv.assignedToUid??''),grant=(await tx.get(db.doc('whatsappInvoicePermissionAssignments/'+conversationId))).data();let inherited:PresentRoutingDecision|undefined;
  if(assignedUid){if(!docId(assignedUid))fail('WhatsApp lead link needs review.');const person=(await tx.get(db.doc('users/'+assignedUid))).data();if(person?.status!=='active'||!leadContextReadRoles.has(person.role)||grant&&grant.assigneeUid!==assignedUid)fail('WhatsApp lead link needs review.');inherited={day:indiaAttendanceClock().date,uid:assignedUid,name:String(m.conv.assignedToName||person.displayName||person.name||'Staff').slice(0,200),reason:'assigned'};}
  else if(grant)fail('WhatsApp lead link needs review.');
  let defaultUid='',defaultName='';if(!inherited){const route=(await tx.get(db.doc('businessSettings/crmAssignment'))).data();if(route?.enabled===true&&docId(route.defaultAssigneeUid)){const person=(await tx.get(db.doc('users/'+route.defaultAssigneeUid))).data();if(person?.status==='active'&&person.role==='telecaller'){defaultUid=route.defaultAssigneeUid;defaultName=String(person.displayName||person.name||'Telecaller').slice(0,200);}}}
  const created=await createWhatsAppCrmLead(db,tx,{actorUid:uid,conversationId,mobile:m.number,name,customerId:m.customer?.id??'',details:leadDetails,...(inherited?{attendanceRouting:inherited}:{})});
  if(inherited?created.assignedToUid!==assignedUid:created.assignedToUid!==defaultUid)fail('CRM changed. Refresh before saving.');
  if(created.assignedToUid){const leadRef=db.doc('leads/'+created.leadId),chatRef=db.doc('whatsappConversations/'+conversationId),stamp=FieldValue.serverTimestamp(),historyId=r.id,who=String(m.profile.displayName||m.profile.name||'Staff').slice(0,200),assigneeName=inherited?.name??defaultName;
   // Existing manual ownership and invoice assignment timestamp are preserved.
   // Default assignment only occurs via the existing canonical creation helper.
   const assignedAt=inherited&&m.conv.assignedAt instanceof Timestamp?m.conv.assignedAt:inherited?null:stamp;
   tx.update(leadRef,{lastAssignmentHistoryId:historyId,...(assignedAt?{assignedAt}:{})});
   tx.update(chatRef,{crmAssignmentLeadId:created.leadId,crmAssignmentHistoryId:historyId,...(!inherited?{assignedToUid:created.assignedToUid,assignedAt:stamp,assignedToName:assigneeName}:!m.conv.assignedToName?{assignedToName:assigneeName}:{})});
   tx.create(leadRef.collection('assignmentHistory').doc(historyId),{previousAssignedToUid:'',previousAssignedTo:'',newAssignedToUid:created.assignedToUid,newAssignedTo:assigneeName,reason:inherited?'Preserved existing WhatsApp ownership on CRM profile creation':'Existing default assignment on CRM profile creation',changedBy:uid,changedByName:who,changedAt:stamp});}
  tx.create(r,{fingerprint,leadId:created.leadId,createdBy:uid,createdAt:FieldValue.serverTimestamp()});
  return {saved:true,replayed:false};
 });
}
/** Same assigned lead only, verified primary immutable, optimistic version and retry receipt.
 * Never change customer master/store credentials, lead stage, assignment or payment state.
 * Unregistered until native call and security tests are reviewed.
 */
export async function saveSalesDeskIdentity(db:Firestore,uid:string,input:unknown){
 if(!input||typeof input!=='object'||Array.isArray(input))fail('Invalid Sales Desk request.');
 const d=input as Record<string,unknown>;
 if(Object.keys(d).sort().join(',')!=='conversationId,details,requestId,version'||!digest(d.conversationId)||!digest(d.version)||!uuid(d.requestId))fail('Invalid Sales Desk request.');
 const details=fields(d.details),requestId=d.requestId.toLowerCase(),conversationId=d.conversationId,priorVersion=d.version;
 const fingerprint=hash(JSON.stringify({conversationId,priorVersion,details}));
 return db.runTransaction(async tx=>{
  const c=await resolveSalesDeskIdentity(db,tx,uid,conversationId);
  const r=db.doc('whatsappSalesDeskProfileReceipts/'+hash(uid+':'+requestId));
  const receipt=await tx.get(r);
  if(receipt.exists){if(receipt.data()?.fingerprint!==fingerprint||receipt.data()?.leadId!==c.lead.id)fail('Request already used with different details.');
   return {saved:true,replayed:true};}
  if(version(c.lead)!==priorVersion)fail('CRM changed. Refresh before saving.');
  if(details.alternateMobile===c.number)fail('Alternate mobile must be different.');
  if(details.alternateMobile){const a=await lookup(db,tx,details.alternateMobile);
   if([...a.leads.keys()].some(k=>k!==c.lead.id)||[...a.customers.keys()].some(k=>k!==c.customer?.id))fail('Alternate mobile is already linked to another record.');}
  tx.update(c.lead.ref,{...details,updatedAt:FieldValue.serverTimestamp(),updatedBy:uid});
  tx.create(r,{fingerprint,leadId:c.lead.id,createdBy:uid,createdAt:FieldValue.serverTimestamp()});
  return {saved:true,replayed:false};
 });
}

