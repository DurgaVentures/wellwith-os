import {canAccessModule,type AppRole,type ModuleKey} from '../../permissions/rbac';

export const staffPortalLinks: ReadonlyArray<{key:ModuleKey;label:string;aliases:string}> = [
  {key:'staffAttendance',label:'Staff Portal',aliases:'attendance punch staff portal'},
  {key:'payslips',label:'Payslips',aliases:'my payslips salary slips'},
  {key:'wallet',label:'Staff wallet',aliases:'my staff wallet'},
  {key:'leaveRequests',label:'Leave',aliases:'leave management leave requests'},
  {key:'attendanceCorrections',label:'Punch corrections',aliases:'attendance corrections missed punch'},
  {key:'holidayCalendar',label:'Holidays',aliases:'holiday calendar'},
  {key:'announcements',label:'Announcements',aliases:'announcements team updates'}
];
export const isStaffPortalModule=(key:ModuleKey)=>staffPortalLinks.some(link=>link.key===key);
export function staffPortalLinksFor(role:AppRole){return staffPortalLinks.filter(item=>canAccessModule(role,item.key));}
export function staffPortalSidebarVisible(role:AppRole,key:ModuleKey){
  return !(key!=='staffAttendance'&&isStaffPortalModule(key)&&canAccessModule(role,'staffAttendance'));
}
export function staffPortalActive(role:AppRole|null,active:ModuleKey,key:ModuleKey){
  return active===key||(!!role&&key==='staffAttendance'&&canAccessModule(role,key)&&isStaffPortalModule(active)&&canAccessModule(role,active));
}
export function staffPortalSearchAliases(role:AppRole|null,key:ModuleKey){
  return role&&key==='staffAttendance'?staffPortalLinksFor(role).map(item=>item.aliases).join(' '):'';
}
