import { and, eq, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';

import { CARE_TYPES, careEvents, photos, plants, species } from '../db/schema';
import type { Db } from '../db/types';
import type { CareEvent } from './careLog';
import { checkPastOrToday, localDay } from './dates';
import {
  deletePhotos,
  focusColumns,
  livePhotoJoin,
  removePhotoFiles,
  toFocus,
  type PhotoFiles,
} from './photos';
import { getSpecies } from './species';

export { CARE_TYPES };

export type Plant = typeof plants.$inferSelect;
export type CareType = (typeof CARE_TYPES)[number];

export type CareSchedule = Pick<
  Plant,
  | 'wateringGrowingDays'
  | 'wateringDormantDays'
  | 'fertilizingGrowingDays'
  | 'fertilizingDormantDays'
  | 'repottingMonths'
>;

export type NewPlant = {
  speciesId?: string | null;
  nickname?: string | null;
  potSizeCm?: number | null;
  soil?: string | null;
  schedule?: CareSchedule;
  lastDone?: Partial<Record<CareType, string>>;
};

export const NO_SCHEDULE: CareSchedule = {
  wateringGrowingDays: null,
  wateringDormantDays: null,
  fertilizingGrowingDays: null,
  fertilizingDormantDays: null,
  repottingMonths: null,
};

export function createPlant(db: Db, input: NewPlant, now: Date = new Date()): Plant {
  const stamp = now.toISOString();
  const speciesId = trimToNull(input.speciesId);
  const plant: Plant = {
    id: crypto.randomUUID(),
    speciesId,
    nickname: trimToNull(input.nickname),
    potSizeCm: input.potSizeCm ?? null,
    soil: trimToNull(input.soil),
    ...NO_SCHEDULE,
    ...input.schedule,
    createdAt: stamp,
    updatedAt: stamp,
    archivedAt: null,
    deletedAt: null,
  };
  if (speciesId && input.schedule) {
    throw new Error('A plant with a species inherits its care schedule from the species');
  }
  if (speciesId && !getSpecies(db, speciesId)) {
    throw new Error(`Unknown species ${speciesId}`);
  }
  validatePlant(db, plant);
  const today = localDay(now);
  const seeded: CareEvent[] = CARE_TYPES.flatMap((type) => {
    const occurredOn = input.lastDone?.[type];
    if (!occurredOn) return [];
    checkPastOrToday(occurredOn, today);
    const repot = type === 'repot';
    return {
      id: crypto.randomUUID(),
      plantId: plant.id,
      type,
      occurredOn,
      note: null,
      potSizeCm: repot ? plant.potSizeCm : null,
      soil: repot ? plant.soil : null,
      createdAt: stamp,
      updatedAt: stamp,
      deletedAt: null,
    };
  });
  db.transaction((transaction) => {
    transaction.insert(plants).values(plant).run();
    if (seeded.length > 0) transaction.insert(careEvents).values(seeded).run();
  });
  return getPlant(db, plant.id);
}

export function getPlant(db: Db, id: string): Plant {
  const plant = db
    .select()
    .from(plants)
    .where(and(eq(plants.id, id), isNull(plants.deletedAt)))
    .get();
  if (!plant) throw new Error(`No plant ${id}`);
  return plant;
}

const PATCHABLE = [
  'speciesId',
  'nickname',
  'potSizeCm',
  'soil',
  'wateringGrowingDays',
  'wateringDormantDays',
  'fertilizingGrowingDays',
  'fertilizingDormantDays',
  'repottingMonths',
] as const satisfies readonly (keyof Plant)[];

export type PlantPatch = Partial<Pick<Plant, (typeof PATCHABLE)[number]>>;

export function updatePlant(db: Db, id: string, patch: PlantPatch, now: Date = new Date()): Plant {
  const current = getPlant(db, id);
  const next: Plant = { ...current, updatedAt: now.toISOString() };
  for (const key of PATCHABLE) {
    if (patch[key] !== undefined) Object.assign(next, { [key]: patch[key] });
  }
  // A plant may keep a Species the catalog doesn't know (an Import's, ADR-0002), never take one.
  if (next.speciesId && next.speciesId !== current.speciesId && !getSpecies(db, next.speciesId)) {
    throw new Error(`Unknown species ${next.speciesId}`);
  }
  for (const { growing, dormant } of Object.values(SEASONAL)) {
    if (patch[growing] === null && patch[dormant] === undefined) next[dormant] = null;
  }
  next.nickname = trimToNull(next.nickname);
  next.soil = trimToNull(next.soil);
  validatePlant(db, next);
  db.update(plants).set(next).where(eq(plants.id, id)).run();
  return getPlant(db, id);
}

export function archivePlant(db: Db, id: string, now: Date = new Date()): Plant {
  getPlant(db, id);
  const stamp = now.toISOString();
  db.update(plants).set({ archivedAt: stamp, updatedAt: stamp }).where(eq(plants.id, id)).run();
  return getPlant(db, id);
}

export function unarchivePlant(db: Db, id: string, now: Date = new Date()): Plant {
  getPlant(db, id);
  const stamp = now.toISOString();
  db.update(plants).set({ archivedAt: null, updatedAt: stamp }).where(eq(plants.id, id)).run();
  return getPlant(db, id);
}

export function deletePlant(db: Db, files: PhotoFiles, id: string, now: Date = new Date()): Plant {
  getPlant(db, id);
  const stamp = now.toISOString();
  const tombstone = { updatedAt: stamp, deletedAt: stamp };
  const { plant, filenames } = db.transaction((transaction) => {
    transaction
      .update(careEvents)
      .set(tombstone)
      .where(and(eq(careEvents.plantId, id), isNull(careEvents.deletedAt)))
      .run();
    const filenames = deletePhotos(transaction, id, stamp);
    const plant = transaction
      .update(plants)
      .set(tombstone)
      .where(eq(plants.id, id))
      .returning()
      .get();
    return { plant, filenames };
  });
  removePhotoFiles(files, filenames);
  return plant;
}

export function listPlantRows(db: Db): Plant[] {
  return db.select().from(plants).orderBy(plants.createdAt).all();
}

export function isGardenEmpty(db: Db): boolean {
  return !listPlantRows(db).some((plant) => plant.deletedAt === null);
}

export function hasOverride(plant: CareSchedule, type: CareType): boolean {
  return (type === 'repot' ? plant.repottingMonths : plant[SEASONAL[type].growing]) !== null;
}

export const displayNameSql = sql<string>`coalesce(${plants.nickname}, ${species.colloquialName})`;

export function getDisplayName(db: Db, id: string): string {
  const row = db
    .select({ displayName: displayNameSql })
    .from(plants)
    .leftJoin(species, eq(plants.speciesId, species.id))
    .where(and(eq(plants.id, id), isNull(plants.deletedAt)))
    .get();
  if (!row) throw new Error(`No plant ${id}`);
  return row.displayName;
}

export function listPlants(db: Db): PlantListItem[] {
  return plantList(db, isNull(plants.archivedAt));
}

export function listArchivedPlants(db: Db): PlantListItem[] {
  return plantList(db, isNotNull(plants.archivedAt));
}

export type PlantListItem = ReturnType<typeof plantList>[number];

function plantList(db: Db, scope: SQL) {
  return db
    .select({
      id: plants.id,
      displayName: displayNameSql.as('display_name'),
      scientificName: species.scientificName,
      photo: photos.filename,
      focus: focusColumns,
      archivedAt: plants.archivedAt,
    })
    .from(plants)
    .leftJoin(species, eq(plants.speciesId, species.id))
    .leftJoin(photos, livePhotoJoin)
    .where(and(isNull(plants.deletedAt), scope))
    .orderBy(sql`${displayNameSql} COLLATE NOCASE`)
    .all()
    .map((plant) => ({ ...plant, focus: toFocus(plant.focus) }));
}

export const SEASONAL = {
  water: { care: 'watering', growing: 'wateringGrowingDays', dormant: 'wateringDormantDays' },
  fertilize: {
    care: 'fertilizing',
    growing: 'fertilizingGrowingDays',
    dormant: 'fertilizingDormantDays',
  },
} as const satisfies Record<
  Exclude<CareType, 'repot'>,
  { care: string; growing: keyof CareSchedule; dormant: keyof CareSchedule }
>;

export function validatePlant(db: Db, plant: Plant): void {
  checkTrimmed('Nickname', plant.nickname);
  checkTrimmed('Soil', plant.soil);
  if (!plant.nickname && !(plant.speciesId && getSpecies(db, plant.speciesId))) {
    throw new Error('A plant without a known species needs a nickname');
  }
  checkPotSize(plant.potSizeCm);
  validateSchedule(plant, plant.speciesId === null);
}

function validateSchedule(schedule: CareSchedule, requireOne: boolean): void {
  for (const { care, growing, dormant } of Object.values(SEASONAL)) {
    checkInterval(`Growing-season ${care} interval`, schedule[growing]);
    checkInterval(`Dormant-season ${care} interval`, schedule[dormant]);
    if (schedule[dormant] !== null && schedule[growing] === null) {
      throw new Error(`A Dormant-season ${care} interval needs a Growing-season one`);
    }
  }
  checkInterval('Repotting interval', schedule.repottingMonths);
  if (
    requireOne &&
    schedule.wateringGrowingDays === null &&
    schedule.fertilizingGrowingDays === null &&
    schedule.repottingMonths === null
  ) {
    throw new Error('A plant without a species needs its own care schedule');
  }
}

function checkInterval(label: string, value: number | null): void {
  if (value !== null && !(Number.isInteger(value) && value > 0)) {
    throw new Error(`${label} must be a whole positive number, got ${value}`);
  }
}

export function checkPotSize(value: number | null): void {
  if (value !== null && !(Number.isFinite(value) && value > 0)) {
    throw new Error(`Pot size must be positive, got ${value}`);
  }
}

export function trimToNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function checkTrimmed(label: string, value: string | null): void {
  if (value !== trimToNull(value)) {
    throw new Error(`${label} must not be blank or have spaces around it: "${value}"`);
  }
}
