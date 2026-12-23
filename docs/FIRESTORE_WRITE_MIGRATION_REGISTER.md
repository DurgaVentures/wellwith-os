# Firestore Client-Write Migration Register

Status: initial repository audit; living migration tracker  
Repository: `DurgaVentures/wellwith-os`  
Base branch at audit start: `main`  
Target Firebase project: `wellwithosnew`  
Cloud Functions region: `asia-south1`

## Scope and safety rules

This register tracks client-side Firestore mutations that should be evaluated for migration to authenticated Cloud Functions. It is an initial source-file audit, not a claim that every mutation in the repository has been enumerated. Read-only queries, client cache operations, and writes to intentionally client-owned records must be reviewed separately before deciding whether they belong on the server.

Migration must preserve current business behavior while moving trust-sensitive validation to the server. Do not replace typed operations with a generic arbitrary-document write endpoint.

For every operation:
1. Identify the exact collection/document shape and all callers.
2. Define allowed roles and record ownership rules.
3. Validate every field and transition server-side; never trust client-supplied role, actor UID, amount, stock balance, invoice number, or audit metadata.
4. Preserve atomicity, idempotency, deterministic IDs, and immutable audit history where currently required.
5. Add callable emulator tests for allowed and denied roles, malformed payloads, stale state, duplicate requests, and transaction failure.
6. Deploy the callable first and verify it against production with a safe test.
7. Only then remove the matching client write permission from Rules. Preserve all unrelated reads and writes.
8. Run the complete Rules emulator suite and compiled-size check before any Rules release.

**Never weaken Firestore security to save time.** Blaze does not raise Firestore Rules' compiled-size limit. Rules changes remain separately gated; no production Rules release is authorized by this register.

## Existing migration work (reported merged; re-verify deployment before Rules cleanup)

| Area | Callable | Client surface | Status |
|---|---|---|---|
| Auth role claims | `syncUserRoleClaims`, `ensureMyRoleClaim` | Auth/profile role claim synchronization | PR #174 merged; verify current production deployment and claim backfill |
| Employee shift schedules | `saveEmployeeSchedule` | `src/modules/hr/ShiftSchedules.svelte` | PR #180 callable + PR #181 Rules cleanup merged; verify production callable and Rules release |
| Staff attendance/lunch | `recordStaffAttendance` | `src/modules/hr/StaffAttendance.svelte` | PR #182 merged; tests in #183; verify production deployment |

These entries are not proof that all HR writes have been migrated.

## Initial audit findings

### Batch 1 — HR and payroll

| Source file | Observed direct mutation(s) | Target callable boundary | Priority / notes |
|---|---|---|---|
| `src/modules/hr/HolidayCalendar.svelte` | Create/update/delete `hrRecords` documents with `recordType: companyHoliday` | `saveCompanyHoliday` and `deleteCompanyHoliday` (or one typed holiday operation) | High; preserve published-holiday reads and exact holiday validation |
| `src/modules/hr/LeaveManagement.svelte` | Create leave requests; update approval/decision fields in `hrRecords` | `submitLeaveRequest`, `decideLeaveRequest` | High; enforce requester identity, approver role, valid state transitions |
| `src/modules/hr/AttendanceCorrections.svelte` | Create correction requests; approve/correct attendance and linked records | `submitAttendanceCorrection`, `decideAttendanceCorrection` | High; transactionally validate date, staff ownership and attendance source |
| `src/modules/hr/AttendancePeriodReview.svelte` | Write period controls/review and audit records in `hrRecords` | `reviewAttendancePeriod` / typed reopen operation | High; preserve revision and audit invariants |
| `src/modules/hr/HrPayroll.svelte` | Employee record create/update; attendance adjustments; payroll run/entry/payment/void/import operations; attendance settings | Split typed callables by employee, attendance review, payroll run, payment/reversal and settings | Critical; do not combine payroll lifecycle into one broad callable |
| `src/modules/hr/Announcements.svelte` | Create/update/delete and read acknowledgements in `announcements` | Evaluate whether client-authorized writes are intentional; if migrated, typed announcement and acknowledgement endpoints | Medium; this is no longer `hrRecords` |
| `src/modules/hr/LunchAdministration.svelte` | Correct `staffLunchSessions` via batch updates | `correctStaffLunchSession` | High; staff attendance callable currently covers staff punch/lunch actions, not necessarily HR corrections |
| `src/modules/hr/ShiftSchedules.svelte` | Reads schedules and calls `saveEmployeeSchedule` | Existing `saveEmployeeSchedule` | Already migrated client write path; verify no alternate writer |
| `src/modules/hr/StaffAttendance.svelte` | Calls `recordStaffAttendance` | Existing `recordStaffAttendance` | Already migrated client write path; verify no alternate writer |

