import type { Db } from '../db/types';
import { buildExport } from './export';
import { importExport } from './import';
import { isGardenEmpty } from './plants';
import type { PhotoFiles } from './photos';

export const RELAY_URL = 'https://green-friends-relay.gariasf.workers.dev';

export const APP_PAIRING_LINK = 'greenfriends://pair';

// Keep in step with MAX_BYTES in relay/src/index.ts.
export const SNAPSHOT_CAP_BYTES = 25 * 1024 * 1024;

// `iv | ciphertext | tag`, AES-256-GCM: the form both expo-crypto and WebCrypto read.
export const SNAPSHOT_LAYOUT = { ivLength: 12, tagLength: 16 } as const;

export type SyncRelay = {
  put(gardenId: string, writeToken: string, snapshot: Uint8Array): Promise<void>;
  days(gardenId: string): Promise<string[]>;
  get(gardenId: string, day: string): Promise<Uint8Array>;
  remove(gardenId: string, writeToken: string): Promise<void>;
};

export type SyncKeys = {
  gardenId: string;
  writeToken: string;
  seal(zip: Uint8Array): Promise<Uint8Array>;
  open(snapshot: Uint8Array): Promise<Uint8Array>;
};

export type SyncProblemKind = 'offline' | 'relay' | 'other' | 'refused' | 'tooBig';

export type SyncStatus = {
  on: boolean;
  syncedAt: string | null;
  problem: string | null;
  problemKind: SyncProblemKind | null;
  failingSince: string | null;
  unsynced: boolean;
  syncing: boolean;
};

export const SYNC_OFF: SyncStatus = {
  on: false,
  syncedAt: null,
  problem: null,
  problemKind: null,
  failingSince: null,
  unsynced: false,
  syncing: false,
};

export function statusAtLaunch(kept: Partial<SyncStatus> | null, hasKey: boolean): SyncStatus {
  // A restore brings the status back without the key; a new key would orphan the Pairing link.
  if (!kept || !hasKey) return SYNC_OFF;
  const status = { ...SYNC_OFF, ...kept };
  // An upload the app's end cut off may not have landed.
  return { ...status, syncing: false, unsynced: status.unsynced || status.syncing };
}

const NO_PROBLEM = { problem: null, problemKind: null, failingSince: null } as const;

export class RelayError extends Error {
  constructor(readonly status: number) {
    super(`The relay answered HTTP ${status}`);
  }
}

const RETRY_MINUTES = [1, 2, 4, 8, 15];

const PATIENCE_MS = 60 * 60_000;

export function syncNeedsOwner(status: SyncStatus, now: Date): boolean {
  if (!status.on || status.problemKind === null) return false;
  if (status.problemKind === 'refused' || status.problemKind === 'tooBig') return true;
  return (
    status.failingSince !== null && now.getTime() - Date.parse(status.failingSince) > PATIENCE_MS
  );
}

function putProblem(error: unknown): { problemKind: SyncProblemKind; problem: string } {
  if (!(error instanceof RelayError)) {
    return {
      problemKind: 'offline',
      problem: 'Not synced: no connection. Sync tries again by itself.',
    };
  }
  const { status: code } = error;
  if (code === 408 || code === 429 || code >= 500) {
    return {
      problemKind: 'relay',
      problem: `Not synced: the relay is having trouble (HTTP ${code}). Sync tries again by itself.`,
    };
  }
  return {
    problemKind: 'refused',
    problem: `Sync stopped: the relay refused this iPhone's Snapshot (HTTP ${code}).`,
  };
}

export type Sync = {
  status(): SyncStatus;
  afterWrites(): void;
  flush(): void;
  syncNow(): Promise<void>;
  turnOn(): Promise<void>;
  turnOff(): void;
  days(): Promise<string[]>;
  restore(day: string, withScratch: (run: (scratch: Db) => void) => void): Promise<void>;
  reset(newKey: () => void | Promise<void>): Promise<void>;
  pair(
    keepKey: () => void,
    offer: (day: string) => Promise<boolean>,
    withScratch: (run: (scratch: Db) => void) => void,
  ): Promise<void>;
};

