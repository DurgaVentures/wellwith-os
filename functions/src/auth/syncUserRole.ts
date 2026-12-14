import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { mergeRoleClaim, resolveActiveRole } from './roleClaims.js';

/**
 * Mirrors the latest active WELLWITH user role into Firebase Auth custom
 * claims. It deliberately reads the current document rather than trusting an
 * event snapshot, so delayed/retried events cannot restore an obsolete role.
 *
 * This trigger does not change Firestore rules or client authorization.
 */
export const syncUserRoleClaims = onDocumentWritten(
  {
    document: 'users/{uid}',
    region: 'asia-south1',
    retry: true
  },
  async (event) => {
    const uid = event.params.uid;
    const profileSnapshot = await getFirestore().collection('users').doc(uid).get();
    const profile = profileSnapshot.exists
      ? profileSnapshot.data() as Record<string, unknown>
      : undefined;

    const auth = getAuth();
    const user = await auth.getUser(uid);
    const role = user.disabled ? null : resolveActiveRole(profile);
    const nextClaims = mergeRoleClaim(
      user.customClaims as Record<string, unknown> | undefined,
      role
    );

    const currentRole = user.customClaims?.role;
    const nextRole = nextClaims.role;
    const claimsChanged = currentRole !== nextRole
      || (role === null && Object.prototype.hasOwnProperty.call(user.customClaims || {}, 'role'));

    if (!claimsChanged) {
      logger.debug('WELLWITH role claim already current', { uid, role });
      return;
    }

    await auth.setCustomUserClaims(uid, nextClaims);
    logger.info('WELLWITH role claim synchronized', {
      uid,
      role: role ?? null,
      removed: role === null
    });
  }
);
