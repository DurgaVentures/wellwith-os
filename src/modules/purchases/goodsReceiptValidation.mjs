/**
 * A goods receipt must never replace an existing POS batch document.
 * The inventory batch and POS batch are written together; a pre-existing
 * POS batch without its inventory counterpart indicates inconsistent stock data.
 */
export function hasExistingBatchRecord(inventoryBatchExists, posStockBatchExists) {
  return inventoryBatchExists === true || posStockBatchExists === true;
}
