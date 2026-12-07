import { createContext } from 'metro-symbolicate/private/Symbolication';
import sourceMap from 'source-map';

import { ENVELOPE_FIELDS, EVENT_FIELDS } from '../../../../src/core/allowlist.ts';

export type Database = {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
};

export type DataPoint = Record<string, string | number>;

export type Cloudflare = {
  sql(query: string): Promise<DataPoint[]>;
  sourceMap(build: string): Promise<string | null>;
};

const DATASET = 'green_friends_events';
const PAGE_ROWS = 1000;
// A data point shows in the SQL API about a minute after it's written, stamped with the write time.
const OVERLAP_MS = 60 * 60 * 1000;
const LIST_FIELDS = new Set(['frames', 'views', 'lastEventNames']);

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS events (
  batch_id uuid NOT NULL,
  place integer NOT NULL,
  received timestamptz NOT NULL,
  day date NOT NULL,
  name text NOT NULL,
  schema_version integer NOT NULL,
  consent_version integer NOT NULL,
  app_version text NOT NULL,
  build text NOT NULL,
  channel text NOT NULL,
  ios_major integer NOT NULL,
  language text NOT NULL,
  region text NOT NULL,
  fields jsonb NOT NULL,
  weight integer NOT NULL,
  symbolicated text[],
  PRIMARY KEY (batch_id, place)
)`,
  'CREATE INDEX IF NOT EXISTS events_received ON events (received)',
  `CREATE TABLE IF NOT EXISTS daily_counts (
  day date NOT NULL,
  name text NOT NULL,
  app_version text NOT NULL,
  build text NOT NULL,
  channel text NOT NULL,
  ios_major integer NOT NULL,
  language text NOT NULL,
  region text NOT NULL,
  fields jsonb NOT NULL,
  count integer NOT NULL,
  PRIMARY KEY (day, name, app_version, build, channel, ios_major, language, region, fields)
)`,
  `CREATE TABLE IF NOT EXISTS apple_rows (
  instance_id text NOT NULL,
  segment integer NOT NULL,
  place integer NOT NULL,
  report text NOT NULL,
  processing_date date NOT NULL,
  day date NOT NULL,
  columns jsonb NOT NULL,
  PRIMARY KEY (instance_id, segment, place)
)`,
  'CREATE INDEX IF NOT EXISTS apple_rows_day ON apple_rows (report, day)',
  `CREATE TABLE IF NOT EXISTS apple_instances (
  id text PRIMARY KEY,
  report text NOT NULL,
  processing_date date NOT NULL
)`,
];

const COUNTED_COLUMNS = 'day, name, app_version, build, channel, ios_major, language, region';
const UNCOUNTED_FIELDS = ['message', 'frames', 'views', 'lastEventNames'];
const UNREAD_FRAMES = "fields ? 'frames' AND channel = 'store' AND symbolicated IS NULL";

const ENVELOPE_KEYS = Object.keys(ENVELOPE_FIELDS);
const BATCH_ID_BLOB = `blob${ENVELOPE_KEYS.indexOf('batchId') + 1}`;
const DAY_BLOB_NUMBER = ENVELOPE_KEYS.length + 1;

export async function archive({
  database,
  cloudflare,
  now,
}: {
  database: Database;
  cloudflare: Cloudflare;
  now: Date;
}): Promise<void> {
  for (const statement of SCHEMA) await database.query(statement);
  await keepDailyCountsOnly(database, now);
  await pull(database, cloudflare);
  await symbolicate(database, cloudflare);
}

async function keepDailyCountsOnly(database: Database, now: Date): Promise<void> {
  await database.query(
    `WITH gone AS (
       DELETE FROM events WHERE received < $1::timestamptz - interval '25 months' RETURNING *
     )
     INSERT INTO daily_counts
     SELECT ${COUNTED_COLUMNS}, fields - $2::text[], sum(weight) FROM gone
     GROUP BY ${COUNTED_COLUMNS}, fields - $2::text[]
     ON CONFLICT (${COUNTED_COLUMNS}, fields) DO UPDATE SET count = daily_counts.count + excluded.count`,
    [now.toISOString(), UNCOUNTED_FIELDS],
  );
}

async function pull(database: Database, cloudflare: Cloudflare): Promise<void> {
  const { rows } = await database.query('SELECT max(received) AS newest FROM events');
  const newestReceived = rows[0].newest as Date | null;
  const since = new Date(newestReceived === null ? 0 : newestReceived.getTime() - OVERLAP_MS);
  for (let offset = 0; ; offset += PAGE_ROWS) {
    const dataPoints = await cloudflare.sql(
      `SELECT * FROM ${DATASET} WHERE timestamp >= toDateTime('${sqlTime(since)}') ` +
        `ORDER BY timestamp, ${BATCH_ID_BLOB}, double1 LIMIT ${PAGE_ROWS} OFFSET ${offset} FORMAT JSON`,
    );
    if (dataPoints.length > 0) {
      await database.query(
        `INSERT INTO events SELECT * FROM jsonb_populate_recordset(null::events, $1) ON CONFLICT DO NOTHING`,
        [JSON.stringify(dataPoints.map(eventRow))],
      );
    }
    if (dataPoints.length < PAGE_ROWS) return;
  }
}

// An owner build shares the store build's number but not its bundle, so no map fits it.
async function symbolicate(database: Database, cloudflare: Cloudflare): Promise<void> {
  const { rows: builds } = await database.query(
    `SELECT DISTINCT build FROM events WHERE ${UNREAD_FRAMES}`,
  );
  for (const { build } of builds) {
    const mapText = await cloudflare.sourceMap(String(build));
    if (mapText === null) continue;
    const context = createContext(sourceMap.SourceMapConsumer, mapText);
    const { rows } = await database.query(
      `SELECT batch_id, place, fields->'frames' AS frames FROM events
       WHERE build = $1 AND ${UNREAD_FRAMES}`,
      [build],
    );
    for (const { batch_id, place, frames } of rows) {
      await database.query(
        'UPDATE events SET symbolicated = $3 WHERE batch_id = $1 AND place = $2',
        [batch_id, place, (frames as string[]).map((frame) => context.symbolicate(frame))],
      );
    }
  }
}

function eventRow(dataPoint: DataPoint): Record<string, unknown> {
  const name = String(dataPoint.index1);
  const fieldChecks = EVENT_FIELDS[name];
  if (fieldChecks === undefined) {
    throw new Error(
      `Unknown event ${name}: redeploy the stack from a commit whose allowlist has it`,
    );
  }
  const record: Record<string, unknown> = {
    place: dataPoint.double1,
    received: `${dataPoint.timestamp}Z`,
    day: dataPoint[`blob${DAY_BLOB_NUMBER}`],
    name,
    fields: Object.fromEntries(
      Object.keys(fieldChecks).map((key, index) => {
        const value = String(dataPoint[`blob${DAY_BLOB_NUMBER + 1 + index}`]);
        return [key, LIST_FIELDS.has(key) ? (value === '' ? [] : value.split('\n')) : value];
      }),
    ),
    weight: dataPoint._sample_interval,
  };
  ENVELOPE_KEYS.forEach((key, index) => (record[columnName(key)] = dataPoint[`blob${index + 1}`]));
  return record;
}

function columnName(key: string): string {
  return key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

function sqlTime(time: Date): string {
  return time.toISOString().slice(0, 19).replace('T', ' ');
}
