import type { Db } from '../db/types';
import { buildExport } from './export';
import { importExport } from './import';
import { isGardenEmpty } from './plants';
import type { PhotoFiles } from './photos';

/**
 * Sync (CONTEXT.md, ADR-0006): the phone uploads its Export, encrypted, as a Snapshot to the blind
 * relay after each burst of writes. The app hands in the relay over fetch and the encryption over
 * expo-crypto, which core can't import; tests hand in fakes.
 */

/** The blind relay (docs/agents/relay.md), where the phone puts Snapshots and the Web view reads them. */
export const RELAY_URL = 'https://green-friends-relay.gariasf.workers.dev';

/** A Pairing link as the app takes it, `greenfriends://pair#k=…` (app.json's scheme). */
export const APP_PAIRING_LINK = 'greenfriends://pair';

/** The most the relay takes in one Snapshot (relay/src/index.ts). */
export const SNAPSHOT_CAP_BYTES = 25 * 1024 * 1024;

/**
 * A Snapshot is `iv | ciphertext | tag`, AES-256-GCM, as expo-crypto's combined form and WebCrypto
 * (the iv, then its output) both have it. In expo-crypto's AESSealedDataConfig shape.
 */
export const SNAPSHOT_LAYOUT = { ivLength: 12, tagLength: 16 } as const;

/** The relay (docs/agents/relay.md), injected so the core stays plain TypeScript. */
export type SyncRelay = {
  /** Stores `snapshot` as today's for `gardenId`; throws unless the relay took it. */
  put(gardenId: string, writeToken: string, snapshot: Uint8Array): Promise<void>;
  /** The days `gardenId` has a Snapshot for, oldest first. */
  days(gardenId: string): Promise<string[]>;
  /** The Snapshot `gardenId` has for `day` (UTC YYYY-MM-DD). */
  get(gardenId: string, day: string): Promise<Uint8Array>;
  /** Deletes every Snapshot of `gardenId` and its claim; throws unless the relay did. */
  remove(gardenId: string, writeToken: string): Promise<void>;
};

/** What Sync needs from the key: where the Snapshots go, the right to write there, and a seal. */
export type SyncKeys = {
  gardenId: string;
  writeToken: string;
  /** Encrypts an Export into a Snapshot, in SNAPSHOT_LAYOUT. */
  seal(zip: Uint8Array): Promise<Uint8Array>;
  /** Decrypts a Snapshot back into its Export; throws for one sealed under another key. */
  open(snapshot: Uint8Array): Promise<Uint8Array>;
};

/**
 * Why an upload didn't happen (spec #99): no connection, the relay in trouble, or something else
 * on the phone, which Sync tries again by itself; or the relay refusing this phone, or a Snapshot
 * too big, which wait for the owner.
 */
export type SyncProblemKind = 'offline' | 'relay' | 'other' | 'refused' | 'tooBig';

/** Sync's state on this device; never Garden data, so never in an Export. */
export type SyncStatus = {
  on: boolean;
  /** When a Snapshot last reached the relay (ISO), or null for never. */
  syncedAt: string | null;
  /** Why the last upload didn't happen, in the owner's words, until one does. */
  problem: string | null;
  problemKind: SyncProblemKind | null;
  /** When uploads began failing (ISO), until one gets through. */
  failingSince: string | null;
  /** Whether writes since the last upload have yet to reach the relay. */
  unsynced: boolean;
  /** Whether an upload is on its way, for Settings' "Syncing…". Never kept across launches. */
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
  // A restore brings the status back without the key; a new key would orphan the saved Pairing link.
  if (!kept || !hasKey) return SYNC_OFF;
  const status = { ...SYNC_OFF, ...kept };
  // An upload the app's end cut off may not have landed.
  return { ...status, syncing: false, unsynced: status.unsynced || status.syncing };
}

/** No problem: what an upload that gets through, a new key or a pairing leaves. */
const NO_PROBLEM = { problem: null, problemKind: null, failingSince: null } as const;

/** What the relay adapter throws for an answer other than success, with its HTTP status. */
export class RelayError extends Error {
  constructor(readonly status: number) {
    super(`The relay answered HTTP ${status}`);
  }
}

