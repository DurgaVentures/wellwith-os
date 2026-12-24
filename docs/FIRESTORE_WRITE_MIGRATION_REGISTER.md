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

## 24 Dec 2026 05:18 IST — verified manual migration checkpoint

This checkpoint supersedes the early status statements above. It records source and deployment evidence without claiming live user acceptance or removal of the corresponding rules. All new mutations were tested with synthetic records, not production customer, stock or payment records.

| Scope | Backend PR / function | UI PR | Release state |
|---|---|---|---|
| Marketing campaigns | #322 `manageMarketingCampaigns` | #323 | Backend and client deployed; original audited file callable-only |
| Expense categories | #326 `manageExpenseCategories` | #327 | Backend and client deployed; original audited file callable-only |
| Announcements | #332 `manageAnnouncements` | #333 | Function create 51452169865, UI Hosting 51453256429 and Pages 51453256449 successful; publish/edit/self-ack migrated, legacy deletion retained |
| Dispatch communication preparation and CRM daily targets | #334 `recordDispatchCommunication`, `saveCrmDailyTarget` | #335 | Function create 51454664913, UI Hosting 51455727014 and Pages 51455726880 successful; both source files mixed, remaining writes retained |
| Exhibition Performance daily target | #336 `saveExhibitionDailyTarget` | #337 | Function create 51456963736, UI Hosting 51458044582 and Pages 51458044761 successful; sole direct write migrated; outside the original 34-file register |
| Post-sale CRM call history and exhibition metadata create/import | #338 `recordPostSaleCall`, `createExhibitionEvent` | #339 | Function create 51459140085, UI Hosting 51460280886 and Pages 51460280822 successful; PostSaleTasks fully callable outside original register, ExhibitionDesk mixed |
| Private CRM manual history, product category creation and product visibility | #340 `appendCrmLeadRecord`, `createProductCategory`, `setProductStatus` | #341 | Function create 51461342077, UI Hosting 51462714083 and Pages 51462714178 successful; CRM, ProductCategoryMaster, ProductMaster mixed; other writes unchanged |
| CRM call activity and follow-up summary | #342 `recordCrmLeadCall` | #343 | Function create 51464418220, UI Hosting 51466213047 and Pages 51466212954 successful; seven emulator tests and mobile retry fixture, CRM remains mixed |

The scoped POS cash checkout callable and client release were completed earlier in #313/#316. This is a partial POS migration, not a claim that all checkout paths now use the server. Financial, stock, security/auth and destructive operation changes remain separately gated.

Original register measurement: 34 unique source files, 9 callable-only (26.5%), 10 mixed (29.4%), 15 direct-only (44.1%) after verified #343 deployment. ExhibitionPerformance and nested PostSaleTasks are outside this register; do not add them to the numerator without changing the denominator. This is a source-file classification, not a project completion percentage, work-hour estimate, or guarantee of end-to-end production acceptance.

Main generated firestore.rules at #337 is 127243 bytes (124.26 KiB); readable firestore.rules.src is 175943 bytes. These are source artifact sizes, not the compiled Firebase rules size. The actual rules release through #315 succeeded; no new rule cleanup was performed here. Do not weaken rules, remove active write paths, delete data or release security-sensitive changes without specific authorization and verification.

Held financial/stock/security-sensitive drafts: #318, #325, #328, #329, #330, #331. Verify exact current head and integration before any explicitly authorized release. No real customer messages, payments, production data edits or backfill were used for testing. Additional tested, unregistered source/client drafts are held for specific approval: expense review, invoice company identity, default CRM lead routing, cashier drawer open/close/petty cash, manual purchase invoice, metadata correction, and atomic whole-GRN goods receipt. These are **not** production releases or counted toward the migration result. Whole-GRN all-or-nothing behavior is an intentional proposal requiring review because the legacy UI can partially commit lines.

## 24 Dec 2026 ~07:43 IST — verified overnight checkpoint

Main at `73fda3f97126`. The previous classification was re-audited against all 34 unique source files on this commit. The same **9 callable-only (26.5%), 10 mixed (29.4%), 15 direct-only (44.1%)** classification remains valid. This is a static source-file measure, not a percentage of the entire project or removal of all relevant client permissions. The two callable-only workflows outside the denominator (ExhibitionPerformance and PostSaleTasks) remain separate.

