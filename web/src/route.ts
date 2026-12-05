import type { PlantView } from './guide';

export type Route =
  { tab: 'today' } | { tab: 'garden' } | { tab: 'plant'; id: string; view: PlantView };

export function route(fragment: string): Route {
  const plant = /^#\/plant\/([\w-]+)(?:\/(guide|symptoms)|\/symptom\/([\w-]+))?$/.exec(fragment);
  if (plant) {
    const [, id, page, symptomId] = plant;
    const view: PlantView = symptomId
      ? { page: 'symptom', symptomId }
      : { page: (page as 'guide' | 'symptoms' | undefined) ?? 'plant' };
    return { tab: 'plant', id, view };
  }
  return fragment === '#/garden' ? { tab: 'garden' } : { tab: 'today' };
}

const scrollTops = new Map<string, number>();

export function historyEntry(): string {
  const kept: unknown = history.state?.entry;
  if (typeof kept === 'string') return kept;
  const entry = crypto.randomUUID();
  history.replaceState({ entry }, '');
  return entry;
}

export const keepScroll = (entry: string) => void scrollTops.set(entry, scrollY);

export const keptScroll = (entry: string) => scrollTops.get(entry);
