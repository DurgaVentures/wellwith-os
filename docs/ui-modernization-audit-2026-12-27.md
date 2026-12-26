# WELLWITH OS operational UI modernization inventory — 27 Dec 2026

Source: all 48 lazy-loaded route entries in `src/app/AppShell.svelte` on main `3887d5d`; combined staged release rebased to `8999d42` after #543 and #544 were independently merged. This is an implementation and visual verification register, not a claim of production browser coverage or a role/access change. Customer storefront (separate site) is not in the 48 staff routes. Existing independent release checks cover their listed fixture scenarios; only rows marked Tranche 1–4 are changed by this proposed combined PR. Earlier separate #538 is not superseded until the combined release passes all independent checks. Work on overlapping operational tasks is intentionally isolated. Existing permission checks, audit history, posting, price calculation, financial semantics and server callables must remain in place.

| Route | Module | UI audit / next step | Status |
|---|---|---|---|
| dashboard | Dashboard | Review cards and navigation hierarchy separately from staff portal shell; maintain bounded read-only KPI semantics. | Pending dedicated browser pass |
| pos | Point of Sale | Existing checkout and invoice correction preserved; simplified shift close separately. | #544 shift panel merged; full POS unchanged |
| products | Product Master | 12-card pagination, search across all records, expandable pricing and browser test. | Existing modernized UI |
| productCategories | Product Category Master | Summary filters, 12 categories/page, focused create/edit, responsive cards and existing recovery guards. | Tranche 1 |
| inventory | Inventory | Stock / warehouse / opening workflow, compact mobile lists. | Existing modernized UI |
| sales | Sales Register | LED-style date/channel totals, incremental records, compact detail, WhatsApp invoice controls. | Existing modernized UI |
| posAnalytics | Sales Analytics | Bounded grouped reports; reduce header/filter form size, compact KPI hierarchy. | Tranche 3 |
| exhibitionAnalytics | Exhibition Performance | Consolidated performance tab in the one Exhibition workspace; old route remains compatible. | #543 merged separately |
| exhibitionPriceGuide | Exhibition Price Guide | Consolidated selling and stock price guide tab in Exhibition; old route remains compatible. | #543 merged separately |
| exhibition | Exhibition Management | Single Exhibition workspace management, price guide and performance. | #543 merged separately |
| gstInvoice | GST Invoice & Printer | Keep A4/thermal printable DOM untouched; compact on-screen settings. | Tranche 4 |
| customers | Customer CRM | Recently gained historical purchases. Protect reviewed import and identity linking; verify existing card filters. | Tranche 3 |
| customerReorders | Customer Reorder Queue | Search loaded requests, 12/page, mobile list/detail/back; preserve stage transitions and server notes. | Tranche 1 |
| customerSupport | Customer Support Tickets | Search/status, 12/page, mobile thread; prevent stale thread when switching tickets. | Tranche 1 |
| whatsapp | WhatsApp | Existing hub / child workspace, compact cards. | Existing modernization; review later |
| whatsappInbox | WhatsApp Inbox (child) | Existing chat/media/lead status; avoid changing composer/permission semantics. | Existing modernization; review later |
| appOrders | App Orders | Existing compact stage rail, mobile detail and pre-bookings fixture. | Existing modernized UI |
| customerStoreMembers | Online Store Members | 12/page, expandable identity cards, PIN filter and date/search; explicit loaded-count visibility. | Tranche 1 |
| salesRecommendations | Offers & Promotions | Separate quantity offers and campaigns; compact tabs and safe send confirmation. | Tranche 3 |
| customerLedger | Customer Ledger | Search long customer directory; better statement readability/card layout/receipt focus without changing journal entries. | Tranche 2 |
| crm | CRM & Leads | Existing CRM design system and workspace detail; audit empty/filter/large-list states. | Tranche 4 |
| supplierMaster | Supplier Master | 12 cards/page, search, type and GST filters, expandable contacts/cost and browser test. | Existing modernized UI |
| supplierLedger | Supplier Ledger | Dense invoice table, due calendar and statement; reduce visual noise, bounded browsing with unchanged totals/export. | Tranche 2 |
| purchases | Purchases & Goods Receipt | Recently unified purchase + damaged quantities and GST rate mode. | Existing modernized UI / recent release |
| purchaseOrders | Purchase Orders | Dense order list and line-editor table; preserve create/amend/receive/cancel/retry paths. | Tranche 2 |
| returns | Purchase Returns | Search stock batches; compact eligible/history lists and correct form focus, no quantity logic changes. | Tranche 2 |
| fulfilment | Fulfilment & Dispatch | Dense order register + dispatch detail; maintain label, booking and invoice status. | Tranche 2 |
| salesReturns | Sales Returns & Credit Notes | Present eligible invoices and batch details compactly without changing credit-note calculations. | Tranche 4 |
| expenses | Expenses | Improved expense register and staff request intake; actual counter cash payout gated. | #544 merged separately |
| expensesMaster | Expense Master | Expense category cards and activity navigation; separate from expense entry/closing; access stays scoped. | Tranche 4 |
| books | Books & Accounts | Counter closing reconciliation and payments preserved in separate release. | #544 merged separately |
| gstReports | GST Reports | Improve crowded report filters and section navigation; preserve calculations and export. | Tranche 3 |
| hr | HR & Payroll | Independent attendance-site settings and HR entry points; payroll logic preserved. | #543 merged separately |
| wallet | My Staff Wallet | Personal staff wallet reachable from Staff Portal; component unchanged. | Portal link #543; separate visual pass pending |
| staffAttendance | My Attendance | Staff Portal, morning punch reminder and audited cross-site check-out. | #543 merged separately |
| payslips | My Payslips | Personal payslips reachable from Staff Portal; component unchanged. | Portal link #543; separate visual pass pending |
| leaveRequests | Leave Management | Leave workflow reachable from Staff Portal; component unchanged. | Portal link #543; separate visual pass pending |
| holidayCalendar | Holiday Calendar | Staff calendar reachable from Staff Portal; component unchanged. | Portal link #543; separate visual pass pending |
| announcements | Announcements | Announcements reachable from Staff Portal; component unchanged. | Portal link #543; separate visual pass pending |
| lunchAdmin | Lunch Corrections | Audit-sensitive staff corrections. | Separate Staff owner |
| attendanceCorrections | Attendance Corrections | Preserve correction approval and audit. | Separate Staff owner |
| attendancePeriodReview | Attendance Period Review | Preserve review/locking permissions. | Separate Staff owner |
| shiftSchedules | Shift & Weekly-off Calendar | Preserve schedules and worksite validation. | Separate Staff owner |
| shiftAttendanceReview | Shift-aware Attendance Review | Preserve attendance status semantics. | Separate Staff owner |
| marketing | Marketing | Campaign filter readability and report hierarchy; preserve manual attribution and spending metrics. | Tranche 3 |
| reports | Reports & Analytics | Many report tables and tabs; compact sections and clear date range semantics without financial changes. | Tranche 3 |
| settings | Settings | Duplicate Exhibition list/creation retired; other admin settings preserved. | #543 merged separately |
| admin | Super Admin | Security-sensitive administration; review compact presentation only, no access expansion. | Tranche 4 |

Verification rule for each changed workspace: exercise the actual Svelte component against isolated synthetic Firebase responses, widths 320/390/768/1280, no document horizontal overflow, bounded records, full search of loaded data, safe action handlers, and accessible responsive navigation. Do not treat an unmapped or untested feature as verified. No real messages, payments, inventory or identity data should be created during UI testing. Financial, stock and HR posting require dedicated integration tests in addition to visual tests. A PR is a draft/review candidate until the independent release owner verifies it; this inventory is not proof of production deployment.

**Combined coverage:** 20 changed workspaces (4 + 5 + 6 + 5). Four isolated hosted browser suites exercise the real component entry points. Local typecheck and syntax checks are necessary but do not replace hosted browser verification. Remaining routes are either recently modernized, reserved for Exhibition/Attendance/Cashier releases, or still require a dedicated visual pass; the audit does not claim that all 48 routes are newly redesigned.