| Additional verified release | Backend | Client | Deployment evidence |
|---|---|---|---|
| CRM duplicate review records | #345 `recordCrmDuplicateReview` | #346 | Function create 51482843567 / job 159099425323; UI Pages 51484567848 and Hosting 51484567858 successful. Atomic private notes only; no merge, relink, deletion, ownership, stage or message mutation. |

PRs #302–346 inclusive: 45 observed PRs, 39 merged, 6 still-draft. Checked the actual push workflow runs for all 39 merge commits: both hosting sites and applicable function/index workflows completed successfully. #344 was a documentation-only release. During the overnight quiet interval after 03:44 IST, the 15 PRs #332–346 merged. Never count these PRs as 39 entirely migrated modules. The scoped POS and payroll release limitations above still apply.

Current original file classification:

| Fully callable-only | Mixed | Direct-only |
|---|---|---|
| ShiftSchedules, StaffAttendance, HolidayCalendar, LeaveManagement, AttendanceCorrections, AttendancePeriodReview, LunchAdministration, ExpenseMaster, Marketing | HrPayroll, Announcements, Inventory, PosHome, CrmLeads, CustomerMaster, ExhibitionDesk, Fulfilment, ProductMaster, ProductCategoryMaster | Purchases, PurchaseOrders, PurchaseReturns, SalesReturns, SupplierLedger, SupplierMaster, WarehouseMaster, CashierShiftPanel, Books, SalesRegister, GstInvoice, Expenses, CustomerLedger, Settings, SuperAdmin |

Generated rules source remains 127243 bytes; readable source 175943 bytes. The deployed rules release was previously verified; these are source-artifact measurements, not an updated compiled-size measurement. No new rules cleanup was performed.

### Held candidates — not on main

These branches contain source-only backend and/or client review candidates, **not registered production functions or activated UI**. Many preserve current behavior but require specific approval because of stock/financial effects, customer identity, role assignment, authorization or sequence integrity. Rebase from latest main and re-run the matching checks after approval; do not count locally tested candidates as migrated.

- #318 supplier master, #325/#331 physical count submission/approval, #328 attendance geofence, #329 purchase order issue, #330 existing-customer atomic POS checkout remain draft. #318/#325/#331 have 5/5 checks green; #328/#330 have 3/5 green and 2 cancelled each; #329 has 4/5 green and 1 cancelled. These are cancellations, not recorded test failures. Full inventory and PO candidates supersede the narrow draft scopes for review.
- Inventory count, manual inward/issue, warehouse transfer, RTO and legacy assignment: source/client candidate, 18 functional emulator tests and actual mobile synthetic fixture passed. Review procurement-only inward, legacy assignment and warehouse/FEFO routing.
- Purchase invoice and atomic whole-GRN receipt; purchase order lifecycle; purchase/sales returns, supplier and customer ledgers, Books, cashier shift and expense review; GST and product master; customer identity and historical sales preview. Tested in isolated synthetic fixtures. Approval and current integrated CI required before release. Transactions that change stock or money must not be tested with production records.
- Consolidated CRM core: `adiyogi/crm-core-migration-staged` (8a2c24263654) and `adiyogi/crm-core-migration-ui-staged` (ff564bab4913). Create/edit, single/bulk assignment, reviewed automatic distribution, data correction and routing. 18 combined isolated emulator tests and 8 actual mobile synthetic scenarios passed; 6 revised creation/routing cases and routing exact-retry fixture subsequently passed. Source and UI are held for identity/sequence/role review; no function registration. Existing stage/ownership/identity protections retained.
- Read-only historical CRM reconciliation prototype: `adiyogi/crm-historical-preview-staged` (44e572002239) and `adiyogi/crm-historical-preview-ui-staged` (5bf411ac05f2). Bounded preview of POS follow-up groups and exhibition invoice evidence, role restrictions, duplicate/identity conflicts, read-only transaction, 3 local tests and actual mobile preview passed. No production invocation, apply implementation or historical backfill is authorized by this prototype. Do not replace the existing production workflow with the preview until the apply/review policy is resolved.

