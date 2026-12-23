# POS checkout review

Draft #302 is an isolated proposal against a8de8621. The live entry point remains
`src/modules/pos/PosHome.svelte`. There is no Functions index export, UI change,
production configuration change, backfill or automatic cutover.

## Original paths and invoice fields

The browser comparison covers one desktop Store cash walk-in. Other rows
summarize source comparison and synthetic handler tests. Items marked open
require a decision or further evidence.

| Path | Fields and evidence | Open checks |
| --- | --- | --- |
| Review bill → confirm payment → complete sale | Chromium completed a sale through the original component. Compared all top-level keys, full items, paymentMode, paymentStatus, paidAmount, balanceDue, total, customerName, customerStateCode, invoiceSequenceId, saleDate and channel with a separate callable sale. Checked createdBy, consecutive invoiceSequenceNumber and stock. | Full app navigation, mobile layout, printed receipt, Sales Register, and an actual UI-to-callable path remain untested. |
| Store, B2B, Online, Exhibition | Channel price, transactionChannel, invoiceNo, India financial year, issue date, selected sale date and backdate metadata. B2B uses wholesale price. Online requires shipping address, city, state, PIN and post office. | Exercise all channels in browser, including FY rollover and state aliases. |
| Pricing and GST | items retain masterUnitPrice, unitPrice, lineType, isFree, stockQuantity, costSnapshot and inclusive gstSnapshot. Explicit free items still deduct stock. GST uses local CGST/SGST or interstate IGST. | Review role authority, paise rounding at boundaries, free-only invoices, legacy prices and products missing cost data. |
| Payment | Cash, UPI, Card, Bank transfer, enabled Cheque, 2–4 tender paymentBreakdown, saved-customer Credit with dueDate, and online COD. Staff confirmation records an attestation. The original creation path does not persist terminal evidence. | No gateway verification. Check configured tender changes and end-to-end receipts. |
| Customer and CRM | Canonical mobile document creation, existing customer history only, assigned lead linkage, sourceLead fields, campaign attribution and POS mobile lead creation in the transaction. | The alias query covers common spellings only. Check arbitrary historical formatting, partial buyer details and account access before enabling. |
| Inventory | inventoryBatches and posStockBatches mirror remainingQty, status and movement references. inventoryMovements records the sale. FEFO and repeated thirds/sixths are tested. | PosHome.availableFor and completeSale pool stock. Inventory.svelte recognizes location aliases. WarehouseMaster describes a shared exhibition pool and reserved online stock. This proposal retains pooling, skips explicitly inactive locations and foreign event allocations, and rejects mismatched mirrors. No source-backed B2B routing rule was found. Confirm eligible pools and test large carts, legacy fractional balances and transaction size limits. |
| Exhibition | One current exhibitionEvents record takes precedence over enabled legacy settings. Today/tomorrow shortages use stockOverride, stockFulfilmentStatus, stockShortageLines and line stockFulfilment. A backdated shortage fails. Identified sales include crmFollowUp. Post-commit conversion failures return a warning and retry without rebilling. | Main contains no separate POS deficit collection. Confirm the warehouse and fulfilment policy before changing this behavior. |
| Offline queue | Same-operator replay checks request intent and prior sale evidence before allocation. A different operator receives a failed precondition and guidance to reconcile. A client-supplied creator never authorizes a write. | Main permits cross-operator sync. The original queue has no authenticated proof of authorship. Decide on the restriction or trusted provenance before routing existing queues. Test browser reload, lost response and interrupted sync. |
| Edits, holds and corrections | Existing edit numbering, held bills, corrections and deletion reversal code are untouched. | These paths are outside this creation handler. Regression-test them at cutover. |

## Allocation and historical checks

Each transaction reads the channel/FY counter and proposes lastNumber + 1.
One limit-one query checks formatted numbers from the candidate through the
series upper bound. A second checks invoiceSequenceId and invoiceSequenceNumber
at or beyond the candidate, including prior prefixes. The transaction updates
the same counter with the invoice. A conflict fails closed for Super Admin
reconciliation. A synthetic series with 1,200 additional bills returned zero
documents for both clean probes and one each when the counter was behind.

