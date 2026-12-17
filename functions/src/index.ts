import { initializeApp } from 'firebase-admin/app';
import { syncUserRoleClaims } from './auth/syncUserRole.js';
import { ensureMyRoleClaim } from './auth/ensureMyRoleClaim.js';
import { saveEmployeeSchedule } from './hr/saveEmployeeSchedule.js';
import { recordStaffAttendance } from './hr/recordStaffAttendance.js';
import { manageHrRecords } from './hr/manageHrRecords.js';
import { managePayrollRecords } from './hr/managePayrollRecords.js';
import { checkCustomerStoreMobile, setupExistingCustomerPin, customerStoreLogin, registerNewCustomerStore, changeCustomerStorePin, getCustomerStoreData, submitCustomerReorder, manageCustomerReorderQueue } from './customerStore/access.js';

initializeApp();

export { syncUserRoleClaims, ensureMyRoleClaim, saveEmployeeSchedule, recordStaffAttendance, manageHrRecords, managePayrollRecords, checkCustomerStoreMobile, setupExistingCustomerPin, customerStoreLogin, registerNewCustomerStore, changeCustomerStorePin, getCustomerStoreData, submitCustomerReorder, manageCustomerReorderQueue };
