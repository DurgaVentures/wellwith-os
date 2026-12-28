import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
test('registered correction endpoints have one explicit production deploy target each', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/deploy-role-claim-functions.yml', import.meta.url),
    'utf8',
  );
  // Every targeted deployment is an ordered, push-main-only step. The new
  // telecaller trigger is intentionally deployed before the other Functions.
  const all = [...workflow.matchAll(/firebase deploy --only (\S+) --project wellwithosnew/g)];
  const production = [...workflow.matchAll(/if: github.event_name == 'push' && github.ref == 'refs\/heads\/main'\s+run: firebase deploy --only (\S+) --project wellwithosnew/g)];
  assert.ok(production.length > 0);
  assert.equal(production.length, all.length, 'all targeted function deployments remain push-main-only');
  const targets = production.flatMap((match) => match[1].split(','));
  const entry = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
  for (const name of ['correctInvoice', 'manageInvoicePeriod', 'returnCorrectedInvoice']) {
    assert.match(entry, new RegExp('export \\{[^}]*\\b' + name + '\\b[^}]*\\} from'));
    assert.equal(targets.filter((t) => t === 'functions:' + name).length, 1);
  }
  assert.match(
    workflow,
    /if: github.event_name == 'push' && github.ref == 'refs\/heads\/main'\s+run: firebase deploy --only/,
  );
});
