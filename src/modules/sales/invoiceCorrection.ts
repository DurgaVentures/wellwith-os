export function canCorrectInvoice(role: string) {
  return ['super_admin', 'owner', 'manager'].includes(role);
}

// Check both the initial server snapshot and the transaction's fresh read.
export function assertCorrectable(sale: Record<string, any>) {
  if (!sale.invoiceNo || sale.status !== 'completed' || !['store', 'online', 'b2b', 'exhibition'].includes(sale.channel))
    throw Error('Only completed POS invoices with an original number can be corrected.');
  if (sale.locked || sale.taxLocked || sale.gstFiled || sale.irn || sale.eInvoiceIrn || sale.eInvoice?.irn ||
      sale.lastCreditNoteId || sale.lastSalesReturnId || Number(sale.creditNoteAmount) > 0)
    throw Error('This invoice requires a formal tax or return adjustment.');
  if (sale.stockShortageLines?.length || sale.stockFulfilmentStatus === 'shortage_pending' || sale.stockDeficitId)
    throw Error('Reconcile the inventory shortage before correcting this invoice.');
  if (sale.sourceLeadId || sale.orderId || sale.appOrderId || sale.sourceOrderId)
    throw Error('This invoice requires review with its linked lead or order.');
  if (!Array.isArray(sale.items) || !sale.items.length ||
      sale.items.some(item => !item?.productId || !(Number(item.quantity) > 0) || !Number.isFinite(Number(item.quantity)) ||
        item.unitPrice == null || !Number.isFinite(Number(item.unitPrice)) || Number(item.unitPrice) < 0) ||
      new Set(sale.items.map(item => item.productId)).size !== sale.items.length)
    throw Error('Incomplete or duplicate product lines require manual review.');
}
