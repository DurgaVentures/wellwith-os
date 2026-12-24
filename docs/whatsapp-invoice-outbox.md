# WhatsApp invoice permissions and held originals

This rehearsal runs only against demo-wa-outbox at 127.0.0.1 port 18495. There is no Functions export in index.ts, listener, HTTP endpoint, UI, delivery flag, media upload or worker. The older preview sandbox uses a different project and evidence contract. Nothing consumes either collection for sending.

## Saved invoice boundary

- functions/src/pos/walkInCheckout.ts and src/modules/pos/PosHome.svelte save completed sales with channel and transactionChannel, invoiceNo, fiscal sequence ID and number, invoiceIssueDate, invoiceIssuedAt, createdAt, saved item and summary GST, payment mode, paidAmount and balanceDue. Exhibition requires exhibitionId and may have an earlier saleDate. Store, B2B, exhibition and staff online billing can share this path. CRM attribution does not grant permission.
- Only paid receipts with matching subtotal and total, no balance and no due date qualify for rehearsal. Split tender amounts must reconcile. Credit, COD, cheques, unknown POS methods, pending exhibition shortages and anonymous sales stay on hold. This conservative subset leaves the saved accounting state untouched.
- functions/src/customerStore/razorpay.ts records captured payment before stock acceptance. functions/src/customerStore/acceptOnlineOrder.ts creates sales/online_{orderId} and accepts customerStoreOrders/{orderId} atomically. Require the linked sale, invoice, customer, amount, acceptance timestamp, captured Razorpay payment ID, method and verification time. A payment event alone cannot stage a sale. Progressed orders require review.
- A changed sale, including edits from PosHome or SalesRegister, cannot replace the original. Only use businessSettings/invoice if its version predates or coincides with issuance. The saved sale lacks the full immutable seller snapshot. The outbox stores a digest of invoicePrintModel and document versions, never a PDF, address, name, mobile, invoice body or public link. Production would need an immutable issue snapshot and a fresh digest check before rendering.

## Consent and review policy proposed for testing

Only an active owner or super_admin from users may invoke the internal helpers. Tests supply synthetic principal IDs. Any future endpoint must derive uid from verified authentication. Existing workflow administration alone does not establish invoice UI access.

A grant requires the exact optIn sentence in invoiceOutbox.ts from an unchanged inbound text document using webhook.ts conversation and message hashes on a pinned demo business line. The active customer must uniquely match normalized and supported primary and alternate phone variants. This models number control only. It cannot prove legal identity, catch arbitrary legacy formatting, or independently authenticate stored webhook provenance. Verify canonical ownership, server-only evidence protection and revocation intake before considering production. No implicit grant from marketing, an ordinary chat, an order or an operator checkbox.

The proposed evidence window is one day with 90 days of prospective scope. The transaction records an evidence pointer, actor, scope, revision and immutable history. Stale revisions fail. Revocation requires no phone match. A new grant needs new evidence after revocation. No automatic capture or opt-out listener exists.

One create-only original per sale binds permission, seller and sale versions. An invoice number reservation also prevents reuse. Successful retries return duplicate. A failed eligibility check on an existing sale creates a permanent holds/original child, including when the parent is absent. Consult that child directly. A held parent alone never indicates eligibility. Rechecking after edits, cancellations or revocation preserves the original and adds the hold. There is no background recheck, correction, release or resend. Future delivery requires separate authorization, revalidation including refunds and returns, explicit correction workflow and independent transport review.

## Synthetic checks

From functions run npm run build. Start a fresh Firestore emulator with project demo-wa-outbox and host 127.0.0.1 on port 18495. Then run

```sh
FIRESTORE_EMULATOR_HOST=127.0.0.1:18495 node --test test/whatsappInvoiceOutbox.emulator.mjs test/whatsappInvoice*.test.mjs
```
