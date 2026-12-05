import { BATCH_MAX_BYTES, ERROR_ALERTS, batchProblem, type Envelope } from './allowlist';
import {
  CONSENT_VERSION,
  SHARING_OFF,
  createSharing,
  localeOf,
  type SharingState,
} from './sharing';

const NOW = new Date(2026, 11, 5, 8);

const SENDER = {
  appVersion: '1.1.0',
  build: '4',
  channel: 'store',
  iosMajor: 27,
  language: 'ca',
  region: 'ES',
} as const;

const SHARED: Partial<SharingState> = { crashReportsShared: true, consentVersion: CONSENT_VERSION };

function sharing(state: Partial<SharingState> = {}) {
  const bodies: string[] = [];
  const signals: AbortSignal[] = [];
  const states: SharingState[] = [];
  const collector = {
    answer: 204,
    offline: false,
    during: undefined as (() => void) | undefined,
    async send(batch: string, signal: AbortSignal) {
      signals.push(signal);
      if (collector.offline) throw new Error('Network request failed');
      bodies.push(batch);
      const during = collector.during;
      collector.during = undefined;
      during?.();
      return collector.answer;
    },
  };
  const sharer = createSharing({
    collector,
    sender: () => SENDER,
    state: { ...SHARING_OFF, ...state },
    onState: (next) => void states.push(next),
    now: () => NOW,
  });
  const sent = (): Envelope[] => bodies.map((body) => JSON.parse(body));
  return { sharer, collector, bodies, signals, sent, states };
}

