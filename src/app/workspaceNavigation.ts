import {canAccessModule,type AppRole,type ModuleKey} from '../permissions/rbac';
import {staffPortalSidebarVisible,staffPortalSearchAliases} from '../modules/hr/staffPortalNavigation';
import {isExhibitionModule,preferredExhibitionModule} from '../modules/exhibition/exhibitionWorkspace';

export const WORKSPACES = [
 {label:'Home & team',icon:'⌂'},
 {label:'Sales',icon:'▤'},
 {label:'Exhibition',icon:'◇'},
 {label:'Customers',icon:'◎'},
 {label:'Orders',icon:'□'},
 {label:'WhatsApp',icon:'◉'},
 {label:'Stock & supply',icon:'▦'},
 {label:'Finance',icon:'₹'},
 {label:'Growth & reports',icon:'↗'},
 {label:'Settings',icon:'⚙'}
] as const;
export type WorkspaceName=typeof WORKSPACES[number]['label'];
export type WorkspaceLink={key:ModuleKey;label:string;group:WorkspaceName;aliases?:string};
export const WORKSPACE_LINKS:readonly WorkspaceLink[]=[
 {key:'dashboard',label:'Home',group:'Home & team',aliases:'dashboard'},
 {key:'partnersWorkspace',label:'Partners',group:'Home & team',aliases:'partners workspace'},
 {key:'staffAttendance',label:'My staff portal',group:'Home & team',aliases:'staff portal attendance'},
 {key:'hr',label:'HR & payroll',group:'Home & team'},
 {key:'attendancePeriodReview',label:'Attendance sign-off',group:'Home & team',aliases:'attendance period review'},
 {key:'shiftSchedules',label:'Shift calendar',group:'Home & team',aliases:'shift weekly off'},
 {key:'shiftAttendanceReview',label:'Attendance review',group:'Home & team',aliases:'shift aware attendance'},
 {key:'lunchAdmin',label:'Attendance & lunch',group:'Home & team',aliases:'staff attendance lunch'},
 {key:'wallet',label:'Staff wallet',group:'Home & team'},
 {key:'payslips',label:'Payslips',group:'Home & team'},
 {key:'leaveRequests',label:'Leave',group:'Home & team'},
 {key:'holidayCalendar',label:'Holidays',group:'Home & team'},
 {key:'announcements',label:'Announcements',group:'Home & team'},
 {key:'attendanceCorrections',label:'Punch corrections',group:'Home & team'},
 {key:'pos',label:'New sale',group:'Sales',aliases:'point of sale POS billing'},
 {key:'sales',label:'Sales register',group:'Sales'},
 {key:'salesReturns',label:'Returns & credit notes',group:'Sales',aliases:'sales returns'},
 {key:'gstInvoice',label:'Invoice & printer',group:'Sales',aliases:'GST invoice receipt'},
 {key:'exhibition',label:'Exhibition',group:'Exhibition',aliases:'exhibition management performance price guide'},
 {key:'exhibitionAnalytics',label:'Exhibition performance',group:'Exhibition'},
 {key:'exhibitionPriceGuide',label:'Exhibition price guide',group:'Exhibition'},
 {key:'customers',label:'Customer directory',group:'Customers',aliases:'customer CRM customer master'},
 {key:'customerStoreMembers',label:'App accounts',group:'Customers',aliases:'online store members PIN'},
 {key:'customerLedger',label:'Customer ledger',group:'Customers'},
 {key:'crm',label:'CRM & leads',group:'Customers'},
 {key:'lists',label:'Customer lists',group:'Customers'},
 {key:'appOrders',label:'Online orders',group:'Orders',aliases:'app orders dispatch fulfilment shipment labels'},
 {key:'fulfilment',label:'Online orders',group:'Orders',aliases:'app orders dispatch fulfilment shipment labels'},
 {key:'customerReorders',label:'Reorder requests',group:'Orders',aliases:'customer reorder queue'},
 {key:'customerSupport',label:'Support tickets',group:'Orders',aliases:'customer support tickets'},
 {key:'whatsapp',label:'WhatsApp hub',group:'WhatsApp'},
 {key:'whatsappInbox',label:'Inbox',group:'WhatsApp',aliases:'WhatsApp inbox messages'},
 {key:'products',label:'Products',group:'Stock & supply',aliases:'product master product categories'},
 {key:'productCategories',label:'Product categories',group:'Stock & supply',aliases:'category master'},
 {key:'inventory',label:'Stock',group:'Stock & supply',aliases:'inventory warehouses'},
 {key:'purchaseOrders',label:'Purchase orders',group:'Stock & supply'},
 {key:'purchases',label:'Receive stock / purchases',group:'Stock & supply',aliases:'goods receipt purchase register'},
 {key:'supplierMaster',label:'Suppliers',group:'Stock & supply',aliases:'supplier master'},
 {key:'supplierLedger',label:'Supplier ledger',group:'Stock & supply'},
 {key:'returns',label:'Purchase returns',group:'Stock & supply'},
 {key:'books',label:'Books & accounts',group:'Finance'},
 {key:'gstReports',label:'GST reports',group:'Finance'},
 {key:'expenses',label:'Expenses',group:'Finance',aliases:'expense master categories'},
 {key:'expensesMaster',label:'Expense categories',group:'Finance'},
 {key:'marketing',label:'Marketing',group:'Growth & reports'},
 {key:'salesRecommendations',label:'Offers & promotions',group:'Growth & reports'},
 {key:'reports',label:'Reports & analytics',group:'Growth & reports'},
 {key:'posAnalytics',label:'Sales analytics',group:'Growth & reports'},
 {key:'settings',label:'Business settings',group:'Settings'},
 {key:'admin',label:'Super Admin',group:'Settings'}
];
const byKey=new Map(WORKSPACE_LINKS.map(item=>[item.key,item]));
export const workspaceLink=(key:ModuleKey)=>byKey.get(key)!;
export const workspaceIcon=(group:WorkspaceName)=>WORKSPACES.find(item=>item.label===group)!.icon;
export const CUSTOMER_MODULES=['customers','customerStoreMembers','customerLedger'] as const;
export const isCustomerModule=(key:ModuleKey)=>CUSTOMER_MODULES.some(item=>item===key);
export const customerTabsFor=(role:AppRole)=>CUSTOMER_MODULES.filter(key=>canAccessModule(role,key)).map(workspaceLink);
const roleLink=(role:AppRole,item:WorkspaceLink)=>role==='telecaller'&&item.key==='fulfilment'?{...item,label:'Order tracking'}:item;
export function workspaceLinksFor(role:AppRole,generalSales=false):WorkspaceLink[]{
 const customerTabs=customerTabsFor(role);
 return WORKSPACE_LINKS.filter(item=>(canAccessModule(role,item.key)||(item.key==='sales'&&generalSales))&&staffPortalSidebarVisible(role,item.key)
  &&!(item.key==='expensesMaster'&&canAccessModule(role,'expenses'))
  &&!(item.key==='productCategories'&&canAccessModule(role,'products'))
  &&(!isExhibitionModule(item.key)||item.key===preferredExhibitionModule(role))
  &&(item.key!=='fulfilment'||!canAccessModule(role,'appOrders'))
  &&(!isCustomerModule(item.key)||item.key===customerTabs[0]?.key)
 ).map(item=>isCustomerModule(item.key)?{...item,label:'Customer workspace',aliases:customerTabs.map(tab=>tab.label+' '+(tab.aliases||'')).join(' ')}:isExhibitionModule(item.key)?{...item,label:'Exhibition',aliases:'exhibition management performance price guide'}:roleLink(role,item));
}
export const matchesWorkspaceLink=(role:AppRole,item:WorkspaceLink,search:string)=>`${item.label} ${item.group} ${item.aliases||''} ${staffPortalSearchAliases(role,item.key)}`.toLowerCase().includes(search.trim().toLowerCase());
export const workspaceGroupsFor=(role:AppRole,generalSales=false)=>{const links=workspaceLinksFor(role,generalSales);return WORKSPACES.map(group=>({...group,items:links.filter(item=>item.group===group.label)})).filter(group=>group.items.length);};
const DAILY:Record<AppRole,readonly ModuleKey[]>={
 super_admin:['pos','appOrders','whatsappInbox','inventory','customers','books'],
 owner:['pos','appOrders','whatsappInbox','inventory','customers','books'],
 manager:['pos','appOrders','inventory','customers','whatsappInbox','crm'],
 cashier:['pos','sales','whatsappInbox','crm','inventory','staffAttendance'],
 inventory_manager:['inventory','products','purchaseOrders','purchases','supplierMaster','fulfilment'],
 accounts:['books','sales','customerLedger','supplierLedger','expenses','gstReports'],
 dispatch:['appOrders','inventory','staffAttendance','wallet'],
 hr:['hr','attendancePeriodReview','shiftSchedules','shiftAttendanceReview','staffAttendance'],
 marketing:['whatsappInbox','marketing','crm','customers','staffAttendance'],
 telecaller:['crm','whatsappInbox','pos','fulfilment','inventory','staffAttendance']
};
export function dailyActionsFor(role:AppRole){return DAILY[role].filter(key=>canAccessModule(role,key)).map(key=>{const item=roleLink(role,workspaceLink(key));return {...item,icon:workspaceIcon(item.group)};});}
export function mobileActionsFor(role:AppRole){
 const daily=dailyActionsFor(role);const first=daily[0];const second=daily.find(item=>item.key!==first.key&&(item.key==='whatsappInbox'||item.key==='inventory'))??daily[1];return [first,second];
}
