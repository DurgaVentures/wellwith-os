# Signed workflow graph runtime foundation — isolated rehearsal only

Base: Phase2 local template journey graph `abcc624b`. This is **not a live
automation engine**. It adds no registered Function, webhook hook, provider
request, send, customer enrollment, graph execution or financial operation.
Production entry is compile-time disabled before reads. Durable helpers require
the exact named Firebase Admin app, demo project, and localhost Firestore
emulator. All records in the tests are synthetic.

## Source audit

The existing approved-template list now exposes approved ordered button shape
from Meta components (ID/name/language and index/type/label; no payload or
destination). The actual manual template sender currently sends header/body
components and records a templateSnapshot with labels, not a per-graph quick
reply payload or durable outbound reservation. Do not infer a callback by
label or use existing manual template logs as graph binding evidence.

Template quick reply webhook shape is `message.type === 'button'` with
`button.payload` and exact `context.id` accepted outbound WAMID. Interactive
session button replies (`interactive.button_reply.id`) are a separate
mechanism used by the current CTWA and owner pilot. They cannot route a
template graph even with the same display text or payload. Existing webhook
verifies raw HMAC before handling entries; this rehearsal verifies a bounded,
single-message envelope independently to prove the signed evidence boundary.
A future adapter must consume each message from the actual verified batch,
not a caller's "signed" boolean, and bind configured account/line.

## Tested private record contract (synthetic namespace only)

- Graph review: exact GraphDraft validated by shared bounded model, active
  owner/Super Admin, exact reviewed provider catalogue ID/language/component
  digest and buttons, fresh catalogue evidence. Immutable version plus
  current head/epoch and server-generated random `wg1_` quick-reply payloads
  by exact position. Replaying the exact review returns the same choices;
  different version requires pause first. External URL/phone/unsupported
  buttons get no callback payload. Synthetic fixture supplies catalogue proof;
  real catalogue-proof reader is not implemented.
- Reservation: one request ID binds recipient/account/line/current version,
  graph digest and catalogue digest; returns only positional quick-reply
  payload components for a mock. Does not produce a complete provider request,
  infer body/header/media variables, or call Meta. A repeated reservation never
  yields another create action.
- Accepted outbound: one exact mocked provider contact wa_id and WAMID, prior
  durable reservation, exact version/scope; atomic private accepted binding
  plus synthetic outbound template log. Unknown or conflicting response marks
  uncertain, never retries. Real message acceptance writer must be integrated
  into protected outbound sender transaction; ordinary template logs cannot
  satisfy this proof.
- Signed callback: exact SHA-256 raw HMAC, account, line, recipient, inbound
  wamid/timestamp and accepted context WAMID. Exact current graph version,
  owner active, source template name/ID/language/position, fresh catalogue
  digest, reservation and stored accepted outbound message all verified;
  rejects foreign/malformed/interactive/stale callbacks. Atomically consumes
  one context, writes metadata-only evidence and dedup receipt. No graph
  actions, sends or execution outbox. Replayed event is not re-executed.
- STOP/pause: signed exact STOP command writes graph suppression in emulator;
  existing invoice/ad suppressions hold conservatively; cursor rejects stale
  or equal-second ambiguous inbound. Pause advances head epoch and old
  bindings cannot route. Any future executor must re-read latest cursor and
  all applicable STOP/identity/consent/pause fences immediately before each
  effect. Scope live tracking to graph-bound conversations, not every inbox
  message. Accepted payments must remain reconcilable through pause via
  independent protected capture path; nothing in this foundation sends a
  payment link or creates a payment.

## Proposed common Workflows publish/pause control (future protected release)

1. Keep "Save local draft" and synthetic preview as-is. Add owner-only
   "Review for publish" that returns exact server-validated version, graph
   digest, approved current provider catalogue action indices and explicit
   unsupported actions. No network sends or real effects. Browser graph,
   labels, variables, payment amounts and callback IDs are not trusted.
2. Persist typed server draft and immutable version in private collections
   under default-deny client rules, exact current actor/role, expected version,
   review token and idempotent request receipt. Revalidate catalogue and all
   action metadata. Separate explicit "Publish" action only after protected
   server runtime is approved; it must never activate unsupported nodes.
   Existing CRM lead capture remains its separately approved workflow.
3. Require reviewed approved-template sender: fresh actual catalogue proof
   including complete template definition, component digest, body/header/media
   parameter validation and actual explicit message consent/eligibility.
   Generate opaque server payloads per immutable version, include exact
   positional quick-reply components, reserve one outbound request and record
   accepted WAMID/contact/binding atomically. No raw payload/recipient exposure
   to unrelated users. Unknown provider acceptance requires manual review,
   never a blind resend.
4. Invoke exact signed callback proof in current HMAC webhook transaction,
   preserving owner pilot/CTWA priority and ordinary Inbox/CRM behavior. No
   callback label matching. A bounded executor can consume only exact evidence
   after current graph/pause/cursor/identity/consent gates, with each side
   effect separately allowlisted, audited and idempotent. Real personalized
   price/address requires verified customer ownership; real payment requires
   existing protected order/quote/capture and provider readiness, not synthetic
   payment node. Wait, reply, assignment, CRM and payment execution are NOT
   authorized by this rehearsal.
5. "Pause" affects future graph messages/effects immediately in a versioned
   transaction, not records or already captured payment reconciliation.
   Require fresh release/activation review to resume changed version. Test
   HMAC/batched envelope, race, replay, STOP, account/line/context, stale
   catalogue, real approved-template own test and signed callback before any
   production runtime activation.

Native synthetic test uses demo project `demo-wa-graph-runtime`, localhost
Firestore port 18561 and named Admin app `workflow-graph-runtime-test`.
No real records or credentials.
