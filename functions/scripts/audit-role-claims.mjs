import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const projectId = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || 'wellwithosnew';
initializeApp({ credential: applicationDefault(), projectId });

const auth = getAuth();
const db = getFirestore();
const validRoles = new Set([
  'super_admin', 'owner', 'manager', 'cashier', 'inventory_manager',
  'accounts', 'dispatch', 'hr', 'marketing', 'telecaller'
]);
const authUids = new Set();

async function* allAuthUsers() {
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    for (const user of page.users) yield user;
    pageToken = page.pageToken;
  } while (pageToken);
}

const counts = {
  authUsers: 0,
  profileDocs: 0,
  activeProfiles: 0,
  validActiveRoles: 0,
  missingProfiles: 0,
  inactiveProfiles: 0,
  invalidRoles: 0,
  missingClaims: 0,
  mismatchedClaims: 0,
  extraClaimsWithoutActiveProfile: 0,
  profileDocsWithoutAuthUsers: 0
};
const findingsByType = {};

for await (const user of allAuthUsers()) {
  authUids.add(user.uid);
  counts.authUsers += 1;
  const snapshot = await db.collection('users').doc(user.uid).get();
  if (!snapshot.exists) {
    counts.missingProfiles += 1;
    findingsByType.missing_profile = (findingsByType.missing_profile || 0) + 1;
    if (Object.prototype.hasOwnProperty.call(user.customClaims || {}, 'role')) {
      counts.extraClaimsWithoutActiveProfile += 1;
      findingsByType.claim_present_without_profile = (findingsByType.claim_present_without_profile || 0) + 1;
    }
    continue;
  }

  const profile = snapshot.data() || {};
  const role = profile.role;
  if (profile.status !== 'active') {
    counts.inactiveProfiles += 1;
    if (Object.prototype.hasOwnProperty.call(user.customClaims || {}, 'role')) {
      counts.extraClaimsWithoutActiveProfile += 1;
      findingsByType.claim_present_but_profile_inactive = (findingsByType.claim_present_but_profile_inactive || 0) + 1;
    }
    continue;
  }

  counts.activeProfiles += 1;
  if (typeof role !== 'string' || !validRoles.has(role)) {
    counts.invalidRoles += 1;
    findingsByType.invalid_active_profile_role = (findingsByType.invalid_active_profile_role || 0) + 1;
    continue;
  }

  counts.validActiveRoles += 1;
  const claimRole = user.customClaims?.role;
  if (claimRole === undefined) {
    counts.missingClaims += 1;
    findingsByType.missing_role_claim = (findingsByType.missing_role_claim || 0) + 1;
  } else if (claimRole !== role) {
    counts.mismatchedClaims += 1;
    findingsByType.role_mismatch = (findingsByType.role_mismatch || 0) + 1;
  }
}

const profiles = await db.collection('users').get();
counts.profileDocs = profiles.size;
for (const profileDoc of profiles.docs) {
  if (!authUids.has(profileDoc.id)) {
    counts.profileDocsWithoutAuthUsers += 1;
    findingsByType.profile_without_auth_user = (findingsByType.profile_without_auth_user || 0) + 1;
  }
}

const report = {
  mode: 'READ_ONLY_AUDIT',
  projectId,
  generatedAt: new Date().toISOString(),
  note: 'No Authentication custom claims or Firestore documents were modified.',
  counts,
  findingsByType
};
console.log(JSON.stringify(report, null, 2));