/** The waits before trying a failed upload again, in minutes: then every 15, while the app is open. */
const RETRY_MINUTES = [1, 2, 4, 8, 15];

/** How long uploads may keep failing, retried, before Sync asks for the owner. */
const PATIENCE_MS = 60 * 60_000;

/**
 * Whether Sync needs the owner, for the Settings tab's badge (spec #99): the relay refused this
 * phone, or the Snapshot is too big, which no retry mends; or uploads have failed for over an hour.
 */
export function syncNeedsOwner(status: SyncStatus, now: Date): boolean {
  if (!status.on || status.problemKind === null) return false;
  if (status.problemKind === 'refused' || status.problemKind === 'tooBig') return true;
  return (
    status.failingSince !== null && now.getTime() - Date.parse(status.failingSince) > PATIENCE_MS
  );
}

/** A failed put, as the owner reads it and as Sync treats it. */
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
  /** After a burst of writes: an upload once none follows for the delay. */
  afterWrites(): void;
  /**
   * An upload now, if writes are still to reach the relay: at launch, back in the foreground, and
   * as the app leaves the foreground, before iOS suspends it (spec #99).
   */
  flush(): void;
  /** An upload now, whether or not anything changed. */
  syncNow(): Promise<void>;
  turnOn(): Promise<void>;
  turnOff(): void;
  /** The days the relay has a Snapshot for, oldest first. */
  days(): Promise<string[]>;
  /** Imports that day's Snapshot, as Import does its Export; `withScratch` lends the empty database. */
  restore(day: string, withScratch: (run: (scratch: Db) => void) => void): Promise<void>;
  /**
   * Reset sync: deletes the garden on the relay, then has `newKey` keep a new key, and uploads under
   * it. Throws, keeping the key, when the relay won't delete.
   */
  reset(newKey: () => void | Promise<void>): Promise<void>;
  /**
   * A Pairing link opened on this phone: `keepKey` keeps its key once no upload is on its way. An
   * empty Garden is offered the latest Snapshot and uploads nothing until its next write, so it
   * never replaces a Snapshot; a Garden with plants uploads under the new key. Sync is on after,
   * even when the restore fails.
   */
  pair(
    keepKey: () => void,
    offer: (day: string) => Promise<boolean>,
    withScratch: (run: (scratch: Db) => void) => void,
  ): Promise<void>;
};

/**
 * Sync's timing: uploads only while on, the delay after a burst of writes, one at a time, and again
 * after one that failed or was overtaken by writes. `status` is as the device last kept it, and
 * every change of it goes to `onStatus`.
 */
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
  /** Failed uploads in a row, for the wait before the next try. */
  let failures = 0;

  const set = (patch: Partial<SyncStatus>) => {
    status = { ...status, ...patch };
    onStatus(status);
  };

  /**
   * An upload that didn't happen: kept with its words, and tried again after a growing wait where
   * that can help. A refusal or a Snapshot too big waits for the next change or Sync now instead,
   * since each try sends the whole Garden.
   */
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
        const mb = (Math.ceil((snapshot.length / 1024 / 1024) * 10) / 10).toFixed(1);
        return fail(
          'tooBig',
          `Too big to sync: ${mb} MB, over the 25 MB a Snapshot can hold`,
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

  /** Uploads once the uploads before are done, so two never race. */
  const run = () => {
    clearTimeout(timer);
    queue = queue.then(upload);
    return queue;
  };

  /** Runs `step` once the uploads before are done, so none reads the key while it changes. */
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

/**
 * The garden id, write token and AES-256 key, each SHA-256 over its label and then the key (spec
 * #35), so the phone and the Web view find the same Snapshots from the key alone.
 */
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

/**
 * The key a Pairing link carries after its `#k=` (spec #35), the Web view's or the app's
 * `greenfriends://pair#k=…`: 32 bytes, 43 in base64url, or null for anything else.
 */
export function keyFromFragment(fragment: string): Uint8Array | null {
  const match = /^#k=([A-Za-z0-9_-]{43})$/.exec(fragment);
  return match ? fromBase64url(match[1]) : null;
}

/** Unpadded base64url, as a Pairing link carries the key after its `#k=`. */
export function toBase64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function fromBase64url(text: string): Uint8Array {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
