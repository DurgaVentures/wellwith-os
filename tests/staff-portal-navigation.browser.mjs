import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const shell=readFileSync('src/app/AppShell.svelte','utf8');
const attendance=readFileSync('src/modules/hr/StaffAttendance.svelte','utf8');
assert.ok(readFileSync('src/app/workspaceNavigation.ts','utf8').includes('staffPortalSidebarVisible(role,item.key)'));
assert.ok(shell.includes('<StaffPortalNav role={currentRole} {active} onNavigate={selectModule}/>'));
assert.ok(shell.includes('if (currentRole && canSelectModule(currentRole, key))'));assert.ok(shell.includes("return canAccessModule(role,key)||(key==='sales'&&generalSales&&role===currentRole);"),'only the secured general sales guard extends existing role navigation');
assert.ok(shell.includes("window.addEventListener('wellwith:navigate-module', handleModuleNavigation)"));
const children=['payslips','wallet','leaveRequests','attendanceCorrections','holidayCalendar','announcements'];
for(const child of children){assert.ok(attendance.includes("{key:'"+child+"'"));assert.ok(shell.includes(child+': () => import('));}
assert.ok(attendance.includes('shortcuts.filter(item=>canAccessModule(role,item.key))'));
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5187,strictPort:true},plugins:[{name:'staff-nav-fixture',enforce:'pre',transform(_source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Nav from './modules/hr/StaffPortalNav.svelte';import {staffPortalSidebarVisible,staffPortalActive,staffPortalSearchAliases,staffPortalLinksFor} from './modules/hr/staffPortalNavigation';import {canAccessModule} from './permissions/rbac';import './styles/global.css';
 const role=new URLSearchParams(location.search).get('role')||'owner';
 const children=['staffAttendance','payslips','wallet','leaveRequests','attendanceCorrections','holidayCalendar','announcements'];
 const admin=['hr','attendancePeriodReview','shiftSchedules','shiftAttendanceReview','lunchAdmin'];
 window.__policy={sidebar:children.filter(k=>canAccessModule(role,k)&&staffPortalSidebarVisible(role,k)),links:staffPortalLinksFor(role).map(x=>x.key),allowed:children.filter(k=>canAccessModule(role,k)),admin:admin.filter(k=>canAccessModule(role,k)),preserved:admin.filter(k=>canAccessModule(role,k)&&staffPortalSidebarVisible(role,k)),highlight:staffPortalActive(role,'wallet','staffAttendance'),aliases:staffPortalSearchAliases(role,'staffAttendance')};
 mount(Nav,{target:document.getElementById('app'),props:{role,active:'wallet',onNavigate:key=>{window.__selected=key;}}});`;
}},svelte()]});await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 for(const width of [320,390,768,1280])for(const role of ['super_admin','owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller']){
  const p=await browser.newPage({viewport:{width,height:844}});await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5187/?role='+role);
  const nav=p.getByRole('navigation',{name:'Staff Portal navigation'});await nav.waitFor();
  const policy=await p.evaluate(()=>window.__policy);
  assert.deepEqual(policy.sidebar,['staffAttendance']);assert.deepEqual(policy.links,policy.allowed);assert.deepEqual(policy.admin,policy.preserved);assert.ok(policy.highlight);
  assert.equal(policy.links.includes('attendanceCorrections'),role!=='manager');
  assert.equal(policy.aliases.includes('missed punch'),role!=='manager');
  assert.equal(await nav.getByRole('button').count(),policy.allowed.length);
  assert.equal(await nav.getByRole('button',{name:'Staff wallet',exact:true}).getAttribute('aria-current'),'page');
  const buttons=nav.getByRole('button');for(let i=0;i<policy.links.length;i++){await buttons.nth(i).click();assert.equal(await p.evaluate(()=>window.__selected),policy.links[i]);}
  assert.ok(await nav.evaluate(n=>n.scrollWidth<=n.clientWidth+1),role+' navigation overflow '+width);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),role+' document overflow '+width);
  await p.close();console.log('PASS',width,role,'role-preserving navigation and original destinations');
 }
}finally{await browser.close();await vite.close();}
