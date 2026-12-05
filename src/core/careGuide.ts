import type { Db } from '../db/types';
import { effectiveSchedule, plantSeasonOn, type SeasonOn } from './care';
import { listCareEvents } from './careLog';
import { getPlant, type CareType, type Plant } from './plants';
import { getSpecies } from './species';

export const CARE_GUIDES_LIGHT = {
  level: ['low', 'medium', 'bright-indirect', 'direct'],
  directSun: ['none', 'morning', 'some', 'all-day'],
} as const;

type Seasonal = { growing: string; dormant: string };

export type CareProfile = {
  id: string;
  name: string;
  watering: Seasonal & { how: string };
  fertilizer: Seasonal & { type: string };
  // ponytail: northern hemisphere only; flip south and north by the device's region if needed.
  light: {
    level: (typeof CARE_GUIDES_LIGHT.level)[number];
    directSun: (typeof CARE_GUIDES_LIGHT.directSun)[number];
    text: string;
  };
  soil: string;
  causes: Record<string, string[]>;
};

export type FactKind = 'watering' | 'fertilizing' | 'repotting' | 'season';

export type Cause = { name: string; tell: string; fix: string; fact?: FactKind; petWarning?: true };

export type Symptom = { id: string; name: string; kind: 'plant' | 'pest'; causes: string[] };

export type CareGuides = {
  profiles: CareProfile[];
  causes: Record<string, Cause>;
  symptoms: Symptom[];
  species: Record<
    string,
    { profile: string; careNotes?: string; funFact: string; funFactSource: string }
  >;
};

export type SeasonalSchedule = { growing: number | null; dormant: number | null };

export type CareGuide = {
  profile: CareProfile;
  careNotes: string | null;
  funFact: { text: string; source: string };
  season: SeasonOn;
  schedule: { water: SeasonalSchedule; fertilize: SeasonalSchedule };
};

export function readCareGuide(
  db: Db,
  plantId: string,
  today: string,
  guides: CareGuides,
): CareGuide | null {
  const plant = getPlant(db, plantId);
  const entry = plant.speciesId ? guides.species[plant.speciesId] : undefined;
  const profile = guides.profiles.find((candidate) => candidate.id === entry?.profile);
  if (!entry || !profile) return null;
  return {
    profile,
    careNotes: entry.careNotes ?? null,
    funFact: { text: entry.funFact, source: entry.funFactSource },
    season: plantSeasonOn(db, plant.speciesId, today),
    schedule: scheduleOf(db, plant),
  };
}

export function symptomCauses(symptom: Symptom, profile: CareProfile | null): string[] {
  const first = profile?.causes[symptom.id] ?? [];
  return [...first, ...symptom.causes.filter((cause) => !first.includes(cause))];
}

export type CauseFact =
  | {
      kind: 'watering' | 'fertilizing';
      lastOn: string | null;
      schedule: SeasonalSchedule;
      season: SeasonOn;
    }
  | { kind: 'repotting'; lastOn: string | null; potSizeCm: number | null }
  | { kind: 'season'; season: SeasonOn };

const FACT_TYPE = { watering: 'water', fertilizing: 'fertilize', repotting: 'repot' } as const;

export function causeFact(db: Db, plantId: string, kind: FactKind, today: string): CauseFact {
  const plant = getPlant(db, plantId);
  if (kind === 'season') return { kind, season: plantSeasonOn(db, plant.speciesId, today) };
  const type: CareType = FACT_TYPE[kind];
  const lastOn =
    listCareEvents(db, plantId).find((event) => event.type === type)?.occurredOn ?? null;
  if (kind === 'repotting') return { kind, lastOn, potSizeCm: plant.potSizeCm };
  const schedule = scheduleOf(db, plant);
  return {
    kind,
    lastOn,
    schedule: kind === 'watering' ? schedule.water : schedule.fertilize,
    season: plantSeasonOn(db, plant.speciesId, today),
  };
}

function scheduleOf(db: Db, plant: Plant): CareGuide['schedule'] {
  const species = plant.speciesId ? getSpecies(db, plant.speciesId) : null;
  const schedule = effectiveSchedule(plant, species);
  return {
    water: { growing: schedule.wateringGrowingDays, dormant: schedule.wateringDormantDays },
    fertilize: {
      growing: schedule.fertilizingGrowingDays,
      dormant: schedule.fertilizingDormantDays,
    },
  };
}
