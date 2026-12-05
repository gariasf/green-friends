import { and, eq, isNull, max } from 'drizzle-orm';

import { careEvents, photos, plants, species } from '../db/schema';
import type { Db } from '../db/types';
import { daysBetween, isCalendarDay, localDay, shiftDays, shiftMonths } from './dates';
import {
  CARE_TYPES,
  NO_SCHEDULE,
  SEASONAL,
  displayNameSql,
  hasOverride,
  type CareSchedule,
  type CareType,
} from './plants';
import { focusColumns, livePhotoJoin, toFocus, type Focus } from './photos';
import { getSettings, type Settings } from './settings';
import { getSpecies } from './species';

export type CareStatus =
  | { state: 'unscheduled' }
  | { state: 'paused'; until: string }
  | { state: 'upcoming'; dueOn: string }
  | { state: 'due'; dueOn: string; daysOverdue: number };

export type PlantCare = {
  id: string;
  displayName: string;
  scientificName: string | null;
  toxicToPets: boolean | null;
  photo: string | null;
  focus: Focus | null;
  care: Record<CareType, CareStatus>;
};

type SeasonMonths = Pick<Settings, 'growingStartMonth' | 'growingEndMonth'>;

export type SeasonOn =
  | { season: 'growing'; startsOn: string | null }
  | { season: 'dormant'; startsOn: string; resumesOn: string };

export function evaluateCare(db: Db, today: string = localDay(new Date())): PlantCare[] {
  return forecastCare(db)(today);
}

export function forecastCare(db: Db): (day: string) => PlantCare[] {
  const settings = getSettings(db);
  const lastDone = new Map<string, string>();
  const latest = db
    .select({ plantId: careEvents.plantId, type: careEvents.type, on: max(careEvents.occurredOn) })
    .from(careEvents)
    .where(isNull(careEvents.deletedAt))
    .groupBy(careEvents.plantId, careEvents.type)
    .all();
  for (const row of latest) if (row.on) lastDone.set(`${row.plantId}/${row.type}`, row.on);

  const inCare = db
    .select({
      plant: plants,
      species,
      displayName: displayNameSql,
      photo: photos.filename,
      focus: focusColumns,
    })
    .from(plants)
    .leftJoin(species, eq(plants.speciesId, species.id))
    .leftJoin(photos, livePhotoJoin)
    .where(and(isNull(plants.deletedAt), isNull(plants.archivedAt)))
    .all()
    .map(({ plant, species, displayName, photo, focus }) => {
      const schedule = effectiveSchedule(plant, species);
      const anchor = localDay(new Date(plant.createdAt));
      const dueDays = {} as Record<CareType, DueBySeason>;
      const checked = lastDone.get(`${plant.id}/soilCheck`);
      for (const type of CARE_TYPES) {
        const last = lastDone.get(`${plant.id}/${type}`) ?? anchor;
        dueDays[type] = dueBySeason(type, schedule, last, type === 'water' ? checked : undefined);
      }
      return {
        plant: {
          id: plant.id,
          displayName,
          scientificName: species?.scientificName ?? null,
          toxicToPets: species?.toxicToPets ?? null,
          photo,
          focus: toFocus(focus),
        },
        dueDays,
        restsInSummer: species?.restsInSummer ?? false,
      };
    })
    .sort((first, second) => first.plant.displayName.localeCompare(second.plant.displayName));

  return (day) => {
    if (!isCalendarDay(day)) throw new Error(`Not a calendar day: ${day}`);
    const season = seasonOn(day, settings, false);
    const summerRest = seasonOn(day, settings, true);
    return inCare
      .map(({ plant, dueDays, restsInSummer }) => {
        const care = {} as Record<CareType, CareStatus>;
        for (const type of CARE_TYPES) {
          care[type] = statusOn(dueDays[type], day, restsInSummer ? summerRest : season);
        }
        const evaluated: PlantCare = { ...plant, care };
        return { evaluated, worst: worstOverdue(evaluated) };
      })
      .sort((first, second) => second.worst - first.worst)
      .map(({ evaluated }) => evaluated);
  };
}

export function listNeedsAttention(db: Db, today: string = localDay(new Date())): PlantCare[] {
  return evaluateCare(db, today).filter(needsAttention);
}

export type DueCare = { type: CareType; dueOn: string; daysOverdue: number };

export function dueCare(plant: PlantCare): DueCare[] {
  return CARE_TYPES.flatMap((type) => {
    const status = plant.care[type];
    return status.state === 'due'
      ? [{ type, dueOn: status.dueOn, daysOverdue: status.daysOverdue }]
      : [];
  });
}

export type NextCare = { type: CareType; days: number; paused: boolean };

