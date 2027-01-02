import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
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
 assert.deepEqual(WORKSPACES.map(x=>x.label),['Home & team','Sales','Exhibition','Customers','Orders','WhatsApp','Stock & supply','Finance','Growth & reports','Settings']);
});
test('all ten roles have only exact authorised routes, 4–6 unique daily actions and independently gated customer tabs',()=>{
 const expectedGroups=[10,10,9,6,5,7,4,3,6,6], groupCounts=[];
 const expectedDaily=[6,6,6,6,6,6,4,5,5,6];
 for(const [idx,role] of roles.entries()){
  const allowed=getAllowedModules(role),links=workspaceLinksFor(role),groups=workspaceGroupsFor(role),daily=dailyActionsFor(role),mobile=mobileActionsFor(role),tabs=customerTabsFor(role);
  groupCounts.push(groups.length);
  const expectedExhibition=['exhibition','exhibition','exhibition','exhibitionAnalytics','exhibitionAnalytics','exhibitionAnalytics',null,null,null,null][idx];
  const exhibitionRoutes=links.filter(x=>['exhibition','exhibitionAnalytics','exhibitionPriceGuide'].includes(x.key));
  assert.deepEqual(exhibitionRoutes.map(x=>x.key),expectedExhibition?[expectedExhibition]:[]);
  assert.deepEqual(groups.filter(x=>x.label==='Exhibition').map(x=>x.items.map(i=>i.key)),expectedExhibition?[[expectedExhibition]]:[]);
  assert.ok(exhibitionRoutes.every(x=>x.group==='Exhibition'&&x.label==='Exhibition'));
  assert.ok(!groups.find(x=>x.label==='Sales')?.items.some(x=>x.key.startsWith('exhibition')));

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

test('Compact dashboard changes only presentation; exact data/cache and role-aware component script retained',()=>{
 const dashboard=readFileSync('src/modules/dashboard/Dashboard.svelte','utf8');
 assert.equal(createHash('sha256').update(dashboard.split('</script>',1)[0].replace(" import WorkspaceIcon from '../../components/WorkspaceIcon.svelte';\n",'').replace(',onDuesNavigate,showLegacyDashboard',',showLegacyDashboard').replace('onDuesNavigate?:()=>void;','')).digest('hex'),'b521c3a85efdcdddeb9f50ae13182b984119cc0d2c05cca00a724b20bef72aad');
 assert.match(dashboard,/<span class="workspace-name">\{group.title\}<\/span>/);
 assert.match(dashboard,/\.workspace-name\{[^}]+overflow-wrap:normal;word-break:normal;hyphens:none/);
 assert.match(dashboard,/\.cashier-compact :global\(\.shift-heading\)/);
 assert.match(dashboard,/\.action-strip button\{display:grid;grid-template-columns:auto minmax\(0,1fr\) auto/);
 assert.match(dashboard,/repeat\(auto-fit,minmax\(min\(100%,max\(8\.5rem,calc\(\(100% - 8px\)\/2\)\)\),1fr\)\)/);
 assert.ok(dashboard.indexOf('aria-label="Today overview"')<dashboard.indexOf('aria-label="Quick actions"'));
 assert.ok(dashboard.includes('class="operations-grid"'));assert.ok(dashboard.includes('--calm-sage:#34664c'));
 assert.match(shell,/desktop-module-search[^>]+onclick=\{openModuleSearch\}/);assert.match(shell,/function openModuleSearch\(\)[\s\S]*openMobileNav\(\);[\s\S]*moduleSearchInput\?\.focus\(\)/);
 const styles=readFileSync('src/styles/mobile-foundation.css','utf8');
 assert.match(styles,/\.mobile-bottom-nav \{[\s\S]*?position: fixed;[\s\S]*?env\(safe-area-inset-bottom/);
});

test('Customer ledger dues list uses completed outstanding amounts, not credits, before pagination; normal route remains alphabetical',async()=>{
 const {outputFiles}=buildSync({stdin:{contents:"export * from './src/modules/customers/customerLedgerBalances.ts';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false});
 const {customerOutstandingIndex,filterLedgerCustomers,balanceDue,customerCredit}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
 const customers=Array.from({length:26},(_,i)=>({id:'c'+i,name:'Customer '+String(i).padStart(2,'0'),mobile:'987650'+String(i).padStart(4,'0'),mobileNormalized:'987650'+String(i).padStart(4,'0'),gstin:'',city:'Mangalore'}));
 const sale=(c,overrides={})=>({customerId:c.id,customerMobile:c.mobile,status:'completed',paymentMode:'credit',total:200,paidAmount:0,balanceDue:200,creditNoteAmount:0,customerCreditBalance:0,...overrides});
 const credit=sale(customers[0],{total:100,paidAmount:150,balanceDue:0,customerCreditBalance:50});
 const cancelled=sale(customers[1],{status:'cancelled',balanceDue:50000});
 const zero=sale(customers[2],{balanceDue:0});
 const one=sale(customers[25],{balanceDue:1400,total:1500,paidAmount:100});
 const index=customerOutstandingIndex(customers,[credit,cancelled,zero,one]);
 assert.deepEqual(filterLedgerCustomers(customers,index,true,'').map(c=>c.id),['c25']);assert.equal(index.get('c25'),1400);assert.equal(index.get('c1'),0);assert.equal(customerCredit(credit),50);assert.equal(balanceDue(credit),0);
 assert.deepEqual(filterLedgerCustomers(customers,index,false,'').map(c=>c.id),customers.map(c=>c.id));
 assert.equal(filterLedgerCustomers(customers,index,true,'Customer 00').length,0);
 const many=customers.map((c,i)=>sale(c,{balanceDue:(i+1)*10}));many.push(sale(customers[24],{customerId:'',customerMobile:'+91 '+customers[24].mobile,balanceDue:2000}));
 const larger=customerOutstandingIndex(customers,many),ranked=filterLedgerCustomers(customers,larger,true,'');
 assert.equal(larger.get('c24'),2250);assert.equal(larger.get('c25'),260);assert.equal(ranked[0].id,'c24');assert.equal(ranked[1].id,'c25');assert.equal(ranked.slice(12,24).length,12);assert.equal(ranked[25].id,'c0');
 const legacy=sale(customers[3],{total:900,paidAmount:200,creditNoteAmount:100,balanceDue:NaN});assert.equal(balanceDue(legacy),600);
 const ledger=readFileSync('src/modules/customers/CustomerLedger.svelte','utf8');assert.match(ledger,/collection\(db!,'customers'\)/);assert.match(ledger,/collection\(db!,'sales'\),orderBy\('createdAt','desc'\),limit\(1000\)/);assert.match(ledger,/collection\(db!,'customerReceipts'\),orderBy\('createdAt','desc'\),limit\(2000\)/);assert.match(ledger,/collection\(db!,'customerCreditNotes'\),orderBy\('createdAt','desc'\),limit\(2000\)/);
 assert.match(ledger,/visibleCustomers=\$derived\(filteredCustomers\.slice/);assert.match(shell,/onDuesNavigate=\{\(\) => \{if\(canAccessModule\(currentRole,'sales'\)&&canAccessModule\(currentRole,'customerLedger'\)\)/);
});

test('Customer memory cache is verified single-actor, scoped, defensive-copy, bounded TTL, deduplicated and rejects stale completion',async()=>{
 const {outputFiles}=buildSync({stdin:{contents:"export * from './src/services/firebase/customerWorkspaceReadCache.ts';export * from './src/modules/customers/customerDirectoryProjection.ts';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false});
 const {createCustomerWorkspaceReadCache,StaleCustomerRead,projectCustomerDirectory,shouldQuietlyRefresh,customerReadDenied}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
 let now=1000,count=0;const cache=createCustomerWorkspaceReadCache(60000,()=>now),a={uid:'A',role:'owner'},b={uid:'A',role:'accounts'},c={uid:'C',role:'owner'};
 const read=async()=>{count++;return [{name:'Fixture'}];};
 await assert.rejects(cache.load(a,'directory',read),StaleCustomerRead);assert.equal(count,0);
 cache.setSession(a);let release;const pending=()=>{count++;return new Promise(resolve=>release=resolve);};
 const left=cache.load(a,'directory',pending),right=cache.load(a,'directory',pending);assert.equal(count,1);release([{name:'Fixture'}]);const [first,second]=await Promise.all([left,right]);first.value[0].name='Mutated';assert.equal(second.value[0].name,'Fixture');
 assert.equal((await cache.load(a,'directory',read)).value[0].name,'Fixture');assert.equal(count,1);
 assert.equal(cache.peek(a,'ledger'),null);await cache.load(a,'ledger',read);await cache.load(a,'members',read);assert.equal(count,3);
 now+=31000;assert.equal(shouldQuietlyRefresh(1000,now),true);assert.ok(cache.peek(a,'directory'));await cache.load(a,'directory',read,true);assert.equal(count,4);
 now+=60001;assert.equal(cache.peek(a,'directory'),null);await cache.load(a,'directory',read);assert.equal(count,5);
 const delayed=cache.load(a,'directory',pending,true);cache.setSession(b);release([{name:'Old owner data'}]);await assert.rejects(delayed,StaleCustomerRead);assert.equal(cache.peek(b,'directory'),null);assert.equal(cache.peek(a,'directory'),null);
 const delayed2=cache.load(b,'ledger',pending);cache.invalidate();release([{name:'Old debt'}]);await assert.rejects(delayed2,StaleCustomerRead);assert.equal(cache.peek(b,'ledger'),null);
 await cache.load(b,'directory',read);cache.setSession(c);assert.equal(cache.peek(c,'directory'),null);
 cache.setSession(null);assert.equal(cache.peek(c,'directory'),null);
 const projected=projectCustomerDirectory('c',{name:'Fixture',pin:'0000',pinHash:'secret',temporaryPin:'1234',token:'sensitive',whatsappOrderEnrollment:{secret:'x'}});
 assert.ok(!('pin' in projected)&&!('pinHash' in projected)&&!('temporaryPin' in projected)&&!('token' in projected)&&!('whatsappOrderEnrollment' in projected));assert.equal(projected.name,'Fixture');assert.equal(customerReadDenied({code:'functions/permission-denied'}),true);assert.equal(customerReadDenied({code:'firestore/unauthenticated'}),true);assert.equal(customerReadDenied({code:'functions/unavailable'}),false);
});
