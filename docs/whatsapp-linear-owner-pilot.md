# Single verified owner keyword pilot (private default OFF)
Separate from CTWA/customer ordering and payment readiness. This candidate
reuses the genuine immutable owner INR1 proof as identity evidence only, never
calls Razorpay or creates a payment. The reviewed owner-test capability sets both compile flags TRUE:
`LINEAR_KEYWORD_EXECUTION_ENABLED` and `LINEAR_OWNER_PILOT_ACTIVATION_ENABLED`.
Private activation is OFF/absent by default. The activation callable and dispatch require both flags plus an explicit current owner review/commit. Exact consumed review and commit receipt are reverified before queue/claim. No existing configuration or old activation can automatically send. Activation requires a new schema-2 private exact record.

Owner review only: same Super Admin UID as historical signed private owner
nonce and contextual confirmation, exact accepted Pay Now message and verified
immutable capture receipt; current active staff profile + bounded unique
phone mapping + enabled Auth UID without another phone owner; current
configured WABA and line. Full bounded inbox history (<=100 documents, no
malformed inbound or prior STOP); existing invoice/ad/linear STOP fences;
fresh ordinary signed inbound from exact previously verified owner phone within
10 minutes and after verified capture. Ambiguity or incomplete proof holds.
No raw telephone, payment reference or capture detail returned to UI (last4
only), no new owner contact or customer enrollment.

Exact published original keyword draft ID/revision/fingerprint, version and
epoch, one text reply and optional tag, consent-false explicit solicited
service review. Review returns a private short-lived token, exact reviewed
definition and masked last4. Commit explicit confirmed and expected version,
rechecks all identity/evidence revisions and stores private schema-2 activation
for 15 minutes, one owner only. Same request replay returns exact original
receipt; no re-arm for same version. Pause sets enabled:false; existing
publication pause/version change also fences it. Runtime status must never
say live while compile release disabled.

Existing actual HMAC-authenticated first insert and registered outbox worker
stay in place. New activation gate reads only exact recipient scope, verifies
owner proof, current profile and actual original revision before queue; worker
rechecks immutable proof revisions, current Auth and current profile/recipient
before single reservation. No general auto-replies, no sender bypass, no
blind retry after unknown. Accept/tag only exact known provider result and
current authorization. Provider call would be existing verified text transport,
not tested live here. Tests are synthetic isolated Auth/Firestore, actual
registered callable status/denial and signed webhook OFF transport; native
checks required. No rules changes or actual provider/production actions.

UI contract: existing published original keyword panel adds optional Super
Admin-only controlled owner test status/review/commit/pause. Status actions
{action:'status'}; review {action:'review',requestId,expectedVersion}; commit
{action:'commit',requestId,expectedVersion,reviewToken,confirmed:true}; pause
{action:'pause',requestId,expectedVersion}. Private activation explicitly OFF by default,
one verified owner masked last4, no phone input and no payment; user must
personally send the exact keyword after actual separately approved arming.

## Reviewed owner-pilot capability
This detached release makes the specific owner-test capability available via both flags, but creates no private activation. Do not merge or deploy before exact registered native tests and owner approval of this release. Actual signed webhook transport must prove no outbox with private activation absent, retired schema, or explicit disabled record, and existing CTWA actual tracked events retain priority. Only a later deliberate owner review/commit on the verified phone may arm one exact version for 15 minutes; no broad messages or actual payment.
