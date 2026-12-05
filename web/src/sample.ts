import type { SqlJsStatic } from 'sql.js';

import { plantSeasonOn } from '../../src/core/care';
import { logCareEvent, type CareEventType } from '../../src/core/careLog';
import { localDay, shiftDays } from '../../src/core/dates';
import { setPlantPhoto } from '../../src/core/photos';
import { createPlant } from '../../src/core/plants';
import { getSpecies } from '../../src/core/species';
import { gardenOver, newGardenDatabase, photoFilesIn, type Garden } from './garden';

type SamplePlant = {
  speciesId: string;
  nickname?: string;
  waterDueInDays: number;
  fedDaysAgo?: number;
  repot?: { daysAgo: number; potSizeCm: number; soil: string };
  note?: { daysAgo: number; text: string };
  photo?: string;
};

const PLANTS: SamplePlant[] = [
  {
    speciesId: 'Q161077',
    nickname: 'Monty',
    waterDueInDays: -1,
    fedDaysAgo: 1,
    repot: { daysAgo: 150, potSizeCm: 24, soil: 'Aroid mix' },
    photo: 'monty.jpg',
  },
  {
    speciesId: 'Q6754829',
    waterDueInDays: -2,
    note: { daysAgo: 6, text: 'Leaves curling at the edges.' },
    photo: 'prayer-plant.jpg',
  },
  {
    speciesId: 'Q275160',
    nickname: 'Benji',
    waterDueInDays: 0,
    fedDaysAgo: 25,
    photo: 'benji.jpg',
  },
  { speciesId: 'Q761494', nickname: 'Lily', waterDueInDays: 0, photo: 'lily.jpg' },
  { speciesId: 'Q136883', waterDueInDays: 1 },
  { speciesId: 'Q161809', nickname: 'Trailing Tom', waterDueInDays: 2, fedDaysAgo: 3 },
  { speciesId: 'Q1498748', nickname: 'Figgy', waterDueInDays: 3 },
  { speciesId: 'Q1164349', waterDueInDays: 4 },
  { speciesId: 'Q157299', waterDueInDays: 6, photo: 'jade-plant.jpg' },
  { speciesId: 'Q80079', waterDueInDays: 9, photo: 'aloe-vera.jpg' },
  {
    speciesId: 'Q65936984',
    waterDueInDays: 11,
    note: { daysAgo: 20, text: 'New pup at the base.' },
  },
  { speciesId: 'Q15312475', nickname: 'Zed', waterDueInDays: 14 },
];

const WATERINGS_LOGGED = 4;

const PHOTO_URLS = import.meta.glob<string>('./sample-photos/*.jpg', {
  query: '?url',
  import: 'default',
  eager: true,
});

export async function loadSamplePhotos(): Promise<Map<string, Uint8Array>> {
  const entries = await Promise.all(
    Object.entries(PHOTO_URLS).map(async ([path, url]) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`No sample photo at ${url}`);
      const name = path.slice(path.lastIndexOf('/') + 1);
      return [name, new Uint8Array(await response.arrayBuffer())] as const;
    }),
  );
  return new Map(entries);
}

export function openSampleGarden(
  SQL: SqlJsStatic,
  photos: ReadonlyMap<string, Uint8Array> = new Map(),
  now: Date = new Date(),
): Garden {
  const { database, db } = newGardenDatabase(SQL);
  const stored = new Map<string, Uint8Array>();
  const files = photoFilesIn(stored, photos);
  const today = localDay(now);
  const added = new Date(now.getTime() - 200 * 86_400_000);
  for (const sample of PLANTS) {
    const plant = createPlant(
      db,
      { speciesId: sample.speciesId, nickname: sample.nickname },
      added,
    );
    if (sample.photo && photos.has(sample.photo)) {
      setPlantPhoto(db, files, plant.id, sample.photo, null, added);
    }
    const species = getSpecies(db, sample.speciesId);
    if (!species) throw new Error(`No species ${sample.speciesId} in the catalog`);
    const growing = plantSeasonOn(db, sample.speciesId, today).season === 'growing';
    const interval =
      (growing ? species.wateringGrowingDays : species.wateringDormantDays) ??
      species.wateringGrowingDays;
    if (!interval) continue;
    const log = (type: CareEventType, daysAgo: number, extra = {}) =>
      logCareEvent(
        db,
        { plantId: plant.id, type, occurredOn: shiftDays(today, -daysAgo), ...extra },
        now,
      );
    const lastWateredDaysAgo = interval - sample.waterDueInDays;
    for (let index = 0; index < WATERINGS_LOGGED; index++) {
      log('water', lastWateredDaysAgo + index * interval);
    }
    const feedInterval = growing ? species.fertilizingGrowingDays : species.fertilizingDormantDays;
    const fedDaysAgo = sample.fedDaysAgo ?? (feedInterval ? Math.floor(feedInterval / 2) : null);
    if (fedDaysAgo !== null) log('fertilize', fedDaysAgo);
    if (sample.repot) {
      log('repot', sample.repot.daysAgo, {
        potSizeCm: sample.repot.potSizeCm,
        soil: sample.repot.soil,
      });
    }
    if (sample.note) log('note', sample.note.daysAgo, { note: sample.note.text });
  }
  return gardenOver(database, db, stored);
}
