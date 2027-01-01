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
  const production = [...workflow.matchAll(/if: github.event_name == 'push' && github.ref == 'refs\/heads\/main'\s+env:\s+DEPLOY_MODE: \$\{\{ steps.deploy-plan.outputs.mode \}\}\s+run: (?:\|\s+set -euo pipefail\s+echo "BUSINESS_CANVAS_DEPLOY_STARTED_MS=\$\(date \+%s%3N\)" >> "\$GITHUB_ENV"\s+\{\s+)?node scripts\/deploy-functions-serial[.]mjs deploy (\S+)(?:\s+\} 2>&1 \| tee "\$RUNNER_TEMP\/wellwith-functions-deploy[.]log")?/g)];
  assert.equal(production.length, serial.length, 'every serial deployment remains push-main-only and uses the reviewed plan');
  assert.equal(production[0][1], serial[0][1]);
  if(workflow.includes('record-business-canvas-adapter-release.mjs')){assert.match(workflow,/set -euo pipefail[\s\S]+\} 2>&1 \| tee "\$RUNNER_TEMP\/wellwith-functions-deploy[.]log"/);const markerSteps=[...workflow.matchAll(/if: github.event_name == 'push' && github.ref == 'refs\/heads\/main' && steps.deploy-plan.outputs.mode == 'scoped' && \(steps.deploy-plan.outputs.review_kind == 'reviewed_business_canvas_automation_v1' \|\| steps.deploy-plan.outputs.review_kind == 'reviewed_order_stage_canvas_v2'\)\s+env:\s+DEPLOY_MODE: \$\{\{ steps.deploy-plan.outputs.mode \}\}\s+REVIEWED_DEPLOY_KIND: \$\{\{ steps.deploy-plan.outputs.review_kind \}\}\s+run: node functions\/scripts\/record-business-canvas-adapter-release[.]mjs/g)];assert.equal(markerSteps.length,1,'exactly one main push scoped marker step, limited to the two reviewed business Canvas release kinds');assert.equal((workflow.match(/run: node functions\/scripts\/record-business-canvas-adapter-release[.]mjs/g)??[]).length,1);}
  const targets = [direct[0][1], ...deploymentBatches(production[0][1], 'full').flat()];
  assert.equal(new Set(targets).size, targets.length, 'full deploy targets are unique');
  const scoped = deploymentBatches(production[0][1], 'scoped').flat();
  assert.deepEqual(scoped, ["functions:readCrmCallingQueuePage","functions:manageMyCrmAlerts","functions:manageCrmReorderFollowUps","functions:manageOnlineOrders","functions:syncCustomerOrderDispatchStatus","functions:correctCrmLeadRecords","functions:manageWhatsAppCrmLeadWorkflow","functions:captureWhatsAppCrmLead","functions:manageWhatsAppSalesDesk","functions:getWhatsAppCrmLeadContext","functions:scheduleCrmReorderFromDelivery","functions:syncCrmReorderLeadAssignment","functions:flagCrmOverdueFollowUps","functions:reassignStaleCrmLeads","functions:manageCrmAutomation"]);
  const mmScoped = deploymentBatches(production[0][1], 'scoped', 'reviewed_marketing_messages_off_capability').flat();
  assert.deepEqual(mmScoped, ['functions:whatsappWebhook','functions:manageCustomerLists','functions:manageWhatsAppBroadcastCentre']);
  const businessV1=deploymentBatches(production[0][1],'scoped','reviewed_business_canvas_automation_v1').flat();
  const businessV2=deploymentBatches(production[0][1],'scoped','reviewed_order_stage_canvas_v2').flat();
  assert.equal(businessV1.length,17);assert.deepEqual(businessV2,[...businessV1,'functions:manageWhatsAppOrderServiceActivation','functions:manageWhatsAppOrderServiceMapping'].sort());
  const entry = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
  for (const name of ['correctInvoice', 'manageInvoicePeriod', 'returnCorrectedInvoice']) {
    assert.match(entry, new RegExp('export \\{[^}]*\\b' + name + '\\b[^}]*\\} from'));
    assert.equal(targets.filter((t) => t === 'functions:' + name).length, 1);
    assert.equal(scoped.includes('functions:' + name), false);
    assert.equal(mmScoped.includes('functions:' + name), false);
    assert.equal(businessV1.includes('functions:' + name), false);
    assert.equal(businessV2.includes('functions:' + name), false);
  }
});