describe('Sharing', () => {
  test('records nothing and sends nothing while crash reports are not shared', async () => {
    const { sharer, bodies, states } = sharing();

    sharer.recordError('Could not import', new Error('This export is damaged'), '/(tabs)/settings');
    await sharer.flush();

    expect(sharer.state().queue).toEqual([]);
    expect(states).toEqual([]);
    expect(bodies).toEqual([]);
  });

  test('sends what waits as one envelope per flush', async () => {
    const { sharer, sent, states } = sharing(SHARED);

    sharer.recordError('Could not import', new Error('This export is damaged'), '/(tabs)/settings');
    sharer.recordError(
      'Could not log it',
      new TypeError('A Note needs some text'),
      '/plants/[id]/log',
    );
    expect(states.at(-1)?.queue).toHaveLength(2);
    await sharer.flush();

    expect(sent()).toEqual([
      {
        schemaVersion: 1,
        consentVersion: CONSENT_VERSION,
        ...SENDER,
        batchId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        events: [
          {
            name: 'error',
            day: '2026-12-05',
            fields: {
              alert: 'Could not import',
              name: 'Error',
              message: 'This export is damaged',
              frames: expect.any(Array),
              screen: '/(tabs)/settings',
            },
          },
          {
            name: 'error',
            day: '2026-12-05',
            fields: {
              alert: 'Could not log it',
              name: 'TypeError',
              message: 'A Note needs some text',
              frames: expect.any(Array),
              screen: '/plants/[id]/log',
            },
          },
        ],
      },
    ]);
    expect(sharer.state().queue).toEqual([]);
    expect(states.at(-1)?.queue).toEqual([]);

    await sharer.flush();
    expect(sent()).toHaveLength(1);

    sharer.recordError('Could not export', new Error('No space left'), '/(tabs)/settings');
    await sharer.flush();
    expect(sent()).toHaveLength(2);
    expect(sent()[1].batchId).not.toBe(sent()[0].batchId);
  });

  test('keeps what waits when a send fails, for the next flush', async () => {
    const { sharer, collector, sent } = sharing(SHARED);
    sharer.recordError('Could not import', new Error('This export is damaged'), '/(tabs)/settings');

    collector.offline = true;
    await sharer.flush();
    expect(sharer.state().queue).toHaveLength(1);

    collector.offline = false;
    for (const trouble of [408, 429, 500, 503]) {
      collector.answer = trouble;
      await sharer.flush();
      expect(sharer.state().queue).toHaveLength(1);
    }

    collector.answer = 204;
    await sharer.flush();
    expect(sharer.state().queue).toEqual([]);
    expect(sent().at(-1)?.events).toHaveLength(1);
  });

  test('drops a batch the collector refuses', async () => {
    const { sharer, collector, bodies } = sharing(SHARED);
    sharer.recordError('Could not import', new Error('This export is damaged'), '/(tabs)/settings');

    collector.answer = 400;
    await sharer.flush();
    expect(sharer.state().queue).toEqual([]);

    await sharer.flush();
    expect(bodies).toHaveLength(1);
  });

  test('keeps an error recorded while a batch is on its way for the next one', async () => {
    const { sharer, collector, sent } = sharing(SHARED);
    sharer.recordError('Could not import', new Error('This export is damaged'), '/(tabs)/settings');

    collector.during = () => {
      sharer.recordError('Could not export', new Error('No space left'), '/(tabs)/settings');
      void sharer.flush();
    };
    await sharer.flush();
    expect(sent()).toHaveLength(1);
    expect(sharer.state().queue.map((event) => event.fields.alert)).toEqual(['Could not export']);

    await sharer.flush();
    expect(sent()[1].events.map((event) => event.fields.alert)).toEqual(['Could not export']);
  });

  test('turned on, keeps the consent version; turned off, deletes what waits', async () => {
    const { sharer, bodies, states } = sharing();

    sharer.shareCrashReports(true);
    expect(states.at(-1)).toEqual({ ...SHARING_OFF, ...SHARED });

    sharer.recordError('Could not import', new Error('This export is damaged'), '/(tabs)/settings');
    sharer.shareCrashReports(false);
    expect(states.at(-1)).toEqual({ ...SHARING_OFF, consentVersion: CONSENT_VERSION });

    await sharer.flush();
    expect(bodies).toEqual([]);
  });

  test('sends nothing once the switch is off, even with a flush already asked for', async () => {
    const { sharer, bodies } = sharing(SHARED);
    sharer.recordError('Could not import', new Error('This export is damaged'), '/(tabs)/settings');

    const flushing = sharer.flush();
    sharer.shareCrashReports(false);
    await flushing;

    expect(bodies).toEqual([]);
    expect(sharer.state()).toEqual({ ...SHARING_OFF, consentVersion: CONSENT_VERSION });
  });

  test('cancels the batch on its way when the switch goes off', async () => {
    const { sharer, collector, signals } = sharing(SHARED);
    sharer.recordError('Could not import', new Error('This export is damaged'), '/(tabs)/settings');

    collector.during = () => {
      expect(signals[0].aborted).toBe(false);
      sharer.shareCrashReports(false);
    };
    await sharer.flush();

    expect(signals[0].aborted).toBe(true);
    expect(sharer.state()).toEqual({ ...SHARING_OFF, consentVersion: CONSENT_VERSION });
  });

  test('sends a batch again under the id it first went with, and the next under a new one', async () => {
    const { sharer, collector, sent, states } = sharing(SHARED);
    sharer.recordError('Could not import', new Error('This export is damaged'), '/(tabs)/settings');

    collector.answer = 503;
    await sharer.flush();
    const [first] = sent();
    expect(states.at(-1)?.batchId).toBe(first.batchId);

    sharer.recordError('Could not export', new Error('No space left'), '/(tabs)/settings');
    collector.answer = 204;
    await sharer.flush();
    expect(sent()[1].batchId).toBe(first.batchId);
    expect(sent()[1].events.map((event) => event.fields.alert)).toEqual([
      'Could not import',
      'Could not export',
    ]);
    expect(states.at(-1)?.batchId).toBeNull();

    sharer.recordError('Could not export', new Error('No space left'), '/(tabs)/settings');
    await sharer.flush();
    expect(sent()[2].batchId).not.toBe(first.batchId);
  });

  test('takes a new batch id once the oldest events are dropped, their places gone', async () => {
    const { sharer, collector, sent } = sharing(SHARED);
    for (let count = 0; count < 500; count += 1) sharer.recordError('Could not pair', '', '');

    collector.answer = 503;
    await sharer.flush();
    sharer.recordError('Could not pair', '', '');
    await sharer.flush();

    expect(sent()[1].batchId).not.toBe(sent()[0].batchId);
  });
});

function recorded(error: unknown, screen = '/(tabs)/settings') {
  const { sharer } = sharing(SHARED);
  sharer.recordError('Could not import', error, screen);
  return sharer.state().queue[0].fields;
}

