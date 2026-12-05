import Constants from 'expo-constants';
import {
  AESEncryptionKey,
  AESSealedData,
  aesDecryptAsync,
  aesEncryptAsync,
  CryptoDigestAlgorithm,
  digest,
  getRandomBytes,
} from 'expo-crypto';
import { File, Paths, UploadType } from 'expo-file-system';
import * as Linking from 'expo-linking';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useSyncExternalStore } from 'react';
import { Alert, AppState } from 'react-native';

import { localDay } from '@/src/core/dates';
import {
  APP_PAIRING_LINK,
  RELAY_URL,
  RelayError,
  SNAPSHOT_LAYOUT,
  SYNC_OFF,
  createSync,
  deriveSyncKeys,
  fromBase64url,
  keyFromFragment,
  statusAtLaunch,
  toBase64url,
  type SyncKeys,
  type SyncRelay,
  type SyncStatus,
} from '@/src/core/sync';
import { db, withScratchDb } from '@/src/db/client';
import { alertError } from '@/src/ui/Form';
import { photoFiles } from '@/src/ui/Photo';
import { useAfterWrites } from '@/src/ui/useAfterWrites';
import { dateLabel } from '@/src/ui/words';

// relay/wrangler.toml and web/wrangler.toml repeat this origin.
export const WEB_VIEW = 'https://your-green-friends.com';

const KEY_ITEM = 'sync-key';
const KEYCHAIN = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

let link: string | null = null;

// A file, not a table: an Export must not carry it, and writing it must fire no database change.
const statusFile = new File(Paths.document, 'sync.json');

function storedStatus(): SyncStatus {
  try {
    if (!HAS_APP_TOKEN || !statusFile.exists) return SYNC_OFF;
    const hasKey = SecureStore.getItem(KEY_ITEM, KEYCHAIN) !== null;
    return statusAtLaunch(JSON.parse(statusFile.textSync()), hasKey);
  } catch {
    return SYNC_OFF;
  }
}

function syncKey(): Uint8Array {
  const stored = SecureStore.getItem(KEY_ITEM, KEYCHAIN);
  if (stored !== null) return fromBase64url(stored);
  return keepKey(newKey());
}

function newKey(): Uint8Array {
  return getRandomBytes(32);
}

function keepKey(key: Uint8Array): Uint8Array {
  SecureStore.setItem(KEY_ITEM, toBase64url(key), KEYCHAIN);
  link = null;
  return key;
}

async function keys(): Promise<SyncKeys> {
  const sha256 = async (bytes: Uint8Array<ArrayBuffer>) =>
    new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, bytes));
  const { gardenId, writeToken, encryptionKey } = await deriveSyncKeys(syncKey(), sha256);
  const aes = await AESEncryptionKey.import(encryptionKey);
  return {
    gardenId,
    writeToken,
    seal: async (zip) => (await aesEncryptAsync(zip, aes)).combined(),
    open: (snapshot) => aesDecryptAsync(AESSealedData.fromCombined(snapshot, SNAPSHOT_LAYOUT), aes),
  };
}

export const APP_TOKEN = process.env.EXPO_PUBLIC_APP_TOKEN ?? '';

export const HAS_APP_TOKEN = APP_TOKEN !== '';

const relay: SyncRelay = {
  // From a file through a background session: an upload started as the app leaves still lands.
  // ponytail: an app ended mid-upload leaves its file in Caches, which iOS purges in time.
  async put(gardenId, writeToken, snapshot) {
    const file = new File(Paths.cache, `snapshot-${Date.now()}.bin`);
    file.write(snapshot);
    try {
      const { status } = await file.upload(`${RELAY_URL}/gardens/${gardenId}`, {
        httpMethod: 'PUT',
        uploadType: UploadType.BINARY_CONTENT,
        headers: { Authorization: `Bearer ${writeToken}`, 'X-App-Token': APP_TOKEN },
        sessionType: 'background',
      });
      if (status < 200 || status > 299) throw new RelayError(status);
    } finally {
      if (file.exists) file.delete();
    }
  },
  async days(gardenId) {
    return (await read(`/gardens/${gardenId}/snapshots`)).json();
  },
  async get(gardenId, day) {
    return new Uint8Array(
      await (await read(`/gardens/${gardenId}/snapshots/${day}`)).arrayBuffer(),
    );
  },
  async remove(gardenId, writeToken) {
    const response = await fetch(`${RELAY_URL}/gardens/${gardenId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${writeToken}` },
    });
    if (!response.ok) throw new Error(`The relay refused the delete (HTTP ${response.status})`);
  },
};

