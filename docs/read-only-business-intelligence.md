# WELLWITH OS read-only intelligence: staged design and release gate

## Scope and status

Owner-approved BI reporting implementation only. Existing operational POS, accounts,
inventory, CRM, WhatsApp, orders, Razorpay, HR and Multi-Exhibition #790 behavior
remain authoritative. No operational writes, new jobs, payment execution, ads
changes, or extra subscriptions. The candidate report handler is intentionally
**not registered in functions/src/index.ts**, excluded from reviewed deployment
scopes, and default disabled. This draft must not be treated as a live connection
or production release.

## Read contract

One explicit report, ISO dates (inclusive IST) at most 31 days, no arbitrary path,
query, role, UID or field arguments. Owner/Super Admin requires a verified, non-revoked
Firebase ID token with matching active user profile, explicit `wellwithAnalyticsRead`
claim, deployment-side exact owner UID allowlist and enabled flag. Bound report
dataset to 1,500 per fixed query and 9,000 request reads (including conservative
CRM evidence reservations); exceeding a bound returns unavailable with no partial
totals. Auth checked before and after a read-only snapshot transaction. No write
or secret methods. Contract returns metric version, period, data coverage, source
counts and warnings. IDs/labels allowlisted, customer/lead contact data, addresses,
PIN, tokens, receipt refs, message bodies and raw records never returned. Staff
performance in analyst output has pseudonymized staff keys.

| Report | Model, scope and caveats |
| --- | --- |
| sales | Existing Sales Analytics exact model: completed invoice cohort, cancelled excluded, gross/credits/net paid/due/GST/product units separate. Frozen master cost is NOT actual batch cost. |
| accounting / overview | Shared Books operational journal projection and January-forward Monthly Close; recorded revenue ex GST, COGS, booked GP, operating expense, provisional profit; missing allocation/credit and journal warnings. Product margin only if exact GST/stock allocation evidence; unverifiable actual profit withheld. Capital and bank settlement separate. No December accounting. |
| inventory | Current on-hand canonical lots; POS projection cross-check, never add both. Current expiry vs selected date movement cohort, exact location/exhibition, unknown cost. |
| expenses | Recorded amount, paid and outstanding, capital/operating, review states, exact audited duplicate-void detection. |
| customer | Exact existing customer ID and selected invoice cohort, no names/phone/address/PIN; bounded purchases/products. |
| crm | Shared CRM status/call/linked-sale evidence validators, WhatsApp-only acquisition cohort, reported versus provider-verified calls, staff keys; no archived source inference. |
| whatsapp | Campaign creation cohort, latest accepted/sent/delivered/read/failed/held/uncertain states, no app-install or sales inference. |
| orders | Order creation and dispatch creation cohorts, latest status, captured provider proof and exact invoice binding, RTO inspection/disposition/unknown tracking. |
| exhibition | Exact event ID, booked invoice totals, actual matched batch movement COGS and provisional event contribution only when no unverified credit, correction or shortage; final net profit never inferred. |
| payments | Existing canonical paid tender and recorded payment audit, invoice/receipt/capture cohorts kept separate; recorded cashier drawer checks; bank/EDC/courier settlement explicitly unavailable. |
| metaAttribution | Exact signed inbound referral + original workflow lead creation + protected CRM invoice link. No timing/mobile inference. Spend/ROAS not fabricated and no provider secrets/network. Owner's authorized read-only Meta insights can be joined on exact ad ID and aligned period/cohort; gross billed ROAS is not profit. |

Unknown balances, legacy dates outside the indexed period, missing supplier-lot
provenance, unrecorded costs, physical stock and settlement mismatch require
reconciliation. A balanced Books projection is not proof of audited net profit.
The shared models remain the same implementations used by WELLWITH's Sales
Analytics and Monthly Close interfaces. Existing CRM source remains byte-for-byte unchanged; BI supplies a restricted
read facade with masks to its canonical evidence helper.

## Safe access architecture and unresolved production gate

The candidate handler is a plain function, not an onCall registration. Its
proposed service identity is a **candidate name, not a provisioned identity**. Do NOT grant it project Owner, Editor, the existing operational
runtime identity, a general database reader, or a broad service-account key.
Firestore Admin SDK bypasses Security Rules; the read-only transaction and
field masks limit this code path but do not constrain a compromised identity.
A read-only database-wide IAM role alone is still too broad for this connection.
No IAM, auth claims, rules, tokens, settings or production resources are altered
by the draft.

Two viable next steps for owner review, in order:

