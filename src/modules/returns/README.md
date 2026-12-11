# Sales Returns & Credit Notes

## Current workflow
1. Search completed invoices by invoice number, customer name, mobile or GSTIN.
2. Select the invoice and review the original stock-out allocations by batch.
3. Select a specific batch allocation and enter a whole-number return quantity.
4. Record the reason, return date, condition/disposition and inspection notes.
5. Confirm once. The Firestore transaction writes the return, credit note, return-progress counter, inventory movement and invoice credit adjustment atomically.

## Stock disposition and permissions
- Manager, Owner and Super Admin can approve a resalable return back into its original batch.
- Accounts can record quarantined returns; Accounts cannot make returned stock saleable.
- Expired batches are forced to quarantine and cannot be restocked.
- Cashier does not have access to this financial/stock-adjustment module. Cashier POS access remains separate.

## Controls
- Return quantity is limited to the original invoice's exact stock movement and batch, less previous returns.
- The transaction rechecks the sale, batch, original movement, return progress and credit-note cap before writing.
- Original sales invoices and stock-out movements are not rewritten.
- Credit notes reduce the invoice's net balance and record any customer credit balance. A credit note does not itself trigger a cash/UPI refund.

## Exchange handling
The current release implements the controlled return and credit-note foundation. A complete exchange settlement requires a linked replacement POS invoice and application of the credit note as tender; it must not be represented as complete until that POS settlement and its Firestore rules/tests are implemented.