### Batch 2 — inventory and purchasing

| Source file | Observed direct mutation(s) | Target callable boundary | Priority / notes |
|---|---|---|---|
| `src/modules/inventory/Inventory.svelte` | Inventory batch/stock movement writes, transfers/allocations, stock counts and reconciliation transactions | Typed stock receipt, transfer, allocation, count submission and reconciliation callables | Critical; preserve atomic inventory + POS stock updates and movement ledger |
| `src/modules/purchases/Purchases.svelte` | Supplier invoice and goods-receipt/progress/audit writes | `recordPurchaseInvoice`, `receivePurchaseGoods` | Critical; enforce warehouse destination, duplicate invoice checks and stock ledger |
| `src/modules/purchases/PurchaseOrders.svelte` | Create/amend/issue purchase orders and receipt records | `savePurchaseOrder`, `issuePurchaseOrder`, `recordPurchaseOrderReceipt` | High; enforce status transitions and revision history |
| `src/modules/returns/PurchaseReturns.svelte` | Purchase return transactions affecting source batch/invoice/receipt | `createPurchaseReturn` | Critical; atomic supplier credit and stock reversal |
| `src/modules/returns/SalesReturns.svelte` | Sales return transaction affecting sale, batch, movement and progress records | `createSalesReturn` | Critical; atomic stock and financial reversal |
| `src/modules/suppliers/SupplierLedger.svelte` | Purchase invoice/payable and supplier payment allocation writes | `recordSupplierInvoice`, `allocateSupplierPayment` | Critical; preserve duplicate reference checks and allocation invariants |
| `src/modules/suppliers/SupplierMaster.svelte` | Supplier create/update | `saveSupplier` | Medium; role and uniqueness checks |
| `src/modules/administration/WarehouseMaster.svelte` | Warehouse/location master writes | `saveWarehouseLocations`, `setWarehouseStatus` | High; super-admin-only master data and legacy ID safeguards |

### Batch 3 — POS, sales and finance

| Source file | Observed direct mutation(s) | Target callable boundary | Priority / notes |
|---|---|---|---|
| `src/modules/pos/PosHome.svelte` | POS invoice/stock transaction, held-bill create/delete, exhibition lead/customer transaction | `createPosInvoice`, `editPosInvoice`, `manageHeldBill`, typed exhibition conversion | Critical; preserve atomic invoice sequence, stock, payment, customer and idempotency behavior |
| `src/modules/pos/CashierShiftPanel.svelte` | Cashier shift open/close and manager review transactions | `openCashierShift`, `closeCashierShift`, `reviewCashierShift` | High; enforce one active shift and handover invariants |
| `src/modules/books/Books.svelte` | Manual journal entry and cashier shift review/control writes | `createJournalEntry`, typed shift review operations | Critical; validate balanced debit/credit lines and immutable posted entries |
| `src/modules/sales/SalesRegister.svelte` | Invoice sequence initialization/edit-related transaction and sales edit history | `editSalesInvoice`, `transferSalesInvoice` | Critical; retain sequence integrity and immutable edit history |
| `src/modules/sales/GstInvoice.svelte` | Invoice/business settings update | `updateInvoiceSettings` | Medium; super-admin/owner authorization |
| `src/modules/expenses/Expenses.svelte` | Expense create/update/delete, review status and history writes | `createExpense`, `updateExpense`, `reviewExpense`, `deleteExpense` | High; enforce review separation, paid-amount floor and audit history |
| `src/modules/expenses/ExpenseMaster.svelte` | Expense category create/update transactions | `saveExpenseCategory` | Medium; role and uniqueness validation |
| `src/modules/customers/CustomerLedger.svelte` | Customer receipt/payment transaction | `recordCustomerReceipt` | Critical; preserve duplicate UTR/reference and balance checks |

### Batch 4 — CRM, customers and operations

