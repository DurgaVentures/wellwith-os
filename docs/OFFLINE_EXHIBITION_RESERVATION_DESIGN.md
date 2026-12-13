# Offline Exhibition POS — Firestore Reservation Ledger Design

Status: Stage 6 design specification. Not enabled in production.

## Verified current behaviour

- POS checkout reads `posStockBatches` and allocates FEFO stock inside the sale transaction.
- The same checkout decrements both `posStockBatches.remainingQty` and `inventoryBatches.remainingQty`, creates a `sales_out` movement, creates the sale, and increments the existing `invoiceSequences` counter in one Firestore transaction.
- Firestore rules currently validate the stock projections through the linked movement and sale. They do not have an offline-reservation collection or reservation-aware stock floor.
- The invoice rule requires a normal sale's `invoiceSequenceNumber` to equal the pre-transaction `lastNumber + 1`. Advancing that counter to reserve a future range would break normal checkout.

## Required invariant

For every physical batch:

`0 <= reservedQty <= remainingQty`

A normal online sale may reduce physical `remainingQty`, but its resulting quantity must never be below the reservation ledger's `reservedQty`.

An offline-synced sale must atomically:
1. prove it belongs to an active device reservation;
2. prove the sale quantity is within that device's remaining allocation;
3. reduce physical batch quantity;
4. reduce the reserved quantity by the same amount;
5. create the sale and stock movement with an idempotency key.

This makes the reserved units unavailable to every ordinary POS checkout, while preserving the existing meaning of `remainingQty` as physical stock not yet sold.

## Proposed Firestore documents

### `offlineStockLocks/{batchId}`

One contention document per stock batch:

- `batchId`: same as document ID
- `reservedQty`: aggregate quantity reserved across devices
- `allocations`: map keyed by opaque device reservation ID; each value contains `deviceId`, `eventId`, `uid`, `quantity`, `remainingQty`, `status`
- `updatedAt`, `updatedBy`

All reservations for a given batch must read and update this same document in one Firestore transaction. This serializes concurrent reservation attempts and prevents two terminals from both reserving the same units. Do not implement this as a query over separate reservation documents: Firestore transactions do not lock query phantoms.

### `offlineDeviceReservations/{reservationId}`

A reservation manifest containing:

- event ID and event date window;
- device ID and assigned staff UID;
- state: `active`, `closed`, or `reconciled`;
- immutable batch allocations and reserved invoice range metadata;
- creation and closure audit fields.

Reservation creation must be online, authorized, and atomic with every affected `offlineStockLocks` update. Only the designated device identity and assigned staff UID may use that reservation. The reservation must be tied to one exhibition event.

## Required changes before enabling reservations

1. Add a reservation transaction service. It must read every affected POS stock batch, inventory batch, lock document, active event and staff authorization before any write. Reject if requested allocation exceeds `remainingQty - reservedQty`.
2. Add strict rules for lock and reservation documents. Client writes must be limited to a valid reservation transaction with matching `getAfter()` records, caller identity, event, batch, and aggregate quantities. Clients must not be able to directly raise or lower `reservedQty`.
3. Extend both `posStockBatches` and `inventoryBatches` update rules so the resulting `remainingQty` cannot fall below the lock's post-transaction `reservedQty`. Preserve existing movement/sale linkage checks.
4. Update ordinary POS stock reads and transaction allocation to use `availableQty = remainingQty - reservedQty`. The Firestore rules remain the enforcement boundary; the UI calculation is not authorization.
5. Implement an explicit close/release workflow. Never release a reservation solely because a timestamp expired: an offline device may still be operating and could otherwise sell stock that has been reassigned. Release requires the device to reconnect and attest that its local queue is empty or has been fully uploaded/reconciled.
6. Implement sync as idempotent transactions. A deterministic sale ID / outbox ID must be checked before any stock or reservation mutation. If a prior attempt committed but its response was lost, retry must return the existing sale and must not deduct stock again.
7. Add Firestore emulator tests for concurrent reservations, oversubscription, normal online sale blocked by reserved floor, authorized offline sync consuming only its allocation, cross-device access denial, invalid release, duplicate sync, and reservation release after reconciliation.
8. Measure compiled rules size and run the complete existing Firestore rules suite before considering any deployment.

## Invoice numbering is deliberately separate

Do not advance `invoiceSequences.lastNumber` to reserve offline ranges. Existing sale validation expects the next number to be exactly the previous committed number plus one. A separate reservation collection and a carefully audited sync path are required. Until that exists, offline checkout must use provisional local receipt IDs and must not present them as final GST invoice numbers.

## Operational safeguards

- A reservation is per device; do not let two disconnected devices share one device ID.
- No customer or CRM records are needed for the stock reservation foundation.
- Cash received offline may be recorded as locally attested. UPI/card must remain pending/unverified without evidence.
- Offline receipts remain provisional until server sync succeeds.
- IndexedDB persistence can be evicted or the device can be lost; this cannot be treated as durable server backup.
- Firebase Spark compatibility is a constraint: this design uses Firestore client transactions and security rules, not Cloud Functions.

## Go/no-go gate

Do not enable offline checkout until all emulator tests pass, the rules size remains below the repository's 256 KB budget, both terminals pass simultaneous-use tests, and a real-device airplane-mode/reconnect test proves no duplicate invoices, duplicate stock deductions, or overselling.
