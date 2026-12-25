import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
test('registered correction endpoints have one explicit production deploy target each', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/deploy-role-claim-functions.yml', import.meta.url),
    'utf8',
  );
  const targets = workflow.match(/firebase deploy --only (\S+) --project wellwithosnew/)[1].split(',');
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
