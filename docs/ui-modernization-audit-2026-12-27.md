# WELLWITH OS operational UI modernization inventory — 27 Dec 2026

Source: all 48 lazy-loaded route entries in `src/app/AppShell.svelte` on main `3887d5d`. This is an implementation and visual verification register, not a claim of production browser coverage or a role/access change. Customer storefront (separate site) is not in the 48 staff routes. Existing independent release checks cover their listed fixture scenarios; only the rows marked tranche 1 are changed by this PR. Work on overlapping operational tasks is intentionally isolated. Existing permission checks, audit history, posting, price calculation, financial semantics and server callables must remain in place.

| Route | Module | UI audit / next step | Status |
|---|---|---|---|
| dashboard | Dashboard | Review cards and navigation hierarchy separately from staff portal shell; maintain bounded read-only KPI semantics. | Pending dedicated browser pass |
| pos | Point of Sale | Preserve live checkout, correction, warehouse and tax behavior; cashier shift is separate work. | Operational owner / hold |
| products | Product Master | 12-card pagination, search across all records, expandable pricing and browser test. | Existing modernized UI |
| productCategories | Product Category Master | Summary filters, 12 categories/page, focused create/edit, responsive cards and existing recovery guards. | Tranche 1 |
| inventory | Inventory | Stock / warehouse / opening workflow, compact mobile lists. | Existing modernized UI |
| sales | Sales Register | LED-style date/channel totals, incremental records, compact detail, WhatsApp invoice controls. | Existing modernized UI |
| posAnalytics | Sales Analytics | Bounded grouped reports; reduce header/filter form size, compact KPI hierarchy. | Pending dedicated pass |
| exhibitionAnalytics | Exhibition Performance | Performance under a single Exhibition workspace. | Separate Exhibition owner |
| exhibitionPriceGuide | Exhibition Price Guide | Same centralized exhibition workspace. | Separate Exhibition owner |
| exhibition | Exhibition Management | Eliminate duplicate creation paths; keep operational links. | Separate Exhibition owner |
| gstInvoice | GST Invoice & Printer | Keep A4/thermal printable DOM untouched; compact on-screen settings. | Pending dedicated pass |
| customers | Customer CRM | Recently gained historical purchases. Protect reviewed import and identity linking; verify existing card filters. | Recent release; pending dedicated pass |
| customerReorders | Customer Reorder Queue | Search loaded requests, 12/page, mobile list/detail/back; preserve stage transitions and server notes. | Tranche 1 |
| customerSupport | Customer Support Tickets | Search/status, 12/page, mobile thread; prevent stale thread when switching tickets. | Tranche 1 |
| whatsapp | WhatsApp | Existing hub / child workspace, compact cards. | Existing modernization; review later |
| whatsappInbox | WhatsApp Inbox (child) | Existing chat/media/lead status; avoid changing composer/permission semantics. | Existing modernization; review later |
| appOrders | App Orders | Existing compact stage rail, mobile detail and pre-bookings fixture. | Existing modernized UI |
| customerStoreMembers | Online Store Members | 12/page, expandable identity cards, PIN filter and date/search; explicit loaded-count visibility. | Tranche 1 |
| salesRecommendations | Offers & Promotions | Separate quantity offers and campaigns; compact tabs and safe send confirmation. | Pending dedicated pass |
| customerLedger | Customer Ledger | Search long customer directory; better statement readability/card layout/receipt focus without changing journal entries. | Pending dedicated pass |
| crm | CRM & Leads | Existing CRM design system and workspace detail; audit empty/filter/large-list states. | Pending dedicated pass |
| supplierMaster | Supplier Master | 12 cards/page, search, type and GST filters, expandable contacts/cost and browser test. | Existing modernized UI |
| supplierLedger | Supplier Ledger | Dense invoice table, due calendar and statement; reduce visual noise, bounded browsing with unchanged totals/export. | Pending dedicated pass |
| purchases | Purchases & Goods Receipt | Recently unified purchase + damaged quantities and GST rate mode. | Existing modernized UI / recent release |
| purchaseOrders | Purchase Orders | Dense order list and line-editor table; preserve create/amend/receive/cancel/retry paths. | Pending dedicated pass |
| returns | Purchase Returns | Search stock batches; compact eligible/history lists and correct form focus, no quantity logic changes. | Pending dedicated pass |
| fulfilment | Fulfilment & Dispatch | Dense order register + dispatch detail; maintain label, booking and invoice status. | Pending dedicated pass |
| salesReturns | Sales Returns & Credit Notes | Present eligible invoices and batch details compactly without changing credit-note calculations. | Pending dedicated pass |
| expenses | Expenses | Staff cash-counter expense workflow and approval under separate task. | Separate Cashier/Expense owner |
| expensesMaster | Expense Master | Same expense owner; category access must stay scoped. | Separate Cashier/Expense owner |
| books | Books & Accounts | Closing reconciliation and cash handling overlap. | Separate Cashier/Expense review before visual edits |
| gstReports | GST Reports | Improve crowded report filters and section navigation; preserve calculations and export. | Pending dedicated pass |
| hr | HR & Payroll | Staff portal and payroll protections. | Separate Staff owner |
| wallet | My Staff Wallet | Personal scoped view, no role widening. | Separate Staff owner |
| staffAttendance | My Attendance | Multi-site punch-out and morning reminder. | Separate Staff owner |
| payslips | My Payslips | Personal scoped view. | Separate Staff owner |
| leaveRequests | Leave Management | Existing staff action navigation. | Separate Staff owner |
| holidayCalendar | Holiday Calendar | Existing calendar/schedule semantics. | Separate Staff owner |
| announcements | Announcements | Portal entry and acknowledgement controls. | Separate Staff owner |
| lunchAdmin | Lunch Corrections | Audit-sensitive staff corrections. | Separate Staff owner |
| attendanceCorrections | Attendance Corrections | Preserve correction approval and audit. | Separate Staff owner |
| attendancePeriodReview | Attendance Period Review | Preserve review/locking permissions. | Separate Staff owner |
| shiftSchedules | Shift & Weekly-off Calendar | Preserve schedules and worksite validation. | Separate Staff owner |
| shiftAttendanceReview | Shift-aware Attendance Review | Preserve attendance status semantics. | Separate Staff owner |
| marketing | Marketing | Campaign filter readability and report hierarchy; preserve manual attribution and spending metrics. | Pending dedicated pass |
| reports | Reports & Analytics | Many report tables and tabs; compact sections and clear date range semantics without financial changes. | Pending dedicated pass |
| settings | Settings | Duplicate Exhibition creation entry handled by Exhibition work; other admin settings not touched. | Separate Exhibition owner / sensitive |
| admin | Super Admin | Security-sensitive administration; review compact presentation only, no access expansion. | Pending dedicated pass |

Verification rule for each changed workspace: exercise the actual Svelte component against isolated synthetic Firebase responses, widths 320/390/768/1280, no document horizontal overflow, bounded records, full search of loaded data, safe action handlers, and accessible responsive navigation. Do not treat an unmapped or untested feature as verified. No real messages, payments, inventory or identity data should be created during UI testing. Financial, stock and HR posting require dedicated integration tests in addition to visual tests. A PR is a draft/review candidate until the independent release owner verifies it; this inventory is not proof of production deployment.
