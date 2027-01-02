import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildSync} from 'esbuild';
const {outputFiles}=buildSync({stdin:{contents:"export * from './functions/src/administration/featureAccessModel.ts';export * from './src/permissions/featureInventory.ts';export * from './src/app/workspaceNavigation.ts';export * from './src/permissions/rbac.ts';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false});
const {STAFF_ROLES,FEATURE_KEYS,featureCeiling,evaluateFeatures,FEATURE_INVENTORY,WORKSPACE_LINKS,workspaceLinksFor,canAccessModule}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
test('all 50 modules uniquely inventoried; every editable feature registered once',()=>{
 assert.equal(Object.keys(FEATURE_INVENTORY).length,50);assert.deepEqual(Object.keys(FEATURE_INVENTORY).sort(),WORKSPACE_LINKS.map(x=>x.key).sort());
 const rows=Object.values(FEATURE_INVENTORY).flat();assert.ok(rows.length>100);
 assert.deepEqual(rows.filter(x=>x.key).map(x=>x.key).sort(),[...FEATURE_KEYS].sort());
 for(const row of rows)assert.ok(row.required&&row.label);
});
test('all ten roles receive safe defaults; no raw operational access expands',()=>{
 for(const role of STAFF_ROLES){const p=evaluateFeatures(role,true);assert.equal(p['sales.general'],true);assert.equal(p['sales.general_totals'],true);assert.equal(p['staffAttendance.own_history'],true);assert.equal(p['lunchAdmin.historical_entry'],role==='super_admin');
 assert.equal(workspaceLinksFor(role,true).filter(x=>x.key==='sales').length,1);
 assert.equal(canAccessModule(role,'sales'),['super_admin','owner','manager','cashier','accounts'].includes(role));
 assert.equal(workspaceLinksFor(role,false).filter(x=>x.key==='sales').length,Number(canAccessModule(role,'sales')));}
});
test('role default, individual overrides and dependencies without implicit grant',()=>{
 assert.equal(evaluateFeatures('cashier',true,{'sales.general':false})['sales.general'],false);
 const p=evaluateFeatures('cashier',true,{'sales.general':false},{'sales.general_totals':true});assert.equal(p['sales.general_totals'],false);
 assert.equal(evaluateFeatures('cashier',true,{'sales.general':false},{'sales.general':true})['sales.general'],true);
 assert.equal(evaluateFeatures('cashier',true,{}, {'sales.general':false})['sales.general_totals'],false);
 assert.equal(evaluateFeatures('cashier',true,{}, {'lunchAdmin.historical_entry':true})['lunchAdmin.historical_entry'],false);
 assert.equal(featureCeiling('owner','lunchAdmin.historical_entry'),false);
});
test('inactive, unknown and malformed state fail closed',()=>{
 for(const [role,active,config] of [['cashier',false,{}],['attacker',true,{}],['owner',true,{'admin':true}],['owner',true,{'sales.general':'true'}]]){
  assert.ok(Object.values(evaluateFeatures(role,active,config)).every(v=>v===false));
 }
});
test('only non-sensitive signal allowed in direct rules; legacy dashboard still uses existing role check',()=>{
 const rules=readFileSync('firestore.rules.src','utf8'),shell=readFileSync('src/app/AppShell.svelte','utf8');
 assert.match(rules,/match \/staffFeaturePolicySignals\/\{signalId\} \{\s*allow get: if signalId == 'current' && isAllActiveStaff\(\);\s*\}/);
 assert.doesNotMatch(rules,/match \/staffFeaturePolicies\//);
 assert.match(shell,/canViewSales=\{canAccessModule\(currentRole, 'sales'\)\}/);
 assert.match(shell,/snapshot\.metadata\.fromCache\|\|snapshot\.metadata\.hasPendingWrites/);
 assert.match(shell,/result\.revision!==revision/);
});
