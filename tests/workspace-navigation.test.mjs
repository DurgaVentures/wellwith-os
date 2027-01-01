import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildSync} from 'esbuild';
import {test} from 'node:test';
const {outputFiles}=buildSync({stdin:{contents:"export * from './src/app/workspaceNavigation.ts';export * from './src/permissions/rbac.ts';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false});
const model=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
const {WORKSPACE_LINKS,WORKSPACES,workspaceLinksFor,workspaceGroupsFor,dailyActionsFor,mobileActionsFor,customerTabsFor,canAccessModule,getAllowedModules,ROLE_LABELS,matchesWorkspaceLink}=model;
const roles=Object.keys(ROLE_LABELS);
const shell=readFileSync('src/app/AppShell.svelte','utf8');
const loaders=[...shell.matchAll(/^    (\w+): \(\) => import\(/gm)].map(match=>match[1]);
test('exact 50 route keys, no duplicate routes or groups; original loaders intact',()=>{
 assert.equal(loaders.length,50);assert.equal(new Set(loaders).size,50);
 assert.deepEqual(WORKSPACE_LINKS.map(x=>x.key).sort(),loaders.sort());
 assert.deepEqual(WORKSPACES.map(x=>x.label),['Home & team','Sales','Customers','Orders','WhatsApp','Stock & supply','Finance','Growth & reports','Settings']);
});
test('all ten roles have only exact authorised routes, 4–6 unique daily actions and independently gated customer tabs',()=>{
 const expectedGroups=[9,9,8,5,4,6,4,3,6,6], groupCounts=[];
 const expectedDaily=[6,6,6,6,6,6,4,5,5,6];
 for(const [idx,role] of roles.entries()){
  const allowed=getAllowedModules(role),links=workspaceLinksFor(role),groups=workspaceGroupsFor(role),daily=dailyActionsFor(role),mobile=mobileActionsFor(role),tabs=customerTabsFor(role);
  groupCounts.push(groups.length);
  assert.equal(daily.length,expectedDaily[idx]);assert.equal(new Set(daily.map(x=>x.key)).size,daily.length);
  assert.equal(mobile.length,2);assert.notEqual(mobile[0].key,mobile[1].key);
  assert.deepEqual(groups.flatMap(g=>g.items),links);
  for(const x of [...links,...daily,...mobile,...tabs])assert.ok(allowed.includes(x.key),role+' '+x.key);
  assert.deepEqual(tabs.map(x=>x.key),['customers','customerStoreMembers','customerLedger'].filter(key=>canAccessModule(role,key)));
  assert.equal(links.filter(x=>['customers','customerStoreMembers','customerLedger'].includes(x.key)).length,Number(tabs.length>0));
  const alias={wallet:'staffAttendance',payslips:'staffAttendance',leaveRequests:'staffAttendance',holidayCalendar:'staffAttendance',announcements:'staffAttendance',attendanceCorrections:'staffAttendance',productCategories:'products',fulfilment:'appOrders',expensesMaster:'expenses'};
  for(const key of allowed){
   if(links.some(x=>x.key===key))continue;
   const parent=alias[key]??(['exhibition','exhibitionAnalytics','exhibitionPriceGuide'].includes(key)?links.find(x=>['exhibition','exhibitionAnalytics','exhibitionPriceGuide'].includes(x.key))?.key:['customers','customerStoreMembers','customerLedger'].includes(key)?tabs[0]?.key:undefined);
   assert.ok(parent&&links.some(x=>x.key===parent)&&canAccessModule(role,parent),role+' missing authorised parent for '+key);
  }
  if(tabs.length){const entry=links.find(x=>x.label==='Customer workspace');for(const tab of tabs)assert.ok(matchesWorkspaceLink(role,entry,tab.label));}
  assert.equal(links.some(x=>x.key==='partnersWorkspace'),role==='owner'||role==='super_admin');
  assert.equal(links.some(x=>x.key==='admin'),role==='super_admin');
  assert.equal(links.some(x=>x.key==='whatsappInbox'),canAccessModule(role,'whatsappInbox'));
 }
 assert.deepEqual(groupCounts,expectedGroups);
 assert.equal(workspaceLinksFor('telecaller').find(x=>x.key==='fulfilment').label,'Order tracking');
});
