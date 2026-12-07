import { PGlite } from '@electric-sql/pglite';
import { beforeEach, expect, test } from 'vitest';

import sourceMap from 'source-map';

import { archive, type Cloudflare, type DataPoint } from '../src/archive.ts';

const ENVELOPE = {
  blob1: '1',
  blob2: '1',
  blob3: '1.1.0',
  blob4: '4',
  blob5: 'store',
  blob6: '27',
  blob7: 'en',
  blob8: 'ES',
};

function careLogged(batchId: string, place: number, timestamp: string): DataPoint {
  return {
    timestamp,
    index1: 'care_logged',
    ...ENVELOPE,
    blob9: batchId,
    blob10: '2026-12-06',
    blob11: 'water',
    blob12: 'overdue-1',
    blob13: 'false',
    blob14: 'today',
    double1: place,
    _sample_interval: 1,
  };
}

function fakeCloudflare(pulls: DataPoint[][], maps: Record<string, string> = {}) {
  const queries: string[] = [];
  let pull: DataPoint[] = [];
  const cloudflare: Cloudflare = {
    async sql(query) {
      queries.push(query);
      const [, limit, offset] = /LIMIT (\d+) OFFSET (\d+)/.exec(query)!.map(Number);
      if (offset === 0) pull = pulls.shift() ?? [];
      return pull.slice(offset, offset + limit);
    },
    async sourceMap(build) {
      return maps[build] ?? null;
    },
  };
  return { cloudflare, queries };
}

let database: PGlite;

beforeEach(() => {
  database = new PGlite();
});

async function events() {
  const { rows } = await database.query<Record<string, unknown>>(
    'SELECT batch_id, place, received, day, name, app_version, build, channel, ios_major, language, region, fields, weight FROM events ORDER BY received, place',
  );
  return rows;
}

test('rows the SQL API returns become Postgres rows', async () => {
  const { cloudflare } = fakeCloudflare([
    [careLogged('1d992e66-3714-4de9-a348-1426654aac37', 0, '2026-12-06 08:33:31')],
  ]);

  await archive({ database, cloudflare, now: new Date('2026-12-06T09:00:00Z') });

  expect(await events()).toEqual([
    {
      batch_id: '1d992e66-3714-4de9-a348-1426654aac37',
      place: 0,
      received: new Date('2026-12-06T08:33:31Z'),
      day: new Date('2026-12-06T00:00:00Z'),
      name: 'care_logged',
      app_version: '1.1.0',
      build: '4',
      channel: 'store',
      ios_major: 27,
      language: 'en',
      region: 'ES',
      fields: { type: 'water', timing: 'overdue-1', backdated: 'false', from: 'today' },
      weight: 1,
    },
  ]);
});

test('a pull starts an hour before the last row archived, and keeps each event once', async () => {
  const first = careLogged('1d992e66-3714-4de9-a348-1426654aac37', 0, '2026-12-06 08:33:31');
  const second = careLogged('1d992e66-3714-4de9-a348-1426654aac37', 1, '2026-12-06 08:33:31');
  const later = careLogged('52b663b8-8781-4fa4-b91b-b79a45d2fdba', 0, '2026-12-06 09:10:00');
  const { cloudflare, queries } = fakeCloudflare([
    [first, second],
    [first, second, later],
  ]);

  await archive({ database, cloudflare, now: new Date('2026-12-06T09:00:00Z') });
  await archive({ database, cloudflare, now: new Date('2026-12-06T10:00:00Z') });

  expect(queries.at(-1)).toContain("timestamp >= toDateTime('2026-12-06 07:33:31')");
  expect((await events()).map(({ batch_id, place }) => `${batch_id}/${place}`)).toEqual([
    '1d992e66-3714-4de9-a348-1426654aac37/0',
    '1d992e66-3714-4de9-a348-1426654aac37/1',
    '52b663b8-8781-4fa4-b91b-b79a45d2fdba/0',
  ]);
});

test('a pull reads page after page until one comes back short', async () => {
  const batchId = (index: number) => `1d992e66-3714-4de9-a348-${String(index).padStart(12, '0')}`;
  const rows = Array.from({ length: 1001 }, (_, index) =>
    careLogged(batchId(index), 0, '2026-12-06 08:33:31'),
  );
  const { cloudflare } = fakeCloudflare([rows]);

  await archive({ database, cloudflare, now: new Date('2026-12-06T09:00:00Z') });

  expect(await events()).toHaveLength(1001);
});

function crash(build: string, channel: string, frames: string, place = 0): DataPoint {
  return {
    timestamp: '2026-12-06 08:40:00',
    index1: 'crash',
    ...ENVELOPE,
    blob4: build,
    blob5: channel,
    blob9: '52b663b8-8781-4fa4-b91b-b79a45d2fdba',
    blob10: '2026-12-06',
    blob11: 'render',
    blob12: 'TypeError',
    blob13: 'Cannot read property of undefined',
    blob14: frames,
    blob15: '/plant/[id]',
    blob16: 'care_logged\nsession',
    double1: place,
    _sample_interval: 1,
  };
}

