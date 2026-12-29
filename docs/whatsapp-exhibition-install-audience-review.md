# Reusable exhibition app-install marketing preview — detached, OFF

Exact source base 773e3cf02d8d7211a3ccfb5965a5b47de01a811c. This draft
does not register an API, change rules, write consent, submit a template, send
a message, mutate any production record, or enable a campaign.

## Existing source and gaps

- Exhibition Desk writes `exhibitionCaptures` with exact exhibitionId,
  event name/location/start/end, customerId, mobile/normalized mobile,
  generic whatsappConsent and timestamp, createdBy/At. This checkbox is
  **not** a verified marketing-specific opt-in grant. Returning visitors may
  be in captures without new CRM lead; Customer Master acquisitionEventId
  identifies initial acquisition only, not every exhibition attendee.
- POS sales store exact exhibitionId and optional event snapshot plus
  customerId/customerMobile; a purchase is not a consent grant. CRM lead
  notes, customer name, venue similarity and missing event ID are not proof
  of membership. Do not query all exhibition customers or silently include
  records based on name/date.
- The synthetic `__legacy_pos_exhibition__` event is read from
  `businessSettings/invoice.activeExhibition`. It is reusable across dates,
  so never join its captures/sales using ID only. A separately protected owner
  attestation of the same physical roster must bind the exact canonical event
  revision and current settings revision in private
  `whatsappExhibitionAudienceAliases/<canonicalId>`; no writer is provided.
  Even then require exact persisted event name, venue/city and start/end on
  every legacy row. Legacy acquisition rows lack exact dates and are held.
- Current generic `sendApprovedWhatsAppTemplate` is a single staff send;
  no complete marketing audience/consent guard, durable per-recipient campaign
  receipt, or bulk sender exists. Workflow drafts are not bulk dispatch.
  Store app push consent/marketing token authorization is unrelated. Existing
  invoice and order service consent cannot authorize marketing messages.
- Current webhook records invoice STOP only behind its intake gate, and CTWA
  STOP only for tracked flows. This is not a complete marketing suppression
  register. Known purpose-specific STOPs are conservatively suppressed; exact
  stored historical inbound messages can reveal previous STOP even when intake
  was disabled. Missing chat records, old provider history, phone/paper
  withdrawal, recycled mobile and ambiguous free-text opt-out remain gaps.

## Narrow read-only preview

The server adapter is disconnected and compile OFF; only the exact named
isolated emulator can rehearse it. A future protected owner-only entry point
must supply current verified business line, active role, and one canonical
event ID. It queries only exact event ID equality and field projections:
capture, sale, acquisition, each bounded 1000+1; a missing/incomplete/over-cap
or foreign row holds the entire preview, not a misleading partial count.
Alias optionally adds a separately reviewed exact private mapping; no fuzzy
join. Exact legacy provenance required per row. Normalize primary numbers
conservatively, reject inconsistent normalized/raw pairs, deduplicate by
number, count distinct customer conflicts and one customer/multiple numbers,
exclude canceled/void/draft or non-exhibition sales.

Result includes event label/dates; separate source counts; deduplicated number
count; invalid/provenance/identity holds; generic consent and conflicting
capture consent; known STOP/recorded WhatsApp offers decline; history coverage
and paper attestation still required. No phone, names, source IDs, raw records,
export or roster digest on client response. Current customer identity remains
pending. Known exact STOP records and current matching preference decline only
suppress, never grant. For ≤50 numbers, scan exact line/number stored inbound
history bounded at 100+1 rows, verify signed-stored message identity, mark exact
STOP variants; larger or incomplete history explicitly unverified. Even a
complete stored scan cannot prove absent external withdrawals. Marketing
eligible is always zero, sendEnabled false.

## Later protected workflow — not implemented

1. Select exact event and show counts, unresolved legacy alias separately.
   If owner confirms a legacy record is the same physical roster, preserve
   exact versioned alias proof, not name match. A paper roster attestation
   binds exact normalized recipient roster (server-private keyed digest),
   event ID, source revisions, wording/scope/dates of signed paperwork,
   owner identity, and timestamp; only after actual comparison. No duplicate
   individual checkbox if the exact reviewed roster already has genuine
   paper marketing opt-in. Generic capture agreement alone is insufficient.
2. Add a dedicated marketing suppression fence from signed inbound STOP
   (and owner-recorded off-platform withdrawals), history and identity proof
   per exact recipient/current mobile. Known stop/decline wins, ambiguous
   matches hold, no re-grant from reused phone or stale paper. Recheck right
   before every send.
3. Reusable MARKETING preset review exact body with one positional {{1}}
   exhibition label and static URL Install App, no per-recipient interpolation
   beyond selected event label. Meta Graph v27 message template reference:
   https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/message_templates/
   Submit only after exact user approval with owner-only protected create
   and idempotent name/response handling. Verify unique approved name, language,
   category, body, fixed button in current configured WABA, no unsupported
   buttons or changed copy; no template submission here.
