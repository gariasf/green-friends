import { effectiveSchedule, forecastCare, seasonOn, type PlantCare } from '../../src/core/care';
import { listCareEvents } from '../../src/core/careLog';
import { shiftDays } from '../../src/core/dates';
import { CARE_TYPES, getPlant, SEASONAL, type CareType } from '../../src/core/plants';
import { getSettings } from '../../src/core/settings';
import { getSpecies } from '../../src/core/species';
import type { Db } from '../../src/db/types';

export type PlanItem = {
  plant: PlantCare;
  type: CareType;
  kind: 'done' | 'due' | 'coming';
  daysOverdue: number;
};

export type PlanDay = { day: string; items: PlanItem[] };

export function planDays(db: Db, today: string, start: string, days: number): PlanDay[] {
  const dates = Array.from({ length: days }, (_, index) => shiftDays(start, index));
  const plan = new Map(dates.map((day) => [day, [] as PlanItem[]]));
  const add = (day: string, item: PlanItem) => plan.get(day)?.push(item);
  const end = dates[dates.length - 1];
  const settings = getSettings(db);
  const forecast = forecastCare(db);
  const ahead = dates
    .filter((day) => day > today)
    .map((day) => ({ day, care: new Map(forecast(day).map((plant) => [plant.id, plant.care])) }));

  for (const plant of forecast(today)) {
    for (const event of listCareEvents(db, plant.id)) {
      if (event.type === 'note' || event.type === 'soilCheck') continue;
      if (event.occurredOn >= start && event.occurredOn < today) {
        add(event.occurredOn, { plant, type: event.type, kind: 'done', daysOverdue: 0 });
      }
    }
    const row = getPlant(db, plant.id);
    const species = row.speciesId ? getSpecies(db, row.speciesId) : null;
    const schedule = effectiveSchedule(row, species);
    const restsInSummer = species?.restsInSummer ?? false;

    for (const type of CARE_TYPES) {
      const status = plant.care[type];
      let done: string | undefined;
      if (status.state === 'due') {
        add(today, { plant, type, kind: 'due', daysOverdue: status.daysOverdue });
        done = today;
      } else {
        done = ahead.find(({ care }) => care.get(plant.id)?.[type].state === 'due')?.day;
        if (done) add(done, { plant, type, kind: 'coming', daysOverdue: 0 });
      }
      // Holds while a plan is shorter than any repotting interval.
      if (type === 'repot') continue;
      const { growing, dormant } = SEASONAL[type];
      // As the care engine's Due: the day's Season's interval, never before that Season's first day.
      while (done) {
        const last: string = done;
        done = undefined;
        for (let day = shiftDays(last, 1); day <= end; day = shiftDays(day, 1)) {
          const season = seasonOn(day, settings, restsInSummer);
          const every = schedule[season.season === 'dormant' ? dormant : growing];
          if (every === null) continue;
          const dueOn = shiftDays(last, every);
          if (day >= dueOn && (season.startsOn === null || day >= season.startsOn)) {
            done = day;
            add(day, { plant, type, kind: 'coming', daysOverdue: 0 });
            break;
          }
        }
      }
    }
  }
  return dates.map((day) => ({ day, items: plan.get(day)! }));
}
