export type OfflineReservedBatch = {
  batchId: string;
  productId: string;
  batchNo: string;
  expiryDate: string;
  receivedDate: string;
  allocatedQty: number;
  remainingQty: number;
};

export type OfflineDeviceReservation = {
  id: string;
  eventId: string;
  deviceId: string;
  preparedByUid: string;
  preparedAt: string;
  expiresAt: string;
  financialYear: string;
  invoicePrefix: string;
  firstSequenceNumber: number;
  lastSequenceNumber: number;
  nextSequenceNumber: number;
  batches: OfflineReservedBatch[];
};

export type OfflineStockRequirement = {
  productId: string;
  quantity: number;
};

export type OfflineSaleQueueRecord = {
  id: string;
  eventId: string;
  deviceId: string;
  createdByUid: string;
  createdAt: string;
  invoiceNo: string;
  sequenceNumber: number;
  status: 'pending' | 'syncing' | 'synced' | 'blocked';
  payload: Record<string, unknown>;
  stockAllocations: Array<{ batchId: string; productId: string; quantity: number; batchNo: string }>;
  lastError: string;
};

const DB_NAME = 'wellwith-os-offline';
const DB_VERSION = 2;
const RESERVATIONS_STORE = 'offlineReservations';
const SALES_STORE = 'offlineSales';

function openOfflineDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('This browser does not support local offline storage.'));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('exhibitionSnapshots')) {
        database.createObjectStore('exhibitionSnapshots', { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains('metadata')) {
        database.createObjectStore('metadata', { keyPath: 'key' });
      }
      if (!database.objectStoreNames.contains(RESERVATIONS_STORE)) {
        database.createObjectStore(RESERVATIONS_STORE, { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains(SALES_STORE)) {
        const sales = database.createObjectStore(SALES_STORE, { keyPath: 'id' });
        sales.createIndex('byStatus', 'status', { unique: false });
        sales.createIndex('byEventDevice', ['eventId', 'deviceId'], { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Unable to open offline storage.'));
    request.onblocked = () => reject(new Error('Offline storage upgrade is blocked. Close other WELLWITH OS tabs and retry.'));
  });
}

function validateReservation(reservation: OfflineDeviceReservation) {
  if (!reservation.id || !reservation.eventId || !reservation.deviceId || !reservation.preparedByUid) {
    throw new Error('The offline reservation is missing its event, device or staff identity.');
  }
  if (!Number.isSafeInteger(reservation.firstSequenceNumber)
    || !Number.isSafeInteger(reservation.lastSequenceNumber)
    || !Number.isSafeInteger(reservation.nextSequenceNumber)
    || reservation.firstSequenceNumber < 1
    || reservation.lastSequenceNumber < reservation.firstSequenceNumber
    || reservation.nextSequenceNumber < reservation.firstSequenceNumber
    || reservation.nextSequenceNumber > reservation.lastSequenceNumber + 1) {
    throw new Error('The reserved exhibition invoice range is invalid.');
  }
  if (!reservation.invoicePrefix || !reservation.financialYear || !Number.isFinite(Date.parse(reservation.expiresAt))) {
    throw new Error('The offline invoice reservation is incomplete or has an invalid expiry.');
  }
  const seen = new Set<string>();
  for (const batch of reservation.batches) {
    if (!batch.batchId || !batch.productId || seen.has(batch.batchId)
      || !Number.isFinite(batch.allocatedQty) || batch.allocatedQty < 0
      || !Number.isFinite(batch.remainingQty) || batch.remainingQty < 0
      || batch.remainingQty > batch.allocatedQty) {
      throw new Error('The reserved stock allocation contains an invalid or duplicate batch.');
    }
    seen.add(batch.batchId);
  }
}

export function allocateReservedStock(
  batches: OfflineReservedBatch[],
  requirements: OfflineStockRequirement[]
): { batches: OfflineReservedBatch[]; allocations: OfflineSaleQueueRecord['stockAllocations'] } {
  const nextBatches = batches.map(batch => ({ ...batch }));
  const allocations: OfflineSaleQueueRecord['stockAllocations'] = [];
  const aggregated = new Map<string, number>();
  for (const requirement of requirements) {
    if (!requirement.productId || !Number.isFinite(requirement.quantity) || requirement.quantity <= 0) {
      throw new Error('Offline sale stock requirements must have a product and a positive quantity.');
    }
    aggregated.set(requirement.productId, (aggregated.get(requirement.productId) ?? 0) + requirement.quantity);
  }
  for (const [productId, requiredQty] of aggregated) {
    let remaining = requiredQty;
    const candidates = nextBatches
      .filter(batch => batch.productId === productId && batch.remainingQty > 0)
      .sort((a, b) => {
        const expiryA = a.expiryDate || '9999-12-31';
        const expiryB = b.expiryDate || '9999-12-31';
        return expiryA.localeCompare(expiryB)
          || (a.receivedDate || '9999-12-31').localeCompare(b.receivedDate || '9999-12-31')
          || a.batchId.localeCompare(b.batchId);
      });
    for (const batch of candidates) {
      if (remaining <= 0) break;
      const taken = Math.min(remaining, batch.remainingQty);
      batch.remainingQty -= taken;
      remaining -= taken;
      allocations.push({ batchId: batch.batchId, productId, quantity: taken, batchNo: batch.batchNo });
    }
    if (remaining > 0) {
      throw new Error(`Insufficient device-reserved stock for product ${productId}. Missing quantity: ${remaining}.`);
    }
  }
  return { batches: nextBatches, allocations };
}

export async function saveOfflineDeviceReservation(reservation: OfflineDeviceReservation): Promise<void> {
  validateReservation(reservation);
  const database = await openOfflineDb();
  try {
    const transaction = database.transaction(RESERVATIONS_STORE, 'readwrite');
    transaction.objectStore(RESERVATIONS_STORE).add(reservation);
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('Unable to save the device reservation.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Saving the device reservation was interrupted.'));
    });
  } finally {
    database.close();
  }
}

export async function getOfflineDeviceReservation(id: string): Promise<OfflineDeviceReservation | null> {
  const database = await openOfflineDb();
  try {
    const transaction = database.transaction(RESERVATIONS_STORE, 'readonly');
    const request = transaction.objectStore(RESERVATIONS_STORE).get(id);
    return await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve((request.result as OfflineDeviceReservation | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error('Unable to read the device reservation.'));
    });
  } finally {
    database.close();
  }
}

