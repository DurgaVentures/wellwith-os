import {FieldValue,Timestamp,type Firestore} from 'firebase-admin/firestore';
import {validateInvoiceTemplate} from './invoiceTemplateTransport.js';
import type {InvoiceProvider} from './invoiceProvider.js';
type Template=Parameters<typeof validateInvoiceTemplate>[0];
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const numeric=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,64}$/.test(v);
const owners=new Set(['owner','super_admin']);
function fail(m:string):never{throw Error(m);}
/** Owner-only exact template approval and optimistic configuration revision.
 * Pausing delivery never pauses STOP intake. A line change is not a routine
 * setting edit; it must be reviewed without carrying over prior permissions. */
export async function configureInvoiceDelivery(db:Firestore,uid:string,input:unknown,provider:InvoiceProvider){
 if(!id(uid)||!input||typeof input!=='object'||Array.isArray(input))fail('Invalid invoice configuration.');
 const d=input as Record<string,unknown>;
 if(!Number.isSafeInteger(d.expectedVersion)||Number(d.expectedVersion)<0||typeof d.enabled!=='boolean'||d.confirmed!==true||
    Object.keys(d).sort().join(',')!==(d.enabled?'confirmed,enabled,expectedVersion,template':'confirmed,enabled,expectedVersion'))fail('Review and confirm the invoice configuration.');
 if(!numeric(provider.accountId)||!numeric(provider.phoneNumberId))fail('WhatsApp line is unavailable.');
 const staff=db.doc('users/'+uid),actor=(await staff.get()).data();
 if(actor?.status!=='active'||!owners.has(actor.role))fail('Only active Owner or Super Admin can configure invoice delivery.');
 let reviewed:Template|undefined;
 if(d.enabled){
  if(!d.template||typeof d.template!=='object'||Array.isArray(d.template)||Object.keys(d.template).sort().join(',')!=='body,language,name,templateId')fail('Choose a reviewed invoice template.');
  const t=d.template as Record<string,unknown>;
  if(!numeric(t.templateId)||typeof t.name!=='string'||typeof t.language!=='string'||typeof t.body!=='string')fail('Choose a reviewed invoice template.');
  reviewed={accountId:provider.accountId,templateId:t.templateId,name:t.name,language:t.language,body:t.body};
  // Read-only Meta catalogue; no external customer contact or template creation.
  validateInvoiceTemplate(reviewed,await provider.catalogue(reviewed));
 }
 const delivery=db.doc('whatsappInvoiceConfig/delivery'),intake=db.doc('whatsappInvoiceConfig/intake');
 return db.runTransaction(async tx=>{
  const [profile,oldDelivery,oldIntake]=await Promise.all([tx.get(staff),tx.get(delivery),tx.get(intake)]);
  if(profile.data()?.status!=='active'||!owners.has(profile.data()?.role))fail('Only active Owner or Super Admin can configure invoice delivery.');
  const prev=oldDelivery.data(),line=oldIntake.data();
  if((prev?.version??0)!==d.expectedVersion)fail('Invoice settings changed. Refresh and review.');
  if((line&&(line.accountId!==provider.accountId||line.phoneNumberId!==provider.phoneNumberId||line.enabled!==true||!(line.enabledAt instanceof Timestamp)))||
    (prev&&(prev.accountId!==provider.accountId||prev.phoneNumberId!==provider.phoneNumberId)))fail('A changed WhatsApp line requires separate review.');
  const version=Number(d.expectedVersion)+1;
  if(!d.enabled){if(!prev||prev.enabled!==true)fail('Invoice delivery is already paused.');
    tx.update(delivery,{enabled:false,version,updatedBy:uid,updatedAt:FieldValue.serverTimestamp()});
    return {enabled:false,version,intakeEnabled:line?.enabled===true};
  }
  if(!reviewed)fail('Choose a reviewed invoice template.');
  if(!line)tx.create(intake,{enabled:true,version:1,accountId:provider.accountId,phoneNumberId:provider.phoneNumberId,
    enabledAt:FieldValue.serverTimestamp(),enabledBy:uid});
  tx.set(delivery,{enabled:true,version,accountId:provider.accountId,phoneNumberId:provider.phoneNumberId,templateId:reviewed.templateId,
    templateName:reviewed.name,templateLanguage:reviewed.language,templateBody:reviewed.body,
    enabledAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp(),updatedBy:uid});
  return {enabled:true,version,intakeEnabled:true};
 });
}
export async function invoiceDeliveryConfiguration(db:Firestore,uid:string){
 if(!id(uid))fail('Sign in first.');
 return db.runTransaction(async tx=>{
  const p=(await tx.get(db.doc('users/'+uid))).data();
  if(p?.status!=='active'||!owners.has(p.role))fail('Only active Owner or Super Admin can configure invoice delivery.');
  const [d,i]=await Promise.all([tx.get(db.doc('whatsappInvoiceConfig/delivery')),tx.get(db.doc('whatsappInvoiceConfig/intake'))]);const v=d.data();
  return {enabled:v?.enabled===true,version:Number(v?.version??0),intakeEnabled:i.data()?.enabled===true,
    template:v?.templateId?{templateId:v.templateId,name:v.templateName,language:v.templateLanguage,body:v.templateBody}:null};
 },{readOnly:true});
}
