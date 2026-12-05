// No React Native and no `@/` imports: the Web view's build reads this file too.
import type { CareStatus, DueCare, NextCare, SeasonOn } from '../core/care';
import type { CareProfile, CauseFact, SeasonalSchedule, Symptom } from '../core/careGuide';
import type { CareEventType } from '../core/careLog';
import { daysBetween, localNoon } from '../core/dates';
import {
  CARE_TYPES,
  hasOverride,
  SEASONAL,
  type CareSchedule,
  type CareType,
  type Plant,
} from '../core/plants';

export const CARE_WORDS: Record<CareEventType, { label: string; done: string }> = {
  water: { label: 'Water', done: 'Watered' },
  fertilize: { label: 'Fertilize', done: 'Fertilized' },
  repot: { label: 'Repot', done: 'Repotted' },
  note: { label: 'Note', done: 'Note' },
  soilCheck: { label: 'Not dry yet', done: 'Not dry yet' },
};

export function notDryYetLine(name: string, water: CareStatus | undefined, today: string): string {
  const { label } = CARE_WORDS.soilCheck;
  if (water?.state !== 'upcoming') return `${label}: ${name}`;
  const when = nextCareWhen({
    type: 'water',
    days: daysBetween(today, water.dueOn),
    paused: false,
  });
  return `${label}: water ${name} ${when}`;
}

export function scientificBeneath(name: string, scientificName: string | null): string | null {
  return scientificName === name ? null : scientificName;
}

export function plantsNeedYou(count: number): string {
  return count === 1 ? '1 plant needs you' : `${count} plants need you`;
}

export function plantsInCare(count: number): string {
  return `${plural(count, 'plant')} in care`;
}

export const NEEDS_YOU = 'Needs you';
export const SEARCH_PLANTS = 'Search plants';

export function noPlantCalled(query: string): string {
  return `No plant called “${query.trim()}”`;
}

export function plural(count: number, unit: string): string {
  return `${count}\u00a0${unit}${count === 1 ? '' : 's'}`;
}

export function daysOrMonths(days: number): [count: number, unit: 'day' | 'month'] {
  return days < 60 ? [days, 'day'] : [Math.round(days / 30.4), 'month'];
}

export function nextCareLine(next: NextCare | null): string {
  if (next === null) return 'No schedule';
  if (next.paused && next.type === 'water') return 'Resting';
  return `${CARE_WORDS[next.type].label} ${nextCareWhen(next)}`;
}

export function nextCareWhen(next: NextCare): string {
  if (next.days === 1) return 'tomorrow';
  const [count, unit] = daysOrMonths(next.days);
  return `in ${plural(count, unit)}`;
}