These probes do not certify earlier sales. The test-only posSequenceAudit.mjs
reads historical projections in pages of 200 to detect duplicates, malformed
metadata and lagging counters separately. It writes nothing. No production
audit was run. Coordinate any historical review with #215 and forward-only
admin adjustment with #13. The preview stays informational.

**Index verified READY.** The emulator does not enforce production composite
indexes. PR #309 added the exact sales collection index on invoiceSequenceId ASC
and invoiceSequenceNumber ASC. The targeted production workflow run
51424915153 succeeded only after the exact index reported READY. Never bypass
the probe on error.

## Reproduction

Use a disposable checkout with root and Functions dependencies installed,
Java 21, Node, Python Playwright and Chromium. From the repo root run

```sh
npm ci --no-audit --no-fund
npm run build
npm run build:app
npm run build:store
npm run test:offline
npm run test:inventory
npm --prefix functions run test:claims
```

All three builds passed. Each reported 178 Svelte warnings and zero errors.
Offline passed 12/12, inventory 6/6 and Functions TypeScript plus role tests
5/5. Local Node was 24.24.0. Recheck the target Node 22 runtime.

Run Firestore emulator 1.19.8 in a separate terminal, then the handler suite

```sh
java -jar firestore.jar --host 127.0.0.1 --port 8787 --project_id demo-pos
# In the checkout
cd functions
FIRESTORE_EMULATOR_HOST=127.0.0.1:8787 node --test test/walkInCheckout.emulator.mjs
```

29/29 passed. This suite uses synthetic auth and separate demo data. The
former cross-operator success expectation now requires denial. Historical
duplicate and malformed metadata cases moved to the separate audit test.

For the authenticated transport and UI comparison, from the repo root run

```sh
POS_HTTP=1 POS_UI=1 CHROMIUM=/path/to/chromium bash functions/test/posTransport.sh
```

The harness uses demo-pos-test, Auth and Firestore emulators and a temporary
copy of the repository rules. Firebase httpsCallable invokes the actual
onCall HTTP wrapper over loopback. It checks a signed-out request, a valid
Auth token with no staff profile, forged total, authorized checkout, retry
and a disabled profile. Chromium signs into the emulator separately and
mounts the unchanged PosHome component against the same synthetic database.
The two paths remain independent. No production credentials are needed.

The default harness without POS_HTTP attempts the Firebase Functions emulator.
The CLI loaded the definition but this host denied the worker Unix socket
with EPERM. The loopback wrapper passed. The full worker environment, browser
callable CORS, App Check, service identity and production indexes are unverified.

## Approval handoff

1. Sam reviews the proposed role, price, offline, warehouse and deficit
   behavior, receipt access and retention, and the required index. Review
   runtime identity and least-privilege access separately.
2. Before release, run the full worker on Node 22 and a demo-only UI adapter.
   Exercise the open cases above, concurrent tills, duplicate submissions,
   stale roles, and retries with a persistent request ID. Verify every
   resulting document and the register and receipt views.
3. Obtain explicit approval before registration, production configuration,
   rules, deployment or cutover. Plan one creation path at a time. On unknown
   outcome reconcile by request ID, never retry via the old writer. Stop new
   submissions and reconcile outstanding receipts before rollback.

## 24 Dec manual demo-to-callable verification

The current PR adds a deliberately development-only POS route (`MODE=atomic-pos-demo`, DEV, emulator flag, demo Firebase project, localhost required); it is not a production switch. The browser calls the actual checkout UI, maps the live cart/payment/customer/channel to the callable, uses a durable request fingerprint and UUID (no raw customer data stored in the pending marker), and never falls back to the old transaction after a lost response. The owner-bound status operation permits receipt reconciliation without rebilling. Client attempt and atomic checkout regression tests now run in Node 22 CI.

Manual local verification used isolated Firebase Auth and Firestore, the actual callable HTTP wrapper, a localhost origin permitted by existing CORS, and synthetic Chromium. Commands: `npm run check` (zero errors, 178 existing warnings); `npm --prefix functions run build`; `POS_HTTP=1 POS_UI=1 POS_ATOMIC_UI=1 CHROMIUM=/tmp/chromium bash functions/test/posTransport.sh`; and the same command with `POS_ATOMIC_LOST_RESPONSE=1`. Both harness test scripts exited zero: authenticated callable, original POS demo browser-to-callable receipt, invoice fields/totals/sequence and stock deductions agreed. Lost response mode intercepted a successful committed request, aborted browser response, retried identical request ID and checked exactly two synthetic sales including baseline. Firebase CLI's local update-config check failed after the successful test script; no production access or deploy occurred. Full Functions emulator worker environment still not verified by this local harness.