describe('An error, scrubbed', () => {
  test.each([
    [
      'Nickname must not be blank or have spaces around it: " Monty "',
      'Nickname must not be blank or have spaces around it: <quoted>',
    ],
    ["Could not read 'Monty's corner' today", 'Could not read <quoted> today'],
    ['No such column `nickname` in “Monty” at all', 'No such column <quoted> in <quoted> at all'],
    ['A name cut short: "Monty', 'A name cut short: <quoted>'],
    [
      "A photo's Focal point needs its x, y and aspect together",
      "A photo's Focal point needs its x, y and aspect together",
    ],
    ['No plant 3f2b8c1e-9d4a-4f6b-8a1c-2e5d7f9b0c3a', 'No plant <id>'],
    ['Unknown species Q131573', 'Unknown species Q<number>'],
    [
      'Month must be an integer from 1 to 12, got 13',
      'Month must be an integer from 1 to 12, got 13',
    ],
    [
      'Could not open /var/mobile/Containers/Data/Application/3F2B8C1E/Documents/photos/a.jpg today',
      'Could not open <path> today',
    ],
    [
      'The relay at https://green-friends-relay.gariasf.workers.dev/gardens/abc said no',
      'The relay at <url> said no',
    ],
    ['Write to monty@example.com about it', 'Write to <email> about it'],
    [
      'Failed query: delete from plants\nparams: Monty,my notes about Monty',
      'Failed query: delete from plants',
    ],
    ['Failed query: delete from plants\r\nparams: Monty', 'Failed query: delete from plants'],
    [
      "Calling the 'execSync' function has failed\n→ Caused by: Error code 19: UNIQUE constraint failed: plants.id",
      'Calling the <quoted> function has failed → Caused by: Error code 19: UNIQUE constraint failed: plants.id',
    ],
    ['The file ‘Monty’s plants.zip’ couldn’t be opened', 'The file <quoted>t be opened'],
    [
      'Digest time must be HH:MM from 00:00 to 23:59, got 7:15',
      'Digest time must be HH:MM from <time> to <time>, got <time>',
    ],
    [
      'Not a UTC time: 2026-12-05T09:41:07.123+01:00',
      'Not a UTC time: <number>-12-05T<time>.<number>+<time>',
    ],
  ])('%j reads %j', (message, scrubbed) => {
    expect(recorded(new Error(message)).message).toBe(scrubbed);
  });

  test('cuts the message to 160 characters', () => {
    expect(recorded(new Error('word '.repeat(100))).message).toHaveLength(160);
  });

  test('keeps the error’s name where it is a plain one, and reads anything thrown', () => {
    class NewerExportError extends Error {
      name = 'NewerExportError';
    }
    const named = new Error('damaged');
    named.name = 'Monty "the" plant';

    expect(recorded(new NewerExportError('newer')).name).toBe('NewerExportError');
    expect(recorded(named).name).toBe('Error');
    expect(recorded('thrown "text" 12345')).toEqual({
      alert: 'Could not import',
      name: 'Error',
      message: 'thrown <quoted> <number>',
      frames: [],
      screen: '/(tabs)/settings',
    });
  });

  test('keeps each frame as its function and bundle position, without its path', () => {
    const error = new Error('damaged');
    error.stack = [
      'Error: damaged',
      '    at importExport (address at /private/var/containers/Bundle/Application/3F2B8C1E-9D4A-4F6B-8A1C-2E5D7F9B0C3A/GreenFriends.app/main.jsbundle:1:234567)',
      '    at anonymous (address at /private/var/containers/Bundle/Application/3F2B8C1E-9D4A-4F6B-8A1C-2E5D7F9B0C3A/GreenFriends.app/main.jsbundle:1:99)',
      '    at forEach (native)',
      '    at http://localhost:8081/index.bundle//&platform=ios&dev=true:1234:56',
      '    at Object.<anonymous> (/Users/monty/app/src/core/import.ts:64:11)',
      '    at get nickname [as name] (/Users/monty/app/src/core/plants.ts:7:3)',
      '    at async Promise.all (index 0)',
    ].join('\n');

    expect(recorded(error).frames).toEqual([
      'importExport@1:234567',
      'anonymous@1:99',
      'anonymous@1234:56',
      'Object.<anonymous>@64:11',
      'get_nickname__as_name_@7:3',
    ]);
  });

  test('reads no frame out of the message a stack opens with', () => {
    const error = new Error('damaged\n    at Grandma (kitchen 12:30:45)');
    error.stack = `Error: ${error.message}\n    at importExport (main.jsbundle:1:5)`;

    expect(recorded(error).frames).toEqual(['importExport@1:5']);
  });

  test('keeps the 30 frames nearest the error', () => {
    const error = new Error('deep');
    error.stack = Array.from(
      { length: 40 },
      (_, depth) => `    at step${depth} (main.jsbundle:1:${depth})`,
    ).join('\n');

    const { frames } = recorded(error);
    expect(frames).toHaveLength(30);
    expect(frames[0]).toBe('step0@1:0');
    expect(frames[29]).toBe('step29@1:29');
  });

  test('keeps the screen to a route’s characters', () => {
    expect(recorded(new Error('damaged'), '/plants/[id]/log').screen).toBe('/plants/[id]/log');
    expect(recorded(new Error('damaged'), `/plants/Monty's "pot"/${'x'.repeat(100)}`).screen).toBe(
      `/plants/Monty_s__pot_/${'x'.repeat(58)}`,
    );
  });
});

