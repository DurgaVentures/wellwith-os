// Synthetic server rehearsal only. Never registered with Functions or connected to a worker.
import { createHash } from 'node:crypto';
import type { App } from 'firebase-admin/app';
import { FieldValue, Timestamp, getFirestore, type Transaction, type Firestore, type DocumentData } from 'firebase-admin/firestore';
import { mobile, safeId } from './invoiceDelivery.js';
import { invoicePrintModel } from './invoicePrintModel.js';

const business = 'demo-invoice-line';
const scope = 'whatsapp_invoice_pdf_v1';
const day = 86400000;
const hash = (s:string) => createHash('sha256').update(s).digest('hex');
const stamp = FieldValue.serverTimestamp;
export const optIn = 'I agree to receive my future WELLWITH invoice PDFs on this WhatsApp number for 90 days.';

function isolated(app:App) {
  if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:18495' || app.options.projectId !== 'demo-wa-outbox')
    throw Error('Isolated invoice emulator required');
  return getFirestore(app);
}

// uid must come from trusted authentication, never the submitted command.
async function authorize(db:Firestore, tx:Transaction, uid:string) {
  if (!safeId(uid)) throw Error('Denied');
  const p = (await tx.get(db.collection('users').doc(uid))).data();
  if (p?.status !== 'active' || !['owner','super_admin'].includes(p.role)) throw Error('Denied');
}

async function recipient(db:Firestore, tx:Transaction, id:string) {
  const customers = db.collection('customers');
  const c = (await tx.get(customers.doc(id))).data();
  const n = mobile(c?.mobile);
  if (!n || c?.status !== 'active' || c.mobileNormalized !== n) return;
  const aliases = [n,'0'+n,'91'+n,'+91'+n,'+91 '+n,'+91-'+n,'91 '+n,'91-'+n];
  for (const key of ['mobileNormalized','mobile','alternateMobile']) {
    const matches = await tx.get(customers.where(key,'in',aliases).limit(2));
    if (matches.docs.some(d => d.id !== id) || (!matches.size && key !== 'alternateMobile')) return;
  }
  return '91'+n;
}

async function evidence(db:Firestore, tx:Transaction, waId:string, id:string) {
  if (!/^[a-f0-9]{64}$/.test(id)) return;
  const conversation = db.collection('whatsappConversations').doc(hash(business+':'+waId));
  const snap = await tx.get(conversation.collection('messages').doc(id));
  const m = snap.data();
  if (!m || m.waId !== waId || m.phoneNumberId !== business || !m.wamid || hash(business+':'+m.wamid) !== id ||
      m.direction !== 'inbound' || m.status !== 'received' || m.type !== 'text' ||
      m.content?.type !== 'text' || m.content.text !== optIn || !snap.createTime?.isEqual(snap.updateTime!) ||
      !(m.messageAt instanceof Timestamp) || !(m.createdAt instanceof Timestamp) ||
      m.messageAt > m.createdAt || m.createdAt > snap.readTime) return;
  return {at:m.messageAt as Timestamp, version:snap.updateTime!};
}

type Command = {customerId:string, revision:number} & ({action:'grant', messageId:string}|{action:'revoke'});
export async function recordPermission(app:App, uid:string, command:Command) {
  const db = isolated(app);
  const {customerId,revision,action} = command;
  if (!safeId(customerId) || !Number.isSafeInteger(revision) || revision < 0 ||
      !['grant','revoke'].includes(action)) throw Error('Invalid command');
  const ref = db.collection('whatsappInvoicePermissions').doc(customerId);
  return db.runTransaction(async tx => {
    await authorize(db,tx,uid);
    const prev = (await tx.get(ref)).data();
    if ((prev ? prev.revision : 0) !== revision) throw Error('Stale revision');
    const base = {scope,customerId,revision:revision+1,actor:uid,recordedAt:stamp()};
    let next:DocumentData;
    if (action === 'revoke') {
      if (prev?.state !== 'granted') throw Error('No active grant');
      next = {...base,state:'revoked'};
    } else {
      const waId = await recipient(db,tx,customerId);
      if (!waId) throw Error('Identity review');
      if ((await tx.get(stopRef(db,waId))).exists) throw Error('Opt-out recorded');
      const proof = await evidence(db,tx,waId,command.messageId);
      if (!proof || Date.now()-proof.at.toMillis() > day ||
          (prev && (!(prev.recordedAt instanceof Timestamp) || proof.at <= prev.recordedAt)))
        throw Error('Fresh explicit permission required');
      tx.create(db.collection('whatsappInvoiceEvidence').doc(command.messageId),{customerId,revision:revision+1});
      next = {...base,state:'granted',waId,messageId:command.messageId,verifiedAt:proof.at,
        evidenceVersion:proof.version,expiresAt:Timestamp.fromMillis(proof.at.toMillis()+90*day)};
    }
    tx.create(ref.collection('history').doc(String(revision+1)),next);
    tx.set(ref,next);
    return revision+1;
  });
}

