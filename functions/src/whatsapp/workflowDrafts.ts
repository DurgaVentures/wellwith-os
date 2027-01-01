import { manageLegacyBusinessRetirement } from './legacyBusinessRetirement.js';
import { createHash } from 'node:crypto';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';

const ROLES = new Set(['super_admin', 'owner']);
const COLLECTION = 'whatsappWorkflowDrafts';
const EVENTS = ['message_received','keyword','button_reply','order_accepted','order_dispatched','payment_verified','follow_up_due'] as const;
const ACTIONS = ['reply_text','send_template','add_tag','assign_team','create_crm_lead'] as const;
type Trigger = { kind: typeof EVENTS[number]; match: string; template: string };
type Step = { kind: typeof ACTIONS[number]; value: string; language: string };
type Draft = { name: string; trigger: Trigger; requireConsent: boolean; steps: Step[] };
const reject = (message: string): never => { throw new HttpsError('invalid-argument', message); };
function obj(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k=>!keys.includes(k))) reject('Invalid workflow fields.');
  return value as Record<string, unknown>;
}
function str(value: unknown, max: number, required = true): string {
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) reject('Enter a valid workflow value.');
  return (value as string).trim();
}
function enumValue<T extends string>(value: unknown, values: readonly T[]): T {
  if (typeof value !== 'string' || !values.includes(value as T)) reject('Select a supported workflow option.');
  return value as T;
}
function templateName(value: unknown): string {
  const v = str(value, 100);
  if (!/^[a-z0-9_]+$/.test(v)) reject('Enter the Meta template name.');
  return v;
}
function normalize(input: unknown): Draft {
  const row = obj(input,['name','trigger','requireConsent','steps']);
  const trig = obj(row.trigger,['kind','match','template']);
  const kind = enumValue(trig.kind,EVENTS);
  const match = str(trig.match, 256, kind === 'keyword' || kind === 'button_reply');
  const template = str(trig.template, 100, kind === 'button_reply');
  if (kind === 'button_reply') templateName(template);
  else if (template) reject('Template context is only used for button replies.');
  if (!['keyword','button_reply'].includes(kind) && match) reject('Unexpected trigger match.');
  if (typeof row.requireConsent !== 'boolean') reject('Choose a consent condition.');
  if (!Array.isArray(row.steps) || row.steps.length < 1 || row.steps.length > 5) reject('Choose one to five actions.');
  const rawSteps = row.steps as unknown[];
  const steps: Step[] = rawSteps.map(raw=>{
    const entry = obj(raw,['kind','value','language']);
    const k = enumValue(entry.kind,ACTIONS);
    const v = str(entry.value,k==='reply_text'?1024:100);
    const language = str(entry.language,16,k==='send_template');
    if (k==='send_template') {
      templateName(v);
      if (!/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language)) reject('Enter a valid template language.');
    } else if (language) reject('Language is only used for templates.');
    if (k==='create_crm_lead' && v!=='default') reject('Choose default CRM routing.');
    if (k==='assign_team' && !['sales','support','dispatch'].includes(v)) reject('Select a supported team.');
    if (k==='add_tag' && !/^[\p{L}\p{N} _-]{1,50}$/u.test(v)) reject('Enter a short tag.');
    return {kind:k,value:v,language};
  });
  if (steps.some(s=>s.kind==='create_crm_lead') && (kind!=='message_received'||steps.length!==1||row.requireConsent!==false)) reject('CRM lead capture uses a single incoming-message trigger and does not grant marketing consent.');
  if (steps.filter(s=>['reply_text','send_template'].includes(s.kind)).length > 1) reject('Use at most one message action per workflow.');
  if (steps.some(s=>s.kind==='send_template') && row.requireConsent!==true) reject('Template action requires recorded WhatsApp consent.');
  return {name:str(row.name,80),trigger:{kind,match,template},requireConsent:row.requireConsent as boolean,steps};
}
function simulate(draft: Draft, input: unknown) {
  const event = obj(input,['kind','value','template','windowOpen','consent','existingLead']);
  const kind = enumValue(event.kind,EVENTS);
  const value = str(event.value,256,false);
  const template = str(event.template,100,false);
  if (typeof event.windowOpen!=='boolean' || typeof event.consent!=='boolean') reject('Set both sample conditions.');
  if (event.existingLead!==undefined && typeof event.existingLead!=='boolean') reject('Set the sample CRM lead condition.');
  const t = draft.trigger;
  const matched = (t.kind === kind || (t.kind === 'message_received' && ['keyword','button_reply'].includes(kind)))
    && (t.kind !== 'keyword' || value.toLocaleLowerCase('en-IN') === t.match.toLocaleLowerCase('en-IN'))
    && (t.kind !== 'button_reply' || (value === t.match && template === t.template));
  const conditionMet = !draft.requireConsent || event.consent === true;
  const actions = draft.steps.map(step=>{
    let reason = '';
    if (!matched) reason='Trigger did not match.';
    else if (!conditionMet) reason='Recorded consent is required.';
    else if (step.kind==='create_crm_lead' && event.existingLead===true) reason='Existing lead found; no duplicate created.';
    else if (step.kind==='reply_text' && event.windowOpen!==true) reason='Free-form replies require an open 24-hour conversation.';
    else if (step.kind==='send_template' && event.consent!==true) reason='Recorded consent is required.';
    return {...step, result:reason?'skipped':'preview',reason};
  });
  return {simulation:true,matched,conditionMet,actions,executed:false};
}
function uuid(value: unknown): string {
  const v = str(value,36);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v)) reject('Invalid draft ID.');
  return v.toLowerCase();
}
function publicDraft(id: string, value: FirebaseFirestore.DocumentData) {
  return {id,revision:value.revision,status:'draft',definition:normalize(value.definition),updatedAt:value.updatedAt?.toDate?.()?.toISOString?.() ?? ''};
}
export const manageWhatsAppWorkflowDrafts = onCall(
  { cors: callableCors, region:'asia-south1', serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com' },
  async request=>{
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated','Sign in to WELLWITH OS first.');
    const db=getFirestore(), profile=db.doc('users/'+uid);
    const authorized = (data:FirebaseFirestore.DocumentData|undefined) => {
      if (data?.status!=='active' || !ROLES.has(String(data.role))) throw new HttpsError('permission-denied','Only active owners or super administrators manage workflow drafts.');
    };
    const actor=(await profile.get()).data();authorized(actor);
    if(['legacyBusinessRetirementStatus','reviewLegacyBusinessRetirement','retireLegacyBusiness'].includes(request.data?.action))return manageLegacyBusinessRetirement(db,uid,String(actor?.role),request.data);
    const input = obj(request.data,['action','id','revision','definition','event']);
    const collection = db.collection(COLLECTION);
    if (input.action==='list') {
      const docs=await collection.orderBy('updatedAt','desc').limit(101).get();
      return {drafts:docs.docs.slice(0,100).map(doc=>publicDraft(doc.id,doc.data())),hasMore:docs.size>100,executionEnabled:false};
    }
    if (input.action==='simulate') return simulate(normalize(input.definition),input.event);
    if (input.action!=='save') reject('Only draft listing, saving and simulation are available.');
    const id=uuid(input.id), definition=normalize(input.definition), revision=input.revision;
    if (!Number.isSafeInteger(revision) || Number(revision)<0) reject('Invalid draft revision.');
    const fingerprint=createHash('sha256').update(JSON.stringify(definition)).digest('hex');
    return db.runTransaction(async tx=>{
      const ref=collection.doc(id), [p,old,runtime]=await Promise.all([tx.get(profile),tx.get(ref),tx.get(db.doc('whatsappWorkflowRuntime/crmLead'))]);
      authorized(p.data());
      if(runtime.get('legacyBusinessRetired')===true&&definition.steps.some(s=>s.kind==='create_crm_lead'))throw new HttpsError('failed-precondition','Legacy CRM capture was retired. Use Workflow Canvas.');
      if (runtime.data()?.enabled===true && runtime.data()?.draftId===id) throw new HttpsError('failed-precondition','Disable the active CRM workflow before editing.');
      const existing=old.data();
      if (old.exists) {
        if (existing?.status!=='draft') throw new HttpsError('failed-precondition','This draft is not editable.');
        // An exact retry after a lost response returns the committed revision.
        if (existing.revision===Number(revision)+1 && existing.fingerprint===fingerprint && existing.updatedBy===uid) return {id,revision:existing.revision,status:'draft',executionEnabled:false};
        if (existing.revision!==revision) throw new HttpsError('aborted','Draft changed. Reload before editing.');
      } else if (revision!==0) throw new HttpsError('not-found','Draft no longer exists.');
      const next=Number(revision)+1;
      const data={definition,fingerprint,revision:next,status:'draft',executionEnabled:false,updatedBy:uid,updatedAt:FieldValue.serverTimestamp()};
      if (old.exists) tx.update(ref,data);
      else tx.create(ref,{...data,createdBy:uid,createdAt:FieldValue.serverTimestamp()});
      return {id,revision:next,status:'draft',executionEnabled:false};
    });
  }
);