| Source file | Observed direct mutation(s) | Target callable boundary | Priority / notes |
|---|---|---|---|
| `src/modules/crm/CrmLeads.svelte` | Lead create/update/delete, stage, assignment/history, activity, communication, notes, daily targets and exhibition reconciliation | Split into `createLead`, `updateLead`, `assignLead`, `recordLeadActivity`, `addLeadNote`, `reconcileExhibitionLeads`, etc. | High; preserve one-customer-per-mobile dedupe and permanent numbering |
| `src/modules/customers/CustomerMaster.svelte` | Customer create/update, historical sales sync and channel/last-sale reconciliation | `saveCustomer`, `reconcileCustomerSales` | High; canonical mobile identity and acquisition-channel integrity |
| `src/modules/customers/ExhibitionDesk.svelte` | Exhibition create/status/close, stock reconciliation, customer/lead capture | `saveExhibition`, `closeExhibition`, `captureExhibitionLead` | Critical; closing reconciliation must be atomic and auditable |
| `src/modules/marketing/Marketing.svelte` | Campaign create/update/status | `saveMarketingCampaign`, `setMarketingCampaignStatus` | Medium; restrict role and allowed state changes |
| `src/modules/fulfilment/Fulfilment.svelte` | Dispatch communication log writes and wallet/dispatch-related transaction | `recordDispatchCommunication` and typed dispatch/wallet operations | High; preserve delivery and staff wallet accounting invariants |
| `src/modules/hr/Announcements.svelte` | Announcement CRUD and user read acknowledgement | See HR batch | Medium; decide whether read acknowledgements are client-owned |

### Batch 5 — administration and product masters

| Source file | Observed direct mutation(s) | Target callable boundary | Priority / notes |
|---|---|---|---|
| `src/modules/administration/Settings.svelte` | Invoice sequence setup/renumbering, permanent CRM lead sequence migration and invoice settings writes | Dedicated sequence administration callables | Critical; protect against duplicate/reused invoice and lead numbers |
| `src/modules/administration/SuperAdmin.svelte` | User creation/profile/role/status updates and audit log writes | `adminCreateUserProfile`, `adminUpdateUserProfile` | Critical; Auth custom claims and profile/audit changes must remain consistent |
| `src/modules/products/ProductMaster.svelte` | Product create/update/status and category writes | `saveProduct`, `setProductStatus` | High; validate SKU uniqueness and master-data authorization |
| `src/modules/products/ProductCategoryMaster.svelte` | Category create/rename/delete and bulk product category updates | `saveProductCategory`, `renameProductCategory`, `deleteProductCategory` | High; rename/delete must update references safely |

## Not yet fully audited

The first pass focused on major operational Svelte modules with obvious Firestore mutation APIs. These paths still require targeted review before marking the repository audit complete:
- nested components and shared service/helper modules;
- offline queue/outbox and connectivity services;
- any module not listed above and all dynamically selected collection/document paths;
- Firestore Rules coverage for every migrated write, including wildcard matches and overlapping match blocks;
- whether each callable is already deployed and whether the production client is invoking it;
- emulator test coverage and workflow results for every operation.

## Execution order

1. Complete targeted source + Rules audit and map every mutation to its exact Rules branch.
2. Implement Batch 1 HR/payroll callables and emulator tests together.
3. Implement Batch 2 inventory/purchasing callables with transaction and ledger invariants.
4. Implement Batch 3 POS/finance callables with atomic invoice/stock/payment behavior.
5. Implement Batch 4 CRM/operations callables with identity, dedupe and workflow invariants.
6. Implement Batch 5 administration/master-data callables.
7. Deploy each callable batch; verify production behavior before removing only its migrated Rules write branches.
8. Run full test suite, Rules compile/size checks, deployment workflow and production smoke tests.

## Status legend

- `AUDIT-OPEN`: candidate identified; full call graph and Rules mapping pending.
- `IMPLEMENTATION-OPEN`: server implementation not yet merged.
- `TEST-OPEN`: callable emulator tests not yet complete.
- `DEPLOY-UNVERIFIED`: production deployment not yet verified.
- `RULES-RETAINED`: existing Rules permission intentionally retained until safe cutover.
- `MIGRATED-VERIFY`: prior migration exists; production verification still required.

All newly identified rows start at `AUDIT-OPEN`. This register must be updated with PR links, test evidence, deployment run IDs and Rules release evidence as work progresses.

### POS creation in review

The broad #302 handler remains unregistered. #313 registered only
`storeCashCheckout` and #316 routed eligible anonymous same-day store
cash sales from PosHome. Other paths still use the existing POS writer.

