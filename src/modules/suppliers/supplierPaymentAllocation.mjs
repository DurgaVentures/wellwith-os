export function allocateSupplierPayment(invoices, requestedAmount) {
  const requested = Math.round((Number(requestedAmount) || 0) * 100) / 100;
  if (!Number.isFinite(requested) || requested <= 0) {
    return { allocations: [], allocatedAmount: 0, remainingAmount: 0 };
  }

  const eligible = [...invoices]
    .filter((invoice) => invoice.status === 'active' && Number(invoice.netBalanceDue) > 0.009)
    .sort((a, b) =>
      String(a.dueDate || a.invoiceDate || '').localeCompare(String(b.dueDate || b.invoiceDate || '')) ||
      String(a.invoiceDate || '').localeCompare(String(b.invoiceDate || '')) ||
      String(a.supplierInvoiceNo || a.purchaseNo || '').localeCompare(String(b.supplierInvoiceNo || b.purchaseNo || ''))
    );

  let remaining = requested;
  const allocations = [];
  for (const invoice of eligible) {
    if (remaining <= 0.009) break;
    const outstanding = Math.max(0, Math.round(Number(invoice.netBalanceDue) * 100) / 100);
    const amount = Math.min(outstanding, remaining);
    if (amount > 0) {
      allocations.push({ invoice, amount: Math.round(amount * 100) / 100 });
      remaining = Math.round((remaining - amount) * 100) / 100;
    }
  }

  const allocatedAmount = Math.round(allocations.reduce((sum, item) => sum + item.amount, 0) * 100) / 100;
  return {
    allocations,
    allocatedAmount,
    remainingAmount: Math.max(0, Math.round((requested - allocatedAmount) * 100) / 100)
  };
}
