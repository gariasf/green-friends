import {
  CARE_TYPES,
  hasOverride,
  SEASONAL,
  type CareSchedule,
  type CareType,
} from '@/src/core/plants';
import { CARE_WORDS } from '@/src/ui/words';

export function optionalNumber(input: string): number | null {
  const trimmed = input.trim();
  return trimmed === '' ? null : Number(trimmed.replace(',', '.'));
}

export function wholeNumber(input: string): boolean {
  return /^\d+$/.test(input.trim()) && Number(input) >= 1;
}

export function potSizeProblem(input: string): string | null {
  const size = optionalNumber(input);
  return size === null || (Number.isFinite(size) && size > 0)
    ? null
    : 'Pot size: enter a number of cm, like 14.';
}

export type CareTypeForm = { own: boolean; growing: string; dormant: string };

export type ScheduleForm = Record<CareType, CareTypeForm>;

export function scheduleProblem(form: ScheduleForm, orPick: string): string | null {
  for (const type of CARE_TYPES) {
    const { own, growing, dormant } = form[type];
    if (!own) continue;
    const { label } = CARE_WORDS[type];
    // A blank Growing interval would clear the Override (ADR-0003).
    if (!growing.trim()) return `${label}: enter how often, or pick ${orPick}.`;
    if (!wholeNumber(growing)) {
      return `${label}: enter whole ${type === 'repot' ? 'months' : 'days'}, 1 or more.`;
    }
    if (dormant.trim() && !wholeNumber(dormant)) {
      return `${label}: enter whole days for the Dormant season, or leave it blank.`;
    }
  }
  return null;
}

export function startingSchedule(plant: CareSchedule): ScheduleForm {
  const start = (type: CareType): CareTypeForm => {
    const own = hasOverride(plant, type);
    return { own, ...intervals(type, own ? plant : null) };
  };
  return { water: start('water'), fertilize: start('fertilize'), repot: start('repot') };
}

export function intervals(type: CareType, source: CareSchedule | null) {
  const asText = (value: number | null | undefined) => value?.toString() ?? '';
  if (type === 'repot') return { growing: asText(source?.repottingMonths), dormant: '' };
  const { growing, dormant } = SEASONAL[type];
  return { growing: asText(source?.[growing]), dormant: asText(source?.[dormant]) };
}
