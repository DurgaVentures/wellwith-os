export type OfflineExhibitionProduct = {
  id: string;
  sku: string;
  name: string;
  category: string;
  subcategory: string;
  unit: string;
  gstRate: number;
  hsn: string;
  imageUrl: string;
  retailPrice: number;
  b2bPrice: number;
  onlinePrice: number;
  piecesPerPack: number;
  piecePrice: number;
  barcode: string;
  status: string;
};

export type OfflineExhibitionBatch = {
  id: string;
  productId: string;
  batchNo: string;
  remainingQty: number;
  expiryDate: string;
  receivedDate: string;
  status: string;
};

export type OfflineExhibitionSnapshot = {
  id: 'active';
  schemaVersion: 1;
  deviceId: string;
  preparedAt: string;
  preparedByUid: string;
  event: {
    id: string;
    name: string;
    venue: string;
    city: string;
    state: string;
    pincode: string;
    startDate: string;
    endDate: string;
  };
  products: OfflineExhibitionProduct[];
  batches: OfflineExhibitionBatch[];
  invoicePrefixes: {
    store: string;
    b2b: string;
    online: string;
    exhibition: string;
  };
  paymentMethods: string[];
  defaultPaymentMode: string;
  financialYear: string;
  sequenceId: string;
  invoiceSequenceLastNumber: number;
};

const DB_NAME = 'wellwith-os-offline';
const DB_VERSION = 3;
const SNAPSHOTS_STORE = 'exhibitionSnapshots';
const META_STORE = 'metadata';
const RESERVATIONS_STORE = 'offlineReservations';
const OFFLINE_SALES_STORE = 'offlineSales';

function openOfflineDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('This browser does not support local offline storage.'));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(SNAPSHOTS_STORE)) {
        database.createObjectStore(SNAPSHOTS_STORE, { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains(META_STORE)) {
        database.createObjectStore(META_STORE, { keyPath: 'key' });
      }
      if (!database.objectStoreNames.contains(RESERVATIONS_STORE)) {
        database.createObjectStore(RESERVATIONS_STORE, { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains(OFFLINE_SALES_STORE)) {
        const sales = database.createObjectStore(OFFLINE_SALES_STORE, { keyPath: 'id' });
        sales.createIndex('byStatus', 'status', { unique: false });
        sales.createIndex('byEventDevice', ['eventId', 'deviceId'], { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Unable to open offline storage.'));
    request.onblocked = () => reject(new Error('Offline storage is busy in another WELLWITH OS tab. Close the other tab and retry.'));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Offline storage request failed.'));
  });
}

export async function getOfflineDeviceId(): Promise<string> {
  const database = await openOfflineDb();
  try {
    const transaction = database.transaction(META_STORE, 'readwrite');
    const store = transaction.objectStore(META_STORE);
    let deviceId = '';
    const request = store.get('deviceId');
    request.onsuccess = () => {
      const existing = request.result as { key: string; value: string } | undefined;
      if (existing?.value) {
        deviceId = existing.value;
        return;
      }
      if (!globalThis.crypto?.randomUUID) {
        transaction.abort();
        return;
      }
      deviceId = globalThis.crypto.randomUUID();
      store.put({ key: 'deviceId', value: deviceId });
    };
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('Unable to save this device identity.'));
      transaction.onabort = () => reject(new Error('Secure device identification is unavailable or saving was interrupted. Open WELLWITH OS using its HTTPS address.'));
    });
    if (!deviceId) throw new Error('Unable to establish a persistent identity for this device.');
    return deviceId;
  } finally {
    database.close();
  }
}
export async function saveOfflineExhibitionSnapshot(
  snapshot: Omit<OfflineExhibitionSnapshot, 'id' | 'schemaVersion' | 'deviceId'>
): Promise<OfflineExhibitionSnapshot> {
  const deviceId = await getOfflineDeviceId();
  const complete: OfflineExhibitionSnapshot = {
    ...snapshot,
    id: 'active',
    schemaVersion: 1,
    deviceId
  };
  const database = await openOfflineDb();
  try {
    const transaction = database.transaction(SNAPSHOTS_STORE, 'readwrite');
    transaction.objectStore(SNAPSHOTS_STORE).put(complete);
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('Unable to save exhibition data offline.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Saving exhibition data offline was interrupted.'));
    });
    return complete;
  } finally {
    database.close();
  }
}

export async function getOfflineExhibitionSnapshot(): Promise<OfflineExhibitionSnapshot | null> {
  const database = await openOfflineDb();
  try {
    const transaction = database.transaction(SNAPSHOTS_STORE, 'readonly');
    const result = await requestResult<OfflineExhibitionSnapshot | undefined>(
      transaction.objectStore(SNAPSHOTS_STORE).get('active')
    );
    return result ?? null;
  } finally {
    database.close();
  }
}
