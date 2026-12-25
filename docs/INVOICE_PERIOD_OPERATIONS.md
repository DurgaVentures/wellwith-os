# Invoice correction controls

Review candidate only. No automatic opening, data migration, delivery or refund.

## Owner setup

The inspected checkout assigns the counter, invoice number, invoiceIssueDate and invoiceIssuedAt on creation (functions/src/pos/walkInCheckout.ts). Treat a completed numbered sale as issued even if a legacy timestamp is missing. A WhatsApp delivery flag is independent of issue. Cashier shift closure and manual journal dates do not constitute a shared GST and accounting calendar. No authoritative shared period close was found in the inspected code.

1. Release only after backend, client and narrower rules have passed integrated acceptance. Verify finance approval for the permitted document changes. First rehearse with synthetic records.
2. An active owner opens Sales Register → Invoice correction periods → Review month. Start with the current India month. Check the accounting and GST registers independently and enter a finance reference and reason. Save open period only when both remain open. Leave both optional capabilities off at first. Review again to verify the saved status. Eligible corrections can now use the shared POS. Document and payment locks remain in effect.
3. Repeat for a different sale or issue month only after separate evidence and explicit historical confirmation. Future months cannot open. No month rolls over automatically. A missing month blocks the transaction. A stale decision must be reviewed again. Each write records before, after, actor, reference and server time in invoiceCorrectionPeriodHistory. Identical retries return the audit ID. No client writes to the controls.
4. Enable stock only after adjusted Store returns, both stock views, credit numbering and Books cost postings have been accepted. Verify treatment of previous transfers, partial returns, expired stock and shortages. Keep non-Store quantity edits off pending dispatch, RTO and Exhibition reconciliation. Verify the legacy return path separately, including handover metadata and creditNoteByProduct rules. Enable COD only after the Books receivable change and linked receipt and dispatch tests pass on the combined build.
5. Close corrections **before** closing either external register. Review the status again and retain the audit ID. Closing stops further corrections and adjusted returns for that month. Escalate genuine later-period returns to finance for a separately authorized credit. This control cannot detect an external filing on its own.

## Paid Store and Exhibition

Direct checkout embeds paidAmount, paymentMode and sometimes paymentBreakdown. There need not be a standalone customer receipt or a unique shift link. recordCustomerReceipt collects against debt. closeCashierShift persists drawer evidence. Books derives daybook amounts from the underlying events. There is no verified atomic reclassification path across these sources. Do not edit paid mode in place or post a second receipt.

Proposed finance workflow, pending implementation and approval

1. Record a request with original invoice ID and revision, exact amount in paise, original and correct tenders, store or exhibition, till and shift, receipt or terminal reference, settlement state, reason and documentary evidence. Require a distinct finance approver. Stop for ambiguous matches, split payments, external settlement or a closed period.
2. For a verified classification mistake only, preserve the collection. Use one immutable adjustment ID to debit the correct collection account and credit the erroneous one for equal amounts. Link both journal legs to a signed shift reconciliation variance and daybook adjustment, retain original counts, and prevent a duplicate posting. Confirm net cash and clearing balances independently. A journal alone cannot repair the current shift projection.
3. Actual funds sent incorrectly require the finance or provider reversal process with the original reference and confirmed outcome. Reconcile settlement before recording any genuine new collection. No fictitious returns, counter resets or substitute invoices.

## Issued numbers, dates and customer copies

The super-admin deletion path is limited to certain unpaid records. It is unsuitable for correcting an issued document. Store to Exhibition transfer is a separate sequence and audit operation. Sales Returns creates credit evidence for actual returned goods. It does not automatically reverse a receipt, refund or link a replacement. No complete general cancellation and replacement workflow was verified.

Preserve original identity and filing evidence. Finance must select the permitted cancellation or linked adjustment and record its confirmation. Where replacement is authorized, allocate the next number through the existing series transaction, cross-link the original and adjustment and prevent duplicate stock or collection. Never backdate or reuse numbers.

The original WhatsApp reservation, outbox and attempts protect the original PDF. Existing resend is for the same document. Keep blocks on reserved, queued, sent and uncertain evidence. A future corrected copy needs an immutable approved revision, original PDF digest, recipient and provider evidence, linked adjustment, separately rendered and previewed revised PDF, explicit recipient consent and send confirmation, and a distinct idempotency key bound to revision, recipient and digest. Recheck version and delivery state before sending. Resolve ambiguous provider outcomes before retry. Never auto-send on edit.
