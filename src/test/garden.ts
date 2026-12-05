import { seedSpecies, type Species } from '../core/species';
import type { Db } from '../db/types';
import { openTestDb } from './db';

export const catalog = {
  monstera: {
    id: 'Q161077',
    scientificName: 'Monstera deliciosa',
    colloquialName: 'Monstera',
    wateringGrowingDays: 7,
    wateringDormantDays: 14,
    fertilizingGrowingDays: 30,
    fertilizingDormantDays: null,
    repottingMonths: 24,
    toxicToPets: true,
    restsInSummer: false,
  },
  pothos: {
    id: 'Q161809',
    scientificName: 'Epipremnum aureum',
    colloquialName: 'Pothos',
    wateringGrowingDays: 7,
    wateringDormantDays: 14,
    fertilizingGrowingDays: 30,
    fertilizingDormantDays: null,
    repottingMonths: 24,
    toxicToPets: true,
    restsInSummer: false,
  },
} satisfies Record<string, Species>;

export const MONSTERA = catalog.monstera.id;
export const POTHOS = catalog.pothos.id;

export const noon = (year: number, month: number, day: number) =>
  new Date(year, month - 1, day, 12);
export const NOON_SEP_22 = noon(2026, 9, 22);

export function gardenDb(): Db {
  const db = openTestDb();
  seedSpecies(db, { version: 1, species: Object.values(catalog) });
  return db;
}
