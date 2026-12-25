# POS invoice correction review

Draft only. Start at Sales Register → View → Edit in POS. The same PosHome loads the original sale. The callable checks the current staff document on every request, including retries. It accepts active managers, owners and super admins.

## Supported corrections

* Correct a walk-in name or a unique Indian contact number. For an existing customer, use Edit Customer Details to review or correct the master name first. Enter the exact master name in the invoice to bring the snapshot into agreement. The correction preserves customer ID, order count and attribution. A mobile identity change or duplicate needs Customer Master review. No reassigning the debtor.
* For unpaid, unadjusted ordinary pack sales, edit products, quantity, price and free items. GST follows the original place of supply and verified product rates. Matching batch allocations are retained. Net releases use original allocations in reverse expiry order. Extra stock uses FEFO. Every stock delta updates both batch views and creates a signed movement. The correction sets outstanding amounts to the new gross. It never creates a payment or posts a journal.
* For an eligible unpaid online invoice, switch between Credit with a linked customer and due date, and COD. Pending dispatch COD is checked and adjusted in the transaction. Use dispatch review for shipments that have progressed. Use the linked order workflow for customer-store orders.
* For paid, shortage, event and CRM sales only supported identity corrections are available, subject to linkage checks. Use receipt reconciliation or a reviewed credit note for settled amounts. Resolve shortages with inventory first. Review attributed amount changes with CRM and finance. Piece allocations, reserved batches, legacy tax data and registered buyers require specialist review.

## Issued number and date

Checkout sets invoiceIssueDate and invoiceIssuedAt when it assigns the sequence. The register selects completed sales. The ordinary Firestore edit allowlist excludes saleDate and the invoice identifiers. The separate channel-transfer exception is outside this workflow. There is no eligible unissued invoice here. The callable rejects extra date, sequence, customer ID, payment evidence and tax fields. For a wrong issue date or series, preserve the original and ask finance to review the filing and settlement state before a documented reversal or credit note and a separately issued replacement using the next authorized sequence. Do not decrement counters. This is an application constraint, not a jurisdiction-specific legal opinion.

## Retry and release

An exact retry with the same staff ID, reviewed version and payload returns the committed receipt. A changed payload based on a stale version fails. After an uncertain save retry unchanged or reopen the register and check the invoice before starting another correction.

Before release, review authorization on the legacy direct Firestore edit and transfer paths. Existing rules still mention cashier. This draft does not modify rules or remove access used by other clients. Require an audited migration that closes direct correction writes while retaining authorized transfers, then verify old clients cannot bypass the callable. Confirm the actual financial close, GST filing, messaging, shift, stock and dispatch record formats in staging. Review independent period locks and any external ledger integrations before allowing financial edits. Test the runtime service account, region, CORS, production-like role claims and callable in staging before enabling the UI. There is no client-write fallback.

## Local checks

Install root and functions dependencies. Build functions first. Run the transport test from the repository root against a fresh demo project with the Firebase CLI.

```sh
npm --prefix functions run build
node --test tests/invoice-correction.test.mjs
node_modules/.bin/firebase emulators:exec --project demo-invoice --only auth,firestore 'node functions/test/correctInvoice.transport.mjs'
```

The test serves the exported onCall handler on loopback port 5001 and checks Auth emulator tokens. It uses synthetic records. To run browser checks, provide playwright-core in the test environment, set CHROMIUM_PATH to the local Chromium executable and export INVOICE_BROWSER=1 before running the emulator command. The Vite test fixture points Firebase at localhost and initializes AppShell in Sales Register. No live function or data is needed.