Remaining CRM direct paths include historical POS sync and exhibition conversion reconciliation, restricted quick stage transitions, and existing deletion path (never automate destructive deletion without direct authorization). Remaining critical areas include invoice editing and other POS channels, warehouse/location settings, audit/admin sequence and Auth profile management, expense creation/editing, exhibition close/stock reconciliation, category reference changes, broader HR/payroll workflows and fulfilment wallet accounting.

**Release order:** approve sensitive scope individually, rebase and test, deploy functions before client switch, verify actual deployments, then separately review obsolete permission retirement. Do not claim production business acceptance from synthetic tests. No real production customer, stock or payment records or external WhatsApp messages were used in the migration validation.


## December 24 midday verified checkpoint

The owner explicitly approved the physical stock-count workflow release, not other stock or financial mutations or rules retirement. The limited draft/save/submit and management approval paths were deployed in sequence, followed by the existing inventory screen cutover. No production count, movement, payment, or inventory adjustment was performed for testing.

| PR | Scope | Verified main rollout |
|---|---|---|
| #325 | Register `saveInventoryCount`: canonical positive batches, active inventory leadership, creator-only optimistic draft edit, exact request retry | `fe8542875b1c` Functions 51521961112 (successful create in asia-south1), Hosting 51521961106, Pages 51521961185 |
| #331 | Register `approveInventoryCount`: management-only atomic approval; canonical batch and POS mirror, warehouse/status/expiry consistency, deterministic movements | `25dc9aa6d793` Functions 51523290961 (successful create in asia-south1), Hosting 51523290866, Pages 51523290833 |
| #348 | Cut physical count UI over to those callables; exact same-account session retry across reload, no direct fallback | `472dec5a65f1` Hosting 51525405439, Pages 51525405475 |
| #349 | Role-aware command centre, compact mobile navigation, grouped Settings interface; existing settings write/role logic unchanged | `da517501588b` Hosting 51526593498, Pages 51526593504 |

The count workflow is live but Inventory remains **mixed**. Counts are bounded at 500 positive batch lines and 160 variance adjustments per atomic approval; larger cases fail closed and require separately reviewed partitioning. Existing direct permissions remain untouched pending a separate rules retirement review. Remaining stock-related direct writes and financial/identity/authentication changes are not implicitly approved by the count release.

The audited denominator remains 34 source files: **9 callable-only (26.5%), 10 mixed (29.4%), 15 direct-only (44.1%)**. There are 44 merged PRs in the #302–349 window, including UI/docs and sequential backend/UI PRs; four earlier drafts remain held (#318 supplier master, #328 HR geofence, #329 purchase-order issue, #330 broader POS). Do not equate PR count with fully migrated module count. No new Firestore rules revision was deployed in this batch.


## December 24 16:22 IST — verified checkpoint

Main `807c430ab0ba`. This checkpoint supersedes the source classification above. The approved Super Admin migration is the first additional fully callable-only source file since the prior original-register checkpoint. Both backend and UI production workflows succeeded; no live staff change was made to test the release.

| Scope | Backend / approval | Client | Verified production release |
|---|---|---|---|
| Narrow retirement of obsolete marketing campaign and expense category direct write permissions | #365, specifically approved, 170 rules tests and 15 invoice edit regression tests passed | Existing callable clients unchanged | Main `4582d1b132da`, manual workflow 51561341082 / job 159358333722, Firestore rules released 10:05 UTC |
| CRM manager stage correction | #367 `correctCrmLeadRecords` | #368 | Function create job 159367414228; UI Hosting 51565334133, Pages 51565334098 |
| POS exhibition quick follow-up transition | #369 | #370 | Function create job 159373528447; UI Hosting 51567044188, Pages 51567044065 |
| Super Admin existing staff profile and Auth UID linking | #363, specifically approved; `manageStaffProfiles` | #371 | Function create job 159378775105; UI Hosting 51568678896, Pages 51568678892 |

Original 34-file source register: **10 callable-only (29.4%), 10 mixed (29.4%), 14 direct-only (41.2%)**. SuperAdmin moves from direct-only to callable-only. This does not establish retirement of its rules, completeness of the repository-wide audit, or production user acceptance of any business workflow.

