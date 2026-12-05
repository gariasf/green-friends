import { eq } from 'drizzle-orm';

import { careEvents, photos, plants, settings } from '../db/schema';
import type { Db } from '../db/types';
import type { PhotoFiles } from './photos';

// Fixed, so two devices' settings are one row and an Import merges them (ADR-0002).
export const SETTINGS_ID = '00000000-0000-0000-0000-000000000001';

export type Settings = typeof settings.$inferSelect;
export type SettingsPatch = Partial<
  Pick<Settings, 'growingStartMonth' | 'growingEndMonth' | 'digestTime'>
>;

export function getSettings(db: Db): Settings {
  const row = db.select().from(settings).where(eq(settings.id, SETTINGS_ID)).get();
  if (!row) throw new Error('Settings row missing: the database has not been migrated');
  return row;
}

export function updateSettings(db: Db, patch: SettingsPatch, now: Date = new Date()): Settings {
  validateSettings(patch);
  db.update(settings)
    .set({ ...patch, updatedAt: now.toISOString() })
    .where(eq(settings.id, SETTINGS_ID))
    .run();
  return getSettings(db);
}

const FIRST_LAUNCH = {
  growingStartMonth: 3,
  growingEndMonth: 10,
  digestTime: '09:00',
  // The epoch, so that any settings row an Import brings wins the merge (ADR-0002).
  createdAt: '1970-01-01T00:00:00.000Z',
  updatedAt: '1970-01-01T00:00:00.000Z',
  deletedAt: null,
} satisfies Omit<Settings, 'id'>;

export function eraseAllData(db: Db, files: PhotoFiles): void {
  db.transaction((transaction) => {
    transaction.delete(careEvents).run();
    transaction.delete(photos).run();
    transaction.delete(plants).run();
    // A DELETE without WHERE reports no rows to change listeners: this update is what they hear.
    transaction.update(settings).set(FIRST_LAUNCH).where(eq(settings.id, SETTINGS_ID)).run();
  });
  files.removeAll();
}

export function validateSettings(patch: SettingsPatch): void {
  for (const month of [patch.growingStartMonth, patch.growingEndMonth]) {
    if (month !== undefined && !(Number.isInteger(month) && month >= 1 && month <= 12)) {
      throw new Error(`Month must be an integer from 1 to 12, got ${month}`);
    }
  }
  if (patch.digestTime !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(patch.digestTime)) {
    throw new Error(`Digest time must be HH:MM from 00:00 to 23:59, got ${patch.digestTime}`);
  }
}
