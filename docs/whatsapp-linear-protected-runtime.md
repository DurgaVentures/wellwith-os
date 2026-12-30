# Protected single-recipient linear keyword runtime (configuration and private owner test)

**Current combined release:** the later single-owner pilot described in `whatsapp-linear-owner-pilot.md` supersedes the earlier compile-OFF rehearsal notes below. The protected capability is available, but private activation remains OFF/absent until exact owner review/commit. Ordinary customer flows and all actual graph execution remain unchanged. Active CTWA tracked events and payment pilot keep precedence; a diagnostic-only CTWA hold does not claim a reply.
The original saved linear draft stays in `whatsappWorkflowDrafts`, its ID and
revision unchanged. This candidate adds owner-only exact review, configuration
publication and pause with immutable versions, proof expiry, version/epoch CAS
and exact per-actor receipt. One configured WABA+line has one published linear
configuration. No broad incoming-message or marketing automation. A consent-
required original draft is held; invoice/marketing consent is not reused. A
review explicitly confirms a solicited ordinary service response (one text and
optional tag). Publishing configuration DOES NOT enable live runtime.

## Real path staged but OFF
- `LINEAR_KEYWORD_EXECUTION_ENABLED=false`. Existing HMAC-verified webhook
  computes trusted configured WABA/line only after verification, calls the
  linear read phase in the existing first-insert transaction after pilot/CTWA
  precedence, then writes signed evidence, STOP and cursor/claim/outbox before
  original message creation; no duplicate inbox or webhook. All reads occur
  before invoice/write phase. With flag OFF no linear reads/writes or phone
  secret lookup in the handler. The registered callable is configuration-only.
- Separate activation record required: exact version/epoch/fingerprint and
  publisher UID, provider proof digest, one verified recipient hash, review
  time/expiry (max 24h). **No activation writer or actual provider proof is
  included.** A later protected test must verify real provider and owner
  recipient, current line, exact scope and reviewed message, and safely bind
  evidence. Flipping a compile flag alone cannot enable a configuration.
  Only the one scoped recipient's events are tracked; STOP remains fenced
  during pause. Before a genuine launch, review prior STOP/historical
  suppression for that recipient and independent consent where required.
- First insert matches newest signed exact text keyword after enable,
  no ad referral/context, owner-pilot or tracked CTWA conversation, no same-
  second ambiguity, exact stored message/cursor, owner profile and original
  draft revision. Fresh queue, active 24h window at claim, exact activation
  and STOP fences including invoice/ad. One version+conversation claim, not
  repeated per inbound keyword. No auto-enrollment or other action.
- Registered outbox dispatch is also compile-time OFF. Once separately enabled,
  reuses existing CTWA bounded ordinary text provider sender, exact recipient
  and accepted WAMID, redirect rejection and timeout. Transaction reserves
  once; no resend when send_reserved/unknown, even after app retry.
  Acceptance captured even if pause arrived after reservation, but tag only
  while current authorization still permits. A STOP arriving after provider
  dispatch cannot retract an in-flight send; that uncertainty is not retried.
  No fake delivered status. Provider status correlation/unknown reconciliation
  must be tested before broad use. No payment, order, stock, CRM creation,
  financial or other unsupported effects.
- The exact synthetic harness is restricted to named Firestore demo app,
  project and port. No provider calls. Actual registered transport tests verify
  active owner/denied/replay, private default-deny rule REST, signed webhook
  acceptance with execution OFF and existing Inbox storage intact.

## UI contract
Existing Workflows editor exact saved keyword draft only. Show one compact
publication panel: status, Review saved workflow, Publish configuration
(runtime unavailable), Pause configuration. Review token/expectedVersion and
requestId; explicit confirmation of solicited service-only text and tag.
UID-bound pending receipt, same exact replay and status readback; no automatic
activation. `manageWhatsAppLinearWorkflow` actions status, review
{requestId,expectedVersion,draftId,draftRevision}, publish
{requestId,expectedVersion,reviewToken,confirmedServiceReply:true}, pause
{requestId,expectedVersion}. Status explicitly executionEnabled:false,
activationRequired:true, draftId/draftRevision/version/epoch/state. A future
protected active release must report actual readiness before displaying live.

This is a protected backend candidate, not deployed. No new client rules
grants, no real external calls/records. Do not release or enable without exact
reviewed native checks and owner approval. General multi-recipient operation,
template graph execution and real payment remain separate protected work.
