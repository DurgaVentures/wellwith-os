# Reports & Analytics V1

Read-only, Super Admin-only operational reporting from existing Firestore collections.

## Reports
- Date-range sales and sales-return summaries.
- Channel sales, completed invoice register and top products, net of return quantities/value.
- Current inventory by product, stock valuation using remaining batch quantity × stored unit cost, expired units and reorder-level flags.
- Paid operating expenses by category, supplier purchase invoices and purchase returns.
- Current customer invoice receivables / customer credits and supplier payables / supplier credits.
- Marketing campaign metrics and regular payroll balances, with development test payroll excluded from regular payroll figures.
- CSV export for summary, sales, inventory, finance and marketing report views.

## Data boundaries
- No writes and no new Firestore collections are created by this module; existing read permissions for the active Super Admin are used.
- Date filters apply to period activity. Inventory, receivable/payable balances and customer/supplier counts are current snapshots and are explicitly labelled as such.
- Campaign spend, revenue and result counts are cumulative manually entered campaign figures. A date-range campaign filter selects campaigns whose dates overlap the range; it does not turn cumulative values into period-specific values.
- Payroll test runs are excluded from regular payroll totals and shown as a separate count.
- Sales values are invoice totals as recorded (GST-inclusive); expenses are recorded paid totals (GST-inclusive). This module does not calculate statutory profit or replace Books & Accounts / GST Reports.