1. Owner-authenticated app report entry / caller-token Firestore REST path using
   current Rules and existing authorized read-only endpoints for private
   CRM/WhatsApp/orders. Do not distribute the owner's Firebase refresh token to
   Dot or the Site. Validate an explicit read-only scoped grant and broker access
   server-side; do not bridge arbitrary callable methods. If scoped identity
   cannot safely be constrained to source collections/fields (Rules cannot hide
   fields), hold the private views rather than widening permissions.
2. Stronger isolation: separately authorized sanitized analytics snapshot store
   whose serving identity has access to analytics projections only and cannot
   reach the operational database. Existing reviewed backend may generate
   derived reports, but snapshot writes and the projector IAM design need their
   own approval/review. No projection or recurring job enabled by this draft.

A private ChatGPT Sites-hosted MCP adapter is available on Plus in principle
(subject to account and Dot capabilities). Confirm authentication/invocation
support and grant revocation in the exact owner account before connecting. Only
typed read tools (no generic HTTP or write tools); standard OAuth authorization
with PKCE, audience and short-lived scoped tokens, owner reauthentication and
revocation. Do not store Firebase owner/Admin credentials in a prompt, plugin,
site source or tool response. If custom plugin is not supported, use the private
owner-authenticated report/export until a suitable connection exists; no plan
upgrade or additional service purchased.

Authoritative capability docs:
- https://help.openai.com/en/articles/20001256-plugins-in-chatgpt
- https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt
- https://developers.openai.com/plugins/build/auth
- https://firebase.google.com/docs/auth/admin/manage-sessions
- https://cloud.google.com/run/docs/securing/service-identity

## Costs and deployment

No new billable service started. In existing Blaze, 50k Firestore reads/day,
20k writes/day and 1 GiB storage free subject to shared quota. Example two combined
reports daily x 3k reads average plus 60k ad hoc reads ≈ 240k reads/month;
actual Mumbai SKU, shared allowance, Cloud Run CPU/memory, logs, storage and
egress need to be measured before enabling. Conservative ₹0–200/month planning
allowance for a lightweight on-demand setup, **not a price guarantee or
spending authorization**. Cap query/period/compute, scale to zero, max one
concurrent instance at pilot, audit non-PII counts/UID/scope/period only.
Budget alerts aren't a hard cost cap. No Cloud Scheduler or recurring
ChatGPT task until separately approved.
- https://firebase.google.com/docs/firestore/pricing
- https://cloud.google.com/run/pricing
- https://cloud.google.com/billing/docs/how-to/budgets

## Verification and acceptance

- Existing UI and BI share original calculation definitions, not parallel
  ledgers. Tests for corrected/cancelled invoices, returns, cash/COD/UPI split,
  frozen price vs true batch cost, Jan cutoff, duplicate cost and consent records.
- Exact synthetic Firestore/Auth emulator verifies explicit scope, owner/super
  admin only, inactive/disabled/revoked token denial, unknown input denial,
  all report families, PII sentinel redaction and no writes, coverage limit.
- Browser fixture suites for real Sales Analytics and Books components plus
  Svelte typecheck, CI required before any merge.
- No production test sale or real customer records used. Before activation:
  use reviewed restricted identity, demonstrate denial of all writes and
  forbidden source reads, validate actual owner grant and read-only tool
  capability, compare small authorized owner reports against existing live UI
  and actual settlement evidence. Confirm access revocation, logs and actual
  usage/cost. Only then request authorization for any new IAM / private plugin /
  production connection or schedule. Until this gate, live access is not ready.


## Isolated reader proof (candidate, not provisioned)

The draft additionally contains a non-exported REST adapter and emulator-only
Rules in `functions/test/fixtures/bi-projection.rules`. These are deliberately
outside the production deployment scopes. The adapter denies the operational
Firebase project ID, accepts only an exact typed report/date/optional entity
request, computes a deterministic report key, and makes one authenticated GET
to a separately configured analytics project. It cannot call a mutation,
query/list, arbitrary URL, or access the operational database. Each response
must match the report scope and sanitized payload schema; malformed or suspected
private data is refused. A dedicated Firebase reader has no operational role.
The isolated Rules allow a get only for a signed token carrying
`analyticsRead` and an exact owner binding, with an unexpired, active,
report-scoped grant; all writes, lists, grants and unrelated documents are denied.
Revocation via grant deactivation is immediate, even before token expiry.

### Minimum owner decisions before live connection