4. Show one final eligible/suppressed/held/unknown count, explicit expected
   provider billing information if available, one owner send confirmation.
   New immutable campaign receipt + per-recipient idempotency claim and exact
   versioned roster, bounded batches and rate limits, recheck suppression and
   identity before provider call; unknown outcome no blind retry, no duplicate
   sends. Do not backfill historic marketing or infer consent from numbers.
   This is a new protected capability, not a loop over the generic sender.

No production read/consent change/activation is authorized by this draft.

## Paper roster review (December 29 extension)

The owner said paper permission was taken for Bengaluru Jatre. This is valuable evidence but does not identify the exact signed roster in software yet. Use a private import containing the exhibition ID/revision, normalized mobile, matched customer ID, consent wording/version, consent date, sheet/page reference, evidence digest and explicit confirmation that promotional WhatsApp app/reorder messages were accepted; reject duplicates or ambiguous identities. Keep paper scans private, not returned to the UI. For existing explicit digital marketing permission use equivalent current identity-bound proof, not invoice permission or a generic capture tick. Verify off-platform withdrawal and known STOP records first; absent or incomplete suppression history is not a grant. A protected owner role/consent evidence writer and completeness review must be implemented and separately authorized before this disconnected planner receives live evidence. The UI component is deliberately unmounted, with no RPC, no file-upload control and no broadcast control. Reviewed counts are not actionable eligibility; marketingEligible remains 0. No real consent, recipient reads, template submission, upload or send in this candidate.

## All exhibition customers (explicit multi-event review)
Select all existing canonical exhibitions only after reviewing the exact ID/revision manifest. No wildcard event-name matching, no implicitly included new exhibitions. All selected bounded sources, identity and suppression data must be complete. The cross-event review limit is 50 events, 20,000 raw candidate rows, 10,000 proof rows, 10,000 suppression rows, 5,000 unique numbers; breach holds the entire preview, never silently truncates. A current verified number is counted once. Any known STOP, withdrawal, decline, conflicting current identity, unknown suppression or malformed proof anywhere in its selected roster holds the number. Latest eligible event by end date then start date supplies {{1}}; an exact-date tie holds the number. No consent for newer event cannot override older verified permission or create new permission. Proof must match exact event revision and identity. Per-event chosen counts reconcile to total unique review-eligible candidates. Provider approved status must be verified against the exact template metadata; user says template is ready, not yet provider-verified. Counts only, no identity output, no broadcast, no provider request or production registration; exact paper/withdrawal protected reader and morning approval still required.

Actual owner-reported inventory: three canonical events (Karavali Utsav Mangalore, Swadeshi Mela Mysore Convention Hall, Bangalore Jathre Shalini Ground Jayanagar), plus a legacy POS record for Bangalore Jathre with a one-day differing end date. The legacy record is NOT imported or reconciled here. Synthetic legacy IDs and overlapping same normalized labels hold the whole all-event review; do not silently omit legacy records or assume identical membership. Exact protected alias review should reconcile each source row to one canonical event before rerunning the canonical manifest. The new disconnected all-event owner view displays event list, warning and deduplicated counts/per-event assigned preview only when exact event revision/name/date manifest matches; no RPC or send registration.

## Permanent Broadcast Centre staged architecture
Single existing WhatsApp Hub card, no duplicated module. Owner-only backend list/results, active profile verified pre/transaction/post. Initial exact approved marketing template and exhibitions all/selected only; typed variable mapping is one exhibition name. Other audience sources and customer/product/custom text mappings are explicitly unavailable pending trusted source schema and approval; scheduling is unavailable. This does not claim actual live approval metadata: current observed approved body is exact WELLWITH Seabuckthorn version; CTA still requires fresh exact provider metadata and fixed install URL. No provider submission or send.
The private campaign repository supports immutable dedup recipient snapshots (5,000 max, 100-document staging chunks with exact digest seal and no partial approval); creation/request idempotency, explicit confirm, 15-minute freshness, complete selection/proof digest recheck, bounded 10-recipient queue, current owner and transaction permission revalidation, one POST only, ambiguous response held, signed webhook receipt/status correlation. Campaign writes and sender are hard OFF, preview/approve/send callable hold until protected roster/withdrawal source reader with verifiable evidence is released. A first real all-exhibition preview is blocked by legacy overlap until exact mapping, not silently excluding those customers. Meta 131026 is undeliverable, not confirmed no WhatsApp; invalid number and confirmed no account remain separate categories, no inference from generic error. Owner results show counts and first 100 masked failure references; no raw mobile/consent data to browser. No production data, provider call, actual recipient evidence or send in tests. Firestore private paths require native rule tests before release; current default deny is protective. Native CI and emulator tests must pass before any deployment. Further work before actual activation: private exact source reader, supported template metadata verification including CTA, durable consent evidence import and suppression review, owner reapproval and deployed signed webhook/worker independent synthetic transport test. No automatic activation.

