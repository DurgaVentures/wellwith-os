# WELLWITH POS — Simple Offline Order Queue

Status: POS queue capture and an automatic Firestore sync path are implemented on the draft branch. Build/CI validation and real-device offline/reconnect verification are still required before production deployment.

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
- The existing POS Firestore transaction uses a deterministic sale document ID derived from the queue ID. It checks for that sale before allocating an invoice number or reading/writing stock, so an ambiguous commit retry returns the existing invoice without a second deduction.
- Stock is validated against live Firestore quantities at sync time. If stock is no longer sufficient, the order remains blocked for staff review rather than creating a negative stock balance.
- Cash may be recorded as locally reported. UPI/card payments must not be marked server-confirmed unless the payment evidence can be verified.

## Current code foundation

`src/services/offline/offlineOrderQueue.ts` adds:
- IndexedDB queue persistence;
- FIFO listing of queued orders;
- pending/syncing/synced/blocked states;
- retryable versus business-conflict handling;
- a sequential sync runner that accepts the POS server-sync callback.

The shared offline IndexedDB schema version is 3. Existing exhibition snapshot and outbox stores are preserved. POS starts FIFO sync after the Firestore connectivity probe confirms recovery, after auth/data initialization, and when the app returns to the foreground. Sync runs under the original creating staff UID and restores the active bill state after each queued order.

## Remaining validation work

1. Run the pull-request build and existing test suite; the latest commit currently has no reported CI status.
2. Add focused automated tests for queue persistence, FIFO retry, duplicate retry after an ambiguous commit, insufficient stock, staff authorization, invoice sequencing and atomic stock deduction.
3. Test on the actual POS device in airplane mode, restore connectivity, restart the app, and verify that each order receives exactly one invoice and one stock deduction.
4. Confirm the original staff account is signed in when syncing. Orders created by another staff UID remain pending until that account signs in.

## Deliberately removed from the initial scope

- No Firestore stock reservation ledger.
- No per-device reserved stock pools.
- No preallocated invoice number ranges.
- No complicated two-terminal allocation planner as a prerequisite to queueing.

The queue is a local pending-order buffer. Firestore remains the source of truth when orders sync. Because stock is not reserved during a network outage, a queued order can be blocked if stock is sold elsewhere before it reconnects; this must be visible rather than silently overselling.