- **A — recommended**: approve an isolated analytics-only Firebase project (or
  independently isolated database whose access and billing boundaries are
  proven) with a cost ceiling and no new paid plan unless separately approved.
  Approve only a small on-demand sanitized publisher: use the existing
  calculation engine; a reviewed operational owner invocation generates the
  selected report, then publishes that sanitized JSON to the isolated store.
  Publisher uses a scoped destination identity; it must not expose operational
  credentials to the reader. This is a derived data write and has not been
  authorized or implemented. Request owner approval specifically for creation
  of the isolated resource, scoped publisher permissions, retention (recommend
  7 days for daily data, 31 days for month snapshots) and deletion/revocation
  controls. No unattended generation or schedules without separate approval.
- A new dedicated virtual reader identity in the isolated Auth tenant has no
  owner/operational role. At authorized setup, the actual owner signs in
  through the normal app and explicitly grants the report scopes; a reviewed
  broker verifies active ownership, issues short-lived scoped reader tokens
  (never an owner refresh token), and checks consent on every exchange.
  The grant must be revocable from the private owner account. No custom token
  signer or credential has been provisioned. The live OAuth and ChatGPT
  private connector need an account-specific supported authentication test.
- Initial pilot only daily or month-to-date reports already published on
  demand. Unknown/custom periods return not available; no extrapolation or
  partial totals. Customer-specific access remains an exact ID only, optional
  and disabled unless the owner approves that scope.
- **B — lower infrastructure, limited coverage**: owner signs into the
  existing WELLWITH app for direct report generation/export using current
  narrow owner-authenticated endpoints, and manually provides the report
  to Dot. This avoids granting any connector credentials, but is not an
  unattended assistant integration. No operational role or owner Firebase
  refresh token may be stored outside the app. Existing private collections
  and current Rules cannot be safely opened to a general reader; a direct
  Admin SDK connection remains blocked.
- Do not choose a broad Firestore viewer role on the primary database or a
  deployed server function using the default operational write-capable
  identity as a direct connector. The report engine's read-only code is not
  an IAM security boundary.

All of the above needs explicit production approval after this draft. The test
identity and Rules operate only in local demo emulators. No resource, token,
IAM, network connection, schedule or charge has been created in production.


## Approved bounded live pilot successor

The dormant #791 foundation was merged only after full review. This successor
adds exactly one typed publisher function, with existing source profile checks
and no operational writes. The owner-approved cap is ₹200/month incremental,
at most two source generations across all reports per IST day; no recurring
automation. Before any primary read, the publisher verifies the isolated reader's
ID token, matches exact approved owner and reader IDs, and checks a report-
specific proof document through Spark Security Rules (which require an active,
unexpired grant). It atomically creates an exact slot document in the separate
analytics project; failed attempts consume the slot, never retry automatically.
The source read port reserves 2 profile reads and bounds 9,000 charged document
reads (including conservative minimum query charges) and 500 query batches.
Only equality or maximum one range field per query; no offset, vector, or
aggregation index scans. Bounded timeout, one instance, request-based compute,
512 MiB and 1 CPU. No raw output or credential logs.

The isolated project is `wellwith-bi-analytics`, Spark $0, Standard (default)
database asia-south1, no scheduled backups, Google Analytics/Gemini disabled.
The published Rules allow only scoped read GET, deny writes/list/grants and all
other data. The publisher's existing internal source runtime receives a
conditional custom role ONLY on that isolated default DB, with
`datastore.entities.create` and `datastore.entities.update` (no get/list/delete,
no source project IAM changes). Slot uses create-only precondition; source
cannot be read if destination fails. Each projection is sanitized, no more
than 500 KB, expires after seven days and is inaccessible after expiration.
No TTL charge or cleanup schedule; owner can remove expired docs. The app
owner account remains operational; the separate role-free reader credential
can never authenticate to the primary Firebase project.

The owner-only private ChatGPT Sites MCP connector uses platform authentication
plus exact owner email, and remains synthetic until its isolated reader grant
and secret vault are configured. Never store primary owner credentials. The
reader identity is isolated and revocable; no service-account keys. Owner
revokes the grant before disabling the reader. Existing report reads never
consume source slots; refresh is explicit only.

On Jan 2 around 03:00 IST, the source reported 488K document reads over the
last 24 hours; Jan 1 4 PM IST alone showed 113,015 after Pacific quota reset.
No free primary read headroom remains for that billing day. At 9k reads per
refresh and a conservative illustrative USD $0.03/100k, 60 refreshes per
month cost approximately $0.162 for document reads (not a region-specific
invoice), plus compute/network/logging/index charges and applicable taxes.
₹200 is the approved usage target, not guaranteed hard billing cap. No extra
paid product or new project billing. Do not query production until exact
publisher IAM and reader grant, token revocation, and scope test pass.
