import { createHash } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { FieldPath, getFirestore, type DocumentSnapshot, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';

// Private, callable-only workspace. Existing catch-all Firestore rules deny direct
// access to this collection and all descendants. No customer or staff data copied.
const ROOT = 'partnersWorkspace/private';
const PAGE_SIZE = 30;
const KINDS = ['discussions', 'decisions', 'tasks'] as const;
const STATUSES = ['open', 'in_progress', 'done'] as const;
type Kind = typeof KINDS[number];
type TaskStatus = typeof STATUSES[number];
type Partner = { uid: string; role: 'owner' | 'super_admin'; name: string };
type Cursor = { updatedAtMs: number; id: string };
type Entry = {
  id: string; kind: Kind; title: string; body: string;
  authorUid: string; authorName: string; createdAtMs: number;
  updatedAtMs: number; updatedByUid: string; updatedByName: string;
  version: number; assigneeUid?: string; assigneeName?: string;
  dueDate?: string; status?: TaskStatus;
};
type Mutation =
  | { action: 'create'; requestId: string; kind: 'discussions' | 'decisions'; title: string; body: string }
  | { action: 'create'; requestId: string; kind: 'tasks'; title: string; body: string; assigneeUid: string; dueDate: string }
  | { action: 'updateTask'; requestId: string; id: string; version: number; status: TaskStatus; assigneeUid: string; dueDate: string };
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const isUid = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value) && !/^__.*__$/.test(value);
const isId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const isRequest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
const isRole = (value: unknown): value is Partner['role'] => value === 'owner' || value === 'super_admin';
const isKind = (value: unknown): value is Kind => KINDS.includes(value as Kind);
const isStatus = (value: unknown): value is TaskStatus => STATUSES.includes(value as TaskStatus);
const isTime = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
function invalid(message: string): never { throw new HttpsError('invalid-argument', message); }
function deny(): never { throw new HttpsError('permission-denied', 'An active, verified Owner or Super Admin account is required.'); }
function exactKeys(data: Record<string, unknown>, keys: string[]) {
  if (Object.keys(data).sort().join(',') !== keys.sort().join(',')) invalid('Unexpected or missing workspace fields.');
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Invalid workspace request.');
  return value as Record<string, unknown>;
}
function cleanText(value: unknown, max: number, required: boolean): string {
  if (typeof value !== 'string') invalid('Enter valid text.');
  // Preserve newlines in the body but reject other control characters.
  const result = value.trim();
  if (result.length > max || (required && !result) || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(result)) invalid('Text is empty, too long or contains unsupported characters.');
  return result;
}
function dueDate(value: unknown): string {
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) invalid('Choose a valid task due date.');
  const date = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) invalid('Choose a valid task due date.');
  return value;
}
function profilePartner(snapshot: DocumentSnapshot, role: unknown): Partner {
  const profile = snapshot.data();
  if (!snapshot.exists || !isUid(snapshot.id) || !isRole(role) || profile?.status !== 'active' || profile.role !== role) deny();
  const candidate = profile.displayName ?? profile.name;
  const name = typeof candidate === 'string' ? candidate.trim().replace(/[\u0000-\u001F\u007F]/g, '').slice(0, 120) : '';
  return { uid: snapshot.id, role, name: name || (role === 'owner' ? 'Owner' : 'Super Admin') };
}
async function authPartnerRole(uid: string): Promise<Partner['role']> {
  try {
    const user = await getAuth().getUser(uid);
    if (user.disabled || !isRole(user.customClaims?.role)) deny();
    return user.customClaims.role;
  } catch (error) {
    if ((error as { code?: string }).code === 'auth/user-not-found') deny();
    throw error;
  }
}
function parseMutation(data: Record<string, unknown>): Mutation {
  if (!isRequest(data.requestId)) invalid('A unique request ID is required.');
  const requestId = data.requestId.toLowerCase();
  if (data.action === 'create') {
    if (!isKind(data.kind)) invalid('Choose a workspace section.');
    const title = cleanText(data.title, 120, true);
    const body = cleanText(data.body, 2400, data.kind !== 'tasks');
    if (data.kind === 'tasks') {
      exactKeys(data, ['action', 'requestId', 'kind', 'title', 'body', 'assigneeUid', 'dueDate']);
      if (!isUid(data.assigneeUid)) invalid('Choose a verified partner.');
      return { action: 'create', kind: 'tasks', requestId, title, body, assigneeUid: data.assigneeUid, dueDate: dueDate(data.dueDate) };
    }
    exactKeys(data, ['action', 'requestId', 'kind', 'title', 'body']);
    return { action: 'create', requestId, kind: data.kind, title, body };
  }
  if (data.action === 'updateTask') {
    exactKeys(data, ['action', 'requestId', 'id', 'version', 'status', 'assigneeUid', 'dueDate']);
    if (!isId(data.id) || !Number.isSafeInteger(data.version) || Number(data.version) < 1 || !isStatus(data.status) || !isUid(data.assigneeUid)) invalid('Invalid task update.');
    return { action: 'updateTask', requestId, id: data.id, version: Number(data.version), status: data.status, assigneeUid: data.assigneeUid, dueDate: dueDate(data.dueDate) };
  }
  return invalid('Unsupported workspace action.');
}
function projection(doc: DocumentSnapshot, kind: Kind): Entry {
  const value = doc.data();
  if (!value || !isId(doc.id) || value.kind !== kind || typeof value.title !== 'string' || typeof value.body !== 'string' ||
      !isUid(value.authorUid) || typeof value.authorName !== 'string' || !isTime(value.createdAtMs) ||
      !isTime(value.updatedAtMs) || !isUid(value.updatedByUid) || typeof value.updatedByName !== 'string' ||
      !Number.isSafeInteger(value.version) || value.version < 1) throw new HttpsError('failed-precondition', 'Workspace record needs review.');
  const entry: Entry = {
    id: doc.id, kind, title: value.title, body: value.body,
    authorUid: value.authorUid, authorName: value.authorName, createdAtMs: value.createdAtMs,
    updatedAtMs: value.updatedAtMs, updatedByUid: value.updatedByUid, updatedByName: value.updatedByName,
    version: value.version,
  };
  if (kind === 'tasks') {
    if (!isUid(value.assigneeUid) || typeof value.assigneeName !== 'string' || !isStatus(value.status)) throw new HttpsError('failed-precondition', 'Task record needs review.');
    entry.assigneeUid = value.assigneeUid; entry.assigneeName = value.assigneeName;
    entry.dueDate = dueDate(value.dueDate); entry.status = value.status;
  }
  return entry;
}
async function readActor(db: Firestore, tx: Transaction, uid: string, role: Partner['role']): Promise<Partner> {
  return profilePartner(await tx.get(db.doc('users/' + uid)), role);
}
async function list(db: Firestore, uid: string, role: Partner['role'], data: Record<string, unknown>) {
  exactKeys(data, ['action', 'kind', 'cursor']);
  if (!isKind(data.kind)) invalid('Choose a workspace section.');
  const kind = data.kind;
  let cursor: Cursor | null = null;
  if (data.cursor !== null) {
    const value = object(data.cursor);
    exactKeys(value, ['updatedAtMs', 'id']);
    if (!isTime(value.updatedAtMs) || !isId(value.id)) invalid('Invalid workspace cursor.');
    cursor = { updatedAtMs: value.updatedAtMs, id: value.id };
  }
  const result = await db.runTransaction(async tx => {
    await readActor(db, tx, uid, role);
    let query = db.collection(ROOT + '/' + kind).orderBy('updatedAtMs', 'desc').orderBy(FieldPath.documentId(), 'desc');
    if (cursor) query = query.startAfter(cursor.updatedAtMs, cursor.id);
    const page = await tx.get(query.limit(PAGE_SIZE + 1));
    const entries = page.docs.slice(0, PAGE_SIZE).map(doc => projection(doc, kind));
    const last = entries.at(-1);
    let candidates: Partner[] = [];
    if (kind === 'tasks' && cursor === null) {
      const members = await tx.get(db.collection('users').where('role', 'in', ['owner', 'super_admin']).limit(101));
      if (members.size > 100) throw new HttpsError('resource-exhausted', 'Partner roster requires administrator review.');
      candidates = members.docs.filter(doc => doc.data().status === 'active' && isUid(doc.id)).map(doc => profilePartner(doc, doc.data().role));
    }
    return { entries, nextCursor: page.size > PAGE_SIZE && last ? { updatedAtMs: last.updatedAtMs, id: last.id } : null, candidates };
  });
  // Do not offer stale/deactivated Auth users as assignable partners. No emails
  // or other Auth fields leave the server.
  let members: Partner[] = [];
  if (result.candidates.length) {
    const verified = await getAuth().getUsers(result.candidates.map(candidate => ({ uid: candidate.uid })));
    const users = new Map(verified.users.map(user => [user.uid, user]));
    members = result.candidates.filter(candidate => {
      const user = users.get(candidate.uid);
      return !!user && !user.disabled && user.customClaims?.role === candidate.role;
    }).sort((a, b) => a.name.localeCompare(b.name) || a.uid.localeCompare(b.uid));
  }
  return { entries: result.entries, nextCursor: result.nextCursor, members };
}
async function mutate(db: Firestore, uid: string, role: Partner['role'], command: Mutation) {
  const receiptId = hash(uid + ':' + command.requestId);
  const digest = hash(JSON.stringify(command));
  const receiptRef = db.doc(ROOT + '/mutationReceipts/' + receiptId);
  // Auth is checked independently of profiles. Exact successful retries never
  // repeat writes, even if the task's assignee later became unavailable.
  return db.runTransaction(async tx => {
    const actor = await readActor(db, tx, uid, role);
    const receipt = await tx.get(receiptRef);
    if (receipt.exists) {
      const previous = receipt.data();
      if (previous?.actorUid !== uid || previous.digest !== digest) throw new HttpsError('already-exists', 'This request ID was used with different details.');
      return { id: previous.entryId as string, version: previous.version as number, duplicate: true };
    }
    let assignee: Partner | undefined;
    if ('assigneeUid' in command) {
      let assigneeRole: Partner['role'];
      try { assigneeRole = await authPartnerRole(command.assigneeUid); }
      catch (error) {
        if ((error as { code?: string }).code === 'permission-denied') throw new HttpsError('failed-precondition', 'The selected partner is no longer an active authorized account.');
        throw error;
      }
      try { assignee = profilePartner(await tx.get(db.doc('users/' + command.assigneeUid)), assigneeRole); }
      catch (error) {
        if ((error as { code?: string }).code === 'permission-denied') throw new HttpsError('failed-precondition', 'The selected partner is no longer an active authorized account.');
        throw error;
      }
    }
    const now = Date.now();
    if (command.action === 'create') {
      const ref = db.doc(ROOT + '/' + command.kind + '/' + receiptId);
      const entry: Omit<Entry, 'id'> = {
        kind: command.kind, title: command.title, body: command.body,
        authorUid: uid, authorName: actor.name, createdAtMs: now,
        updatedAtMs: now, updatedByUid: uid, updatedByName: actor.name, version: 1,
      };
      if (command.kind === 'tasks' && assignee) {
        entry.assigneeUid = assignee.uid; entry.assigneeName = assignee.name;
        entry.dueDate = command.dueDate; entry.status = 'open';
      }
      tx.create(ref, entry);
      tx.create(receiptRef, { actorUid: uid, digest, entryId: receiptId, version: 1, createdAtMs: now });
      return { id: receiptId, version: 1, duplicate: false };
    }
    if (!assignee) throw new HttpsError('failed-precondition', 'A verified assignee is required.');
    const ref = db.doc(ROOT + '/tasks/' + command.id);
    const existing = await tx.get(ref);
    if (!existing.exists) throw new HttpsError('not-found', 'Task not found.');
    const previous = projection(existing, 'tasks');
    if (previous.version !== command.version) throw new HttpsError('aborted', 'This task has changed. Refresh before saving again.');
    const updatedAtMs = Math.max(now, previous.updatedAtMs + 1), version = previous.version + 1;
    const patch = {
      status: command.status, assigneeUid: assignee.uid, assigneeName: assignee.name, dueDate: command.dueDate,
      updatedAtMs, updatedByUid: uid, updatedByName: actor.name, version,
    };
    tx.update(ref, patch);
    tx.create(ref.collection('history').doc(receiptId), {
      actorUid: uid, actorName: actor.name, atMs: updatedAtMs, version,
      before: { status: previous.status, assigneeUid: previous.assigneeUid, assigneeName: previous.assigneeName, dueDate: previous.dueDate, version: previous.version },
      after: { status: patch.status, assigneeUid: patch.assigneeUid, assigneeName: patch.assigneeName, dueDate: patch.dueDate, version },
    });
    tx.create(receiptRef, { actorUid: uid, digest, entryId: command.id, version, createdAtMs: now });
    return { id: command.id, version, duplicate: false };
  });
}

export const managePartnersWorkspace = onCall(
  { cors: callableCors, region: 'asia-south1', serviceAccount: 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com' },
  async request => {
    const uid = request.auth?.uid, tokenRole = request.auth?.token?.role;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to WELLWITH OS first.');
    if (!isUid(uid) || !isRole(tokenRole) || await authPartnerRole(uid) !== tokenRole) deny();
    const data = object(request.data), db = getFirestore();
    return data.action === 'list' ? list(db, uid, tokenRole, data) : mutate(db, uid, tokenRole, parseMutation(data));
  }
);