const prefixes:Record<string,string> = {store:'INV-',online:'ONL-',exhibition:'EX-',b2b:'B2B-'};
function numbered(s:DocumentData, seller:DocumentData) {
  if (!Object.hasOwn(prefixes,s.channel) || s.channel !== s.transactionChannel ||
      (s.channel === 'exhibition' && !safeId(s.exhibitionId)) ||
      !Number.isSafeInteger(s.invoiceSequenceNumber) || s.invoiceSequenceNumber < 1 ||
      typeof s.invoiceIssueDate !== 'string') return false;
  const [year,month] = s.invoiceIssueDate.split('-').map(Number);
  const start = month >= 4 ? year : year-1;
  const fy = start+'-'+String(start+1).slice(-2);
  const configured = seller[s.channel+'InvoicePrefix'] ?? prefixes[s.channel];
  const prefix = s.channel === 'b2b' && typeof configured === 'string' && configured.toLowerCase() === 'b2b-'
    ? 'B2B-' : configured;
  return typeof prefix === 'string' && /^[a-zA-Z0-9_-]{1,12}$/.test(prefix) &&
    s.invoiceSequenceId === s.channel+'_'+fy.replace('-','_') &&
    s.invoiceNo === prefix+fy+'/'+String(s.invoiceSequenceNumber).padStart(6,'0');
}

const methods = ['Cash','UPI','Card','Bank transfer'];
function settled(s:DocumentData) {
  if (s.paymentStatus !== 'paid' || s.paidAmount !== s.total || s.balanceDue !== 0 ||
      s.subtotal !== s.total || !(s.total > 0) || s.dueDate !== '') return false;
  if (s.paymentMode !== 'Split') return s.paymentBreakdown == null &&
    (s.source === 'customer_store_order' || methods.includes(s.paymentMode));
  const parts = s.paymentBreakdown;
  return Array.isArray(parts) && parts.length >= 2 &&
    parts.every(p => methods.includes(p?.method) && Number.isFinite(p.amount) && p.amount > 0 &&
      Math.abs(p.amount*100-Math.round(p.amount*100)) < 0.00001) &&
    parts.reduce((sum,p)=>sum+Math.round(p.amount*100),0) === Math.round(s.total*100);
}

async function accepted(db:Firestore,tx:Transaction,id:string,s:DocumentData) {
  if (s.source !== 'customer_store_order')
    return !id.startsWith('online_') && s.sourceOrderId == null && s.sourcePaymentId == null;
  if (s.channel !== 'online' || !safeId(s.sourceOrderId) || id !== 'online_'+s.sourceOrderId ||
      !safeId(s.sourcePaymentId)) return false;
  const order = (await tx.get(db.collection('customerStoreOrders').doc(s.sourceOrderId))).data();
  const p = order?.payment;
  return order?.status === 'accepted' && order.saleId === id && order.invoiceNo === s.invoiceNo &&
    order.customerId === s.customerId && order.total === s.total && order.acceptedAt instanceof Timestamp &&
    order.acceptedAt.isEqual(s.invoiceIssuedAt) && p?.status === 'captured' && p.provider === 'razorpay' &&
    safeId(p.orderId) && p.paymentId === s.sourcePaymentId && p.verifiedAt instanceof Timestamp &&
    p.verifiedAt <= order.acceptedAt && String(p.method ?? 'UPI').toUpperCase() === s.paymentMode;
}

