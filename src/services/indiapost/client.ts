import { auth } from '../firebase/client';

export interface IndiaPostOffice {
  pincode: number | string;
  office_name: string;
  office_id: string;
  office_type_code: string;
  state_name: string;
  delivery_office_flag: boolean;
  city_name?: string;
  taluk_name?: string;
}

function apiBaseUrl(): string {
  if (import.meta.env.VITE_INDIAPOST_FUNCTIONS_URL) return import.meta.env.VITE_INDIAPOST_FUNCTIONS_URL;
  if (import.meta.env.DEV) {
    const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID || 'wellwithosnew';
    return `http://127.0.0.1:5001/${projectId}/asia-south1/indiaPostApi`;
  }
  throw new Error('India Post backend URL is not configured.');
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const user = auth?.currentUser;
  if (!user) throw new Error('Sign in to Wellwith OS before using India Post services.');
  const idToken = await user.getIdToken();
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${idToken}`);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${apiBaseUrl()}${path}`, { ...init, headers });
  const contentType = response.headers.get('content-type') || '';
  if (!response.ok) {
    const errorBody = contentType.includes('application/json') ? await response.json().catch(() => ({})) : {};
    throw new Error(errorBody.message || `India Post request failed (${response.status}).`);
  }
  if (contentType.includes('application/pdf')) return (await response.blob()) as T;
  return (await response.json()) as T;
}

export const indiaPost = {
  checkConnection(): Promise<{ success: boolean; connected: boolean; environment: string; customerId: string; contractIdConfigured: boolean; tokenCached: boolean }> {
    return request('/status');
  },
  findOfficesByPincode(pincode: string): Promise<IndiaPostOffice[]> {
    if (!/^\d{6}$/.test(pincode)) throw new Error('Enter a valid 6-digit PIN code.');
    return request(`/pincode-search?pincode=${encodeURIComponent(pincode)}`);
  },
  calculateSpeedPostTariff(params: {
    productCode: 'SP'; weightGrams: number; sourcePincode: string; destinationPincode: string;
    lengthCm?: number; widthCm?: number; heightCm?: number; insuranceValue?: number; pod?: boolean;
  }): Promise<Record<string, unknown>> {
    const query = new URLSearchParams({
      'product-code': params.productCode,
      weight: String(params.weightGrams),
      'source-pincode': params.sourcePincode,
      'destination-pincode': params.destinationPincode
    });
    if (params.lengthCm !== undefined) query.set('length', String(params.lengthCm));
    if (params.widthCm !== undefined) query.set('width', String(params.widthCm));
    if (params.heightCm !== undefined) query.set('height', String(params.heightCm));
    if (params.insuranceValue !== undefined) query.set('INS', String(params.insuranceValue));
    if (params.pod !== undefined) query.set('POD', params.pod ? 'YES' : 'NO');
    return request(`/speed-post/tariff?${query.toString()}`);
  },
  bookArticles(articles: Record<string, unknown>[]): Promise<Record<string, unknown>> {
    return request('/book', { method: 'POST', body: JSON.stringify({ articles }) });
  },
  trackArticles(articleNumbers: string[]): Promise<Record<string, unknown>> {
    return request('/tracking/bulk', { method: 'POST', body: JSON.stringify({ bulk: articleNumbers }) });
  },
  createDomesticLabels(records: Record<string, unknown>[]): Promise<Blob> {
    return request('/label/domestic', { method: 'POST', body: JSON.stringify(records) });
  }
};
