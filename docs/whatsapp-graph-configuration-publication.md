# Workflow graph configuration publication (OFF)
This is a server-persisted configuration, not a live automation. The existing linear
CRM workflow, CTWA, owner pilot, invoice delivery and approved template sender are
unchanged. The signed runtime rehearsal remains emulator-only. No executor, live
activation, customer enrollment, message send, tag, CRM lead or payment is wired.

## One common board
- List saved journeys sends `{action:'list'}` (latest 50, explicit hasMore); select exact ID and load status. This supports switching devices without local browser storage.
- Save draft sends `{action:'save',graphId,requestId,expectedRevision,draft}` to
  `manageWhatsAppGraphConfigurations`. Graphs must be complete, bounded and pass
  the shared typed validator; incomplete edits remain local. Status by exact ID:
  `{action:'status',graphId}`. Server checks active owner or super_admin on each
  action and again inside the transaction. There is no direct client collection
  grant. Status returns current draft and revision, publicationVersion and epoch.
- Review for publication sends `{action:'review',graphId,requestId,expectedRevision}`.
  It reads the current configured WABA catalogue using the existing server secret;
  fixed GET only, exact template ID, name, language, approved status, component
  digest, source quick-reply positions and action body variables. A truncated,
  malformed or ambiguous response fails closed. No raw provider body/secrets
  are returned or retained. The private review is scoped to actor, exact draft
  revision, proof and five-minute expiry.
- Show precise copy: **Publish configuration (runtime off)**. Explain that all
  customer sends, enrollment and payments remain disabled. Explicit confirmation
  sends `{action:'publish',graphId,requestId,expectedRevision,reviewToken,confirmed:true}`.
  Server rechecks the catalogue and active role, CAS revision, consumes review,
  creates an immutable version and advances the head atomically. No action is
  executed; the response explicitly includes executionEnabled:false.
- Pause configuration sends `{action:'pause',graphId,requestId,expectedRevision}`.
  CAS advances epoch and head revision, does not delete the immutable version.
  Pause before changing a published draft. Re-publish a new version after review.
  Same request ID/body exact replay returns its original receipt; changed body
  cannot reuse it. After any replay refresh status (other actors may have changed
  the head). Keep pending request marker per UID; never re-send on account switch.
- The provider proof records the configured line but does not claim that line
  has been live-tested or that a template response can be sent. The graph model
  permits simulated payment and conditional actions only as configuration. No
  marketing consent or customer authorization is established by a publication.
  Display "Published configuration · runtime off", not "Active".

## Later live execution
Separate protected review needed: provider-verified line/account and approved
component/variable/media checks; exact signed inbound WABA message + context;
record accepted outbound WAMID and per-version opaque button payloads; actual
customer authorization and service window, STOP and suppression fences; bounded
graph executor with every supported action independently authorized and typed,
per-step dedup/outbox/uncertain delivery reconciliation, no arbitrary code or
client callback identity. Current published configuration does not bypass these
prerequisites. Pause must fence every future effect; independently reconcile
already accepted messages/verified captured payments without issuing new actions.
No direct client reads/writes, production activation or data mutation in tests.
