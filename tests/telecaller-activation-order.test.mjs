import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const workflow=readFileSync(new URL('../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
const pos=readFileSync(new URL('../src/modules/pos/PosHome.svelte',import.meta.url),'utf8');
test('marked-sale trigger must deploy successfully before updated prepare action',()=>{
 const auth=workflow.indexOf('- name: Authenticate to Google Cloud with Workload Identity Federation');
 const trigger=workflow.indexOf('- name: Deploy telecaller CRM materialization trigger first');
 const prepare=workflow.indexOf('- name: Deploy role-claim, HR, customer-store, and WhatsApp Functions');
 assert.ok(auth>=0&&trigger>auth&&prepare>trigger);
 const triggerBlock=workflow.slice(trigger,prepare),prepareBlock=workflow.slice(prepare);
 assert.match(triggerBlock,/if: github[.]event_name == 'push' && github[.]ref == 'refs\/heads\/main' && steps[.]deploy-plan[.]outputs[.]mode != 'scoped'/);
 assert.match(triggerBlock,/firebase deploy --only functions:materializeTelecallerPosFollowUp --project wellwithosnew --non-interactive --force/);
 assert.doesNotMatch(triggerBlock,/continue-on-error|always\(\)|\|\|/);
 assert.match(prepareBlock,/if: github[.]event_name == 'push' && github[.]ref == 'refs\/heads\/main'/);
 assert.match(prepareBlock,/node scripts\/deploy-functions-serial[.]mjs deploy functions:saveCustomerMaster,/);
 assert.match(prepareBlock,/DEPLOY_MODE: \$\{\{ steps[.]deploy-plan[.]outputs[.]mode \}\}/);
 assert.doesNotMatch(prepareBlock,/functions:materializeTelecallerPosFollowUp|continue-on-error|always\(\)/);
 assert.match(prepareBlock,/functions:voidDuplicateCounterExpenses,/);
});
test('new POS requires confirmed prepare before invoice sequence or stock/invoice transaction',()=>{
 const prepare=pos.indexOf("action:'prepareTelecallerPosCrm'"),mustConfirm=pos.indexOf("if(result?.prepared!==true)throw",prepare),sequence=pos.indexOf("billingStep = 'initializing the invoice sequence'",prepare),checkout=pos.indexOf("billingStep = 'starting the stock and invoice transaction'",prepare);
 assert.ok(prepare>=0&&mustConfirm>prepare&&sequence>mustConfirm&&checkout>sequence);
 assert.match(pos.slice(prepare-100,prepare+70),/await httpsCallable/);
});
