import { drizzle } from 'drizzle-orm/expo-sqlite';
import { openDatabaseSync } from 'expo-sqlite';

import * as schema from './schema';
import type { Db } from './types';

// enableChangeListener feeds useAfterWrites. Only src/core mutations may write to this database.
const expo = openDatabaseSync('green-friends.db', { enableChangeListener: true });
export const db: Db = drizzle(expo, { schema });

export function withScratchDb<T>(run: (scratch: Db) => T): T {
  const memory = openDatabaseSync(':memory:');
  try {
    return run(drizzle(memory, { schema }));
  } finally {
    memory.closeSync();
  }
}
