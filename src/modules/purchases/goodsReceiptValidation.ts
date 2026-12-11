/**
 * A goods receipt must never replace an existing POS batch document.
 * A pre-existing POS batch without its inventory counterpart indicates inconsistent stock data.
 */
export function hasExistingBatchRecord(inventoryBatchExists: boolean, posStockBatchExists: boolean): boolean {
  return inventoryBatchExists || posStockBatchExists;
}
