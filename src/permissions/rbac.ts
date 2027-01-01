/**
 * WELLWITH OS role-based module access (client-side policy).
 * Firestore Security Rules must mirror this matrix before staff accounts
 * are enabled. This file is not a substitute for database authorization.
 */

export type AppRole =
  | 'super_admin'
  | 'owner'
  | 'manager'
  | 'cashier'
  | 'inventory_manager'
  | 'accounts'
  | 'dispatch'
  | 'hr'
  | 'marketing'
  | 'telecaller';

export type ModuleKey =
  | 'dashboard' | 'partnersWorkspace' | 'whatsapp' | 'whatsappInbox' | 'salesRecommendations' | 'customerStoreMembers' | 'customerSupport' | 'customerReorders' | 'appOrders' | 'pos' | 'sales' | 'exhibitionPriceGuide' | 'exhibitionAnalytics' | 'gstInvoice' | 'customers' | 'posAnalytics' | 'gstReports'
  | 'productCategories' | 'lists' | 'customerLedger' | 'supplierMaster' | 'supplierLedger' | 'returns' | 'products' | 'crm' | 'books'
  | 'inventory' | 'fulfilment' | 'purchases' | 'purchaseOrders' | 'salesReturns' | 'expenses' | 'expensesMaster' | 'hr'
  | 'marketing' | 'reports' | 'settings' | 'admin' | 'exhibition' | 'wallet' | 'staffAttendance' | 'leaveRequests' | 'lunchAdmin' | 'attendanceCorrections' | 'attendancePeriodReview' | 'shiftSchedules' | 'shiftAttendanceReview' | 'payslips' | 'holidayCalendar' | 'announcements';

export const ROLE_LABELS: Record<AppRole, string> = {
  super_admin: 'Super Admin',
  owner: 'Owner',
  manager: 'Manager',
  cashier: 'Cashier',
  inventory_manager: 'Inventory Manager',
  accounts: 'Accounts',
  dispatch: 'Dispatch',
  hr: 'HR',
  marketing: 'Marketing',
  telecaller: 'Telecaller'
};

export const ROLE_DESCRIPTIONS: Record<AppRole, string> = {
  super_admin: 'Full application administration and protected system controls.',
  owner: 'Full business oversight and access to all operational and finance modules. Super Admin controls remain restricted.',
  manager: 'Day-to-day store operations, sales supervision, inventory, customer capture and campaign oversight.',
  cashier: 'Point of Sale, sales register, receipt printing, shared WhatsApp inbox and operational CRM leads.',
  inventory_manager: 'Product Master, stock, purchasing, supplier records and purchase returns.',
  accounts: 'Sales and supplier ledgers, expenses, books, GST and financial reports.',
  dispatch: 'Fulfilment and dispatch workspace with read-only inventory availability; no stock adjustments or cost/movement access.',
  hr: 'Employee records, attendance, payroll and payslips.',
  marketing: 'Campaign management, CRM/lead workspace and marketing reports.',
  telecaller: 'CRM lead capture, universal POS access, and read-only tracking for own attributed online orders. Inventory changes and dispatch edits remain restricted.'
};

const allBusinessModules: ModuleKey[] = [
  'dashboard', 'whatsapp', 'whatsappInbox', 'customerStoreMembers', 'customerSupport', 'customerReorders', 'appOrders', 'exhibitionPriceGuide', 'staffAttendance', 'payslips', 'leaveRequests', 'holidayCalendar', 'announcements', 'attendanceCorrections', 'pos', 'sales', 'exhibitionAnalytics', 'salesReturns', 'customers', 'gstInvoice', 'posAnalytics',
  'customerLedger', 'supplierMaster', 'supplierLedger', 'crm', 'products', 'productCategories', 'inventory',
  'purchases', 'purchaseOrders', 'returns', 'fulfilment', 'books', 'gstReports', 'expenses', 'expensesMaster', 'hr',
  'marketing', 'reports', 'settings', 'exhibition'
];

