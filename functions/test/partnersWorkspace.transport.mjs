import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';

const project = 'demo-partners-workspace';
assert.equal(process.env.GCLOUD_PROJECT, project);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8080');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9099');
const app = initializeApp({ projectId: project }, 'partner-transport');
const db = getFirestore(app), auth = getAuth(app);
const root = 'http://127.0.0.1:5001/' + project + '/asia-south1/managePartnersWorkspace';
const path = 'partnersWorkspace/private';
const hash = value => createHash('sha256').update(value).digest('hex');
async function staff(uid, role, status = 'active') {
  await auth.createUser({ uid, email: uid + '@example.test' });
  await auth.setCustomUserClaims(uid, { role });
  await db.doc('users/' + uid).set({ role, status, displayName: uid });
  const token = await auth.createCustomToken(uid);
  const response = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, returnSecureToken: true }),
  });
  assert.ok(response.ok);
  return (await response.json()).idToken;
}
async function request(token, data) {
  const response = await fetch(root, { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify({ data }) });
  return { status: response.status, body: await response.json() };
}
async function ok(token, data) {
  const result = await request(token, data);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body.result;
}
async function denied(token, data, expected = 403) {
  const result = await request(token, data);
  assert.equal(result.status, expected, JSON.stringify(result.body));
}
const listing = (kind, cursor = null) => ({ action: 'list', kind, cursor });
try {
  const owner = await staff('owner', 'owner');
  const admin = await staff('admin', 'super_admin');
  const manager = await staff('manager', 'manager');
  const cashier = await staff('cashier', 'cashier');
  const inactive = await staff('inactive-owner', 'owner', 'inactive');
  const wrong = await staff('wrong-role', 'owner');
  const disabled = await staff('disabled-owner', 'owner');
  await db.doc('users/wrong-role').update({ role: 'manager' });
  await auth.updateUser('disabled-owner', { disabled: true });
  for (const token of [manager, cashier, inactive, wrong]) await denied(token, listing('discussions'));
  assert.ok([401, 403].includes((await request(disabled, listing('discussions'))).status), 'Disabled accounts are blocked at the token or workspace gate.');
  await denied(null, listing('discussions'), 401);
  const empty = await ok(owner, listing('discussions'));
  assert.deepEqual(empty.entries, []);
  const first = { action: 'create', requestId: randomUUID(), kind: 'discussions', title: 'Meeting', body: 'Synthetic business update.' };
  const created = await ok(owner, first);
  assert.equal(created.duplicate, false);
  const retry = await ok(owner, first);
  assert.equal(retry.id, created.id); assert.equal(retry.duplicate, true);
  await denied(owner, { ...first, body: 'Changed payload' }, 409);
  await denied(owner, { ...first, requestId: randomUUID(), authorUid: 'admin' }, 400);
  await denied(manager, { ...first, requestId: randomUUID() });
  const feed = await ok(admin, listing('discussions'));
  assert.equal(feed.entries.length, 1);
  assert.equal(feed.entries[0].authorUid, 'owner');
  assert.equal(feed.entries[0].authorName, 'owner');
  assert.equal(feed.entries[0].title, 'Meeting');
  const decision = await ok(admin, { action: 'create', requestId: randomUUID(), kind: 'decisions', title: 'Decision', body: 'Record the agreed follow-up.' });
  assert.equal((await ok(owner, listing('decisions'))).entries[0].id, decision.id);
  const taskPage = await ok(owner, listing('tasks'));
  assert.deepEqual(taskPage.members.map(member => member.uid).sort(), ['admin', 'owner']);
  assert.equal(taskPage.members.some(member => 'email' in member), false);
  const makeTask = { action: 'create', requestId: randomUUID(), kind: 'tasks', title: 'Follow up', body: 'Synthetic task', assigneeUid: 'admin', dueDate: '2027-01-05' };
  await denied(owner, { ...makeTask, dueDate: '2027-02-31' }, 400);
  await denied(owner, { ...makeTask, assigneeUid: 'manager' }, 400);
  await denied(owner, { ...makeTask, assigneeUid: 'inactive-owner' }, 400);
  await denied(owner, { ...makeTask, assigneeUid: 'disabled-owner' }, 400);
  const task = await ok(owner, makeTask);
  const original = (await ok(admin, listing('tasks'))).entries[0];
  assert.equal(original.id, task.id); assert.equal(original.assigneeName, 'admin');
  assert.equal(original.status, 'open'); assert.equal(original.version, 1);
  const update = { action: 'updateTask', requestId: randomUUID(), id: task.id, version: 1, status: 'in_progress', assigneeUid: 'owner', dueDate: '2027-01-06' };
  const changed = await ok(admin, update);
  assert.equal(changed.version, 2);
  assert.equal((await ok(admin, update)).duplicate, true);
  await denied(owner, { ...update, requestId: randomUUID(), status: 'done' }, 409);
  const after = (await ok(owner, listing('tasks'))).entries[0];
  assert.equal(after.status, 'in_progress');
  assert.equal(after.assigneeUid, 'owner');
  assert.equal(after.updatedByName, 'admin');
  const history = await db.collection(path + '/tasks/' + task.id + '/history').get();
  assert.equal(history.size, 1); assert.equal(history.docs[0].data().before.status, 'open');
  assert.equal(history.docs[0].data().after.status, 'in_progress');
  // Test the existing rules, not a permissive fixture. Direct client REST reads
  // and writes must fail even for owners, while the callable is usable.
  const direct = 'http://127.0.0.1:8080/v1/projects/' + project + '/databases/(default)/documents/' + path;
  for (const token of [owner, manager]) {
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    assert.equal((await fetch(direct + '/tasks/' + task.id, { headers })).status, 403);
    assert.equal((await fetch(direct + '/mutationReceipts/' + hash('owner:' + makeTask.requestId), { headers })).status, 403);
    assert.equal((await fetch(direct + '/tasks/' + task.id + '/history/' + history.docs[0].id, { headers })).status, 403);
    assert.equal((await fetch(direct + '/tasks/' + 'f'.repeat(64), { method: 'PATCH', headers, body: JSON.stringify({ fields: { title: { stringValue: 'forged' } } }) })).status, 403);
  }
  // Page through a deliberately larger synthetic feed without duplicated rows.
  const now = Date.now(), batch = db.batch();
  for (let i = 0; i < 32; i++) {
    batch.create(db.doc(path + '/discussions/' + hash('page-' + i)), {
      kind: 'discussions', title: 'Fixture ' + i, body: 'Fixture',
      authorUid: 'owner', authorName: 'owner', createdAtMs: now - i - 30000,
      updatedAtMs: now - i - 30000, updatedByUid: 'owner', updatedByName: 'owner', version: 1,
    });
  }
  await batch.commit();
  const page1 = await ok(owner, listing('discussions'));
  assert.equal(page1.entries.length, 30); assert.ok(page1.nextCursor);
  const page2 = await ok(owner, listing('discussions', page1.nextCursor));
  assert.equal(page2.entries.length, 3); assert.equal(page2.nextCursor, null);
  assert.equal(new Set([...page1.entries, ...page2.entries].map(entry => entry.id)).size, 33);
  await denied(owner, listing('discussions', { updatedAtMs: -1, id: created.id }), 400);
  // Role revocation blocks even an existing successful request ID.
  await db.doc('users/owner').update({ status: 'inactive' });
  await denied(owner, first); await denied(owner, listing('tasks'));
  console.log('PASS: registered callable, exact owner role/active profile, no direct access, immutable posts/decisions, task version/audit, verified assignment, idempotency, pagination and role revocation.');
} finally {
  await db.terminate(); await deleteApp(app);
}
