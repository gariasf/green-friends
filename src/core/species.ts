import { eq, sql } from 'drizzle-orm';

import { species, speciesDataset } from '../db/schema';
import type { Db } from '../db/types';

export type Species = typeof species.$inferSelect;

export type SpeciesDataset = { version: number; species: Species[] };

const SEEDED_ROW_ID = 1;

export function listSpecies(db: Db): Species[] {
  return db
    .select()
    .from(species)
    .orderBy(sql`${species.colloquialName} COLLATE NOCASE`)
    .all();
}

export type OtherNames = Map<string, string[]>;

export function otherNames(names: Record<string, string>): OtherNames {
  const bySpecies: OtherNames = new Map();
  for (const [name, id] of Object.entries(names)) {
    const known = bySpecies.get(id);
    if (known) known.push(fold(name));
    else bySpecies.set(id, [fold(name)]);
  }
  return bySpecies;
}

export function searchSpecies(db: Db, query: string, others?: OtherNames): Species[] {
  const needle = fold(query);
  if (!needle) return [];
  const catalog = listSpecies(db);
  const found = ranked(catalog, (entry) => {
    const colloquial = fold(entry.colloquialName);
    const scientific = fold(entry.scientificName);
    if (colloquial.startsWith(needle)) return 0;
    if (colloquial.includes(` ${needle}`)) return 1;
    if (` ${scientific}`.includes(` ${needle}`)) return 2;
    if (colloquial.includes(needle) || scientific.includes(needle)) return 3;
    return null;
  });
  if (found.length > 0 || !others) return found;
  return ranked(catalog, (entry) => {
    const hits = (others.get(entry.id) ?? []).filter((name) => ` ${name}`.includes(` ${needle}`));
    return hits.length > 0 ? -hits.length : null;
  });
}

function ranked(catalog: Species[], rank: (entry: Species) => number | null): Species[] {
  return catalog
    .map((entry) => ({ entry, rank: rank(entry) }))
    .filter((match): match is { entry: Species; rank: number } => match.rank !== null)
    .sort(
      (first, second) =>
        first.rank - second.rank ||
        first.entry.colloquialName.length - second.entry.colloquialName.length,
    )
    .map(({ entry }) => entry);
}

function fold(name: string): string {
  return name
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[\s×-]+/g, ' ')
    .trim();
}

export function getSpecies(db: Db, id: string): Species | null {
  return db.select().from(species).where(eq(species.id, id)).get() ?? null;
}

export function getSpeciesDatasetVersion(db: Db): number {
  const row = db
    .select({ version: speciesDataset.version })
    .from(speciesDataset)
    .where(eq(speciesDataset.id, SEEDED_ROW_ID))
    .get();
  return row?.version ?? 0;
}

export function seedSpecies(db: Db, dataset: SpeciesDataset): boolean {
  if (dataset.version <= getSpeciesDatasetVersion(db)) return false;
  db.transaction((transaction) => {
    transaction.delete(species).run();
    // ponytail: one INSERT; SQLite takes 32766 bound values (~3600 species), chunk past that.
    transaction.insert(species).values(dataset.species).run();
    transaction
      .insert(speciesDataset)
      .values({ id: SEEDED_ROW_ID, version: dataset.version })
      .onConflictDoUpdate({ target: speciesDataset.id, set: { version: dataset.version } })
      .run();
  });
  return true;
}
