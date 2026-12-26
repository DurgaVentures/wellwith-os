// Imported only by correctInvoice.transport.mjs with INVOICE_BROWSER=1.
// Requires playwright-core and CHROMIUM_PATH. No external browser requests.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { chromium } from 'playwright-core';
import { getFirestore } from 'firebase-admin/firestore';
assert.equal(process.env.GCLOUD_PROJECT, 'demo-invoice');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8080');
const db = getFirestore();
const server = await createServer({
  configFile: false,
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  plugins: [
    {
      name: 'invoice-emulator-only',
      enforce: 'pre',
      transform(source, id) {
        if (id.endsWith('/AppShell.svelte'))
          return source.replace(
            "$state('dashboard')",
            "$state(location.search.includes('returns')?'salesReturns':'sales')",
          );
        if (id.endsWith('/src/main.ts'))
          return `
 import {mount} from 'svelte';
 import Shell from './app/AppShell.svelte';
 import './styles/global.css';
 import './styles/mobile-foundation.css';
 import './styles/crm-design-system.css';
 mount(Shell,{target:document.getElementById('app')});
 `;
        if (id.endsWith('/services/firebase/client.ts'))
          return `
 import {initializeApp} from 'firebase/app';
 import {getAuth,connectAuthEmulator,signInWithEmailAndPassword} from 'firebase/auth';
 import {getFirestore,connectFirestoreEmulator} from 'firebase/firestore';
 import {getFunctions,connectFunctionsEmulator} from 'firebase/functions';
 export const app=initializeApp({projectId:'demo-invoice',apiKey:'demo-key'}),db=getFirestore(app),auth=getAuth(app),functions=getFunctions(app,'asia-south1'),hasConfig=true;
 connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});
 connectFirestoreEmulator(db,'127.0.0.1',8080);
 connectFunctionsEmulator(functions,'127.0.0.1',5001);
 await signInWithEmailAndPassword(auth,(location.search.includes('owner')?'period_owner':location.search.includes('cashier')?'cashier_test':'manager_test')+'@example.test','synthetic-password');
 `;
      },
    },
    svelte(),
  ],
});
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const saleRef = db.doc('sales/sale_test');
  const page = async (width, q) => {
    const p = await browser.newPage({ viewport: { width, height: 850 } });
    p.setDefaultTimeout(12000);
    await p.route('**/*', (r) =>
      ['localhost', '127.0.0.1'].includes(new URL(r.request().url()).hostname) ? r.continue() : r.abort(),
    );
    p.on('pageerror', (e) => console.error(e.message.slice(0, 150)));
    await p.goto('http://localhost:5173/?' + q);
    return p;
  };
  const click = async (p, text) => p.getByText(text, { exact: true }).first().click();
  const widthCheck = async (p) =>
    assert.ok(
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2),
      'page overflow',
    );
  const select = async (p) => {
    await click(p, 'Select invoice');
    await p.locator('.quantity-pill').first().waitFor();
    await widthCheck(p);
  };
  for (const width of [1280, 390]) {
    const p = await page(width, 'owner');
    try {
      await p.locator('summary').filter({ hasText: 'Invoice correction periods' }).click();
      await click(p, 'Review month');
      const panel = p.locator('details').filter({ hasText: 'Invoice correction periods' });
      await panel.getByText(/is open for corrections/).waitFor();
      await widthCheck(p);
      await p.getByLabel('Reason and finance reference').fill('Synthetic month close');
      await click(p, 'Close corrections');
      await panel.getByText(/is closed for corrections/).waitFor();
      await p.getByLabel('Reason and finance reference').fill('Synthetic month reopen');
      for (const input of await panel.locator('input[type=checkbox]').all()) await input.check();
      await click(p, 'Save open period');
      await panel.getByText(/is open for corrections/).waitFor();
      console.log(width, 'owner close/reopen passed');
    } catch (e) {
      console.error((await p.locator('body').innerText()).slice(-600));
      throw e;
    } finally {
      await p.close();
    }
    const r = await page(width, 'returns');
    try {
      await select(r);
      assert.deepEqual(await r.locator('.quantity-pill').allTextContents(), ['2']);
      console.log(width, 'original allocation passed');
    } catch (e) {
      console.error((await r.locator('body').innerText()).slice(-600));
      throw e;
    } finally {
      await r.close();
    }
  }
  let adjusted;
  await saleRef.update({ customerName: 'Walk-in Customer', customerMobile: '' });
  for (const [width, query] of [
    [1280, ''],
    [390, ''],
    [390, '?cashier'],
    [1280, '?cashier'],
  ]) {
    if (width === 390 && !query) {
      const mobile = '9876543210';
      await db
        .doc('customers/linked')
        .set({ status: 'active', mobile, mobileNormalized: mobile, name: 'Synthetic 390', totalOrders: 1 });
      await db.doc('sales/sale_test').update({
        customerId: 'linked',
        customerMobile: mobile,
        channel: 'online',
        shippingCity: 'Bengaluru',
        shippingAddress: 'Fixture',
        shippingState: 'Karnataka',
        shippingPincode: '560001',
      });
      await db.doc('dispatchOrders/sale_test').set({ saleId: 'sale_test', status: 'pending', codAmount: 0 });
    }
    const p = await browser.newPage({ viewport: { width, height: 850 } });
    p.setDefaultTimeout(25000);
    await p.route('**/*', (r) =>
      ['localhost', '127.0.0.1'].includes(new URL(r.request().url()).hostname) ? r.continue() : r.abort(),
    );
    let dropped = false;
    if (width === 1280 && !query)
      await p.route('**/asia-south1/correctInvoice', async (route) => {
        const req = route.request();
        if (!dropped && req.method() === 'POST' && req.postDataJSON()?.data?.action === 'save') {
          const committed = await route.fetch();
          assert.equal(committed.status(), 200);
          dropped = true;
          await route.abort('failed');
        } else await route.fallback();
      });
    p.on('pageerror', (e) => console.error(e.message.slice(0, 180)));
    try {
      await p.goto('http://localhost:5173/' + query);
      const row = p.locator(width === 390 ? '.sr-mobile-sale-row' : '.view-button').first();
      await row.click();
      const edit = p.getByText('Edit in POS', { exact: false });
      assert.equal(await p.getByText(/Owner · Invoice correction periods/).count(), 0);
      if (query) {
        assert.equal(await edit.count(), 0);
        continue;
      }
      await edit.click();
      await p.locator('.invoice-edit-mode-banner').waitFor();
      const preview = await p.locator('.invoice-edit-preview').innerText();
      assert.match(preview, /INV-2026-27\/000031/);
      assert.match(preview, /2026-06-22/);
      if (width === 390) {
        await p.getByText('Cancel editing').first().click();
        await row.click();
        await edit.click();
        await p.locator('.invoice-edit-mode-banner').waitFor();
        await p.getByText('Edit items ·', { exact: false }).click();
        await p.locator('.cart-panel select').first().selectOption('COD');
      } else {
        await p.getByText('−', { exact: true }).first().click();
        await p.locator('.search-input').fill('Coffee');
        await p.getByLabel('Add Coffee fixture to current bill').click();
      }
      if (width === 1280)
        assert.equal(
          await p.locator('.invoice-edit-customer-grid input').first().inputValue(),
          'Walk-in Customer',
        );
      const name = 'Synthetic ' + width;
      await p.locator('.invoice-edit-customer-grid input').first().fill(name);
      await p.getByLabel('Selling price for Tea fixture').fill(width === 390 ? '39' : '42');
      await p.locator('.invoice-edit-reason textarea').fill('Synthetic quantity correction');
      await p.locator('.invoice-edit-actions .checkout-confirm').click();
      await p.getByText('Save correction to original invoice').evaluate((el) => {
        el.click();
        el.click();
      });
      if (width === 1280) {
        await p.getByText('A correction was saved for this version.', { exact: false }).first().waitFor();
        assert.ok(dropped);
        await p.getByText('Cancel editing').first().click();
      }
      await row.waitFor();
      const sale = (await db.doc('sales/sale_test').get()).data();
      if (width === 1280) adjusted = sale;
      assert.equal(sale.customerName, name);
      assert.equal(sale.items.length, 2);
      assert.equal(sale.total, width === 390 ? 89 : 92);
      assert.equal(sale.total, sale.balanceDue);
      if (width === 390) {
        assert.equal(sale.paymentMode, 'COD');
        assert.equal((await db.doc('dispatchOrders/sale_test').get()).get('codAmount'), 89);
      }
      console.log(width, 'Register → shared POS → saved once', sale.total);
    } catch (e) {
      console.error((await p.locator('body').innerText()).slice(-550));
      throw e;
    } finally {
      await p.close();
    }
  }
  await db.doc('dispatchOrders/sale_test').delete();
  await saleRef.set(adjusted);
  const codes = new Set();
  for (const width of [1280, 390]) {
    const r = await page(width, 'returns');
    try {
      await select(r);
      assert.deepEqual(
        await r.locator('.quantity-pill').allTextContents(),
        width === 1280 ? ['1', '1'] : ['1'],
      );
      await click(r, 'Create return');
      const confirm = r.getByText('Confirm return & issue credit note');
      if (width === 1280) {
        await saleRef.update({ updatedBy: 'other_device' });
        await confirm.click();
        await r.getByText(/Invoice changed/).waitFor();
        assert.equal((await db.collection('customerCreditNotes').get()).size, 0);
        await r.reload();
        await select(r);
        await click(r, 'Create return');
      }
      await confirm.evaluate((el) => {
        el.click();
        el.click();
      });
      await r.getByText(/Recorded SR-/).waitFor();
      const sale = (await saleRef.get()).data();
      const note = (await db.doc('customerCreditNotes/' + sale.lastCreditNoteId).get()).data();
      assert.match(note.creditNoteNo, /^CC\/\d{4}\/\d{8}$/);
      assert.equal(Number(note.creditNoteNo.slice(-8)), codes.size + 1);
      codes.add(note.creditNoteNo);
      assert.equal((await db.collection('customerCreditNotes').get()).size, codes.size);
      assert.equal((await db.collection('salesReturns').get()).size, codes.size);
      assert.equal((await db.collection('sales').get()).size, 1);
      assert.equal(sale.creditNoteAmount + sale.balanceDue, 92);
      console.log(width, 'adjusted return passed', note.creditNoteNo);
    } catch (e) {
      console.error((await r.locator('body').innerText()).slice(-600));
      throw e;
    } finally {
      await r.close();
    }
  }
  assert.equal(codes.size, 2);
  assert.equal((await saleRef.get()).get('balanceDue'), 0);
  for (const table of ['inventoryBatches', 'posStockBatches'])
    for (const id of ['tea', 'coffee'])
      assert.equal((await db.doc(table + '/' + id).get()).get('remainingQty'), 10);
} finally {
  await browser.close();
  await server.close();
}
