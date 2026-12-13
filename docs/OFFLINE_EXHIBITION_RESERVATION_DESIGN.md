# WELLWITH POS — Simple Offline Order Queue

Status: implementation foundation added; POS checkout integration and end-to-end sync validation remain required. Offline billing is not yet enabled.

## Intended user experience

1. POS continues to work normally while the server is reachable.
2. If internet is unavailable, the staff member can save the current order to a local **Pending Sync Queue**.
3. The order is stored in IndexedDB on that device and shown as pending.
4. When connectivity returns, WELLWITH OS syncs queued orders automatically, in creation order.
5. A successful server commit marks the order synced and records its final invoice number.
6. A temporary network failure leaves the order pending for retry. A genuine business conflict (for example, insufficient stock) is marked blocked for staff review.

## Data and numbering rules

- Queue IDs are generated locally and are stable across retries.
- Do not allocate final invoice numbers while offline. The server assigns the next invoice number in the existing Firestore transaction when it accepts the queued order.
- The offline queue entry is a provisional order, not a final GST invoice.
- The server transaction must use the queue ID as an idempotency key. If the response is lost after commit, a retry must find the already-created sale and return its invoice number without deducting stock again.
- Stock is validated against live Firestore quantities at sync time. If stock is no longer sufficient, the order remains blocked for staff review rather than creating a negative stock balance.
- Cash may be recorded as locally reported. UPI/card payments must not be marked server-confirmed unless the payment evidence can be verified.

## Current code foundation

`src/services/offline/offlineOrderQueue.ts` adds:
- IndexedDB queue persistence;
- FIFO listing of queued orders;
- pending/syncing/synced/blocked states;
- retryable versus business-conflict handling;
- a sequential sync runner that accepts the POS server-sync callback.

The shared offline IndexedDB schema version is now 3. Existing exhibition snapshot and outbox stores are preserved.

## Remaining implementation work

1. Add a POS **Queue order** action when Firestore is unreachable. Persist the complete immutable checkout snapshot (channel, event, cart lines/prices, customer/shipping details, payment details, staff UID and sale date).
2. Add a pending queue count/list in POS and make queued orders visible after app restart.
3. Implement the sync callback using the existing POS sale transaction, preserving customer, CRM, GST, FEFO and invoice-sequence rules.
4. Use a deterministic sale document ID derived from the queue ID. Check for an existing sale inside the transaction before allocating an invoice number or touching stock.
5. Start sync on app load, connectivity recovery and foreground/resume; retry transient failures with backoff. Do not depend on iOS Background Sync.
6. Add emulator tests for duplicate retry after an ambiguous timeout, concurrent queue sync, insufficient stock, staff authorization, invoice sequencing and atomic stock deduction.
7. Test real devices in airplane mode and after reconnect. Confirm queued orders survive app restarts and never create duplicate invoices or stock deductions.

## Deliberately removed from the initial scope

- No Firestore stock reservation ledger.
- No per-device reserved stock pools.
- No preallocated invoice number ranges.
- No complicated two-terminal allocation planner as a prerequisite to queueing.

The queue is a local pending-order buffer. Firestore remains the source of truth when orders sync. Because stock is not reserved during a network outage, a queued order can be blocked if stock is sold elsewhere before it reconnects; this must be visible rather than silently overselling.
