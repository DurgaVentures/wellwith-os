// From repository root after both installs and the Functions build:
// firebase emulators:exec --project demo-hr-store --only auth,firestore,functions 'node functions/test/geofence.emulator.mjs'
// For hosts without Unix sockets use --only auth,firestore and set HR_HTTP=1.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp as admin } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, signInAnonymously } from 'firebase/auth';
import { getFunctions, connectFunctionsEmulator, httpsCallable } from 'firebase/functions';
import { connectFirestoreEmulator, getFirestore as clientDb, doc, setDoc, deleteDoc, terminate } from 'firebase/firestore';

const projectId = 'demo-hr-store';
assert.equal(process.env.GCLOUD_PROJECT, projectId);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8080');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9099');
const db = getFirestore(admin({projectId}));
const app = initializeApp({projectId,apiKey:'demo-key'});
const auth = getAuth(app);
connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});
const functions = getFunctions(app,'asia-south1');
connectFunctionsEmulator(functions,'127.0.0.1',5001);
const client = clientDb(app);
connectFirestoreEmulator(client,'127.0.0.1',8080);
let server;
if (process.env.HR_HTTP === '1') {
  const {default:express} = await import('express');
  const {manageHrRecords} = await import('../lib/hr/manageHrRecords.js');
  const api = express();
  api.use(express.json());
  api.post('/demo-hr-store/asia-south1/manageHrRecords',manageHrRecords);
  await new Promise((resolve,reject) => {
    server = api.listen(5001,'127.0.0.1',resolve);
    server.once('error',reject);
  });
}
const call = httpsCallable(functions,'manageHrRecords',{timeout:30000});
const deny = (payload, code) => assert.rejects(call(payload),{code:'functions/'+code});
const store = db.doc('attendanceSettings/store');
const history = store.collection('changes');
const first = { action:'saveAttendanceGeofence',requestId:randomUUID(),expected:null,
  latitude:-90,longitude:180,radiusMeters:25 };
async function version() {
  const {latitude,longitude,radiusMeters,updatedAt:{seconds,nanoseconds}} = (await store.get()).data();
  return {latitude,longitude,radiusMeters,seconds,nanoseconds};
}
try {
  await deny(first,'unauthenticated');
  const {user:{uid}} = await signInAnonymously(auth);
  const profile = db.collection('users').doc(uid);
  await deny(first,'permission-denied');
  for (const [role,status] of [['cashier','active'],['manager','active'],['hr','inactive'],[['hr'],'active']]) {
    await profile.set({role,status});
    await deny(first,'permission-denied');
  }
  await profile.set({role:'hr',status:'active'});
  for (const bad of [{latitude:91},{longitude:-181},{radiusMeters:24.99},{radiusMeters:2001},
    {latitude:'0'},{longitude:null},{radiusMeters:true},{requestId:'a/b'},{updatedBy:'fake'},
    {updatedAt:1},{settingId:'other'},{expected:{seconds:1,nanoseconds:1e9}}])
    await deny({...first,...bad},'invalid-argument');
  assert.equal((await store.get()).exists,false);
  assert.equal((await history.get()).size,0);
  console.log('PASS authentication, profile roles and allowlist');
  const pair = await Promise.all([call(first),call(first)]);
  assert.deepEqual(pair.map(r=>r.data.replayed).sort(),[false,true]);
  const initial = (await store.get()).data();
  assert.equal(initial.updatedBy,uid);
  assert.ok(initial.updatedAt instanceof Timestamp);
  assert.deepEqual((await history.doc(first.requestId).get()).get('after'),initial);
  await deny({...first,latitude:0},'already-exists');
  await deny({...first,requestId:randomUUID()},'failed-precondition');
  const receipt = doc(client,'attendanceSettings/store/changes/'+first.requestId);
  await assert.rejects(setDoc(receipt,{forged:true}),{code:'permission-denied'});
  await assert.rejects(deleteDoc(receipt),{code:'permission-denied'});
  console.log('PASS duplicate create, stale create, actor and immutable audit');
  await profile.update({role:'owner'});
  const edit = {...first,latitude:90,longitude:-180,radiusMeters:2000,expected:await version(),requestId:randomUUID()};
  await deny({...edit,expected:{...edit.expected,latitude:25}},'failed-precondition');
  const race = await Promise.allSettled([call(edit),call({...edit,requestId:randomUUID(),latitude:45})]);
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(race.find(r=>r.status==='rejected').reason.code,'functions/failed-precondition');
  const winner = race.find(r=>r.status==='fulfilled').value.data.requestId;
  const second = (await store.get()).data();
  const change = (await history.doc(winner).get()).data();
  assert.deepEqual(change.before,initial);
  assert.deepEqual(change.after,second);
  assert.equal(second.radiusMeters,2000);
  assert.equal((await call(first)).data.replayed,true);
  assert.deepEqual((await store.get()).data(),second);
  assert.equal((await history.get()).size,2);
  console.log('PASS concurrent update rollback and delayed replay');
  await profile.update({role:'super_admin'});
  const final = {...edit,requestId:randomUUID(),latitude:0,longitude:0,radiusMeters:150.25,expected:await version()};
  await call(final);
  assert.equal((await store.get()).get('radiusMeters'),150.25);
  await profile.update({status:'inactive'});
  await deny(final,'permission-denied');
  await auth.signOut();
  const other = (await signInAnonymously(auth)).user.uid;
  await db.collection('users').doc(other).set({role:'hr',status:'active'});
  await deny(final,'already-exists');
  assert.equal((await history.get()).size,3);
  assert.deepEqual((await history.doc(first.requestId).get()).get('after'),initial);
  console.log('PASS fractional radius, role revocation and cross-user replay');
} finally {
  await terminate(client);
  await deleteApp(app);
  await db.terminate();
  server?.close();
}
