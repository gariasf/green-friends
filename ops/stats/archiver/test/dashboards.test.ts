import { readdirSync, readFileSync } from 'node:fs';

import { PGlite } from '@electric-sql/pglite';
import { beforeAll, expect, test, vi } from 'vitest';

import { CARE_TIMINGS, SEARCH_RESULTS, SESSION_DURATIONS } from '../../../../src/core/allowlist.ts';
import { pullAppleReports } from '../src/apple.ts';
import { archive } from '../src/archive.ts';
import { fakeAppStore, KEY } from './app-store-fixture.ts';

const DASHBOARDS_DIRECTORY = new URL('../../grafana/dashboards/', import.meta.url);

type Panel = { title: string; targets?: { refId: string; rawSql: string }[] };
type Dashboard = { title: string; panels: Panel[] };

const dashboards: Dashboard[] = readdirSync(DASHBOARDS_DIRECTORY)
  .filter((file) => file.endsWith('.json'))
  .map((file) => JSON.parse(readFileSync(new URL(file, DASHBOARDS_DIRECTORY), 'utf8')));

const allQueries = dashboards.flatMap((dashboard) =>
  dashboard.panels.flatMap((panel) =>
    (panel.targets ?? []).map((target) => ({
      label: `${dashboard.title} / ${panel.title} / ${target.refId}`,
      sql: target.rawSql,
    })),
  ),
);

const readsApple = (sql: string) => /\bapple_/.test(sql);
const queries = allQueries.filter(({ sql }) => !readsApple(sql));
const appleQueries = allQueries.filter(({ sql }) => readsApple(sql));

const ENVELOPE = {
  schema_version: 1,
  consent_version: 1,
  app_version: '1.1.0',
  build: '4',
  channel: 'owner',
  ios_major: 27,
  language: 'en',
  region: 'ES',
  weight: 1,
};

const THROWN = {
  name: 'TypeError',
  message: 'undefined is not a function',
  frames: ['render@1:2345'],
  screen: '/plant/[id]',
};

const OWNER_EVENTS: [string, Record<string, unknown>][] = [
  ['install', {}],
  [
    'active_day',
    {
      daysSinceInstall: '3',
      plants: '4-6',
      digestOn: 'true',
      growingStartMonth: '3',
      growingEndMonth: '10',
    },
  ],
  [
    'active_day',
    {
      daysSinceInstall: '31-60',
      plants: '1',
      digestOn: 'false',
      growingStartMonth: '4',
      growingEndMonth: '9',
    },
  ],
  ['active_week', {}],
  ['active_month', {}],
  ['session', { views: ['/(tabs)=3', '/plant/[id]=2'], duration: '2-10min' }],
  ['plant_added', { species: 'Q159639', photo: 'camera' }],
  ['plant_added', { species: 'none', photo: 'none' }],
  ['plant_changed', { change: 'archive' }],
  ['care_logged', { type: 'water', timing: 'overdue-1', backdated: 'false', from: 'today' }],
  ['care_changed', { type: 'water', change: 'undo' }],
  ['guide_opened', { profile: 'tropical-foliage' }],
  ['symptom_opened', { symptom: 'yellow-leaves' }],
  ['species_search', { results: '0', outcome: 'none' }],
  ['export', { outcome: 'ok', plants: '4-6' }],
  ['import', { outcome: 'error', plants: '0' }],
  ['erase_all', { outcome: 'ok', plants: '4-6' }],
  ['digest_opened', {}],
  ['error', { alert: 'Could not import', ...THROWN }],
  ['crash', { kind: 'render', ...THROWN, lastEventNames: ['session'] }],
];

const database = new PGlite();

beforeAll(async () => {
  const noRows = { sql: async () => [], sourceMap: async () => null };
  await archive({ database, cloudflare: noRows, now: new Date('2026-12-07T00:00:00Z') });
  await database.query(
    'INSERT INTO events SELECT * FROM jsonb_populate_recordset(null::events, $1)',
    [
      JSON.stringify(
        OWNER_EVENTS.map(([name, fields], place) => ({
          ...ENVELOPE,
          batch_id: '1d992e66-3714-4de9-a348-1426654aac37',
          place,
          received: '2026-12-06T08:33:31Z',
          day: '2026-12-06',
          name,
          fields,
          symbolicated: name === 'crash' ? ['/src/app/plant/[id].tsx:12:render'] : null,
        })),
      ),
    ],
  );
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await pullAppleReports({ database, fetch: fakeAppStore().fetch, key: KEY });
});

const RANGE_FROM = "'2026-11-07T00:00:00Z'";
const RANGE_TO = "'2026-12-07T00:00:00Z'";

function expand(sql: string, channel: string): string {
  const expanded = sql
    .replaceAll('$channel', channel)
    .replace(/\$__timeFilter\((\w+)\)/g, `$1 BETWEEN ${RANGE_FROM} AND ${RANGE_TO}`)
    .replaceAll('$__timeFrom()', RANGE_FROM)
    .replaceAll('$__timeTo()', RANGE_TO);
  expect(expanded, 'a Grafana macro this test does not expand').not.toContain('$');
  return expanded;
}

async function rows(sql: string, channel: string) {
  return (await database.query<Record<string, unknown>>(expand(sql, channel))).rows;
}

const isNothing = (value: unknown) => value === null || Number(value) === 0;

test('the five dashboards are there, each with queries', () => {
  expect(dashboards.map((dashboard) => dashboard.title).sort()).toEqual([
    'Catalog',
    'Features',
    'Overview',
    'Releases',
    'Where',
  ]);
  for (const dashboard of dashboards) {
    expect(allQueries.some((query) => query.label.startsWith(`${dashboard.title} /`))).toBe(true);
  }
});

test.each(queries)('$label shows the owner channel’s data', async ({ sql }) => {
  const result = await rows(sql, 'owner');
  expect(result.some((row) => Object.values(row).some((value) => !isNothing(value)))).toBe(true);
});

test.each(queries)('$label shows nothing of it on the store channel', async ({ sql }) => {
  const result = await rows(sql, 'store');
  expect(result.every((row) => Object.values(row).every(isNothing))).toBe(true);
});

test('Overview and Releases show Apple’s numbers', () => {
  for (const title of ['Overview', 'Releases']) {
    expect(appleQueries.some((query) => query.label.startsWith(`${title} /`))).toBe(true);
  }
});

test.each(appleQueries)('$label shows Apple’s data on the store channel', async ({ sql }) => {
  const result = await rows(sql, 'store');
  expect(result.some((row) => Object.values(row).some((value) => !isNothing(value)))).toBe(true);
});

test.each(appleQueries)('$label shows nothing on the owner channel', async ({ sql }) => {
  const result = await rows(sql, 'owner');
  expect(result.every((row) => Object.values(row).every(isNothing))).toBe(true);
});

test('a board orders buckets as the allowlist lists them', () => {
  const orders = allQueries.flatMap(({ sql }) =>
    [...sql.matchAll(/ARRAY\[([^\]]*)\]/g)].map((match) =>
      match[1].split(', ').map((value) => value.slice(1, -1)),
    ),
  );
  expect(orders.length).toBeGreaterThan(0);
  for (const order of orders) {
    expect([CARE_TIMINGS, SESSION_DURATIONS, SEARCH_RESULTS]).toContainEqual(order);
  }
});
