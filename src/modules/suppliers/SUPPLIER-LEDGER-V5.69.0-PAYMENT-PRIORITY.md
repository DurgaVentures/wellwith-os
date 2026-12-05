# Wellwith OS V5.69.0 — Supplier Payment Priority & Due-Date Management

## Changes
- Added invoice-level payment priority classification to the all-supplier outstanding register.
- Priorities: Critical (>90 days overdue), High (31–90 days overdue), Medium (1–30 days overdue), Due today, Due soon (1–7 days), and Scheduled (>7 days).
- Outstanding invoices are ordered by payment priority and then due date.
- Added a payment-priority filter alongside the existing ageing filter.
- Extended the ageing CSV export with payment priority and days until due.

## Accounting and data safety
- Classification is derived from each invoice due date (falling back to invoice date where no due date exists) and current date.
- This is a prioritisation aid, not a payment instruction or automated payment.
- No Firestore writes, payment allocations, ledger postings, inventory changes, schema migrations or security-rule changes.
- Existing ageing buckets and totals are retained.