Generated Firestore rules source after #365: **125,992 bytes**, vs 127,243 bytes before. This is not compiled rules size. The #365 release removed only the approved obsolete direct write permissions; preserve all unrelated permissions.

#318 Supplier Master revised draft: exact head `86171add6a21`, five PR checks successful, isolated emulator and mobile synthetic tests passed. Reviewed prior-form compare-and-set, deterministic caller-bound receipts, legacy-format duplicate detection, exact retry, active authorized role checks. Supplier contact/identity and signed opening balances are within the proposed scope; payments, purchases, ledger history, rules and production backfill remain excluded. No backend or UI release until specific approval and fresh integration checks. Other sensitive drafts remain held. Keep the original source-file denominator stable and verify actual deployment before marking any additional source fully migrated.


## December 24 17:30 IST — verified checkpoint

Main `61a052335d03` at the checkpoint. The following specifically approved, staged backend and UI migrations are verified against production workflow results. No production staff, financial or stock records were changed to test these releases.

| Scope | Backend | UI cutover | Verified production evidence |
|---|---|---|---|
| Supplier Master | #318 `saveSupplierRecord`, main `51fb3a802855` | #373 `5fd10b464862` | Functions job 159387979924 successful create; both UI hosting deployments successful |
| HR store GPS settings | #328 `manageHrRecords`, main `a12802539f0b` | #375 `39f024e5c0a4` | Functions retry job 159408481947 successful update; UI Hosting 51578274280, Pages 51578274277 |
| Supplier Ledger | #374 `recordSupplierInvoice` and `recordSupplierPayment`, main `70f2bebe2db3` | #377 `61a052335d03` | Functions job 159415584689 successful creates; UI Hosting 51579995936, Pages 51579995942 |

Original audited 34 source files: **12 callable-only (35.3%), 10 mixed (29.4%), 12 direct-only (35.3%)**. Supplier Master and Supplier Ledger advance from direct-only to callable-only; HR stays mixed. Current rules source remains 125,992 bytes, with no new rules release in these scopes. This source-file metric is not overall project completion.

Customer Ledger #376, Purchase Order lifecycle #329, Warehouse Master #378, and paired RTO/Sales Returns #379 passed their respective fresh draft checks and synthetic mobile tests. Draft test success is not production deployment. Paired RTO/sales returns must be coordinated with narrowly reviewed direct write retirement to prevent legacy clients bypassing reciprocal stock allocation guards. Purchase orders, warehouse status and paired returns retain separate stock/financial release approvals. Customer Ledger #376 was approved on December 24 at 18:10 IST for already-received money recording only and caller-scoped read-only recovery; production rollout still in progress at the time of this entry. No payment initiation, refunds, history changes, rule releases, or live test records authorized.


## December 24 19:10 IST — verified checkpoint

Main `dc07264590b6`. Two further scoped migrations have completed backend and UI deployment since the prior checkpoint.

| Scope | Backend | UI | Verified production evidence |
|---|---|---|---|
| Customer Ledger receipts and scoped confirmation lookup | #376 `df968033f134` | #380 `76a19b345662` | Functions job 159445848640 successful creates of both callables; UI Hosting 51589879871 and Pages 51589879869 successful |
| Purchase Orders lifecycle | #329 `9587332f0910` | #383 `dc07264590b6` | Functions job 159466128361 successful creates of all four callables; UI Hosting 51595507151 and Pages 51595506900 successful |

Original audited 34 source files: **14 callable-only (41.2%), 10 mixed (29.4%), 10 direct-only (29.4%)**. Customer Ledger and Purchase Orders advance to callable-only. This is a source-file classification, not total project completion. Production tests used no actual customer payments, stock or invoices.

#382 narrow rule retirement specifically approved at 19:17 IST; the release is still pending at the time of this entry. It retires only obsolete store GPS, supplier master and customer/supplier receipt browser writes and linked payment-update permissions, preserving all reads and shared purchase-invoice creation, invoice edit, credit/debit and stock workflows. The proposed generated artifact is 121,646 bytes, down 4,346 from 125,992; compiled size and live release must be verified separately. The rules change does not increase the callable-only count. Warehouse and paired returns remain held for separate review.

