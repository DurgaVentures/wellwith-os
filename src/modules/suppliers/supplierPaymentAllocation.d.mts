export type SupplierPaymentInvoice = {
  id: string;
  status: string;
  netBalanceDue: number;
  dueDate?: string;
  invoiceDate?: string;
  supplierInvoiceNo?: string;
  purchaseNo?: string;
};
export type SupplierPaymentAllocation<T extends SupplierPaymentInvoice> = {
  invoice: T;
  amount: number;
};
export function allocateSupplierPayment<T extends SupplierPaymentInvoice>(
  invoices: readonly T[],
  requestedAmount: number
): {
  allocations: SupplierPaymentAllocation<T>[];
  allocatedAmount: number;
  remainingAmount: number;
};
