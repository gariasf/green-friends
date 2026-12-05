import { eq, getTableColumns, isNotNull, type InferSelectModel } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { strToU8, zipSync, type Zippable } from 'fflate';

import { getSchemaVersion } from '../db/migrate';
import { careEvents, photos, plants, settings, species } from '../db/schema';
import type { Db } from '../db/types';
import { listCareEventRows } from './careLog';
import { localDay } from './dates';
import { listPhotoRows, type PhotoFiles } from './photos';
import { listPlantRows } from './plants';
import { getSettings } from './settings';

export type ShareSheet = {
  share(name: string, bytes: Uint8Array): Promise<void>;
};

export async function shareExport(
  db: Db,
  files: PhotoFiles,
  sheet: ShareSheet,
  appVersion: string,
  now: Date = new Date(),
): Promise<void> {
  return sheet.share(`green-friends-${localDay(now)}.zip`, buildExport(db, files, appVersion, now));
}

// ponytail: one zip, built in memory in one go on the JS thread (about 1.4 s at 50 plants with
// photos and two years of Care Events); feed fflate's Zip in pieces, into a file, past that.
export function buildExport(
  db: Db,
  files: PhotoFiles,
  appVersion: string,
  now: Date = new Date(),
): Uint8Array {
  const json = {
    schema_version: getSchemaVersion(db),
    exported_at: now.toISOString(),
    app_version: appVersion,
    plants: verbatim(plants, listPlantRows(db)),
    care_events: verbatim(careEvents, listCareEventRows(db)),
    photos: verbatim(photos, listPhotoRows(db)),
    settings: verbatim(settings, [getSettings(db)]),
    species_refs: db
      .selectDistinct({
        id: plants.speciesId,
        colloquial_name: species.colloquialName,
        scientific_name: species.scientificName,
      })
      .from(plants)
      .leftJoin(species, eq(plants.speciesId, species.id))
      .where(isNotNull(plants.speciesId))
      .orderBy(plants.speciesId)
      .all(),
  };
  const zip: Zippable = { 'export.json': strToU8(JSON.stringify(json, null, 2)) };
  for (const { filename, deleted_at } of json.photos) {
    if (deleted_at === null) zip[`photos/${filename}`] = [files.read(filename), { level: 0 }];
  }
  return zipSync(zip, { mtime: now });
}

type Rows<T extends SQLiteTable> = InferSelectModel<T, { dbColumnNames: true }>[];

function verbatim<T extends SQLiteTable>(table: T, rows: T['$inferSelect'][]): Rows<T> {
  const columns = Object.entries(getTableColumns(table));
  return rows.map((row) =>
    Object.fromEntries(columns.map(([key, column]) => [column.name, row[key]])),
  ) as Rows<T>;
}
