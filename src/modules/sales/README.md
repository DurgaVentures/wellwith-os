# Sales Register

The Sales Register reads the `sales` collection created by Point of Sale. It is currently restricted to an active `super_admin` profile, matching the current Firestore rules.

Release 1 includes:
- Latest 500 sales records ordered by `createdAt` descending.
- Search by invoice, customer name/mobile, product name and SKU.
- Filters for sales channel, payment mode, status and sale date range.
- Filtered invoice count, completed count, units sold and sales value.
- Read-only invoice detail drawer.
- CSV export of the currently loaded and filtered records.

This module does not edit, cancel, refund or reverse sales. Those operations must be implemented as controlled workflows with corresponding stock movement reversals.