export function nextCare(plant: PlantCare, today: string): NextCare | null {
  const coming = CARE_TYPES.flatMap((type) => {
    const status = plant.care[type];
    switch (status.state) {
      case 'unscheduled':
        return [];
      case 'paused':
        return [{ type, on: status.until, paused: true }];
      default:
        return [{ type, on: status.dueOn, paused: false }];
    }
  }).sort((first, second) => first.on.localeCompare(second.on));
  if (coming.length === 0) return null;
  const [{ type, on, paused }] = coming;
  return { type, days: daysBetween(today, on), paused };
}

export function needsAttention(plant: PlantCare): boolean {
  return dueCare(plant).length > 0;
}

function worstOverdue(plant: PlantCare): number {
  return Math.max(-1, ...dueCare(plant).map((due) => due.daysOverdue));
}

export function effectiveSchedule(plant: CareSchedule, species: CareSchedule | null): CareSchedule {
  const fallback = species ?? NO_SCHEDULE;
  const source = (type: CareType) => (hasOverride(plant, type) ? plant : fallback);
  const water = source('water');
  const fertilize = source('fertilize');
  return {
    wateringGrowingDays: water.wateringGrowingDays,
    wateringDormantDays: water.wateringDormantDays,
    fertilizingGrowingDays: fertilize.fertilizingGrowingDays,
    fertilizingDormantDays: fertilize.fertilizingDormantDays,
    repottingMonths: source('repot').repottingMonths,
  };
}

type DueBySeason =
  | { seasonal: false; on: string }
  | { seasonal: true; growing: string; dormant: string | null }
  | null;

function dueBySeason(
  type: CareType,
  schedule: CareSchedule,
  lastDone: string,
  checked: string | undefined,
): DueBySeason {
  if (type === 'repot') {
    const months = schedule.repottingMonths;
    return months === null ? null : { seasonal: false, on: shiftMonths(lastDone, months) };
  }
  const { growing, dormant } = SEASONAL[type];
  const growingDays = schedule[growing];
  const dormantDays = schedule[dormant];
  if (growingDays === null) return null;
  const after = (days: number) => {
    const due = shiftDays(lastDone, days);
    const again = checked === undefined ? due : shiftDays(checked, checkedFor(days));
    return again > due ? again : due;
  };
  return {
    seasonal: true,
    growing: after(growingDays),
    dormant: dormantDays === null ? null : after(dormantDays),
  };
}

// ponytail: a quarter is a guess made without data; tune it after real use.
const checkedFor = (days: number) => Math.ceil(days / 4);

function statusOn(due: DueBySeason, today: string, season: SeasonOn): CareStatus {
  if (due === null) return { state: 'unscheduled' };
  let dueOn: string;
  if (!due.seasonal) {
    dueOn = due.on;
  } else {
    if (season.season === 'dormant') {
      if (due.dormant === null) return { state: 'paused', until: season.resumesOn };
      dueOn = due.dormant;
    } else {
      dueOn = due.growing;
    }
    if (season.startsOn !== null && dueOn < season.startsOn) dueOn = season.startsOn;
  }
  if (today < dueOn) return { state: 'upcoming', dueOn };
  return { state: 'due', dueOn, daysOverdue: daysBetween(dueOn, today) };
}

export function plantSeasonOn(db: Db, speciesId: string | null, day: string): SeasonOn {
  const restsInSummer = speciesId ? (getSpecies(db, speciesId)?.restsInSummer ?? false) : false;
  return seasonOn(day, getSettings(db), restsInSummer);
}

export function seasonOn(day: string, garden: SeasonMonths, restsInSummer: boolean): SeasonOn {
  const allYear = isGrowingMonth(monthAfter(garden.growingEndMonth), garden);
  const months =
    restsInSummer && !allYear
      ? {
          growingStartMonth: monthAfter(garden.growingEndMonth),
          growingEndMonth: monthBefore(garden.growingStartMonth),
        }
      : garden;
  const { growingStartMonth: start, growingEndMonth: end } = months;
  const [year, month] = day.split('-').map(Number);
  const dormantStart = monthAfter(end);
  if (isGrowingMonth(dormantStart, months)) return { season: 'growing', startsOn: null };
  if (isGrowingMonth(month, months)) {
    return { season: 'growing', startsOn: firstOf(month >= start ? year : year - 1, start) };
  }
  return {
    season: 'dormant',
    startsOn: firstOf(month >= dormantStart ? year : year - 1, dormantStart),
    resumesOn: firstOf(month < start ? year : year + 1, start),
  };
}

function isGrowingMonth(
  month: number,
  { growingStartMonth: start, growingEndMonth: end }: SeasonMonths,
) {
  if (start === end) return true;
  return start < end ? month >= start && month <= end : month >= start || month <= end;
}

const monthAfter = (month: number) => (month % 12) + 1;
const monthBefore = (month: number) => ((month + 10) % 12) + 1;

function firstOf(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}-01`;
}
