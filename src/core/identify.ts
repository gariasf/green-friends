export type IdentifyCandidate = {
  name: string;
  genus: string;
  gbif: number | null;
  score: number;
};

export type IdentifyRelay = {
  identify(jpeg: Uint8Array): Promise<IdentifyCandidate[]>;
};

export type SpeciesIndex = { names: Record<string, string>; gbif: Record<string, string> };

export type Confidence = 'likely' | 'maybe';

export type Suggestion = { speciesId: string; confidence: Confidence };

// ponytail: thresholds from 131 test photos (ADR-0007); tune them after real use.
export const MAYBE_SCORE = 0.05;
export const LIKELY_SCORE = 0.3;
export const MAX_SUGGESTIONS = 3;

export function suggestSpecies(candidates: IdentifyCandidate[], index: SpeciesIndex): Suggestion[] {
  const suggestions = new Map<string, Suggestion & { score: number }>();
  for (const candidate of candidates) {
    if (candidate.score < MAYBE_SCORE) continue;
    const speciesId =
      (candidate.gbif !== null ? index.gbif[String(candidate.gbif)] : undefined) ??
      index.names[foldName(candidate.name)] ??
      index.names[foldName(candidate.genus)];
    const known = speciesId ? suggestions.get(speciesId) : undefined;
    if (!speciesId || (known && known.score >= candidate.score)) continue;
    suggestions.set(speciesId, {
      speciesId,
      confidence: candidate.score >= LIKELY_SCORE ? 'likely' : 'maybe',
      score: candidate.score,
    });
  }
  return [...suggestions.values()]
    .sort((first, second) => second.score - first.score)
    .slice(0, MAX_SUGGESTIONS)
    .map(({ speciesId, confidence }) => ({ speciesId, confidence }));
}

// Keep in step with `foldName` in scripts/species/build.ts.
function foldName(name: string): string {
  return name.toLowerCase().replace(/×/g, ' ').replace(/\s+/g, ' ').trim();
}
