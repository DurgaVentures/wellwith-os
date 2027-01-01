import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
const source=readFileSync('src/modules/pos/PosHome.svelte','utf8');
test('POS startup avoids broad lead query; only exact role-gated suggestions read and late replies are actor/epoch guarded',()=>{
 const load=source.slice(source.indexOf('async function loadData()'),source.indexOf('async function loadCrmSuggestions()'));
 assert.doesNotMatch(load,/collection\(db,\s*['"]leads['"]\)/);
 assert.match(load,/getDocs\(collection\(db, 'customers'\)\)/);
 assert.match(load,/getDocs\(collection\(db, 'posStockBatches'\)\)/);
 const suggestions=source.slice(source.indexOf('async function loadCrmSuggestions()'),source.indexOf('async function refreshHeldBills()'));
 assert.match(suggestions,/canAccessModule\(currentRole,'crm'\)/);
 assert.match(suggestions,/role==='telecaller'\?query\(collection\(db,'leads'\),where\('assignedToUid','==',uid\)\)/);
 assert.match(suggestions,/sameActor\(uid,actor\)&&epoch===loadEpoch&&attempt===crmSearchEpoch&&currentRole===role&&authorized/);
 assert.match(suggestions,/leadSnap=await getDocs\(scope\);if\(!current\(\)\)return/);
 assert.match(suggestions,/customerSearch\.trim\(\).*?!selectedCrmLeadId/);
 assert.match(source,/onDestroy\(\(\) => \{\s*crmSearchEpoch\+\+/);
});
test('explicit CRM prefill and selected lead fresh commit verification remain independent from lookup suggestions',()=>{
 const prefill=source.slice(source.indexOf('const incoming = prefill;'),source.indexOf('onPrefillConsumed();\n  });'));
 assert.match(prefill,/appliedCrmLeadId = incoming.leadId/);assert.match(prefill,/selectedCrmLeadId = incoming.leadId/);assert.match(prefill,/customers\.find/);
 assert.doesNotMatch(prefill,/crmLeads|loadCrmSuggestions/);
 assert.match(source,/getDoc\(doc\(db, 'leads', appliedCrmLeadId\)\)/);
});
