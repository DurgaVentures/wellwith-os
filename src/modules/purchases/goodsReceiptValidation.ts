/**
 * Classify the paired stock-ledger state for a product/manufacturer batch.
 * Both ledgers must exist together before an existing batch can be incremented.
 */
export function classifyExistingBatchPair(inventoryBatchExists: boolean, posStockBatchExists: boolean): 'new' | 'existing' | 'inconsistent' {
  if (inventoryBatchExists && posStockBatchExists) return 'existing';
  if (inventoryBatchExists || posStockBatchExists) return 'inconsistent';
  return 'new';
}