// A first rejection freezes the original slot. Later drift adds a permanent review
// marker without modifying the original, even if the source is subsequently restored.
export async function stageOriginal(app:App,uid:string,id:string) {
  const db = isolated(app);
  if (!safeId(id)) throw Error('Invalid ID');
  const ref = db.collection('whatsappInvoiceOutbox').doc(id);
  const review = ref.collection('holds').doc('original');
  // An emulator may invalidate a contending transaction instead of returning
  // ABORTED. Re-read all guards on a bounded retry. Never retry arbitrary errors.
  for (let attempt=0; ; attempt++) {
    try {
      return await db.runTransaction(stage);
    } catch (error) {
      const e = error as {code?:number, details?:string};
      if (attempt >= 2 || e.code !== 3 || e.details !== 'Transaction is invalid or closed.') throw error;
    }
  }

  async function stage(tx:Transaction) {
    await authorize(db,tx,uid);
    const [hold,snap,settings] = await Promise.all([tx.get(review),
      tx.get(db.collection('sales').doc(id)),tx.get(db.doc('businessSettings/invoice'))]);
    if (hold.exists) return 'review';
    const block = (reason:string) => {
      tx.create(review,{reason,createdAt:stamp(),actor:uid});
      return 'review';
    };
    const s = snap.data(), seller = settings.data();
    if (!s) return 'missing';
    if (s.stockFulfilmentStatus === 'shortage_pending' || s.status !== 'completed' || s.lastEditHistoryId || s.cancelledAt || !snap.createTime!.isEqual(snap.updateTime!) ||
        !(s.invoiceIssuedAt instanceof Timestamp) || !(s.createdAt instanceof Timestamp) ||
        !s.invoiceIssuedAt.isEqual(s.createdAt) || s.invoiceIssuedAt > snap.readTime) return block('sale');
    if (!seller || settings.updateTime! > s.invoiceIssuedAt || !numbered(s,seller)) return block('issue');
    if (!settled(s) || !await accepted(db,tx,id,s)) return block('settlement');
    const same = await tx.get(db.collection('sales').where('invoiceNo','==',s.invoiceNo).limit(2));
    if (same.size !== 1) return block('duplicate-number');
    let digest:string;
    try { digest = hash(JSON.stringify(invoicePrintModel(s,seller))); }
    catch { return block('projection'); }
    const cid = s.customerId;
    if (!safeId(cid)) return block('recipient');
    const waId = await recipient(db,tx,cid);
    if (!waId || waId !== '91'+mobile(s.customerMobile)) return block('recipient');
    if ((await tx.get(stopRef(db,waId))).exists) return block('opt-out');
    const permission = await tx.get(db.collection('whatsappInvoicePermissions').doc(cid));
    const g = permission.data();
    if (!g || g.scope !== scope || g.state !== 'granted' || g.customerId !== cid || g.waId !== waId ||
        !(g.recordedAt instanceof Timestamp) || g.recordedAt > s.invoiceIssuedAt ||
        permission.updateTime! > s.invoiceIssuedAt || !(g.expiresAt instanceof Timestamp) ||
        g.expiresAt <= snap.readTime || g.revokedAt != null) return block('permission');
    const proof = await evidence(db,tx,waId,g.messageId);
    if (!proof || !proof.version.isEqual(g.evidenceVersion) || !proof.at.isEqual(g.verifiedAt) ||
        proof.at > g.recordedAt || g.expiresAt.toMillis() !== proof.at.toMillis()+90*day) return block('evidence');
    const old = (await tx.get(ref)).data();
    if (old) return old.state === 'held' && old.digest === digest && snap.updateTime!.isEqual(old.saleVersion) &&
      permission.updateTime!.isEqual(old.permissionVersion) ? 'duplicate' : block('changed');
    const lock = db.collection('whatsappInvoiceOriginals').doc(hash(s.invoiceNo));
    if ((await tx.get(lock)).exists) return block('reserved');
    tx.create(lock,{saleId:id});
    tx.create(ref,{state:'held',kind:'original',saleId:id,saleVersion:snap.updateTime,digest,
      sellerVersion:settings.updateTime,permissionVersion:permission.updateTime,revision:g.revision,
      actor:uid,createdAt:stamp()});
    return 'held';
  }
}

// Synthetic-only. A stop follows the line and number across customer changes.
// No automatic reactivation. A stop takes precedence over any historic grant.
const stopRef = (db:Firestore,waId:string) =>
  db.collection('whatsappInvoiceStops').doc(hash(business+':'+waId));

export async function reviewOriginal(app:App,uid:string,id:string) {
  const db = isolated(app);
  if (!safeId(id)) throw Error('Invalid ID');
  return db.runTransaction(async tx => {
    await authorize(db,tx,uid);
    const ref = db.collection('whatsappInvoiceOutbox').doc(id);
    const sale = await tx.get(db.collection('sales').doc(id));
    const s = sale.data();
    const blocked = {status:'Review required',permission:'Unverified',preview:null};
    if (!s || !safeId(s.customerId)) return blocked;
    const waId = await recipient(db,tx,s.customerId);
    if (!waId || waId !== '91'+mobile(s.customerMobile)) return blocked;
    if ((await tx.get(stopRef(db,waId))).exists) return {...blocked,permission:'Opted out'};
    const grant = await tx.get(db.collection('whatsappInvoicePermissions').doc(s.customerId));
    const g = grant.data();
    if (g?.state === 'revoked') return {...blocked,permission:'Revoked'};
    if (!g || g.scope !== scope || g.waId !== waId || g.state !== 'granted' ||
        !(g.expiresAt instanceof Timestamp) || g.expiresAt <= sale.readTime) return blocked;
    const job = (await tx.get(ref)).data();
    if (!job || job.state !== 'held' || (await tx.get(ref.collection('holds').doc('original'))).exists ||
        !sale.updateTime!.isEqual(job.saleVersion) || !grant.updateTime!.isEqual(job.permissionVersion) ||
        !await accepted(db,tx,id,s)) return blocked;
    const proof = await evidence(db,tx,waId,g.messageId);
    const seller = await tx.get(db.doc('businessSettings/invoice'));
    if (!proof || !proof.version.isEqual(g.evidenceVersion) || !seller.updateTime?.isEqual(job.sellerVersion))
      return blocked;
    const model = invoicePrintModel(s,seller.data());
    if (hash(JSON.stringify(model)) !== job.digest) return blocked;
    return {status:'Held',permission:'Invoice PDFs only',preview:{
      channel:model.channel,date:model.invoiceDate,total:model.grandTotal,lines:model.rows.length,
      revision:job.revision,expires:g.expiresAt.toDate().toISOString().slice(0,10)
    }};
  },{readOnly:true});
}