const roleModules: Record<AppRole, readonly ModuleKey[]> = {
  super_admin: [...allBusinessModules, 'partnersWorkspace', 'lists', 'salesRecommendations', 'customerSupport', 'admin', 'wallet', 'payslips', 'lunchAdmin', 'attendanceCorrections', 'attendancePeriodReview', 'shiftSchedules', 'shiftAttendanceReview'],
  owner: [...allBusinessModules, 'partnersWorkspace', 'lists', 'salesRecommendations', 'customerSupport', 'wallet', 'payslips', 'attendanceCorrections', 'attendancePeriodReview', 'shiftSchedules', 'shiftAttendanceReview'],
  manager: [
    'dashboard', 'whatsapp', 'whatsappInbox', 'customerStoreMembers', 'customerSupport', 'appOrders', 'exhibitionPriceGuide', 'staffAttendance', 'payslips', 'leaveRequests', 'pos', 'sales', 'exhibitionAnalytics', 'salesReturns', 'customers', 'gstInvoice', 'posAnalytics',
    'customerLedger', 'customerReorders', 'products', 'productCategories', 'inventory', 'purchases', 'purchaseOrders', 'supplierMaster', 'returns',
    'fulfilment', 'expenses', 'expensesMaster', 'marketing', 'reports', 'crm', 'exhibition', 'wallet', 'holidayCalendar', 'announcements'
  ],
  cashier: ['payslips', 'dashboard', 'crm', 'whatsappInbox', 'exhibitionPriceGuide', 'staffAttendance', 'leaveRequests', 'attendanceCorrections', 'pos', 'sales', 'exhibitionAnalytics', 'gstInvoice', 'wallet', 'holidayCalendar', 'announcements'],
  inventory_manager: ['payslips', 
    'dashboard', 'pos', 'staffAttendance', 'leaveRequests', 'attendanceCorrections', 'exhibitionAnalytics', 'products', 'productCategories', 'inventory', 'purchases', 'purchaseOrders', 'supplierMaster', 'returns', 'fulfilment', 'wallet', 'holidayCalendar', 'announcements'
  ],
  accounts: ['payslips', 
    'dashboard', 'pos', 'staffAttendance', 'leaveRequests', 'attendanceCorrections', 'sales', 'exhibitionAnalytics', 'salesReturns', 'customers', 'gstInvoice', 'customerLedger',
    'supplierMaster', 'supplierLedger', 'purchases', 'purchaseOrders', 'returns', 'books', 'gstReports',
    'expenses', 'expensesMaster', 'reports', 'wallet', 'holidayCalendar', 'announcements'
  ],
  dispatch: ['payslips', 'dashboard', 'pos', 'staffAttendance', 'leaveRequests', 'attendanceCorrections', 'fulfilment', 'appOrders', 'inventory', 'wallet', 'holidayCalendar', 'announcements'],
  hr: ['payslips', 'dashboard', 'pos', 'hr', 'staffAttendance', 'leaveRequests', 'attendanceCorrections', 'attendancePeriodReview', 'shiftSchedules', 'shiftAttendanceReview', 'wallet', 'holidayCalendar', 'announcements'],
  marketing: ['payslips', 'dashboard', 'pos', 'staffAttendance', 'leaveRequests', 'attendanceCorrections', 'marketing', 'crm', 'customers', 'whatsapp', 'whatsappInbox', 'wallet', 'holidayCalendar', 'announcements'],
  telecaller: ['payslips', 'dashboard', 'staffAttendance', 'leaveRequests', 'attendanceCorrections', 'crm', 'whatsapp', 'whatsappInbox', 'pos', 'inventory', 'fulfilment', 'wallet', 'holidayCalendar', 'announcements']
};

export function isAppRole(value: unknown): value is AppRole {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ROLE_LABELS, value);
}

export function canAccessModule(role: unknown, module: ModuleKey): boolean {
  if (!isAppRole(role)) return false;
  return module === 'inventory' || roleModules[role].includes(module);
}

export function getAllowedModules(role: unknown): ModuleKey[] {
  if (!isAppRole(role)) return [];
  return [...new Set<ModuleKey>([...roleModules[role], 'inventory'])];
}

export function getRoleLabel(role: unknown): string {
  return isAppRole(role) ? ROLE_LABELS[role] : 'Unassigned';
}

export function getRoleModules(role: AppRole): readonly ModuleKey[] {
  return [...new Set<ModuleKey>([...roleModules[role], 'inventory'])];
}

/** Quantity-only inventory is available to every active staff role; existing financial/stock management stays restricted. */
export function isInventoryProjectionViewer(role: unknown): boolean {
  return isAppRole(role) && !['super_admin', 'owner', 'manager', 'inventory_manager'].includes(role);
}
