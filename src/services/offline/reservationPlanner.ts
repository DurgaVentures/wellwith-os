import type { OfflineReservedBatch } from './offlineOutbox';

export type ReservationStockBatch = {
  batchId: string;
  productId: string;
  batchNo: string;
  expiryDate: string;
  receivedDate: string;
  remainingQty: number;
};

export type DeviceReservationRequest = {
  deviceId: string;
  preparedByUid: string;
  invoiceCount: number;
  stockRequirements: Array<{ productId: string; quantity: number }>;
};

export type PlannedDeviceReservation = {
  deviceId: string;
  preparedByUid: string;
  firstSequenceNumber: number;
  lastSequenceNumber: number;
  batches: OfflineReservedBatch[];
};

export type ReservationPlan = {
  firstSequenceNumber: number;
  lastSequenceNumber: number;
  devices: PlannedDeviceReservation[];
};

function validateRequest(request: DeviceReservationRequest) {
  if (!request.deviceId.trim() || !request.preparedByUid.trim()) {
    throw new Error('Every offline terminal must have a device identity and assigned staff account.');
  }
  if (!Number.isSafeInteger(request.invoiceCount) || request.invoiceCount < 1 || request.invoiceCount > 500) {
    throw new Error('Each device must reserve between 1 and 500 invoice numbers.');
  }
  const seen = new Set<string>();
  for (const item of request.stockRequirements) {
    if (!item.productId || !Number.isSafeInteger(item.quantity) || item.quantity < 0 || seen.has(item.productId)) {
      throw new Error('Device stock requirements must have unique products and non-negative whole quantities.');
    }
    seen.add(item.productId);
  }
}

export function planOfflineDeviceReservations(input: {
  stockBatches: ReservationStockBatch[];
  alreadyReservedByBatch: Record<string, number>;
  currentLastInvoiceNumber: number;
  requests: DeviceReservationRequest[];
}): ReservationPlan {
  if (!Number.isSafeInteger(input.currentLastInvoiceNumber) || input.currentLastInvoiceNumber < 0) {
    throw new Error('The current exhibition invoice sequence is invalid.');
  }
  if (input.requests.length !== 2) {
    throw new Error('Offline exhibition setup currently requires exactly two terminals.');
  }
  const deviceIds = new Set<string>();
  for (const request of input.requests) {
    validateRequest(request);
    if (deviceIds.has(request.deviceId)) throw new Error('The same device cannot receive two reservations.');
    deviceIds.add(request.deviceId);
  }

  const availableByBatch = new Map<string, number>();
  for (const batch of input.stockBatches) {
    if (!batch.batchId || !batch.productId || !Number.isFinite(batch.remainingQty) || batch.remainingQty < 0) {
      throw new Error('The stock snapshot contains an invalid batch.');
    }
    if (availableByBatch.has(batch.batchId)) throw new Error('The stock snapshot contains a duplicate batch.');
    const alreadyReserved = input.alreadyReservedByBatch[batch.batchId] ?? 0;
    if (!Number.isFinite(alreadyReserved) || alreadyReserved < 0 || alreadyReserved > batch.remainingQty) {
      throw new Error(`Existing reservations exceed available stock in batch ${batch.batchId}.`);
    }
    availableByBatch.set(batch.batchId, batch.remainingQty - alreadyReserved);
  }

  let nextInvoiceNumber = input.currentLastInvoiceNumber + 1;
  const devices: PlannedDeviceReservation[] = [];
  for (const request of input.requests) {
    const firstSequenceNumber = nextInvoiceNumber;
    const lastSequenceNumber = firstSequenceNumber + request.invoiceCount - 1;
    if (!Number.isSafeInteger(lastSequenceNumber)) throw new Error('The invoice sequence range exceeds the safe integer limit.');
    nextInvoiceNumber = lastSequenceNumber + 1;

    const requirements = new Map<string, number>();
    for (const item of request.stockRequirements) {
      requirements.set(item.productId, item.quantity);
    }
    const allocated: OfflineReservedBatch[] = [];
    for (const [productId, requestedQty] of requirements) {
      let remaining = requestedQty;
      const candidates = input.stockBatches
        .filter(batch => batch.productId === productId && (availableByBatch.get(batch.batchId) ?? 0) > 0)
        .sort((a, b) =>
          (a.expiryDate || '9999-12-31').localeCompare(b.expiryDate || '9999-12-31')
          || (a.receivedDate || '9999-12-31').localeCompare(b.receivedDate || '9999-12-31')
          || a.batchId.localeCompare(b.batchId)
        );
      for (const batch of candidates) {
        if (remaining === 0) break;
        const available = availableByBatch.get(batch.batchId) ?? 0;
        const quantity = Math.min(available, remaining);
        if (quantity <= 0) continue;
        availableByBatch.set(batch.batchId, available - quantity);
        const existing = allocated.find(item => item.batchId === batch.batchId);
        if (existing) {
          existing.allocatedQty += quantity;
          existing.remainingQty += quantity;
        } else {
          allocated.push({
            batchId: batch.batchId,
            productId,
            batchNo: batch.batchNo,
            expiryDate: batch.expiryDate,
            receivedDate: batch.receivedDate,
            allocatedQty: quantity,
            remainingQty: quantity
          });
        }
        remaining -= quantity;
      }
      if (remaining > 0) {
        throw new Error(`Not enough unreserved stock for device ${request.deviceId}, product ${productId}. Short by ${remaining}.`);
      }
    }
    devices.push({
      deviceId: request.deviceId,
      preparedByUid: request.preparedByUid,
      firstSequenceNumber,
      lastSequenceNumber,
      batches: allocated
    });
  }

  return {
    firstSequenceNumber: input.currentLastInvoiceNumber + 1,
    lastSequenceNumber: nextInvoiceNumber - 1,
    devices
  };
}
