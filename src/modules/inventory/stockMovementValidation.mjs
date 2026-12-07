/**
 * Inventory movements are stored in the product's stock unit.
 * POS loose-piece sales may therefore be fractional pack quantities.
 * POS currently rounds the piece-to-pack factor to 8 decimal places.
 */
export function isValidStockMovementQuantity(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return false;
  const roundedToStockPrecision = Math.round(value * 100000000) / 100000000;
  return Number.isFinite(roundedToStockPrecision)
    && Math.abs(value - roundedToStockPrecision) <= 1e-10;
}
