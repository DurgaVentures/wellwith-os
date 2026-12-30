import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { deploymentBatches } from '../../scripts/deploy-functions-serial.mjs';
test('registered correction endpoints have one explicit production deploy target each', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/deploy-role-claim-functions.yml', import.meta.url),
    'utf8',
  );
  // The direct marked-sale trigger and the serial full allowlist are the only
  // production deployment entry points. The one reviewed conversation automation-only
  // exception cannot deploy or replace any invoice correction endpoint.
  const direct = [...workflow.matchAll(/firebase deploy --only (\S+) --project wellwithosnew/g)];
  assert.equal(direct.length, 1);
  assert.equal(direct[0][1], 'functions:materializeTelecallerPosFollowUp');
  assert.match(workflow, /if: github.event_name == 'push' && github.ref == 'refs\/heads\/main' && steps.deploy-plan.outputs.mode != 'scoped'\s+run: firebase deploy --only functions:materializeTelecallerPosFollowUp --project wellwithosnew/);
  const serial = [...workflow.matchAll(/node scripts\/deploy-functions-serial[.]mjs deploy (\S+)/g)];
  assert.equal(serial.length, 1);
  const production = [...workflow.matchAll(/if: github.event_name == 'push' && github.ref == 'refs\/heads\/main'\s+env:\s+DEPLOY_MODE: \$\{\{ steps.deploy-plan.outputs.mode \}\}\s+run: node scripts\/deploy-functions-serial[.]mjs deploy (\S+)/g)];
  assert.equal(production.length, serial.length, 'every serial deployment remains push-main-only and uses the reviewed plan');
  assert.equal(production[0][1], serial[0][1]);
  const targets = [direct[0][1], ...deploymentBatches(production[0][1], 'full').flat()];
  assert.equal(new Set(targets).size, targets.length, 'full deploy targets are unique');
  const scoped = deploymentBatches(production[0][1], 'scoped').flat();
  assert.deepEqual(scoped, ["functions:readCrmCallingQueuePage","functions:manageMyCrmAlerts","functions:manageCrmReorderFollowUps","functions:manageOnlineOrders","functions:syncCustomerOrderDispatchStatus","functions:correctCrmLeadRecords","functions:manageWhatsAppCrmLeadWorkflow","functions:captureWhatsAppCrmLead","functions:manageWhatsAppSalesDesk","functions:getWhatsAppCrmLeadContext","functions:scheduleCrmReorderFromDelivery","functions:syncCrmReorderLeadAssignment","functions:flagCrmOverdueFollowUps","functions:reassignStaleCrmLeads","functions:manageCrmAutomation"]);
  const mmScoped = deploymentBatches(production[0][1], 'scoped', 'reviewed_marketing_messages_off_capability').flat();
  assert.deepEqual(mmScoped, ['functions:whatsappWebhook','functions:manageCustomerLists','functions:manageWhatsAppBroadcastCentre']);
  const entry = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
  for (const name of ['correctInvoice', 'manageInvoicePeriod', 'returnCorrectedInvoice']) {
    assert.match(entry, new RegExp('export \\{[^}]*\\b' + name + '\\b[^}]*\\} from'));
    assert.equal(targets.filter((t) => t === 'functions:' + name).length, 1);
    assert.equal(scoped.includes('functions:' + name), false);
    assert.equal(mmScoped.includes('functions:' + name), false);
  }
});
