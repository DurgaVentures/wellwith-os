import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import { mergeRoleClaim, resolveActiveRole } from './roleClaims.js';

/**
 * Reconciles only the authenticated caller's role claim from the authoritative
 * Firestore profile. The client cannot supply a UID or role.
 */
export const ensureMyRoleClaim = onCall(
  { cors: callableCors, region: 'asia-south1', serviceAccount: 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com' },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to WELLWITH OS first.');

    const [profileSnapshot, authUser] = await Promise.all([
      getFirestore().collection('users').doc(uid).get(),
      getAuth().getUser(uid)
    ]);

    const profile = profileSnapshot.exists
      ? profileSnapshot.data() as Record<string, unknown>
      : undefined;
    const role = authUser.disabled ? null : resolveActiveRole(profile);

    if (!role) {
      throw new HttpsError(
        'failed-precondition',
        'Your WELLWITH OS profile is inactive or has an unsupported role.'
      );
    }

    const currentClaims = authUser.customClaims as Record<string, unknown> | undefined;
    const nextClaims = mergeRoleClaim(currentClaims, role);
    const changed = currentClaims?.role !== role;

    if (changed) await getAuth().setCustomUserClaims(uid, nextClaims);

    return { role, updated: changed };
  }
);