export function createSync({
  db,
  files,
  relay,
  keys,
  appVersion,
  status: initial,
  onStatus,
  delayMs = 2000,
  now = () => new Date(),
}: {
  db: Db;
  files: PhotoFiles;
  relay: SyncRelay;
  keys: () => Promise<SyncKeys>;
  appVersion: string;
  status: SyncStatus;
  onStatus: (status: SyncStatus) => void;
  delayMs?: number;
  now?: () => Date;
}): Sync {
  let status = initial;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue = Promise.resolve();
  let failures = 0;

  const set = (patch: Partial<SyncStatus>) => {
    status = { ...status, ...patch };
    onStatus(status);
  };

  const fail = (problemKind: SyncProblemKind, problem: string, unsynced = true) => {
    const failingSince = status.failingSince ?? now().toISOString();
    set({ problem, problemKind, failingSince, unsynced, syncing: false });
    if (problemKind === 'refused' || problemKind === 'tooBig') return;
    failures += 1;
    clearTimeout(timer);
    timer = setTimeout(run, RETRY_MINUTES[Math.min(failures, RETRY_MINUTES.length) - 1] * 60_000);
  };

  const upload = async () => {
    if (!status.on || !status.unsynced) return;
    // Cleared before the Export is built: a write from here on marks it unsynced again.
    set({ unsynced: false, syncing: true });
    try {
      const { gardenId, writeToken, seal } = await keys();
      const snapshot = await seal(buildExport(db, files, appVersion, now()));
      if (snapshot.length > SNAPSHOT_CAP_BYTES) {
        // Rounded up, so a Snapshot just over the cap never reads as 25.0 MB.
        const megabytes = (Math.ceil((snapshot.length / 1024 / 1024) * 10) / 10).toFixed(1);
        return fail(
          'tooBig',
          `Too big to sync: ${megabytes} MB, over the 25 MB a Snapshot can hold`,
          false,
        );
      }
      // Turned off while the Snapshot was being made: nothing leaves.
      if (!status.on) return set({ syncing: false });
      try {
        await relay.put(gardenId, writeToken, snapshot);
      } catch (error) {
        const { problemKind, problem } = putProblem(error);
        return fail(problemKind, problem);
      }
      failures = 0;
      set({ syncedAt: now().toISOString(), ...NO_PROBLEM, syncing: false });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      fail('other', `Could not sync: ${message}`);
    }
  };

  const run = () => {
    clearTimeout(timer);
    queue = queue.then(upload);
    return queue;
  };

  const afterUploads = (step: () => Promise<void> | void) => {
    clearTimeout(timer);
    const done = queue.then(step);
    queue = done.catch(() => {});
    return done;
  };

  const days = async () => relay.days((await keys()).gardenId);

  const restore = async (day: string, withScratch: (run: (scratch: Db) => void) => void) => {
    const { gardenId, open } = await keys();
    const zip = await open(await relay.get(gardenId, day));
    withScratch((scratch) => importExport(db, files, scratch, zip));
  };

  return {
    status: () => status,
    afterWrites() {
      if (!status.on) return;
      if (!status.unsynced) set({ unsynced: true });
      clearTimeout(timer);
      timer = setTimeout(run, delayMs);
    },
    flush() {
      if (status.on && status.unsynced) void run();
    },
    syncNow() {
      if (status.on) set({ unsynced: true });
      return run();
    },
    turnOn() {
      set({ on: true, unsynced: true });
      return run();
    },
    turnOff() {
      clearTimeout(timer);
      failures = 0;
      set({ on: false });
    },
    days,
    restore,
    async reset(newKey) {
      // Behind any upload on its way, so none lands under the old key after the delete.
      await afterUploads(async () => {
        const { gardenId, writeToken } = await keys();
        await relay.remove(gardenId, writeToken);
        await newKey();
        set({ syncedAt: null, ...NO_PROBLEM, unsynced: true });
      });
      void run();
    },
    async pair(keepKey, offer, withScratch) {
      await afterUploads(keepKey);
      const empty = isGardenEmpty(db);
      try {
        const latest = empty ? (await days()).at(-1) : undefined;
        if (latest && (await offer(latest))) await restore(latest, withScratch);
      } finally {
        set({ on: true, syncedAt: null, ...NO_PROBLEM, unsynced: !empty });
      }
      if (!empty) await run();
    },
  };
}

export async function deriveSyncKeys(
  key: Uint8Array,
  sha256: (bytes: Uint8Array<ArrayBuffer>) => Promise<Uint8Array<ArrayBuffer>>,
): Promise<{ gardenId: string; writeToken: string; encryptionKey: Uint8Array<ArrayBuffer> }> {
  const derive = (label: string) =>
    sha256(new Uint8Array([...new TextEncoder().encode(label), ...key]));
  const [garden, write, encryptionKey] = await Promise.all(
    ['gf-garden', 'gf-write', 'gf-enc'].map(derive),
  );
  return { gardenId: hex(garden), writeToken: hex(write), encryptionKey };
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function keyFromFragment(fragment: string): Uint8Array | null {
  const match = /^#k=([A-Za-z0-9_-]{43})$/.exec(fragment);
  return match ? fromBase64url(match[1]) : null;
}

export function toBase64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function fromBase64url(text: string): Uint8Array {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}