// Server-pinned subset of workflowDrafts triggers, plus the exact language,
// template revision and quick-reply position required for button attribution.
type Route = {kind:'keyword', match:string} | {
  kind:'button_reply', template:string, language:string, templateId:string, index:number, match:string
};
const helpKeyword:Route = {kind:'keyword',match:'invoice help'};
const helpButton:Route = {kind:'button_reply',template:'demo_invoice_help',language:'en_IN',
  templateId:'demo-v1',index:0,match:'invoice_help_v1'};

function matches(route:Route,m:DocumentData,o?:DocumentData) {
  if (route.kind === 'keyword') return m.type === 'text' && typeof m.content.text === 'string' &&
    m.content.text.trim().toLocaleLowerCase('en-IN') === route.match.toLocaleLowerCase('en-IN');
  const snapshot = o?.content?.templateSnapshot;
  return m.type === 'button' && !!m.contextWamid && o?.wamid === m.contextWamid &&
    o?.direction === 'outbound' && o.type === 'template' &&
    ['sent','delivered','read'].includes(o.status) && o.phoneNumberId === business && o.waId === m.waId &&
    o.messageAt instanceof Timestamp && o.messageAt <= m.messageAt && o.content?.type === 'template' &&
    o.content.name === route.template && o.content.language === route.language &&
    snapshot?.templateId === route.templateId && Array.isArray(snapshot.buttonPayloads) &&
    snapshot.buttonPayloads[route.index] === route.match && m.content.payload === route.match;
}

// Trusted simulation entry. Only message coordinates are accepted, never a
// recipient, template, consent flag, team, or operator-supplied reply content.
export async function simulateReply(app:App,uid:string,conversationId:string,messageId:string) {
  const db = isolated(app);
  if (![conversationId,messageId].every(id=>/^[a-f0-9]{64}$/.test(id))) throw Error('Invalid ID');
  const thread = db.collection('whatsappConversations').doc(conversationId).collection('messages');
  return db.runTransaction(async tx=>{
    await authorize(db,tx,uid);
    const snap = await tx.get(thread.doc(messageId));
    const m = snap.data();
    if (!m || m.direction !== 'inbound' || m.status !== 'received' || m.phoneNumberId !== business ||
        !/^91[6-9]\d{9}$/.test(m.waId) || !m.wamid || hash(business+':'+m.waId) !== conversationId ||
        hash(business+':'+m.wamid) !== messageId || !snap.createTime?.isEqual(snap.updateTime!) ||
        !(m.messageAt instanceof Timestamp) || m.messageAt > snap.readTime || m.type !== m.content?.type)
      return 'unmatched';
    const receipt = db.collection('whatsappReplySimulations').doc(messageId);
    if ((await tx.get(receipt)).exists) return 'duplicate';
    const stop = stopRef(db,m.waId);
    const stopped = (await tx.get(stop)).exists;
    const word = m.type === 'text' && typeof m.content.text === 'string'
      ? m.content.text.trim().toLocaleLowerCase('en-IN') : '';
    let result:string;
    if (['stop','unsubscribe','stop invoices'].includes(word)) {
      if (!stopped) tx.create(stop,{messageId,recordedAt:stamp()});
      result='suppressed';
    } else if (stopped) return 'suppressed';
    else if (matches(helpKeyword,m)) result='support';
    else if (m.type === 'text' && m.content.text === optIn) result='permission-review';
    else if (m.type === 'button' && typeof m.contextWamid === 'string' && m.contextWamid) {
      // Current webhook omits context.id. Never infer it from the newest message.
      const origin = await tx.get(thread.doc(hash(business+':'+m.contextWamid)));
      if (!matches(helpButton,m,origin.data())) return 'unmatched';
      const once = db.collection('whatsappReplyOrigins').doc(origin.id);
      if ((await tx.get(once)).exists) return 'duplicate';
      tx.create(once,{messageId});
      result='support';
    } else return 'unmatched';
    tx.create(receipt,{result,createdAt:stamp(),mode:'simulation'});
    return result;
  });
}
