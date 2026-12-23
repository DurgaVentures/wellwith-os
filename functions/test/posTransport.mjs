import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp as admin } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, signInAnonymously } from 'firebase/auth';
import { getFunctions, connectFunctionsEmulator, httpsCallable } from 'firebase/functions';

const projectId = 'demo-pos-test';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:18180');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:19199');
const db = getFirestore(admin({ projectId }));
const app = initializeApp({ projectId, apiKey: 'demo-key' });
const auth = getAuth(app);
connectAuthEmulator(auth, 'http://127.0.0.1:19199', { disableWarnings: true });
const functions = getFunctions(app, 'asia-south1');
const narrow = process.env.POS_STORE_CASH === '1';
const known = process.env.POS_KNOWN_CUSTOMER === '1';
if (known) assert.ok(narrow);
const endpoint = narrow ? 'storeCashCheckout' : 'walkInCheckout';
connectFunctionsEmulator(functions, '127.0.0.1', 15101);
// Some containers prohibit the CLI worker's Unix socket. Exercise the
// actual onCall HTTP wrapper on loopback in that case, never .run().
let server;
if (process.env.POS_HTTP === '1') {
  const { default: express } = await import('express');
  const { walkInCheckout } = await import('../lib/pos/walkInCheckout.js');
  const { storeCashCheckout } = await import('../lib/pos/storeCashCheckout.js');
  const api = express();
  api.use(express.json());
  api.post('/demo-pos-test/asia-south1/'+endpoint, narrow ? storeCashCheckout : walkInCheckout);
  await new Promise((resolve, reject) => {
    server = api.listen(15101, '127.0.0.1', resolve);
    server.once('error', reject);
  });
}
const call = httpsCallable(functions, endpoint, { timeout: 20000 });
const data = {
  requestId: randomUUID(),
  channel: 'store',
  eventId: null,
  saleDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
  offline: false,
  paymentMode: 'Cash',
  paymentConfirmed: true,
  lines: [{ productId: 'widget', quantity: 1, saleUnit: 'pack', expectedPaise: 11800 }],
};
if (known) {
  data.customer = { id: 'buyer', mobile: '9876543210' };
  await db.doc('customers/buyer').set({
    name:'Demo Buyer', mobile:data.customer.mobile, mobileNormalized:data.customer.mobile,
    status:'active', type:'retail', totalOrders:0, state:'Karnataka', stateCode:'29',
  });
}
try {
  await assert.rejects(call(data), { code: 'functions/unauthenticated' });
  const { user } = await signInAnonymously(auth);
  const profile = db.doc('users/' + user.uid);
  await assert.rejects(call(data), { code: 'functions/permission-denied' });
  await profile.set({ uid: user.uid, role: 'cashier', status: 'active' });
  await db
    .doc('products/widget')
    .set({
      name: 'Synthetic Widget',
      sku: 'TEST',
      retailPrice: 118,
      gstRate: 18,
      purchaseCost: 30,
      status: 'active',
    });
  for (const path of ['posStockBatches', 'inventoryBatches'])
    await db
      .doc(path + '/fixture')
      .set({ productId: 'widget', batchNo: 'TEST', remainingQty: 5, status: 'active' });
  await assert.rejects(call({ ...data, total: 0 }), { code: narrow ? 'functions/failed-precondition' : 'functions/invalid-argument' });
  if (narrow) {
    await assert.rejects(call({ ...data, paymentMode: 'UPI' }), { code:'functions/failed-precondition' });
    await assert.rejects(call({ ...data, channel: 'b2b' }), { code:'functions/failed-precondition' });
  }
  if (known) {
    for (const customer of [{...data.customer, name:'Edited'}, {...data.customer, mobile:'9876543211'}])
      await assert.rejects(call({...data, customer}), {code:'functions/failed-precondition'});
  }
  const first = (await call(data)).data;
  assert.deepEqual((await call(data)).data, first);
  if (narrow) assert.deepEqual((await call({statusRequestId:data.requestId})).data,{status:'committed',saleId:first.saleId,invoiceNo:first.invoiceNo});
  assert.equal((await db.doc('sales/' + first.saleId).get()).get('createdBy'), user.uid);
  assert.equal((await db.doc('inventoryBatches/fixture').get()).get('remainingQty'), 4);
  await profile.update({ status: 'inactive' });
  await assert.rejects(call(data), { code: 'functions/permission-denied' });
  if (process.env.POS_UI === '1' && (!narrow || process.env.POS_STORE_CASH_UI === '1')) await checkBrowser(first);
  console.log(
    'PASS authenticated Firebase callable '+endpoint+': anonymous request, missing profile, forged total, sale, replay, disabled profile',
  );
} finally {
  server?.close();
  await db.terminate();
  await deleteApp(app);
}

