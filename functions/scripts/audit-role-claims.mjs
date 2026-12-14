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
const findings = [];

for await (const user of allAuthUsers()) {
  authUids.add(user.uid);
  counts.authUsers += 1;
  const snapshot = await db.collection('users').doc(user.uid).get();
  if (!snapshot.exists) {
    counts.missingProfiles += 1;
    findings.push({ uid: user.uid, finding: 'missing_profile', claimRole: user.customClaims?.role ?? null });
    continue;
  }

  const profile = snapshot.data() || {};
  const role = profile.role;
  if (profile.status !== 'active') {
    counts.inactiveProfiles += 1;
    if (Object.prototype.hasOwnProperty.call(user.customClaims || {}, 'role')) {
      counts.extraClaimsWithoutActiveProfile += 1;
      findings.push({ uid: user.uid, finding: 'claim_present_but_profile_inactive', profileStatus: profile.status ?? null, claimRole: user.customClaims.role });
    }
    continue;
  }

  counts.activeProfiles += 1;
  if (typeof role !== 'string' || !validRoles.has(role)) {
    counts.invalidRoles += 1;
    findings.push({ uid: user.uid, finding: 'invalid_active_profile_role', profileRole: role ?? null, claimRole: user.customClaims?.role ?? null });
    continue;
  }

  counts.validActiveRoles += 1;
  const claimRole = user.customClaims?.role;
  if (claimRole === undefined) {
    counts.missingClaims += 1;
    findings.push({ uid: user.uid, finding: 'missing_role_claim', profileRole: role });
  } else if (claimRole !== role) {
    counts.mismatchedClaims += 1;
    findings.push({ uid: user.uid, finding: 'role_mismatch', profileRole: role, claimRole });
  }
}

const profiles = await db.collection('users').get();
counts.profileDocs = profiles.size;
for (const profileDoc of profiles.docs) {
  if (!authUids.has(profileDoc.id)) {
    counts.profileDocsWithoutAuthUsers += 1;
    findings.push({ uid: profileDoc.id, finding: 'profile_without_auth_user' });
  }
}

const report = {
  mode: 'READ_ONLY_AUDIT',
  projectId,
  generatedAt: new Date().toISOString(),
  note: 'No Authentication custom claims or Firestore documents were modified.',
  counts,
  findings
};
console.log(JSON.stringify(report, null, 2));
