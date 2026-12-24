# Staff profile administration migration — review only

## Scope
The existing Super Admin UI links an existing Firebase Auth UID to a staff profile, or edits non-root staff metadata, role and active/inactive status. Both operations write a matching immutable audit log. The proposed callable preserves this atomic Firestore boundary but is now proposed for registration in the Functions entry point following the owner's explicit approval on 24 December 2026. Backend release must complete before the separately reviewed UI cutover. The UI candidate is staged separately, not on main.

## Security review
- Require current active Super Admin profile, recheck in the transaction, reject self and every existing super-admin profile, restrict role/status to existing non-root staff roles.
- Exact typed input, no arbitrary document/collection, actor, claims, audit metadata or UID mutation. Link only existing Auth UID; verify entered email matches existing Auth account and disabled Auth account cannot be activated. These are stricter than the current browser/rules checks and need owner review for legacy profile/email mismatches; they do not change Firebase Authentication email or status.
- One transaction for profile and deterministic immutable audit receipt, exact replay hash, stale reviewed profile guard, no-op changes do not generate duplicate audits, no deletes or historical edits.
- Existing `syncUserRoleClaims` trigger remains the only claim synchronizer. Auth lookup and Firestore transaction are not a distributed atomic commit. Before production release verify existing trigger convergence/rollback and active/inactive role changes using real Auth + Firestore emulators, reconcile any pre-existing mismatched profile/Auth records deliberately, no production test identities or role changes. No broad IAM grants or direct custom claim mutation here.
- Client security rules are unchanged; do not retire rules until callable registration, deployed backend, tested client cutover and explicit security review.

## Verification
Local TypeScript build and five isolated Firestore emulator tests passed with injected synthetic Auth identity lookup (not real Auth integration). Tests cover active-admin gating, root/self/elevation denial, missing/mismatched/disabled Auth account, concurrent link, atomic audit, exact and altered replay, stale edit, no-op and revoked actor. Staged native Svelte candidate compiles with five warnings; full app/mobile integration, authenticated callable transport and actual Auth-claim convergence are not yet verified. Owner approved the exact scope; fresh registered callable transport, actual deployment and UI cutover verification remain required. No deployment, role changes or production data used.
