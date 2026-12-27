# WELLWITH OS operational UI modernization inventory — 27 Dec 2026

Source: all 48 lazy-loaded route entries in `src/app/AppShell.svelte`. The first four visual tranches (20 workspaces) merged in #545; this final proposed tranche adds ten Staff/HR and four core workspaces. This is an implementation and visual verification register, not production browser coverage or a role/access change. Customer storefront is separate. #543 Exhibition and Staff Portal and #544 cashier and expense workspaces remain separately verified releases. Existing permission checks, audit history, posting, price calculation, financial semantics and server callables must remain in place.

| Route | Module | UI audit / next step | Status |
|---|---|---|---|
| dashboard | Dashboard | Compact operational KPI cards and navigation, existing reporting calculations. | Final visual tranche (core) |
| pos | Point of Sale | Compact responsive product/cart/payment and correction workspace; preserve checkout and inventory controls. | Final visual tranche (core) |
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
| books | Books & Accounts | Compact ledger/journal panels and responsive rows, retain posting and counter close. | Final visual tranche (core) |
| gstReports | GST Reports | Improve crowded report filters and section navigation; preserve calculations and export. | Tranche 3 |
| hr | HR & Payroll | Audited existing employee directory, overview and tabs; sensitive payroll and GPS controls unchanged. | Existing modernized UI / #543; unchanged here |
| wallet | My Staff Wallet | Compact balance and ledger cards, bounded pagination, existing wallet totals and visibility. | Final visual tranche (HR) |
| staffAttendance | My Attendance | Staff Portal, morning punch reminder and audited cross-site check-out. | #543 merged separately |
| payslips | My Payslips | Compact approved salary details and bounded payment history; preserve print and run validation. | Final visual tranche (HR) |
| leaveRequests | Leave Management | Compact request form and paged decision queue/history; preserve review workflow. | Final visual tranche (HR) |
| holidayCalendar | Holiday Calendar | Compact calendar and bounded holiday lists; retain holiday management checks. | Final visual tranche (HR) |
| announcements | Announcements | Compact paged announcements and acknowledgment lists; retain permissions and actions. | Final visual tranche (HR) |
| lunchAdmin | Lunch Corrections | Searchable lunch record selector and compact correction panels; retain all records and audit. | Final visual tranche (HR) |
| attendanceCorrections | Attendance Corrections | Compact paged correction records, retain existing pending and review controls. | Final visual tranche (HR) |
| attendancePeriodReview | Attendance Period Review | Compact exception queues, paged details and existing verified reviewer and payroll-lock visibility. | Final visual tranche (HR) |
| shiftSchedules | Shift & Weekly-off Calendar | Compact editor and paged current schedules/audit records; preserve worksite and scheduling logic. | Final visual tranche (HR) |
| shiftAttendanceReview | Shift-aware Attendance Review | Compact labeled attendance cards and paged integrity and comparison rows; preserve status semantics. | Final visual tranche (HR) |
| marketing | Marketing | Campaign filter readability and report hierarchy; preserve manual attribution and spending metrics. | Tranche 3 |
| reports | Reports & Analytics | Many report tables and tabs; compact sections and clear date range semantics without financial changes. | Tranche 3 |
| settings | Settings | Compact settings navigation and panels, preserve canonical Exhibition redirect. | Final visual tranche (core) |
| admin | Super Admin | Security-sensitive administration; review compact presentation only, no access expansion. | Tranche 4 |

Verification rule for each changed workspace: exercise the actual Svelte component against isolated synthetic Firebase responses, widths 320/390/768/1280, no document horizontal overflow, bounded records, full search of loaded data, safe action handlers, and accessible responsive navigation. Do not treat an unmapped or untested feature as verified. No real messages, payments, inventory or identity data should be created during UI testing. Financial, stock and HR posting require dedicated integration tests in addition to visual tests. A PR is a draft/review candidate until the independent release owner verifies it; this inventory is not proof of production deployment.

**Combined coverage:** #545 delivered 20 changed workspaces (4 + 5 + 6 + 5). The proposed final visual-only tranche adds 14 (ten Staff/HR and four core) for 34 new workspace redesigns across these two changes. The 48-route audit includes earlier modernized and separately released work, including three aliases for the single Exhibition workspace. HR & Payroll, WhatsApp and other already-modern routes are not newly redesigned by this tranche. Actual source-component browser checks at 320/390/768/1280 and independent release verification determine readiness; this register is not a production deployment claim.
