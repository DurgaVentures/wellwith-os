import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLE_LABELS, canAccessModule, getAllowedModules, getRoleModules, isInventoryProjectionViewer } from '../src/permissions/rbac.ts';
test('all ten staff roles have inventory navigation, but only existing stock leadership gets full screen',()=>{
 const full=['super_admin','owner','manager','inventory_manager'];
 for(const role of Object.keys(ROLE_LABELS)){
  assert.equal(canAccessModule(role,'inventory'),true,role);
  assert.equal(getAllowedModules(role).filter(x=>x==='inventory').length,1,role);
  assert.equal(getRoleModules(role).filter(x=>x==='inventory').length,1,role);
  assert.equal(isInventoryProjectionViewer(role),!full.includes(role),role);
 }
 for(const role of ['customer','anonymous','inactive',null]) assert.equal(canAccessModule(role,'inventory'),false);
 for(const role of ['cashier','hr','marketing','telecaller','dispatch']) assert.equal(canAccessModule(role,'admin'),false);
});
