export type OfflineQueuedOrder = {
  id: string;
  createdAt: string;
  createdByUid: string;
  channel: 'store' | 'b2b' | 'online' | 'exhibition';
  status: 'pending' | 'syncing' | 'synced' | 'blocked';
  payload: Record<string, unknown>;
  serverSaleId?: string;
  invoiceNo?: string;
  lastError: string;
  attempts: number;
};

const DB_NAME = 'wellwith-os-offline';
const DB_VERSION = 3;
const STORE = 'offlineOrders';

export function getOfflineSaleDocumentId(queueId: string): string {
  const normalized = String(queueId ?? '').trim();
  if (!normalized) throw new Error('An offline queue ID is required to create an idempotent sale reference.');
  return `offline_${normalized}`;
}

function openQueueDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('This browser does not support offline order storage.'));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('exhibitionSnapshots')) database.createObjectStore('exhibitionSnapshots', { keyPath: 'id' });
      if (!database.objectStoreNames.contains('metadata')) database.createObjectStore('metadata', { keyPath: 'key' });
      if (!database.objectStoreNames.contains('offlineReservations')) database.createObjectStore('offlineReservations', { keyPath: 'id' });
      if (!database.objectStoreNames.contains('offlineSales')) {
        const sales = database.createObjectStore('offlineSales', { keyPath: 'id' });
        sales.createIndex('byStatus', 'status', { unique: false });
        sales.createIndex('byEventDevice', ['eventId', 'deviceId'], { unique: false });
      }
      if (!database.objectStoreNames.contains(STORE)) {
        const orders = database.createObjectStore(STORE, { keyPath: 'id' });
        orders.createIndex('byStatus', 'status', { unique: false });
        orders.createIndex('byCreatedAt', 'createdAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Unable to open the offline order queue.'));
    request.onblocked = () => reject(new Error('Offline storage is busy in another WELLWITH OS tab.'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Offline queue transaction failed.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Offline queue transaction was interrupted.'));
  });
}

export async function enqueueOfflineOrder(input: {
  createdByUid: string;
  channel: OfflineQueuedOrder['channel'];
  payload: Record<string, unknown>;
  now?: Date;
}): Promise<OfflineQueuedOrder> {
  if (!input.createdByUid) throw new Error('Sign in before saving an order to the offline queue.');
  if (!globalThis.crypto?.randomUUID) throw new Error('Secure offline order IDs are unavailable in this browser.');
  const order: OfflineQueuedOrder = {
    id: globalThis.crypto.randomUUID(),
    createdAt: (input.now ?? new Date()).toISOString(),
    createdByUid: input.createdByUid,
    channel: input.channel,
    status: 'pending',
    payload: input.payload,
    lastError: '',
    attempts: 0
  };
  const database = await openQueueDb();
  try {
    const transaction = database.transaction(STORE, 'readwrite');
    transaction.objectStore(STORE).add(order);
    await transactionDone(transaction);
    return order;
  } finally {
    database.close();
  }
}

export async function getOfflineOrderQueue(): Promise<OfflineQueuedOrder[]> {
  const database = await openQueueDb();
  try {
    const transaction = database.transaction(STORE, 'readonly');
    const request = transaction.objectStore(STORE).getAll();
    const records = await new Promise<OfflineQueuedOrder[]>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as OfflineQueuedOrder[]);
      request.onerror = () => reject(request.error ?? new Error('Unable to read offline orders.'));
    });
    return records.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } finally {
    database.close();
  }
}

export async function updateOfflineOrder(
  id: string,
  update: Partial<Pick<OfflineQueuedOrder, 'status' | 'serverSaleId' | 'invoiceNo' | 'lastError' | 'attempts'>>
): Promise<void> {
  const database = await openQueueDb();
  try {
    const transaction = database.transaction(STORE, 'readwrite');
    const store = transaction.objectStore(STORE);
    const request = store.get(id);
    request.onsuccess = () => {
      const current = request.result as OfflineQueuedOrder | undefined;
      if (!current) {
        transaction.abort();
        return;
      }
      store.put({ ...current, ...update });
    };
    await transactionDone(transaction);
  } finally {
    database.close();
  }
}

export async function syncOfflineOrderRecords(
  queue: OfflineQueuedOrder[],
  updateOrder: (id: string, update: Partial<Pick<OfflineQueuedOrder, 'status' | 'serverSaleId' | 'invoiceNo' | 'lastError' | 'attempts'>>) => Promise<void>,
  syncOrder: (order: OfflineQueuedOrder) => Promise<{ saleId: string; invoiceNo: string }>,
  isOnline: () => boolean = () => typeof navigator !== 'undefined' && navigator.onLine
): Promise<{ synced: number; pending: number; blocked: number }> {
  if (!isOnline()) return {
    synced: 0,
    pending: queue.filter(order => order.status !== 'synced' && order.status !== 'blocked').length,
    blocked: queue.filter(order => order.status === 'blocked').length
  };
  let synced = 0;
  let pending = 0;
  let blocked = 0;
  for (const order of queue) {
    if (order.status === 'synced') continue;
    if (order.status === 'blocked') { blocked += 1; continue; }
    if (!isOnline()) { pending += 1; break; }
    await updateOrder(order.id, { status: 'syncing', attempts: order.attempts + 1, lastError: '' });
    try {
      const result = await syncOrder(order);
      await updateOrder(order.id, {
        status: 'synced',
        serverSaleId: result.saleId,
        invoiceNo: result.invoiceNo,
        lastError: ''
      });
      synced += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown synchronization error.';
      const permanent = /insufficient stock|invalid product|inactive staff|not authorized|event is closed/i.test(message);
      await updateOrder(order.id, {
        status: permanent ? 'blocked' : 'pending',
        lastError: message
      });
      if (permanent) blocked += 1;
      else pending += 1;
      // Keep FIFO order: do not sync later orders ahead of a failed order.
      break;
    }
  }
  return { synced, pending, blocked };
}

export async function syncOfflineOrderQueue(
  syncOrder: (order: OfflineQueuedOrder) => Promise<{ saleId: string; invoiceNo: string }>,
  isOnline: () => boolean = () => typeof navigator !== 'undefined' && navigator.onLine
): Promise<{ synced: number; pending: number; blocked: number }> {
  return syncOfflineOrderRecords(await getOfflineOrderQueue(), updateOfflineOrder, syncOrder, isOnline);
}
