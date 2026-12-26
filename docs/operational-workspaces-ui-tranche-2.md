# UI tranche 2: finance and stock operations

Builds on UI-only tranche 1 (#538). In this isolated tranche, no new financial or stock posting functions, rules or collection writes are introduced. All pagination is **display-only** over the existing loaded records: totals and CSV export retain their original full loaded datasets.

- Customer Ledger: searchable 12-row customer directory and focused account detail on mobile, visible account amounts, 20-row statement pages and stacked mobile transaction presentation. Pending receipt recovery stays reachable and blocks switching accounts as previously.
- Supplier Ledger: visible four-section rail instead of dropdown, existing supplier selector remains, chosen supplier remains identifiable while searching, 20-row payment/invoice/statement pages, responsive finance history. Payment allocation and recovery rules unchanged.
- Purchase Returns: one focused eligible-batch or history view, search across all loaded records, twelve cards per page, existing batch return form and debit-note print. No return action for read-only Accounts role.
- Purchase Orders: 12 compact order cards, expand to reveal exact prior action set and supplier/line context; search globally across loaded POs, filter by due/status, all invoice/delivery/amendment/cancellation actions retained.
- Fulfilment: 12 shipment rows/cards per page and tablet-friendly cards; telecaller updates shown for orders on current page, existing permissions/shipment drawer and printed label untouched.

Actual browser fixture should run at 320/390/768/1280 with fake Firebase calls, and validate that simple browsing never posts stock or money, all page filters operate, and owner/read-only roles retain existing action visibility. Existing financial, stock and role regression checks remain mandatory for release.