**Saved retail customer extension — review only.** The proposed backend
accepts only an additional `customer: {id, mobile}`. It requires an active
retail master with matching normalized identity, no conflicting indexed or
common legacy mobile alias, and consistent GST state/code (the existing
Karnataka default applies for absent state). Store uses retail pack price
regardless of other channel prices. No profile creation, contact edits, CRM
selection, free lines, overrides, splits, offline or backdating. The shared
transaction updates purchase history and can create the existing deterministic
POS lead. Only whole available packs may be consumed. More than 150 active
batch candidates across this cart fails closed before allocation can commit,
including expired candidates. The existing anonymous scan is unchanged.

The test-only Vite transform in `functions/test/posTransport.mjs` selects a
saved customer in the real PosHome demo. Run after the Functions build with
`POS_STORE_CASH=1 POS_KNOWN_CUSTOMER=1 POS_UI=1 POS_STORE_CASH_UI=1 POS_ATOMIC_LOST_RESPONSE=1 bash functions/test/posTransport.sh`.
Use `POS_HTTP=1` for the loopback onCall wrapper if worker sockets are blocked.
No production routing change. Require registered emulator CI and explicit
approval before merge (main deploys Functions). Review profile eligibility,
candidate cap and lead side effects. Separately review client routing for
unchanged contacts, stock eligibility and unresolved receipt recovery before
cutover. Never retry an unknown result through the direct writer.

#### Shared core behavior

The transaction checks the active staff profile, channel price, final selling
price or explicit free intent, delivery state, GST, event, tenders, identity,
CRM assignment, sequence and mirrored stock. It records new mobile-keyed
customers or updates existing purchase history, links eligible unlinked CRM
opportunities and writes invoice, counter, FEFO movements, projections and
receipt together. Piece sales round the residual pack balance to eight places.
Exhibition conversion runs afterward and returns a warning on failure.
Confirmation is staff attestation. No external payment verification occurs.

### Source checks and review decisions

- Main a8de8621 pools FEFO stock in PosHome.availableFor and completeSale.
  WarehouseMaster documents different location purposes. This draft retains
  pooling for shared and unassigned batches. As proposed safeguards it skips
  inactive locations and other events' allocations and rejects inconsistent
  warehouse tags. Confirm routing for all channels, particularly B2B, before
  activation. No separate deficit collection was found in main. Exhibition
  shortages today and tomorrow use stockShortageLines and per-line pending
  fulfilment. Other shortages abort. Do not infer a new ledger schema.
- The live form permits creation-time final prices and intentional free lines.
  Paid invoice edits remain separate. Confirm the role matrix including
  telecaller channel restrictions and post-commit exhibition writes.
- New and replayed offline orders require the original authenticated
  operator. A different operator gets an explicit failure before any write.
  Main allows shared-device sync. Resolve that difference before cutover.
- The channel/FY counter serializes allocation. Two limit-one probes catch
  candidate or later numbers under both printed and sequence identifiers.
  Keep historical integrity review separate from checkout. The sequence
  metadata probe has its exact composite index verified READY by PR #309.

### Verification and proposed cutover checks

See [POS checkout review](POS_CHECKOUT_REVIEW.md) for original-path and
invoice-field comparisons, exact local commands, the 29-test suite,
authenticated HTTP and original browser checkout evidence, environment
limitations and decisions for Sam. The callable remains unregistered.

### Payroll payment and reversal — staged migration (Dec 24, 2026)

PR #303 stages the server implementation of salary payments, reversals and unpaid payroll run voids in the existing `managePayrollRecords` callable. Existing HR/Owner/Super Admin authorisation and independent approval remain unchanged. Exact paise arithmetic, bounded ledger validation, immutable reversals, duplicate reference guards and forward-compatible legacy records are covered by isolated emulator tests. The updated authenticated CI test executes creation, independent approval, salary payment, one-paisa overpayment denial, duplicate denial, legacy reversal, and void.

Release order: (1) land and verify the Functions backend, leaving the current staff UI unchanged; (2) separately migrate the existing payroll UI to the tested callable; (3) verify normal payment, reversal and void behaviour on the authorised test workflow; (4) consider narrowly removing the obsolete client writes only after verified cutover and security review. Do not remove Firestore rules or backfill production data as part of this PR. Any pre-existing inconsistent records fail closed and require reconciliation rather than automatic repair. The original draft UI patch is retained in the PR history for step 2.

24 Dec update: #303 backend deployment and #308 callable UI rollout were verified; #309 targeted POS composite index READY. #311 proposes retiring obsolete payroll client writes after security review. No POS callable is exported yet.