## Actual bounded CRM exhibition count reader
The Owner/Super Admin Broadcast Centre now invokes the real read-only Firestore counts endpoint. It reproduces Customer CRM segment override and legacy acquisition/prefix fallback; bounded projected customer directory scan (10,000 + one) is needed to identify duplicate numbers across segments. Explicit selected event ID/revision manifest, all-events completeness including legacy record, exact equality event source query (1,000 + one per bucket and 20,000 total), read-only transaction and active owner checks before/inside/after. Count candidate current mobile format, duplicates, missing/invalid, identity conflicts across all CRM segments, inactive, exact matched event assignment, unmatched, multi-event, contradictory, foreign/unlinked, and legacy evidence rows; legacy rows never create canonical membership. Current canonical source row must match exact customer ID, current unique normalized mobile, and noncontradictory event snapshot. No phone/name or consent returned; no account registration claim and marketingEligible remains zero. The owner observed CRM 368 exhibition records with valid-format unique mobiles, but code never hardcodes it. Counts are current actual results only when this feature is released and invoked.
Paper review intake is a disabled per-row draft: canonical event/revision, private evidence document reference, exact signed row reference, capture date and explicit WhatsApp offer/app-install scope acknowledgment. Independent verified source must bind current unique identity and exact event membership, document ref + row, proof digest and explicit marketing wording/signature or recorded Yes, complete withdrawal sources and nonwithdrawn state. A broad owner statement, customer-provided mobile, invoice consent or generic capture checkbox is not promoted to consent. No writer or provider activation here.
Native demo emulator test on loopback verified registered onCall handler .run with synthetic owner/cashier/inactive/no-auth and actual Firestore seed/transaction, including stale all-manifest and forged approve held, zero campaign writes. Native HTTP Auth transport not independently run; native validation workflow stages emulator test and full build/check. Pure fixtures cover segment override, duplicate identity, exact source and signed-row gate. No production reads or writes occurred in testing.

## Practical owner batch consent evidence review (protected write OFF)
Two distinct evidence sources: (1) privately imported, independently reviewed signed document/row refs with exact wording digest, explicit permission and complete withdrawal source proof; (2) owner-attested physical signed paper batch, explicitly not scanned verification. For physical records, the owner enters original source location/binder, batch reference, actual capture date range within exact event dates, exact signed wording. The server derives exact current verified canonical CRM membership and excludes ambiguous numbers (including alternate/normalized mobile collisions), inactive/mismatched customers, STOP, offer decline, known withdrawal, incomplete/malformed stored history. The exact digest binds current customer ID/mobile/name, event/revision, source and range, wording digest, known-suppression evidence version. Default preview exposes counts only. Dedicated paginated owner-only detailed review requires explicit request after digest, current owner/super_admin role claim and active profile, 25 rows/page, no export and no customer numbers in logs/chat. Owner reviews physical papers against the exact listed identities and makes one combined attestation: every row matched the actual paper, explicit WhatsApp marketing scope checked, all known prior/offline withdrawal records reviewed. This is owner attestation, not falsely described scanned/independent per-row verification. Record/write and runtime are hard OFF; both prospective import paths atomically re-read exact source/roster and current STOP/withdrawal, write idempotent immutable evidence+receipt only after exact fresh count/digest/confirmation. Maximum 400 evidence/membership rows per batch, no partial writes. Legacy all-event mapping remains held; canonical selected event review can proceed only if source evidence exists. No actual paper files or verified withdrawal ledgers available in current evidence; no inferred permissions from CRM mobile list or old purchase. Explicit physical proof is held separate from scanned proof and not automatically fed to the sender. No production write/provider access. Synthetic native Firestore and registered onCall handler fixture verifies missing source hold, owner-only detailed pages, claims/profile, exact stale digest refusal, new STOP immediately removes row, commit OFF and zero evidence/receipt records.

Native local checkout was rebuilt from exact #671 main tree; all candidate blobs matched the Git tree. Full Functions build and 28 compiled pure test cases plus both compiled actual loopback Firestore regression suites passed. Initial Svelte check identified declaration-order errors in the new UI; corrected derived declarations before dependent state, rerun before release.

Protected release wiring: existing Functions deployment allowlist adds only manageWhatsAppBroadcastCentre. Every callable action now requires owner's/super administrator's current Auth role claim to match the active Firestore user profile; scope checked again before returning read responses (including detailed pages). Stale, absent and mismatched claims fail closed; no broader role or rule grants, no write/runtime activation. Native emulator fixture exercises missing/mismatched owner claim, cashier with claimed owner role, and proper Super Admin claim/profile.
