import { RELAY_URL, RelayError, SNAPSHOT_LAYOUT, deriveSyncKeys } from '../../src/core/sync';

const sha256 = async (bytes: Uint8Array<ArrayBuffer>) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));

// No request header here: one would need a CORS preflight, which the relay doesn't answer.
const fresh = (method: 'GET' | 'HEAD') => (url: string) =>
  fetch(`${url}?at=${Date.now()}`, { method }).catch(() => {
    throw new Error('No connection.');
  });

export async function loadSnapshot(
  key: Uint8Array,
  get: (url: string) => Promise<Response> = fresh('GET'),
): Promise<{ zip: Uint8Array; takenAt: Date | null; version: string | null } | null> {
  const { gardenId, encryptionKey } = await deriveSyncKeys(key, sha256);
  const response = await get(`${RELAY_URL}/gardens/${gardenId}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new RelayError(response.status);
  const lastModified = response.headers.get('Last-Modified');
  const takenAt = lastModified ? new Date(lastModified) : null;
  const version = versionOf(response);
  const sealed = new Uint8Array(await response.arrayBuffer());
  const aes = await crypto.subtle.importKey('raw', encryptionKey, 'AES-GCM', false, ['decrypt']);
  // iv | ciphertext | tag, and WebCrypto takes the tag at the ciphertext's end.
  const iv = sealed.subarray(0, SNAPSHOT_LAYOUT.ivLength);
  const opened = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    aes,
    sealed.subarray(iv.length),
  );
  return { zip: new Uint8Array(opened), takenAt, version };
}

export async function snapshotVersion(
  key: Uint8Array,
  head: (url: string) => Promise<Response> = fresh('HEAD'),
): Promise<string | null> {
  const { gardenId } = await deriveSyncKeys(key, sha256);
  const response = await head(`${RELAY_URL}/gardens/${gardenId}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new RelayError(response.status);
  return versionOf(response);
}

function versionOf(response: Response): string | null {
  return response.headers.get('ETag') ?? response.headers.get('Last-Modified');
}

export function storedKey(): Promise<Uint8Array | undefined> {
  return keyStore('readonly', (store) => store.get('key'));
}

export function storeKey(key: Uint8Array): Promise<unknown> {
  return keyStore('readwrite', (store) => store.put(key, 'key'));
}

function keyStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open('green-friends', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const request = run(open.result.transaction('keys', mode).objectStore('keys'));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    };
  });
}
