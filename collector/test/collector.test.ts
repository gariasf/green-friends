import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';

import {
  BATCH_MAX_BYTES,
  BATCH_MAX_EVENTS,
  type CrashKind,
  type Envelope,
} from '../../src/core/allowlist';
import {
  CONSENT_VERSION,
  SHARING_OFF,
  createSharing,
  type SharingState,
} from '../../src/core/sharing';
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

function appSharing(state: Partial<SharingState>) {
  const sent: string[] = [];
  const sharing = createSharing({
    collector: {
      async send(batch) {
        sent.push(batch);
        return 204;
      },
    },
    ask: async () => 'none',
    garden: async () => ({
      installDay: '2026-12-05',
      plantCount: 0,
      digestOn: true,
      growingStartMonth: 3,
      growingEndMonth: 10,
    }),
    sender: () => ({
      appVersion: '1.1.0',
      build: '4',
      channel: 'owner',
      iosMajor: 27,
      language: 'ca',
      region: 'ES',
    }),
    state: { ...SHARING_OFF, consentVersion: CONSENT_VERSION, ...state },
    onState: () => {},
    now: () => new Date(2026, 11, 5, 8),
  });
  return { sharing, sent };
}

async function appBatch(errorCount: number, crashCount = 0): Promise<Envelope> {
  const { sharing, sent } = appSharing({ crashReportsShared: true });
  for (let count = 0; count < errorCount; count += 1) {
    sharing.recordError('Could not import', damaged(), '/(tabs)/settings');
  }
  for (let count = 0; count < crashCount; count += 1) {
    sharing.recordCrash('fatal', damaged(), '/(tabs)/(today)');
  }
  await sharing.flush();
  return JSON.parse(sent[0]);
}

async function usageBatch(): Promise<Envelope> {
  const { sharing, sent } = appSharing({ usageShared: true });
  sharing.viewScreen('/(tabs)/(today)');
  await sharing.startSession();
  sharing.viewScreen('/plants/[id]/log');
  sharing.viewScreen('/(tabs)/(today)');
  sharing.endSession();
  await sharing.flush();
  return JSON.parse(sent[0]);
}

function collector({ limited = false } = {}) {
  const points: AnalyticsEngineDataPoint[] = [];
  const limiterKeys: string[] = [];
  const emails: EmailMessageBuilder[] = [];
  const sightings = new Map<string, string>();
  const env: Env = {
    EVENTS: { writeDataPoint: (point) => void points.push(point ?? {}) },
    LIMITER: {
      async limit({ key }) {
        limiterKeys.push(key);
        return { success: !limited };
      },
    },
    SIGHTINGS: {
      get: async (key: string) => sightings.get(key) ?? null,
      put: async (key: string, value: string) => void sightings.set(key, value),
    } as unknown as KVNamespace,
    ALERTS: {
      async send(message: EmailMessage | EmailMessageBuilder) {
        emails.push(message as EmailMessageBuilder);
        return { messageId: String(emails.length) };
      },
    },
  };
  const send = async (path: string, init: RequestInit) => {
    const context = createExecutionContext();
    const response = await worker.fetch(new Request(new URL(path, BATCH_URL), init), env, context);
    await waitOnExecutionContext(context);
    return response;
  };
  const post = (batch: unknown, headers: Record<string, string> = {}) => {
    const body = typeof batch === 'string' ? batch : JSON.stringify(batch);
    const length = String(new TextEncoder().encode(body).length);
    return send('/v1/batch', {
      method: 'POST',
      headers: { 'Content-Length': length, ...headers },
      body,
    });
  };
  return { points, limiterKeys, emails, send, post };
}

async function crashBatch(...crashes: [CrashKind, Error][]): Promise<Envelope> {
  const { sharing, sent } = appSharing({ crashReportsShared: true });
  for (const [kind, error] of crashes) sharing.recordCrash(kind, error, '/(tabs)/(today)');
  await sharing.flush();
  return JSON.parse(sent[0]);
}

function thrown(functionName: string): Error {
  const error = new TypeError("Cannot read property 'water' of undefined");
  error.stack = [
    `TypeError: Cannot read property 'water' of undefined`,
    `    at ${functionName} (address at /private/var/containers/Bundle/Application/3F2B8C1E/GreenFriends.app/main.jsbundle:1:4521)`,
    '    at anonymous (address at /private/var/containers/Bundle/Application/3F2B8C1E/GreenFriends.app/main.jsbundle:1:99)',
  ].join('\n');
  return error;
}

