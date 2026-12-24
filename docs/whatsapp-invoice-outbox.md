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

## Review rehearsal and integration audit

- src/modules/pos/PosHome.svelte selects a customer or CRM lead and saves a resolved customer ID, sometimes null. src/modules/crm/CrmLeads.svelte tracks assigned leads, alternate numbers and conversion references. Neither selection, attribution nor a successful call documents PDF consent. Keep checkout independent. Once a unique customer matches, offer an optional customer-initiated QR prompt on the customer display with the exact scope and duration visible before submission. Never include a customer ID, phone or invoice in the QR. Hold unresolved identities.
- src/modules/customers/ExhibitionDesk.svelte records a general whatsappConsent on exhibitionCaptures. Leave it intact. functions/src/whatsapp/workflowDrafts.ts has a draft condition and sample consent boolean. Neither is a PDF grant. No invoice-specific withdrawal path was found in the reviewed POS, CRM and inbound modules.
- WhatsApp Hub visibility extends to other staff. Workflow management and CRM identity review check active owner or super_admin. The detached Svelte component is designed for one selected invoice under Hub → Workflows after a separate server permission check. Only the synthetic test imports it. reviewOriginal checks users transactionally and reads one sale plus its bounded dependencies. No client list, permission controls, recipient field or PDF download. No preview implies send eligibility.
- A simulated exact request routes to permission review. Only recordPermission can capture the existing evidence after role and revision checks. For a future review action derive the customer from the sale, bind the inbound message and expected revision on the server, and present only approve evidence or decline. Do not let operators enter an address or rewrite the evidence.
- Policy choice A is a single named invoice with a single-use challenge, requiring a new sale-bound grant and post-issue validation. Policy choice B is the existing 90-day prospective grant for a verified number, requiring an explicit expiry notice and withdrawal mechanism. Neither is enabled. A minimizes ongoing scope. B reduces repeat friction. Do not retroactively deliver earlier invoices under B.
- functions/src/whatsapp/messageContent.ts records button payloads and interactive reply IDs separately. webhook.ts does not retain the original context.id. inbox.ts stores outgoing template IDs and button labels without the payload map. Therefore only synthetic fixtures supply contextWamid and templateSnapshot.buttonPayloads. Never infer origin from a label, latest template or user-provided name. Future integration needs authenticated context capture and immutable sent payload metadata. No webhook changes here.
- simulateReply accepts only message coordinates and trusted actor context. Exact trimmed case-insensitive invoice help and an exact pinned demo quick reply simulate support. A new message ID on the same button origin cannot create a second handoff. Receipts are emulator-only and never create actual tickets. STOP, STOP INVOICES and UNSUBSCRIBE suppress this invoice path by line and number before staging, granting or preview. This is a tested subset, with no listener, global preference change or automatic reactivation. Ambiguous and multilingual withdrawals need a reviewed intake policy before launch.

The emulator check above also compiles and renders src/modules/whatsapp/InvoiceReviewSimulation.svelte offline using the root Svelte dependency. Install root and functions dependencies first.
