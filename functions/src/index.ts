import { initializeApp } from 'firebase-admin/app';
import { syncUserRoleClaims } from './auth/syncUserRole.js';
import { ensureMyRoleClaim } from './auth/ensureMyRoleClaim.js';

initializeApp();

export { syncUserRoleClaims, ensureMyRoleClaim };
