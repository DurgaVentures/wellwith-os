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

## Staged release and accounting audit

1. Review backend draft #469 first. No configuration is created by the callable. Stage only correctInvoice, using the existing regional runtime after reviewing its access. The deploy-role-claim-functions workflow does not automatically select this new endpoint. Confirm the staging service account, Auth tokens and permitted origins before any client cutover.
2. Review this client against that exact backend. Force a lost response in staging, verify the saved receipt on recovery, retry from another session, and verify no repeated movement, audit or payment. Clear old cached clients before rules cutover. A review or save failure never falls back to direct sale edits.
3. Review the separate transfer-only rules diff after client acceptance. Test the generated artifact on emulators and in staging, including legacy apps, transfer, stock, returns, checkout, claims and dispatch. Block activation while direct edits remain possible. Roll back by closing the new period controls first. Keep the narrow rules and original audit history.
4. Finance must independently verify GST and accounting close evidence for every applicable month. The repository has cashier shift closure and cash reconciliation but no authoritative shared open-period calendar. The new server-only invoiceCorrectionPeriods/YYYY-MM gate covers the original sale, issue and current months. A missing record, mismatched period, non-open status or missing positive accountingOpen and taxOpen blocks corrections. These controls are a proposed additional safeguard. They do not establish that external books or tax filings are open. Define the owner and synchronization process before use. No production control is authorized by this draft.
5. Leave returnsReconciled and codReceivableVerified disabled. The positive capability tests use synthetic fixtures only. SalesReturns.svelte selects original sales_out and original quantities. Before quantity or product changes, implement and test net allocations including signed corrections, previous progress, reductions, new batches and recalculated caps. Books.svelte currently debits receivables for Credit only, treats other modes as collections, and ignores non-Credit customer receipts. Before COD changes, reconcile unpaid COD in journals, receipts, credit notes, shift totals and dispatch. Validate real close controls and external/manual journals beyond structured sale ID and exact invoice references. A manual journal alone does not fix tender or shift evidence.

## Operational decision table

| Situation | Safe current route |
| --- | --- |
| Paid Store or Exhibition, wrong Cash, UPI, Card or Split | Preserve the invoice and payment proof. Reconcile the original drawer, shift, tender reference and settlement with finance. No linked POS tender reversal and repost workflow was found. Hold the change pending a dual-reviewed reversal and replacement allocation against the same sale with no additional collection. Never use a fictitious return or another POS sale. |
| Wrong sale date, issue date or number | Preserve issued identity. Record the discrepancy against the original, confirm period and filing state, then obtain documented finance approval for the applicable cancellation or adjustment. No general linked void and reissue was found. The super-admin counter adjustment advances future numbers only. Store-to-Exhibition transfer is solely for a genuine channel error. It consumes the next EX number and retains the old identifier in history. It is not general renumbering. |
| Genuine return | Use Sales Returns and Credit Notes only for verified original batch allocations. Reconcile credits and refunds separately. The credit note does not initiate a bank or cash refund. Escalate any adjusted allocation or prior transfer until return history is reconciled. |
| Paid name or mobile error | Use Edit Customer Details for a master-only correction. Where allowed, align the invoice name to the verified master. Keep linked mobile, source lead, original order, acquisition channel and purchase count unchanged. For exhibition follow-ups recheck the CRM conversion. Review a reassignment separately. |
| Paid app order, settlement or shipment in progress | Reconcile customer-store payment, dispatch status, courier evidence and any required refund in the owning workflow. Never edit the POS snapshot in isolation. |
| WhatsApp delivery or uncertain send | Preserve the original PDF, provider evidence and consent. Resolve delivery status with the messaging team. No automatic replacement or resend is authorized. A corrected document would need a separate versioned, approved and audited delivery flow. External PDF exports and manual shares outside the outbox cannot be observed by this callable. |

The sale and permission capture triggers run on creation. invoiceOutboxRuntime rejects edited originals and stale resends. invoiceDispatchGuard rechecks the stored version and reservation. The callable checks the original reservation, outbox including resend jobs and send attempts in its own transaction. It does not enqueue a PDF. Customer-store dispatch synchronization belongs to linked online orders, which are excluded. Test trigger races in staging. The local loopback suite deliberately runs without background triggers.