async function read(path: string): Promise<Response> {
  const response = await fetch(`${RELAY_URL}${path}`);
  if (!response.ok) throw new Error(`The relay answered HTTP ${response.status}`);
  return response;
}

const listeners = new Set<() => void>();

export const sync = createSync({
  db,
  files: photoFiles,
  relay,
  keys,
  appVersion: Constants.expoConfig?.version ?? 'unknown',
  status: storedStatus(),
  onStatus(status) {
    statusFile.write(JSON.stringify(status));
    listeners.forEach((listener) => listener());
  },
});

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribe, sync.status);
}

// The key goes after `#`, which browsers never send.
export function pairingLink(): string {
  return (link ??= `${WEB_VIEW}/#k=${toBase64url(syncKey())}`);
}

export function resetSync(): Promise<void> {
  return sync.reset(() => void keepKey(newKey()));
}

export function restoreSnapshot(day: string): Promise<void> {
  return sync.restore(day, withScratchDb);
}

// A relay day is UTC, up to a day off the phone's calendar: never Today or Yesterday.
export function snapshotLabel(day: string): string {
  return dateLabel(day, localDay(new Date()), 'short');
}

function ask(title: string, message: string, action: string): Promise<boolean> {
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: action, onPress: () => resolve(true) },
    ]),
  );
}

// Asked unless it syncs under that key already: any page can open a link, whose maker reads it all.
async function pair(key: Uint8Array): Promise<void> {
  const stored = SecureStore.getItem(KEY_ITEM, KEYCHAIN);
  if (stored !== toBase64url(key)) {
    const replace = await (stored === null
      ? ask(
          'Sync under this Pairing link?',
          "This iPhone's Garden, with its Care Logs and photos, goes up under the link you opened, and anyone with that link can see it. Open only a Pairing link from your own Web view.",
          'Sync',
        )
      : ask(
          'Replace the Pairing link?',
          "This iPhone syncs under another Pairing link. From now on it syncs under the one you opened: this iPhone's Garden replaces that link's Snapshot of today, and the other link's Snapshots stop being updated.",
          'Replace',
        ));
    if (!replace) return;
  }
  let restored = false;
  await sync.pair(
    () => void keepKey(key),
    async (day) =>
      (restored = await ask(
        `Restore your Garden from ${snapshotLabel(day)}?`,
        'Its plants, Care Logs and photos come back from the Snapshot Sync kept that day.',
        'Restore',
      )),
    withScratchDb,
  );
  if (restored) Alert.alert('Garden restored');
}

function openLink(url: string | null): void {
  if (!HAS_APP_TOKEN || !url?.startsWith(APP_PAIRING_LINK)) return;
  const key = keyFromFragment(url.slice(url.indexOf('#')));
  if (!key) return Alert.alert('This Pairing link is damaged', 'Open it again from the Web view.');
  pair(key).catch((error) => alertError('Could not pair', error));
}

export function useSync(): void {
  useAfterWrites(sync.afterWrites);
  useEffect(() => {
    void Linking.getInitialURL().then(openLink);
    const links = Linking.addEventListener('url', ({ url }) => openLink(url));
    return () => links.remove();
  }, []);
  useEffect(() => {
    sync.flush();
    // Leaving the foreground too: a waiting upload starts before iOS suspends the app.
    const moves = AppState.addEventListener('change', (state) => {
      if (state === 'active' || state === 'background') sync.flush();
    });
    return () => moves.remove();
  }, []);
}
