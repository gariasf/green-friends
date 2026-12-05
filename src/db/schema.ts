import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

// Every user-data table: a client UUID id, UTC ISO-8601 created_at and updated_at, a tombstone.

export const settings = sqliteTable('settings', {
  id: text('id').primaryKey(),
  growingStartMonth: integer('growing_start_month').notNull(),
  growingEndMonth: integer('growing_end_month').notNull(),
  digestTime: text('digest_time').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
});

export const species = sqliteTable('species', {
  id: text('id').primaryKey(),
  colloquialName: text('colloquial_name').notNull(),
  scientificName: text('scientific_name').notNull(),
  wateringGrowingDays: integer('watering_growing_days'),
  wateringDormantDays: integer('watering_dormant_days'),
  fertilizingGrowingDays: integer('fertilizing_growing_days'),
  fertilizingDormantDays: integer('fertilizing_dormant_days'),
  repottingMonths: integer('repotting_months'),
  toxicToPets: integer('toxic_to_pets', { mode: 'boolean' }),
  restsInSummer: integer('rests_in_summer', { mode: 'boolean' }).notNull().default(false),
});

export const speciesDataset = sqliteTable('species_dataset', {
  id: integer('id').primaryKey(),
  version: integer('version').notNull(),
});

export const plants = sqliteTable('plants', {
  id: text('id').primaryKey(),
  speciesId: text('species_id'),
  nickname: text('nickname'),
  potSizeCm: real('pot_size_cm'),
  soil: text('soil'),
  wateringGrowingDays: integer('watering_growing_days'),
  wateringDormantDays: integer('watering_dormant_days'),
  fertilizingGrowingDays: integer('fertilizing_growing_days'),
  fertilizingDormantDays: integer('fertilizing_dormant_days'),
  repottingMonths: integer('repotting_months'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  archivedAt: text('archived_at'),
  deletedAt: text('deleted_at'),
});

export const CARE_TYPES = ['water', 'fertilize', 'repot'] as const;
export const CARE_EVENT_TYPES = [...CARE_TYPES, 'note', 'soilCheck'] as const;

export const careEvents = sqliteTable('care_events', {
  id: text('id').primaryKey(),
  plantId: text('plant_id').notNull(),
  type: text('type', { enum: CARE_EVENT_TYPES }).notNull(),
  occurredOn: text('occurred_on').notNull(),
  note: text('note'),
  potSizeCm: real('pot_size_cm'),
  soil: text('soil'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
});

export const photos = sqliteTable('photos', {
  id: text('id').primaryKey(),
  plantId: text('plant_id').notNull(),
  // Relative: the app container's absolute path moves between installs.
  filename: text('filename').notNull(),
  focusX: real('focus_x'),
  focusY: real('focus_y'),
  aspect: real('aspect'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
});
