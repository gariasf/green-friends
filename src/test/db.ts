import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';

import { migrate } from '../db/migrate';
import * as schema from '../db/schema';
import type { Db } from '../db/types';

export function openTestDb(): Db {
  const db = emptyDb();
  migrate(db);
  return db;
}

export function emptyDb(): Db {
  return drizzle(new Database(':memory:'), { schema });
}