async function checkBrowser(first) {
  const { createServer } = await import('vite');
  const { svelte } = await import('@sveltejs/vite-plugin-svelte');
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { createUserWithEmailAndPassword } = await import('firebase/auth');
  const password = randomUUID();
  const browserUser = await createUserWithEmailAndPassword(auth, 'browser@example.test', password);
  await db
    .doc('users/' + browserUser.user.uid)
    .set({ uid: browserUser.user.uid, role: 'cashier', status: 'active' });
  await db.doc('businessSettings/invoice').set({ defaultPaymentMode: 'Cash' });
  const demo = {
    VITE_FIREBASE_API_KEY: 'demo-key',
    VITE_FIREBASE_AUTH_DOMAIN: 'localhost',
    VITE_FIREBASE_PROJECT_ID: projectId,
    VITE_FIREBASE_APP_ID: 'demo',
    VITE_USE_FIREBASE_EMULATOR: 'true',
    VITE_FIREBASE_AUTH_EMULATOR_URL: 'http://127.0.0.1:19199',
    VITE_FIRESTORE_EMULATOR_HOST: '127.0.0.1',
    VITE_FIRESTORE_EMULATOR_PORT: '18180',
  };
  const dev = await createServer({
    configFile: false,
    mode: process.env.POS_STORE_CASH_UI === '1' ? 'atomic-pos-store-cash-demo' : process.env.POS_ATOMIC_UI === '1' ? 'atomic-pos-demo' : 'development',
    envDir: false,
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 15731, strictPort: true, hmr: false },
    define: Object.fromEntries(
      Object.entries(demo).map(([k, v]) => ['import.meta.env.' + k, JSON.stringify(v)]),
    ),
    plugins: [
      // Test-only candidate routing. Exercise the real receipt lock, retry and
      // callable client without shipping a new routing flag or changing PosHome.
      known && {
        name:'saved-cash-demo',
        enforce:'pre',
        transform(source, id) {
          if (!id.endsWith('/src/modules/pos/PosHome.svelte')) return;
          const guard = /!walkInSale \|\| selectedCustomerId \|\| selectedCrmLeadId \|\| appliedCrmLeadId \|\|\s*customerName.trim\(\) \|\| customerMobile.trim\(\) \|\| customerAlternateMobile.trim\(\) \|\|/;
          const result = 'currentIndiaDate)?intent:null;';
          assert.match(source, guard);
          assert.ok(source.includes(result));
          return source.replace(guard, 'walkInSale || !selectedCustomerId || selectedCrmLeadId || appliedCrmLeadId ||')
            .replace(result, 'currentIndiaDate)?{...intent,customer:{id:selectedCustomerId,mobile:normalizeIndianMobile(customerMobile)}}:null;');
        },
      },
      svelte(),
      {
        name: 'local-pos-test',
        configureServer(server) {
          server.middlewares.use('/pos-test.html', async (req, res) => {
            res.setHeader('Content-Type', 'text/html');
            res.end(
              await server.transformIndexHtml(
                '/pos-test.html',
                `<!doctype html><html><body>
      <script type="module">
        import {mount} from 'svelte';
        import {signInWithEmailAndPassword} from 'firebase/auth';
        import {auth} from '/src/services/firebase/client.ts';
        import PosHome from '/src/modules/pos/PosHome.svelte';
        window.startDemo=async password=>{
          if(auth.app.options.projectId!=='demo-pos-test'||!auth.emulatorConfig)throw Error('Expected emulators');
          await signInWithEmailAndPassword(auth,'browser@example.test',password);
          mount(PosHome,{target:document.body});
        };
      </script></body></html>`,
              ),
            );
          });
        },
      },
    ],
  });
  try {
    await dev.listen();
    const { stdout } = await promisify(execFile)('python3', ['functions/test/posBrowser.py'], {
      env: { ...process.env, POS_DEMO_PASSWORD: password },
      timeout: 95000,
    });
    console.log(stdout);
    const bills = await db.collection('sales').get();
    assert.equal(bills.size, 2);
    const browserBill = bills.docs.find((d) => d.id !== first.saleId);
    const legacy = browserBill.data();
    if (process.env.POS_ATOMIC_UI === '1' || process.env.POS_STORE_CASH_UI === '1') {
      assert.match(browserBill.id, /^pos_[a-f0-9-]{36}$/);
      const receipt = (await db.doc('posCheckoutReceipts/' + browserBill.id.slice(4)).get()).data();
      assert.equal(receipt.uid, browserUser.user.uid);
      assert.equal(receipt.saleId, browserBill.id);
      assert.equal(receipt.invoiceNo, legacy.invoiceNo);
    }
    if (known) {
      assert.equal(legacy.customerId, data.customer.id);
      assert.equal(legacy.customerName, 'Demo Buyer');
      assert.equal((await db.doc('customers/buyer').get()).get('totalOrders'), 2);
      assert.equal((await db.doc('posStockBatches/fixture').get()).get('remainingQty'), 3);
      console.log('PASS saved customer identity, purchase history and POS mirror');
    }
    const created = bills.docs.find((d) => d.id === first.saleId).data();
    assert.equal(legacy.invoiceSequenceNumber, created.invoiceSequenceNumber + 1);
    assert.equal(legacy.createdBy, browserUser.user.uid);
    assert.deepEqual(Object.keys(legacy).sort(), Object.keys(created).sort());
    for (const field of [
      'items',
      'paymentMode',
      'paymentStatus',
      'paidAmount',
      'total',
      'balanceDue',
      'customerName',
      'customerStateCode',
      'invoiceSequenceId',
      'saleDate',
      'channel',
    ])
      assert.deepEqual(legacy[field], created[field], field);
    assert.equal((await db.doc('inventoryBatches/fixture').get()).get('remainingQty'), 3);
    console.log(process.env.POS_ATOMIC_UI === '1' || process.env.POS_STORE_CASH_UI === '1' ? 'PASS actual POS demo-to-callable receipt, fields, totals, sequence and stock deductions' : 'PASS original POS vs callable field names, items, totals, buyer, sequence and deductions');
  } catch (error) {
    console.error(error.stdout ?? error.message);
    if (error.stderr) console.error(error.stderr.slice(-1600));
    throw Error('Browser comparison failed');
  } finally {
    await dev.close();
  }
}
