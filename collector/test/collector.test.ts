import { describe, expect, it } from 'vitest';

import { BATCH_MAX_BYTES, BATCH_MAX_EVENTS, type Envelope } from '../../src/core/allowlist';
import { CONSENT_VERSION, SHARING_OFF, createSharing } from '../../src/core/sharing';
import worker from '../src/index';

const BATCH_URL = 'https://t.your-green-friends.com/v1/batch';

function damaged(): Error {
  const error = new Error('This export is damaged. No plants');
  error.stack = [
    'Error: This export is damaged. No plants',
    '    at importExport (address at /private/var/containers/Bundle/Application/3F2B8C1E/GreenFriends.app/main.jsbundle:1:234567)',
    '    at anonymous (address at /private/var/containers/Bundle/Application/3F2B8C1E/GreenFriends.app/main.jsbundle:1:99)',
  ].join('\n');
  return error;
}

async function appBatch(errorCount: number, crashCount = 0): Promise<Envelope> {
  let sent = '';
  const sharing = createSharing({
    collector: {
      async send(batch) {
        sent = batch;
        return 204;
      },
    },
    ask: async () => 'none',
    sender: () => ({
      appVersion: '1.1.0',
      build: '4',
      channel: 'owner',
      iosMajor: 27,
      language: 'ca',
      region: 'ES',
    }),
    state: { ...SHARING_OFF, crashReportsShared: true, consentVersion: CONSENT_VERSION },
    onState: () => {},
    now: () => new Date(2026, 11, 5, 8),
  });
  for (let count = 0; count < errorCount; count += 1) {
    sharing.recordError('Could not import', damaged(), '/(tabs)/settings');
  }
  for (let count = 0; count < crashCount; count += 1) {
    sharing.recordCrash('fatal', damaged(), '/(tabs)/(today)');
  }
  await sharing.flush();
  return JSON.parse(sent);
}

function collector({ limited = false } = {}) {
  const points: AnalyticsEngineDataPoint[] = [];
  const limiterKeys: string[] = [];
  const env: Env = {
    EVENTS: { writeDataPoint: (point) => void points.push(point ?? {}) },
    LIMITER: {
      async limit({ key }) {
        limiterKeys.push(key);
        return { success: !limited };
      },
    },
  };
  const send = (path: string, init: RequestInit) =>
    worker.fetch(new Request(new URL(path, BATCH_URL), init), env);
  const post = (batch: unknown, headers: Record<string, string> = {}) => {
    const body = typeof batch === 'string' ? batch : JSON.stringify(batch);
    const length = String(new TextEncoder().encode(body).length);
    return send('/v1/batch', {
      method: 'POST',
      headers: { 'Content-Length': length, ...headers },
      body,
    });
  };
  return { points, limiterKeys, send, post };
}

