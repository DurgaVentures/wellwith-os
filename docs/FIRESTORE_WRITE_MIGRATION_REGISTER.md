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

PosHome.svelte remains the live checkout. Draft #302 keeps the handler
in functions/src/pos/walkInCheckout.ts outside the Functions entry point.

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
- A new offline sale cannot assert another operator as its creator. Matching
  stored receipts and legacy invoices allow replay. A first sync by different
  staff needs trusted provenance or an approved alternative. Test the real
  queue before routing it here. Existing queue code is unchanged.
- The #215 Settings proposal at 80b0ae61 reads formatted invoices and linked
  sequence metadata. This draft checks both inside checkout, blocking
  duplicates, invalid metadata and lagging counters. #13 preview remains
  informational. Only a separate reviewed Super Admin workflow should advance
  a stale counter. No manual repair, preview write or historical renumbering
  is included. Scanning the current series on each sale needs scale testing
  and a bounded integrity strategy before rollout.

### Verification and proposed cutover checks

From functions run `npm run test:claims` and then
`FIRESTORE_EMULATOR_HOST=127.0.0.1:8787 node --test test/walkInCheckout.emulator.mjs`
with an isolated Firestore emulator. TypeScript and five role tests passed.
All 27 checkout tests passed with Firestore emulator 1.19.8 and synthetic
handler auth, including the prior suite with corrected offline attribution.

1. Exercise an emulator-only export in a demo project with Auth, Functions
   and Firestore. Call through httpsCallable with real emulator ID tokens
   across active, revoked, missing and reassigned roles. Check stale claims,
   unauthenticated calls, retries and projection drift. Use no live credentials.
2. Run the actual POS page against those emulators. Verify a stable request ID
   across double taps, connectivity loss and queue replay, two tills sharing
   the same preview, every channel and payment, printed and register totals,
   CRM warnings and pending fulfilment. Compare canonical and legacy event
   selection, unusual mobile aliases, mixed batches, large carts and prior
   offline prices. Verify edit and held-bill workflows remain independent.
3. Review receipt storage, query cost, role and warehouse decisions, identity
   migration and deficit policy with Sam. After approval, stage a single
   creation path with no automatic fallback to client writes on ambiguous
   failure. Reconcile unknown outcomes by request ID before any rollback.
   Review rules and deployment separately. No activation is authorized here.
