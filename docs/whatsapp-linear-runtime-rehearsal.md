# Existing linear workflow: signed runtime rehearsal

The live visual workflow editor already stores `whatsappWorkflowDrafts/<uuid>`
with normalized definition, fingerprint, revision and status draft. Keep that ID
and definition. The common template-button graph is additional capabilities;
do not silently copy or transform the user's linear workflow into another
draft. The rehearsal publishes an immutable version referencing the original
draft/revision/fingerprint, one exact tenant account+line at a time, and never
edits the original. Production runtime flag is hard OFF and no exports
registered in index.ts, no deployment allowlist, no provider calls.

Initial supported slice: exact case-insensitive trimmed keyword, one plain
text reply, then optional one safe tag. No template sends, handoff, arbitrary
code, CRM creation, payment, stock or order. Broad incoming-message triggers
are excluded until priority/conflict and solicitation review, so existing
CRM capture, ad ordering, owner pilot and invoice flows cannot be hijacked.
One unsolicited duplicate is not allowed: at most one reply reservation per
conversation per published version; exact event replay cannot requeue.
No customer enrollment. If existing draft requires consent, hold it: neither
invoice-only permission nor marketing consent establishes this exact service
reply scope. The narrow consent-false path needs explicit owner review of a
solicited, non-marketing service response; no proactive/follow-up send. STOP
withdrawal still fences it. Do not silently uncheck the user's saved option.

## Synthetic proof
- Requires exact isolated emulator named app/project/port. Provider envelope
  signed with synthetic HMAC, exact configured WABA/line, recipient and WAMID,
  bounded timestamp and single message. Exact existing signed inbound source
  uses the current webhook document IDs (sha256(line:waId) and
  sha256(line:wamid)) and existing `content.text` / Timestamp fields.
- The production webhook already HMAC-verifies the raw body then calls
  `storeIncomingMessage` for each message. It reads existing message and
  conversation atomically, then owner pilot precedes CTWA, invoice STOP
  evidence is captured and CRM lead capture already exists. A future real
  adapter must join that first-insert transaction after pilot/CTWA routing
  decisions and observe all signed inbound (including STOP/nonmatching/ties)
  before writes; this isolated adapter instead rechecks the stored source.
  Do not add a second webhook or separate message inbox. Existing pilot and
  ad markers/referrals/context are excluded. No reuse of mock signed evidence.
- Exact service window at queue and claim, current immutable publication
  version/epoch, active publisher profile, still-exact original revision,
  recorded source and cursor, STOP fences including existing invoice/ad,
  ambiguous same-second and stale/newer inbound holds. Atomic outbox + per-
  conversation claim, no repeated payload on second claim.
- A mock response can settle once only if exact recipient + WAMID accepted;
  timeout/unknown/wrong recipient must remain unknown, no blind retry.
  Accepted outbound binding exact WAMID, synthetic Inbox message record, and
  at most one tag union after accepted response if current owner/version and
  STOP fences still permit. Pause after reservation or proven acceptance does
  not erase the accepted message; tag is withheld when current authorization
  no longer permits it. No real provider send, no actual CRM effects.

## Future genuine publish/pause
The existing linear workflow editor should add a single **Review for publish**
on an exact saved revision; server reads that persisted revision and explains
supported actions, reviewed service-reply scope, caller/line, and any consent
blocker. Distinguish **Published configuration · runtime off** and live only if
a separately approved protected execution release and exact production provider
readiness exists. Server-issued confirmation token and expected version,
auditable immutable publication, current head epoch, exact retry receipt;
pause fences all future queue/dispatch. Preserve legacy linear CRM activation
and existing draft library. Republishing is explicit; no auto-conversion.

Future protected implementation requires verified tenant line, signed first-
insert integration and durable generic STOP/cursor including same-second ties
and existing actual routes, exact consent or explicit narrow solicitation
policy, bounded typed action executor, common provider sender refactor rather
than duplicate sender (existing CTWA `sendCtwaServiceReply` safely handles
ordinary text with bounded response, redirect rejection and exact recipient),
send_reserved/unknown reconciliation, and actual registered HTTP/trigger
tests with synthetic provider; separate human-reviewed one-time controlled
test before any customer execution. This candidate does not establish those
production prerequisites.