describe('the crash alert', () => {
  it('emails the first sighting of a crash in a build', async () => {
    const { emails, post } = collector();

    expect((await post(await crashBatch(['fatal', thrown('logCare')]))).status).toBe(204);

    expect(emails).toEqual([
      {
        from: { name: 'Green Friends collector', email: 'alerts@your-green-friends.com' },
        to: 'greenfriends@gariasf.com',
        subject: 'New crash in 1.1.0 (4), owner: fatal TypeError',
        text: [
          'A crash seen for the first time in this build.',
          '',
          'Kind: fatal',
          'Build: 1.1.0 (4), owner',
          'Error: TypeError',
          'Message: Cannot read property <quoted> of undefined',
          'Screen: /(tabs)/(today)',
          'Top frames:',
          '  logCare@1:4521',
          '  anonymous@1:99',
          '',
        ].join('\n'),
      },
    ]);
  });

  it('emails a crash once, however often it comes back', async () => {
    const { emails, post } = collector();

    await post(await crashBatch(['fatal', thrown('logCare')], ['fatal', thrown('logCare')]));
    await post(await crashBatch(['fatal', thrown('logCare')]));

    expect(emails).toHaveLength(1);
  });

  it('tells crashes apart by kind, error name and top frames', async () => {
    const { emails, post } = collector();
    const renamed = thrown('logCare');
    renamed.name = 'RangeError';

    await post(
      await crashBatch(
        ['fatal', thrown('logCare')],
        ['render', thrown('logCare')],
        ['fatal', renamed],
        ['fatal', thrown('saveCare')],
      ),
    );

    expect(emails.map((email) => email.subject)).toEqual([
      'New crash in 1.1.0 (4), owner: fatal TypeError',
      'New crash in 1.1.0 (4), owner: render TypeError',
      'New crash in 1.1.0 (4), owner: fatal RangeError',
      'New crash in 1.1.0 (4), owner: fatal TypeError',
    ]);
  });

  it('sends at most 10 emails a day, and a crash held back the day after', async () => {
    const { emails, post } = collector();
    const crashes = (from: number, to: number) =>
      Array.from({ length: to - from }, (_, offset): [CrashKind, Error] => [
        'fatal',
        thrown(`screen${from + offset}`),
      ]);
    vi.useFakeTimers({ now: new Date('2026-12-07T09:00:00Z'), toFake: ['Date'] });
    try {
      await post(await crashBatch(...crashes(0, 8)));
      await post(await crashBatch(...crashes(8, 12)));
      expect(emails).toHaveLength(10);

      vi.setSystemTime(new Date('2026-12-08T09:00:00Z'));
      await post(await crashBatch(...crashes(8, 12)));
    } finally {
      vi.useRealTimers();
    }

    expect(emails.slice(10).map((email) => email.text?.match(/screen\d+/)?.[0])).toEqual([
      'screen10',
      'screen11',
    ]);
  });
});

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

  it('writes each Usage data event with its fields after the day, a session’s views one a line', async () => {
    const { points, post } = collector();
    const batch = await usageBatch();

    const response = await post(batch);

    expect(response.status).toBe(204);
    const shared = ['1', '1', '1.1.0', '4', 'owner', '27', 'ca', 'ES', batch.batchId, '2026-12-05'];
    expect(points).toEqual([
      { indexes: ['install'], blobs: shared, doubles: [0] },
      { indexes: ['active_day'], blobs: [...shared, '0', '0', 'true', '3', '10'], doubles: [1] },
      { indexes: ['active_week'], blobs: shared, doubles: [2] },
      { indexes: ['active_month'], blobs: shared, doubles: [3] },
      {
        indexes: ['session'],
        blobs: [...shared, '/(tabs)/(today)=2\n/plants/[id]/log=1', '<30s'],
        doubles: [4],
      },
    ]);
  });

  it('writes each feature event with its fields after the day', async () => {
    const { points, post } = collector();
    const { sharing, sent } = appSharing({ usageShared: true });
    sharing.recordUsage('plant_added', { species: 'Q311994', photo: 'camera' });
    sharing.recordUsage('plant_changed', { change: 'frame' });
    sharing.recordUsage('care_logged', {
      type: 'soilCheck',
      timing: 'overdue-2-3',
      backdated: false,
      from: 'today',
    });
    sharing.recordUsage('care_changed', { type: 'note', change: 'undo' });
    sharing.recordUsage('guide_opened', { profile: 'tropical-aroid' });
    sharing.recordUsage('symptom_opened', { symptom: 'brown-tips' });
    sharing.recordUsage('species_search', { results: '0', outcome: 'none' });
    sharing.recordUsage('export', { outcome: 'ok', plants: '7-10' });
    sharing.recordUsage('import', { outcome: 'error', plants: '0' });
    sharing.recordUsage('digest_opened', {});
    await sharing.flush();
    sharing.erase(60);
    const [batch, erased] = sent.map((body) => JSON.parse(body) as Envelope);

    expect((await post(batch)).status).toBe(204);
    expect((await post(erased)).status).toBe(204);

    const shared = (batchId: string) => [
      ...['1', '1', '1.1.0', '4', 'owner', '27', 'ca', 'ES'],
      batchId,
      '2026-12-05',
    ];
    expect(points.map(({ indexes, blobs }) => [indexes?.[0], ...(blobs ?? []).slice(10)])).toEqual([
      ['plant_added', 'Q311994', 'camera'],
      ['plant_changed', 'frame'],
      ['care_logged', 'soilCheck', 'overdue-2-3', 'false', 'today'],
      ['care_changed', 'note', 'undo'],
      ['guide_opened', 'tropical-aroid'],
      ['symptom_opened', 'brown-tips'],
      ['species_search', '0', 'none'],
      ['export', 'ok', '7-10'],
      ['import', 'error', '0'],
      ['digest_opened'],
      ['erase_all', 'ok', '51+'],
    ]);
    expect(points[0].blobs?.slice(0, 10)).toEqual(shared(batch.batchId));
    expect(points.at(-1)).toEqual({
      indexes: ['erase_all'],
      blobs: [...shared(erased.batchId), 'ok', '51+'],
      doubles: [0],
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
    const usageChanged = async (change: (batch: any) => void) => {
      const batch = await usageBatch();
      change(batch);
      return post(batch);
    };
    expect(
      (await usageChanged((batch) => (batch.events[4].fields.views = ['watered Monty at 09:41'])))
        .status,
    ).toBe(400);
    expect((await usageChanged((batch) => (batch.events[4].fields.duration = '47s'))).status).toBe(
      400,
    );
    expect(
      (await usageChanged((batch) => (batch.events[0].fields.day = '2026-11-01'))).status,
    ).toBe(400);
    expect(
      (await usageChanged((batch) => (batch.events[1].fields.daysSinceInstall = '2026-11-01')))
        .status,
    ).toBe(400);
    expect((await usageChanged((batch) => (batch.events[1].fields.plants = 3))).status).toBe(400);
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