describe('What waits to go', () => {
  test('is 500 events at most, the oldest dropped first', () => {
    const { sharer } = sharing(SHARED);
    for (let count = 0; count <= 500; count += 1) {
      sharer.recordError('Could not pair', '', `/${count}`);
    }

    const { queue } = sharer.state();
    expect(queue).toHaveLength(500);
    expect(queue[0].fields.screen).toBe('/1');
    expect(queue[499].fields.screen).toBe('/500');
  });

  test('fits one batch’s 64 KB as sent, the oldest dropped first', async () => {
    const { sharer, bodies } = sharing(SHARED);
    const error = new Error('ñ'.repeat(160));
    error.stack = Array.from({ length: 30 }, () => '    at step (main.jsbundle:1:1)').join('\n');
    for (let count = 0; count < 200; count += 1) {
      sharer.recordError('Could not import', error, `/screen${count}`);
    }

    const { queue } = sharer.state();
    expect(queue.length).toBeLessThan(200);
    expect(queue.at(-1)?.fields.screen).toBe('/screen199');

    await sharer.flush();
    const sentBytes = new TextEncoder().encode(bodies[0]).length;
    expect(sentBytes).toBeLessThanOrEqual(BATCH_MAX_BYTES);
    expect(sentBytes).toBeGreaterThan(BATCH_MAX_BYTES - 1024);
    expect(sharer.state().queue).toEqual([]);
  });

  test('goes 200 events a batch, the oldest first', async () => {
    const { sharer, sent } = sharing(SHARED);
    for (let count = 0; count < 450; count += 1) {
      sharer.recordError('Could not pair', '', `/${count}`);
    }

    await sharer.flush();
    await sharer.flush();
    await sharer.flush();

    expect(sent().map((envelope) => envelope.events.length)).toEqual([200, 200, 50]);
    expect(sent()[0].events[0].fields.screen).toBe('/0');
    expect(sent()[2].events[49].fields.screen).toBe('/449');
    expect(sharer.state().queue).toEqual([]);
  });
});

describe('The allowlist contract', () => {
  test('passes every error the app can record', async () => {
    const strange = new Error(`Tomàquet "Monty" 🌱 ${'https://example.com/a '.repeat(40)}`);
    strange.name = 'x'.repeat(200);
    strange.stack = Array.from(
      { length: 60 },
      (_, depth) =>
        `    at ${'get [Symbol.iterator] 🌱'.repeat(depth)} (/a/b c/main.jsbundle:${depth}:7)`,
    ).join('\n');
    const thrown = [
      strange,
      new Error(''),
      new TypeError('ñ'.repeat(500)),
      Object.assign(new Error('unnamed'), { name: undefined }),
      Object.assign(new Error('misnamed'), { name: 42, message: 42, stack: 42 }),
      null,
      undefined,
      42,
      {},
    ];

    const { sharer, sent } = sharing(SHARED);
    for (const alert of ERROR_ALERTS) {
      for (const error of thrown) sharer.recordError(alert, error, `/${'[id]/'.repeat(40)} ?q=1`);
      await sharer.flush();
    }

    expect(sent().map((envelope) => envelope.events.length)).toEqual(
      ERROR_ALERTS.map(() => thrown.length),
    );
    expect(sent().map(batchProblem)).toEqual(ERROR_ALERTS.map(() => null));
  });

  test('refuses an error changed on its way', async () => {
    const { sharer, sent } = sharing(SHARED);
    sharer.recordError('Could not import', new Error('damaged'), '/(tabs)/settings');
    await sharer.flush();
    const [envelope] = sent();

    expect(
      batchProblem({ ...envelope, events: [{ ...envelope.events[0], name: 'crashed' }] }),
    ).toBe('events[0].name');
    expect(batchProblem({ ...envelope, phone: 'Monty’s iPhone' })).toBe('phone');
  });
});

describe('The language and region an envelope carries', () => {
  test.each([
    ['ca-ES', 'ca_ES', { language: 'ca', region: 'ES' }],
    ['en-US', 'en_US@rg=eszzzz', { language: 'en', region: 'ES' }],
    ['zh-Hans-CN', 'zh-Hans_CN', { language: 'zh', region: 'CN' }],
    ['es-419', 'es_419', { language: 'es', region: '419' }],
    ['fil-PH', 'fil_PH@calendar=gregorian', { language: 'fil', region: 'PH' }],
    ['', '', { language: 'und', region: 'ZZ' }],
    ['Monty', 'my phone', { language: 'und', region: 'ZZ' }],
  ])('%j with %j', (preferredLanguage, appleLocale, expected) => {
    expect(localeOf(preferredLanguage, appleLocale)).toEqual(expected);
  });
});
