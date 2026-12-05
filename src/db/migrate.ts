import { sql } from 'drizzle-orm';

import migrationBundle from '../../drizzle/migrations';
import type { Db } from './types';

const migrations: Record<string, string> = migrationBundle.migrations;

const steps = migrationBundle.journal.entries.map((entry) => {
  const step = migrations[`m${String(entry.idx).padStart(4, '0')}`];
  if (!step) throw new Error(`Missing migration ${entry.tag}: run npm run db:generate`);
  return step;
});

export function migrate(db: Db, to: number = steps.length): void {
  for (let version = getSchemaVersion(db); version < to; version++) {
    db.transaction((transaction) => {
      for (const statement of steps[version].split('--> statement-breakpoint')) {
        transaction.run(sql.raw(statement));
      }
      transaction.run(sql.raw(`PRAGMA user_version = ${version + 1}`));
    });
  }
}

export function getSchemaVersion(db: Db): number {
  return db.get<{ user_version: number }>(sql`PRAGMA user_version`).user_version;
}