function fixtureMap(): string {
  const generator = new sourceMap.SourceMapGenerator({ file: 'main.jsbundle' });
  generator.addMapping({
    generated: { line: 1, column: 4120 },
    original: { line: 42, column: 8 },
    source: '/src/core/plants.ts',
    name: 'addPlant',
  });
  generator.addMapping({
    generated: { line: 1, column: 9001 },
    original: { line: 17, column: 2 },
    source: '/app/plant/[id].tsx',
    name: 'PlantScreen',
  });
  return generator.toString();
}

async function symbolicated() {
  const { rows } = await database.query<Record<string, unknown>>(
    "SELECT build, channel, fields->'frames' AS frames, symbolicated FROM events WHERE name = 'crash' ORDER BY build",
  );
  return rows;
}

test("a store build's crash frames are read with that build's map", async () => {
  const { cloudflare } = fakeCloudflare([[crash('4', 'store', 'a@1:4120\nb@1:9001')]], {
    4: fixtureMap(),
  });

  await archive({ database, cloudflare, now: new Date('2026-12-06T09:00:00Z') });

  expect(await symbolicated()).toEqual([
    {
      build: '4',
      channel: 'store',
      frames: ['a@1:4120', 'b@1:9001'],
      symbolicated: ['/src/core/plants.ts:42:addPlant', '/app/plant/[id].tsx:17:PlantScreen'],
    },
  ]);
});

test('a crash waits for its map, and an owner build is never read with one', async () => {
  const maps: Record<string, string> = { 4: fixtureMap() };
  const { cloudflare } = fakeCloudflare(
    [[crash('4', 'owner', 'a@1:4120', 0), crash('5', 'store', 'a@1:4120', 1)], []],
    maps,
  );

  await archive({ database, cloudflare, now: new Date('2026-12-06T09:00:00Z') });
  expect((await symbolicated()).map((row) => row.symbolicated)).toEqual([null, null]);

  maps[5] = fixtureMap();
  await archive({ database, cloudflare, now: new Date('2026-12-06T10:00:00Z') });
  expect((await symbolicated()).map((row) => row.symbolicated)).toEqual([
    null,
    ['/src/core/plants.ts:42:addPlant'],
  ]);
});

test('rows received over 25 months ago leave only their daily counts', async () => {
  const oldDay = { blob10: '2024-11-01' };
  const { cloudflare } = fakeCloudflare([
    [
      {
        ...careLogged('1d992e66-3714-4de9-a348-1426654aac37', 0, '2024-11-01 10:00:00'),
        ...oldDay,
      },
      {
        ...careLogged('1d992e66-3714-4de9-a348-1426654aac37', 1, '2024-11-05 10:00:00'),
        ...oldDay,
      },
      { ...crash('4', 'store', 'a@1:4120'), timestamp: '2024-11-05 10:00:00', ...oldDay },
      {
        ...careLogged('2f4a0c1e-0000-4000-8000-000000000001', 0, '2024-11-06 12:00:00'),
        ...oldDay,
      },
      careLogged('2f4a0c1e-0000-4000-8000-000000000002', 0, '2026-12-06 08:33:31'),
    ],
    [],
    [],
  ]);

  await archive({ database, cloudflare, now: new Date('2026-12-06T09:00:00Z') });
  await archive({ database, cloudflare, now: new Date('2026-12-06T10:00:00Z') });
  expect((await events()).map((row) => row.received)).toEqual([
    new Date('2024-11-06T12:00:00Z'),
    new Date('2026-12-06T08:33:31Z'),
  ]);

  await archive({ database, cloudflare, now: new Date('2026-12-07T09:00:00Z') });
  expect((await events()).map((row) => row.received)).toEqual([new Date('2026-12-06T08:33:31Z')]);

  const { rows } = await database.query<Record<string, unknown>>(
    'SELECT day, name, app_version, build, channel, ios_major, language, region, fields, count FROM daily_counts ORDER BY name',
  );
  const counted = {
    day: new Date('2024-11-01T00:00:00Z'),
    app_version: '1.1.0',
    build: '4',
    channel: 'store',
    ios_major: 27,
    language: 'en',
    region: 'ES',
  };
  expect(rows).toEqual([
    {
      ...counted,
      name: 'care_logged',
      fields: { type: 'water', timing: 'overdue-1', backdated: 'false', from: 'today' },
      count: 3,
    },
    {
      ...counted,
      name: 'crash',
      fields: { kind: 'render', name: 'TypeError', screen: '/plant/[id]' },
      count: 1,
    },
  ]);
});