describe('the collector', () => {
  it('writes one data point per event of a batch the app built', async () => {
    const { points, post } = collector();
    const batch = await appBatch(2);

    const response = await post(batch);

    expect(response.status).toBe(204);
    const blobs = [
      '1',
      '1',
      '1.1.0',
      '4',
      'owner',
      '27',
      'ca',
      'ES',
      batch.batchId,
      '2026-12-05',
      'Could not import',
      'Error',
      'This export is damaged. No plants',
      'importExport@1:234567\nanonymous@1:99',
      '/(tabs)/settings',
    ];
    expect(points).toEqual([
      { indexes: ['error'], blobs, doubles: [0] },
      { indexes: ['error'], blobs, doubles: [1] },
    ]);
  });

  it('writes a crash with its kind where an error has its alert, then the events before it', async () => {
    const { points, post } = collector();
    const batch = await appBatch(2, 1);

    const response = await post(batch);

    expect(response.status).toBe(204);
    expect(points.map((point) => point.indexes)).toEqual([['error'], ['error'], ['crash']]);
    expect(points[2]).toEqual({
      indexes: ['crash'],
      blobs: [
        '1',
        '1',
        '1.1.0',
        '4',
        'owner',
        '27',
        'ca',
        'ES',
        batch.batchId,
        '2026-12-05',
        'fatal',
        'Error',
        'This export is damaged. No plants',
        'importExport@1:234567\nanonymous@1:99',
        '/(tabs)/(today)',
        'error\nerror',
      ],
      doubles: [2],
    });
  });

  it('writes the same whatever order the batch’s keys came in', async () => {
    const { points, post } = collector();
    const { events, ...envelope } = await appBatch(1);
    const [{ fields, ...event }] = events;
    const backwards = (record: object) => Object.fromEntries(Object.entries(record).reverse());

    await post(await appBatch(1));
    await post({
      events: [{ fields: backwards(fields), ...backwards(event) }],
      ...backwards(envelope),
    });

    expect(points).toHaveLength(2);
    expect(points[1].blobs?.toSpliced(8, 1)).toEqual(points[0].blobs?.toSpliced(8, 1));
  });

  it('writes no IP and no header, and keys the limiter by the IP alone', async () => {
    const { points, limiterKeys, post } = collector();

    const response = await post(await appBatch(1), {
      'CF-Connecting-IP': '203.0.113.7',
      'User-Agent': 'GreenFriends/4 CFNetwork/3860 Darwin/27.2.0',
      'CF-IPCountry': 'AD',
      'X-Forwarded-For': '203.0.113.7',
    });

    expect(response.status).toBe(204);
    expect(limiterKeys).toEqual(['203.0.113.7']);
    const written = JSON.stringify(points);
    for (const leaked of ['203.0.113', 'CFNetwork', 'Darwin', 'AD']) {
      expect(written).not.toContain(leaked);
    }
  });

  it('refuses a batch holding anything off the allowlist, whole', async () => {
    const { points, post } = collector();
    const changed = async (change: (batch: any) => void) => {
      const batch = await appBatch(2, 1);
      change(batch);
      return post(batch);
    };

    expect((await changed((batch) => (batch.events[1].name = 'keystroke'))).status).toBe(400);
    expect((await changed((batch) => (batch.events[1].fields.plant = 'Monty'))).status).toBe(400);
    expect((await changed((batch) => (batch.installId = 'abc'))).status).toBe(400);
    expect(
      (await changed((batch) => (batch.events[1].fields.message = 'x'.repeat(161)))).status,
    ).toBe(400);
    expect(
      (await changed((batch) => (batch.events[1].fields.alert = 'Could not Monty'))).status,
    ).toBe(400);
    expect(
      (await changed((batch) => (batch.events = Array(BATCH_MAX_EVENTS + 1).fill(batch.events[0]))))
        .status,
    ).toBe(400);
    expect((await changed((batch) => (batch.events[2].fields.kind = 'Monty'))).status).toBe(400);
    expect(
      (await changed((batch) => (batch.events[2].fields.lastEventNames = ['watered Monty'])))
        .status,
    ).toBe(400);
    expect(
      (await changed((batch) => (batch.events[2].fields.alert = 'Could not pair'))).status,
    ).toBe(400);
    expect((await post('not json')).status).toBe(400);
    expect((await post('null')).status).toBe(400);
    expect(points).toEqual([]);
  });

  it('refuses a body without a Content-Length, whose size it can’t check before reading', async () => {
    const { points, send } = collector();
    const batch = JSON.stringify(await appBatch(1));
    const chunked = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(batch));
        controller.close();
      },
    });

    expect((await send('/v1/batch', { method: 'POST', body: chunked })).status).toBe(411);
    expect(points).toEqual([]);
  });

  it('refuses a body over 64 KB, and reads one of exactly 64 KB', async () => {
    const { points, post } = collector();

    expect((await post('x'.repeat(BATCH_MAX_BYTES + 1))).status).toBe(413);
    expect((await post('x'.repeat(BATCH_MAX_BYTES))).status).toBe(400);
    expect(points).toEqual([]);
  });

  it('refuses a rate-limited IP before reading its batch', async () => {
    const { points, post } = collector({ limited: true });

    const response = await post(await appBatch(1), { 'CF-Connecting-IP': '203.0.113.7' });

    expect(response.status).toBe(429);
    expect(points).toEqual([]);
  });

  it('answers 404 off its one route, and 405 to anything but a POST', async () => {
    const { send } = collector();

    expect((await send('/', { method: 'POST', body: '{}' })).status).toBe(404);
    expect((await send('/v1/batch/', { method: 'POST', body: '{}' })).status).toBe(404);
    expect((await send('/v1/batch', { method: 'GET' })).status).toBe(405);
  });
});