Remaining cutover gates: all representative UI channel/payment cases and any intentional legacy behaviour differences; authorize/verify callable registration without changing Firestore permissions. Begin with the proven store walk-in cash path after backend deploy and verification; do not migrate other paths or remove obsolete rules until individually demonstrated. Existing offline queue, invoice edits, held bills and other channels should not be switched silently. No automatic repairs of existing invoices or production records.


### 24 Dec release sequencing

PR #309 has satisfied the composite-index gate. The safe next step is to land and validate the review-only implementation and tests without exporting the callable or changing the production POS path. Register only a separately reviewed, explicitly constrained checkout path after authorization, authenticated transport checks and verification of the existing runtime service identity. Start with the proven store walk-in cash path; retain legacy paths for all unverified cases. No production writes or rule changes are included in this review PR.

## 24 Dec: narrowly staged server registration

PR #302 landed the review-only implementation. The sequence index was
verified READY via PR #309. The next backend-only stage registers
`storeCashCheckout` under the existing runtime service identity and CORS
configuration, but does not route production UI requests to it. The wrapper
rejects all unverified workflows before invoking the tested core: other
channels or payments, offline/CRM/customer/shipping metadata, old dates,
piece sales, free items or price overrides. It permits only same-day,
anonymous store cash packs at the current master price. The core still
independently validates authenticated active staff, input, price, stock,
sequence, tax and atomic receipts. The existing read-only, owner-bound
receipt status operation is retained. No direct rules are modified.

Local Functions TypeScript build passed. Isolated emulator tests passed
31/31 (29 core and two narrow-scope tests covering unsupported writes,
identity, concurrent retry, one invoice and stock deduction). The actual
onCall HTTP wrapper on loopback with synthetic Auth/Firestore emulators
passed signed-out, missing profile, wrong scope, forged input, sale,
duplicate request, owner-bound status, and disabled profile; script exited
zero before the CLI's unrelated local cleanup/config error. A separate
Node 22 CI step exercises the registered endpoint through the real Functions
emulator worker. Production activation remains gated by security review and
verified deployment; the staff UI remains unchanged for this backend stage.

A later, separate client cutover must route ONLY the proven subset, retain
all legacy workflows for ineligible bills, and reconcile any pending receipt
before permitting either writer to handle a different checkout. No fallback
to a legacy writer after an uncertain server response. No production test
sale, stock adjustment, security rule retirement or historical correction
is included in this stage.

## 24 Dec: scoped staff UI cutover

PR #313's exact `storeCashCheckout` function creation was verified on
production. The staff UI now routes only an explicit anonymous store
walk-in with confirmed same-day Cash, pack units, master prices, positive
available stock, no customer/CRM/edit/offline metadata, and a connected
supported browser. All other pathways retain the existing writer; no client
rules or role changes. This is not the full migration.

A device-wide Web Lock serializes new checkouts within a browser. In-memory
UI state mirrors a persisted request UUID/fingerprint; no customer data is
cached. A possibly committed request blocks new bills, other operators on
that device, held/offline queue actions and invoice edits until reconciled.
Receipt status is owner-bound. A changed cart is kept after a prior receipt
is confirmed, but checkout closes and requires explicit new confirmation.
Only an unequivocally rejected *first* server attempt clears its matching
marker; network errors and earlier uncertain attempts never fall back to
the legacy writer. The operator may check the previous receipt even after
the review dialog closes, and receipt comparison ignores only the re-set
payment confirmation checkbox.

Local tests: Svelte check zero errors, six client tests passed; synthetic
Chromium with isolated Auth and Firestore emulators and actual onCall HTTP
wrapper passed normal scoped checkout, lost response/retry with identical
UUID, read-only reconciliation without a second write, and changed-cart
confirmation without a second write. Every case verified exactly two sales
including the baseline, atomic receipts, invoice totals, sequence and stock.
The local harness script exited zero; Firebase CLI emitted its known
cleanup/config error afterward. No production test invoice or stock mutation.
