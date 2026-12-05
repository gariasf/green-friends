import { drizzle } from 'drizzle-orm/sql-js';
import type { Database, SqlJsStatic } from 'sql.js';

import species from '../../assets/species.json';
import { importExport } from '../../src/core/import';
import type { PhotoFiles } from '../../src/core/photos';
import { seedSpecies, type SpeciesDataset } from '../../src/core/species';
import { migrate } from '../../src/db/migrate';
import * as schema from '../../src/db/schema';
import type { Db } from '../../src/db/types';

/**
 * A Snapshot's Garden, opened in the browser: the database the core reads, and each photo's address
 * in this page. `close` frees both once a newer Snapshot's Garden has taken its place (spec #99).
 */
export type Garden = {
  db: Db;
  photoUrl: (filename: string | null) => string | undefined;
  close(): void;
};

/**
 * Opens the Export in `zip` as the phone would import it (spec #35): into an in-memory SQLite,
 * migrated and seeded with the bundled catalog (an Export never carries it, ADR-0002), its photos
 * held in memory. Throws importExport's errors, NewerExportError for a newer phone's.
 */
export function openGarden(SQL: SqlJsStatic, zip: Uint8Array): Garden {
  const { database, db } = newGardenDatabase(SQL);
  const photos = new Map<string, Uint8Array>();
  const scratch = new SQL.Database();
  try {
    importExport(db, photoFilesIn(photos), drizzle(scratch, { schema }), zip);
  } catch (error) {
    database.close();
    throw error;
  } finally {
    scratch.close();
  }
  return gardenOver(database, db, photos);
}

/** An empty in-memory Garden database: migrated and seeded with the bundled catalog. */
export function newGardenDatabase(SQL: SqlJsStatic) {
  const database = new SQL.Database();
  const db = drizzle(database, { schema });
  migrate(db);
  seedSpecies(db, species as SpeciesDataset);
  return { database, db };
}

/** The core's photo folder held in `stored`; `store` moves a photo in from `sources`. */
export function photoFilesIn(
  stored: Map<string, Uint8Array>,
  sources: ReadonlyMap<string, Uint8Array> = new Map(),
): PhotoFiles {
  return {
    store: (source, filename) => {
      const bytes = sources.get(source);
      if (!bytes) throw new Error(`No photo ${source} to store`);
      stored.set(filename, bytes);
    },
    write: (filename, bytes) => void stored.set(filename, bytes),
    read: (filename) => {
      const bytes = stored.get(filename);
      if (!bytes) throw new Error(`No file ${filename}`);
      return bytes;
    },
    remove: (filename) => void stored.delete(filename),
    removeAll: () => stored.clear(),
  };
}

export function gardenOver(database: Database, db: Db, photos: Map<string, Uint8Array>): Garden {
  const urls = new Map<string, string>();
  return {
    db,
    photoUrl: (filename) => {
      const bytes = filename ? photos.get(filename) : undefined;
      if (!filename || !bytes) return undefined;
      const kept = urls.get(filename);
      if (kept) return kept;
      // Unzipped by fflate into a plain ArrayBuffer, never a shared one.
      const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' });
      const url = URL.createObjectURL(blob);
      urls.set(filename, url);
      return url;
    },
    close: () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
      database.close();
    },
  };
}