export function dueLine(due: DueCare[]): string {
  const labels = (overdue: boolean) =>
    due
      .filter((care) => care.daysOverdue > 0 === overdue)
      .map((care) => CARE_WORDS[care.type].label);
  const overdue = labels(true);
  const today = labels(false);
  return [
    overdue.length > 0 && `${overdue.join(', ')} overdue`,
    today.length > 0 && `${today.join(', ')} due today`,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function dayLabel(day: string, today: string): string {
  const ago = daysBetween(day, today);
  if (ago === 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  return dateLabel(day, today, 'short');
}

export function dateLabel(day: string, today: string, weekday?: 'short'): string {
  return localNoon(day).toLocaleDateString(undefined, {
    weekday,
    day: 'numeric',
    month: 'short',
    year: day.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
  });
}

export function tileValue(
  status: CareStatus,
  today: string,
): [short: { before?: string; value: string; after?: string }, spoken: string] {
  switch (status.state) {
    case 'unscheduled':
      return [{ value: '—' }, 'no schedule'];
    case 'paused':
      return [{ value: 'Paused' }, 'paused for the Dormant season'];
    case 'due':
      return status.daysOverdue === 0
        ? [{ value: 'Today' }, 'due today']
        : [
            { value: String(status.daysOverdue), after: 'd overdue' },
            `${plural(status.daysOverdue, 'day')} overdue`,
          ];
    case 'upcoming': {
      const [count, unit] = daysOrMonths(daysBetween(today, status.dueOn));
      return [
        { before: 'in', value: String(count), after: unit === 'day' ? 'd' : 'mo' },
        `due in ${plural(count, unit)}`,
      ];
    }
  }
}

export function tileLine(status: CareStatus, lastDone: string | undefined, today: string): string {
  if (status.state !== 'upcoming') return lastLine(lastDone, today);
  const thisYear = status.dueOn.slice(0, 4) === today.slice(0, 4);
  return dateLabel(status.dueOn, today, thisYear ? 'short' : undefined);
}

export function lastLine(day: string | undefined, today: string): string {
  if (!day) return 'Never logged';
  const ago = daysBetween(day, today);
  if (ago === 0) return 'Done today';
  if (ago === 1) return 'Done yesterday';
  return `Last ${dateLabel(day, today)}`;
}

export function whoseSchedule(plant: Plant): string {
  const own = CARE_TYPES.filter((type) => hasOverride(plant, type));
  if (own.length === 0) return 'Species schedule';
  if (plant.speciesId === null || own.length === CARE_TYPES.length) return 'Own schedule';
  return `Own schedule for ${own.map((type) => CARE_WORDS[type].label).join(' and ')}`;
}

export function scheduleLine({ growing, dormant }: SeasonalSchedule, allYear = false): string {
  if (growing === null) return 'no schedule';
  if (allYear) return `every ${plural(growing, 'day')}`;
  const inDormant =
    dormant === null
      ? 'paused in the Dormant season'
      : `every ${plural(dormant, 'day')} in the Dormant season`;
  return `every ${plural(growing, 'day')}, ${inDormant}`;
}

export function seasonLine(season: SeasonOn, today: string): string {
  if (season.season === 'dormant')
    return `Dormant season, until ${dateLabel(season.resumesOn, today)}`;
  return isAllYear(season) ? `Growing ${ALL_YEAR}` : 'Growing season';
}

export function isAllYear(season: SeasonOn): boolean {
  return season.season === 'growing' && season.startsOn === null;
}

const FACT_DONE = {
  watering: 'Last watered',
  fertilizing: 'Last fertilized',
  repotting: 'Last repotted',
};

export function causeFactLine(fact: CauseFact, today: string): string {
  if (fact.kind === 'season') return seasonLine(fact.season, today);
  const done = FACT_DONE[fact.kind];
  const when =
    fact.lastOn === null ? `${done}: never logged` : `${done} ${agoLine(fact.lastOn, today)}`;
  if (fact.kind === 'repotting') {
    return fact.potSizeCm === null ? when : `${when}, in a ${fact.potSizeCm} cm pot`;
  }
  const schedule = scheduleLine(fact.schedule, isAllYear(fact.season));
  return `${when}. ${fact.schedule.growing === null ? 'No schedule' : `Schedule: ${schedule}`}`;
}

export function agoLine(day: string, today: string): string {
  const ago = daysBetween(day, today);
  if (ago === 0) return 'today';
  if (ago === 1) return 'yesterday';
  const [count, unit] = daysOrMonths(ago);
  return `${plural(count, unit)} ago`;
}

export function syncedAgo(at: Date | string, now: Date): string {
  const minutes = Math.floor((now.getTime() - new Date(at).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return `${plural(Math.floor(minutes / (24 * 60)), 'day')} ago`;
}

export function sentence(words: string): string {
  return words[0].toUpperCase() + words.slice(1);
}

const LIGHT_LEVEL = {
  low: 'Low light',
  medium: 'Medium light',
  'bright-indirect': 'Bright indirect light',
  direct: 'Direct sun',
} as const;

const DIRECT_SUN = {
  none: 'No direct sun',
  morning: 'Morning sun',
  some: 'A few hours of sun',
  'all-day': 'Sun all day',
} as const;

const IN_SUN = {
  some: ['Part sun', '3 to 6 hours a day'],
  'all-day': ['Full sun', '6 hours or more a day'],
} as const;

export function lightWords({
  level,
  directSun,
}: Pick<CareProfile['light'], 'level' | 'directSun'>): readonly [string, string] {
  if (level === 'direct' && (directSun === 'some' || directSun === 'all-day')) {
    return IN_SUN[directSun];
  }
  return [LIGHT_LEVEL[level], DIRECT_SUN[directSun]];
}

export function lightLabel(light: Pick<CareProfile['light'], 'level' | 'directSun'>) {
  return `Light: ${lightWords(light)
    .map((word) => word.toLowerCase())
    .join(', ')}`;
}

export function npkNote(type: string): string | null {
  return type.includes('N-P-K')
    ? 'N-P-K: the three numbers on the label, for nitrogen, phosphorus and potassium.'
    : null;
}

export const SYMPTOM_GROUPS: { kind: Symptom['kind']; title: string }[] = [
  { kind: 'plant', title: 'Leaves and stems' },
  { kind: 'pest', title: 'Pests' },
];

export const SOMETHING_WRONG = 'Brown tips, yellow leaves, pests';

export const PET_WARNING = 'This treatment can harm pets: keep them away until the leaves are dry.';

export const NO_CARE_GUIDE = {
  title: 'No Care Guide yet',
  line: 'Set a Species to see how to water, feed and place it.',
};

export const SYMPTOMS_TITLE = 'What do you see?';

export function feedLine(profile: CareProfile, season: SeasonOn['season']): string {
  if (season === 'dormant') return profile.fertilizer.dormant;
  return profile.fertilizer.type.replace(/ \(N-P-K [^)]*\)/, '');
}

export function yourSchedule(schedule: SeasonalSchedule, allYear = false): string {
  return `Your schedule: ${scheduleLine(schedule, allYear)}`;
}

export function symptomNote(symptom: Symptom, causeName: string): string {
  return `${symptom.name}: maybe ${causeName.toLowerCase()}.`;
}

export function causesIntro(profile: CareProfile | null): string {
  return profile
    ? `The causes most likely for a ${profile.name.toLowerCase()} come first.`
    : 'The most common causes come first.';
}

export function everyLine(count: number, unit: 'day' | 'month'): string {
  return `Every ${plural(count, unit)}`;
}

export const PAUSED = 'Paused';
export const NO_SCHEDULE_LINE = 'No schedule';

export function defaultScheduleLine(
  type: CareType,
  defaults: CareSchedule | null,
  allYear: boolean,
): string {
  if (type === 'repot') {
    const months = defaults?.repottingMonths ?? null;
    return `${months === null ? NO_SCHEDULE_LINE : everyLine(months, 'month')}.`;
  }
  const growing = defaults?.[SEASONAL[type].growing] ?? null;
  if (growing === null) return `${NO_SCHEDULE_LINE}.`;
  const line = scheduleLine(
    { growing, dormant: defaults?.[SEASONAL[type].dormant] ?? null },
    allYear,
  );
  return `${line[0].toUpperCase()}${line.slice(1)}.`;
}

export function namesLine(names: string[]): string {
  const last = names.length - 1;
  return last <= 0 ? (names[0] ?? '') : `${names.slice(0, last).join(', ')} and ${names[last]}`;
}

export const ALL_YEAR = 'all year';

export const HOW_TO_WATER = 'How to water';

export const CAUSE_COLUMNS = ['Cause', 'How to tell', 'What to do'] as const;

export function entries(count: number): string {
  return `${count}\u00a0${count === 1 ? 'entry' : 'entries'}`;
}

export const COMING_UP = 'Coming up';

export const CALENDAR_LEGEND = {
  done: 'done',
  coming: 'from each Care Schedule, as if each care is done on its day',
};

export function calendarItemWords(
  kind: 'done' | 'due' | 'coming',
  type: CareType,
  name: string,
  daysOverdue: number,
): string {
  if (kind === 'done') return `${CARE_WORDS[type].done}: ${name}`;
  const what = `${CARE_WORDS[type].label} ${name}`;
  if (kind === 'coming') return what;
  return daysOverdue > 0 ? `${what}, ${plural(daysOverdue, 'day')} overdue` : `${what}, due today`;
}
