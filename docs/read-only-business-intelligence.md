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
Analytics and Monthly Close interfaces. Existing CRM non-BI queries preserve
their previous behavior; BI uses masked evidence reads.

## Safe access architecture and unresolved production gate

The handler's service identity is a **candidate name, not a provisioned
identity**. Do NOT grant it project Owner, Editor, the existing operational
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