export async function enqueueOfflineSale(input: {
  reservationId: string;
  createdByUid: string;
  payload: Record<string, unknown>;
  stockRequirements: OfflineStockRequirement[];
  now?: Date;
}): Promise<OfflineSaleQueueRecord> {
  if (!globalThis.crypto?.randomUUID) throw new Error('Secure sale IDs are unavailable in this browser.');
  if (!input.createdByUid) throw new Error('An authenticated staff identity is required to queue an offline sale.');
  const database = await openOfflineDb();
  try {
    const transaction = database.transaction([RESERVATIONS_STORE, SALES_STORE], 'readwrite');
    const reservationStore = transaction.objectStore(RESERVATIONS_STORE);
    const salesStore = transaction.objectStore(SALES_STORE);
    const request = reservationStore.get(input.reservationId);
    let queued: OfflineSaleQueueRecord | null = null;
    let operationError: Error | null = null;
    request.onsuccess = () => {
      try {
        const reservation = request.result as OfflineDeviceReservation | undefined;
        if (!reservation) throw new Error('This device has no server-issued offline reservation. Connect and prepare this device first.');
        validateReservation(reservation);
        if (reservation.preparedByUid !== input.createdByUid) {
          throw new Error('The offline reservation belongs to a different staff account. Reconnect and prepare this device again.');
        }
        const now = input.now ?? new Date();
        if (Date.parse(reservation.expiresAt) <= now.getTime()) {
          throw new Error('The offline reservation has expired. Reconnect and renew it before billing offline.');
        }
        if (reservation.nextSequenceNumber > reservation.lastSequenceNumber) {
          throw new Error('This device has used all reserved exhibition invoice numbers. Reconnect to obtain another range.');
        }
        const allocated = allocateReservedStock(reservation.batches, input.stockRequirements);
        const sequenceNumber = reservation.nextSequenceNumber;
        const invoiceNo = `${reservation.invoicePrefix}${reservation.financialYear}/${String(sequenceNumber).padStart(6, '0')}`;
        queued = {
          id: globalThis.crypto.randomUUID(),
          eventId: reservation.eventId,
          deviceId: reservation.deviceId,
          createdByUid: input.createdByUid,
          createdAt: now.toISOString(),
          invoiceNo,
          sequenceNumber,
          status: 'pending',
          payload: input.payload,
          stockAllocations: allocated.allocations,
          lastError: ''
        };
        reservationStore.put({
          ...reservation,
          nextSequenceNumber: sequenceNumber + 1,
          batches: allocated.batches
        });
        salesStore.add(queued);
      } catch (error) {
        operationError = error instanceof Error ? error : new Error('Unable to queue offline sale.');
        transaction.abort();
      }
    };
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(operationError ?? transaction.error ?? new Error('Unable to save offline sale.'));
      transaction.onabort = () => reject(operationError ?? transaction.error ?? new Error('Saving offline sale was interrupted.'));
    });
    if (!queued) throw new Error('Offline sale was not saved.');
    return queued;
  } finally {
    database.close();
  }
}

export async function getPendingOfflineSales(eventId?: string): Promise<OfflineSaleQueueRecord[]> {
  const database = await openOfflineDb();
  try {
    const transaction = database.transaction(SALES_STORE, 'readonly');
    const store = transaction.objectStore(SALES_STORE);
    const request = eventId
      ? store.index('byEventDevice').getAll()
      : store.index('byStatus').getAll('pending');
    const records = await new Promise<OfflineSaleQueueRecord[]>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as OfflineSaleQueueRecord[]);
      request.onerror = () => reject(request.error ?? new Error('Unable to read offline sales queue.'));
    });
    return records.filter(record => record.status === 'pending' && (!eventId || record.eventId === eventId))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } finally {
    database.close();
  }
}

export async function updateOfflineSaleStatus(
  id: string,
  status: OfflineSaleQueueRecord['status'],
  lastError = ''
): Promise<void> {
  const database = await openOfflineDb();
  try {
    const transaction = database.transaction(SALES_STORE, 'readwrite');
    const store = transaction.objectStore(SALES_STORE);
    const request = store.get(id);
    request.onsuccess = () => {
      const record = request.result as OfflineSaleQueueRecord | undefined;
      if (!record) {
        transaction.abort();
        return;
      }
      store.put({ ...record, status, lastError });
    };
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('Unable to update offline sale status.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Offline sale status update was interrupted.'));
    });
  } finally {
    database.close();
  }
}