## 24 Dec 2026 21:06 IST — verified release checkpoint

The original 34-file source review at the exact Product Master release commit `678dff742d8b5300d7dc2c1dcb8a12b4648e5b40` records **17 callable-only (50.0%), 10 mixed, and 7 direct-only**. Callable-only means the audited Svelte file no longer directly calls the standard Firestore mutation APIs; it is not proof of full rule retirement, shared-helper audit coverage, or overall project completion. Production writes were not used for testing.

| Recently verified scope | Backend / UI PR | Evidence |
|---|---|---|
| Warehouse Master | #378 / #386 | [Functions](https://github.com/DurgaVentures/wellwith-os/actions/runs/51601732804), [Hosting](https://github.com/DurgaVentures/wellwith-os/actions/runs/51603168953), [Pages](https://github.com/DurgaVentures/wellwith-os/actions/runs/51603168959) successful |
| Purchase Returns | #385 / #388 | [Functions](https://github.com/DurgaVentures/wellwith-os/actions/runs/51604771651), [Hosting](https://github.com/DurgaVentures/wellwith-os/actions/runs/51608441110), [Pages](https://github.com/DurgaVentures/wellwith-os/actions/runs/51608441147) successful |
| Books manual journal (partial) | #387 / #391 | [Functions](https://github.com/DurgaVentures/wellwith-os/actions/runs/51609844445), [Hosting](https://github.com/DurgaVentures/wellwith-os/actions/runs/51612506242), [Pages](https://github.com/DurgaVentures/wellwith-os/actions/runs/51612506263) successful; cashier reconciliation remains |
| Product Master | #389 / #394 | [Functions](https://github.com/DurgaVentures/wellwith-os/actions/runs/51614051035), [Hosting](https://github.com/DurgaVentures/wellwith-os/actions/runs/51615769700), [Pages](https://github.com/DurgaVentures/wellwith-os/actions/runs/51615769662) successful; configured price fields, visibility and stock preserved |
| Verified rules cleanup | #382 | [Manual Rules deployment](https://github.com/DurgaVentures/wellwith-os/actions/runs/51599033159) successful; generated source size 121,646 bytes, not compiled rules size |

| Remaining original file | Classification |
|---|---|
| HrPayroll, Announcements, Inventory, PosHome, Books | Mixed |
| CrmLeads, CustomerMaster, ExhibitionDesk, Fulfilment, ProductCategoryMaster | Mixed |
| Purchases, SalesReturns, CashierShiftPanel, SalesRegister, GstInvoice, Expenses, Settings | Direct-only |

Pending reviewed drafts are tracked separately: Purchases #390 (backend initial integration green, latest rebase still testing at this checkpoint), Category rename #392 (validation green, deployment check cancelled; fresh checks required), GST invoice settings #393 (timestamp fixture correction and retest required). Paired Sales Returns/RTO requires reviewed coordinated release; no independent activation against the legacy bypass. No automatic Firestore Rules release, destructive changes, production test data, or real payment/stock adjustments.

### 24 Dec 2026 21:27 IST — Purchases UI verified

PR #390 backend and #395 UI live. The exact main commit `7ff31f675c9a6afa68c72c55fd001a6759ea5cf2` contains the three callable client paths and no standard direct Firestore mutation calls in Purchases.svelte. [Functions run 51617123006](https://github.com/DurgaVentures/wellwith-os/actions/runs/51617123006) verified successful creation of `recordManualPurchaseInvoice`, `editPurchaseInvoiceMetadata`, and `recordPurchaseGoodsReceipt`; [UI Hosting run 51618752604](https://github.com/DurgaVentures/wellwith-os/actions/runs/51618752604) and [UI Pages run 51618752382](https://github.com/DurgaVentures/wellwith-os/actions/runs/51618752382) succeeded. Fresh 194 isolated tests and native authenticated calls passed, with canonical supplier payable uniqueness, inactive warehouse denial, and exact receipt replay. The original register is now **18 callable-only (52.9%), 10 mixed, six direct-only**; remove Purchases from the remaining direct-only list above. No production transactions were used for testing. Category rename #392 is undergoing fresh tests against this release; GST settings #393 corrected its timestamp fixture and passed native validation, but neither is deployed yet.
