import catalog from '../../assets/species.json';
import careGuides from '../../assets/care-guides.json';
import {
  BATCH_MAX_BYTES,
  CARE_CHANGES,
  CARE_TIMINGS,
  CRASH_KINDS,
  ERROR_ALERTS,
  OUTCOMES,
  PHOTO_SOURCES,
  PLANT_CHANGES,
  PLANT_COUNT_STARTS,
  SEARCH_OUTCOMES,
  SEARCH_RESULT_STARTS,
  SPECIES_NONE,
  batchProblem,
  type Envelope,
  type SharedEvent,
} from './allowlist';
import type { CareStatus } from './care';
import { CARE_EVENT_TYPES } from './careLog';
import {
  CONSENT_VERSION,
  SHARING_OFF,
  careTiming,
  createSharing,
  localeOf,
  plantsBucket,
  searchResultsBucket,
  type GardenFacts,
  type SharingAnswer,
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

const USAGE: Partial<SharingState> = { usageShared: true, consentVersion: CONSENT_VERSION };

const EMPTY_GARDEN: GardenFacts = {
  installDay: '2026-12-05',
  plantCount: 0,
  digestOn: false,
  growingStartMonth: 3,
  growingEndMonth: 10,
};

function sharing(state: Partial<SharingState> = {}, facts: Partial<GardenFacts> = {}) {
  const bodies: string[] = [];
  const signals: AbortSignal[] = [];
  const states: SharingState[] = [];
  const collector = {
    answer: 204,
    offline: false,
    during: undefined as (() => void) | undefined,
    answered: undefined as Promise<void> | undefined,
    async send(batch: string, signal: AbortSignal) {
      signals.push(signal);
      if (collector.offline) throw new Error('Network request failed');
      bodies.push(batch);
      const during = collector.during;
      collector.during = undefined;
      during?.();
      const { answer, answered } = collector;
      collector.answered = undefined;
      await answered;
      return answer;
    },
  };
  const asker = { timesAsked: 0, answer: 'none' as SharingAnswer };
  const clock = { now: NOW };
  const garden = { ...EMPTY_GARDEN, ...facts, unreadable: false, unanswered: false };
  const sharer = createSharing({
    collector,
    async ask() {
      asker.timesAsked += 1;
      return asker.answer;
    },
    async garden() {
      if (garden.unreadable) throw new Error('no such table: plants');
      if (garden.unanswered) return new Promise<GardenFacts>(() => {});
      return garden;
    },
    sender: () => SENDER,
    state: { ...SHARING_OFF, ...state },
    onState: (next) => void states.push(next),
    now: () => clock.now,
  });
  const sent = (): Envelope[] => bodies.map((body) => JSON.parse(body));
  const useAt = async (...at: [number, number, number, number]) => {
    clock.now = new Date(...at);
    await sharer.startSession();
    await sharer.flush();
  };
  return { sharer, collector, asker, clock, garden, bodies, signals, sent, states, useAt };
}

const errors = (events: SharedEvent[]) =>
  events.flatMap((event) => (event.name === 'error' ? [event.fields] : []));

const alerts = (events: SharedEvent[]) => errors(events).map((error) => error.alert);

const screens = (events: SharedEvent[]) => errors(events).map((error) => error.screen);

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
    expect(alerts(sharer.state().queue)).toEqual(['Could not export']);

    await sharer.flush();
    expect(alerts(sent()[1].events)).toEqual(['Could not export']);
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
    expect(alerts(sent()[1].events)).toEqual(['Could not import', 'Could not export']);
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

describe('Share usage', () => {
  test('turned on, keeps the consent version, pings at once and records no Crash report', async () => {
    const { sharer, sent, states } = sharing();

    sharer.shareUsage(true);
    expect(states.at(-1)).toEqual({ ...SHARING_OFF, usageShared: true, consentVersion: 1 });

    sharer.recordError('Could not import', new Error('This export is damaged'), '/(tabs)/settings');
    sharer.recordCrash('fatal', new Error('gone'), '/(tabs)/(today)');
    await sharer.startSession();
    await sharer.flush();
    expect(sent()[0].events.map((event) => event.name)).toEqual([
      'install',
      'active_day',
      'active_week',
      'active_month',
    ]);
  });

  test('turned off, leaves the Crash reports that wait, under the id they had', async () => {
    const { sharer, sent } = sharing({ ...SHARED, usageShared: true });
    sharer.recordError('Could not import', new Error('This export is damaged'), '/(tabs)/settings');
    const { batchId } = sharer.state();

    sharer.shareUsage(false);
    expect(sharer.state()).toMatchObject({ usageShared: false, crashReportsShared: true, batchId });
    expect(alerts(sharer.state().queue)).toEqual(['Could not import']);

    await sharer.flush();
    expect(alerts(sent()[0].events)).toEqual(['Could not import']);
  });
});

describe('Active pings', () => {
  test('go with the first use: the install, the day, its week and its month', async () => {
    const { sharer, sent } = sharing(USAGE);

    await sharer.startSession();
    await sharer.flush();

    expect(sent()[0].events).toEqual([
      { name: 'install', day: '2026-12-05', fields: {} },
      {
        name: 'active_day',
        day: '2026-12-05',
        fields: {
          daysSinceInstall: '0',
          plants: '0',
          digestOn: false,
          growingStartMonth: 3,
          growingEndMonth: 10,
        },
      },
      { name: 'active_week', day: '2026-12-05', fields: {} },
      { name: 'active_month', day: '2026-12-05', fields: {} },
    ]);
  });

  test('are not recorded while usage is not shared', async () => {
    const { sharer, bodies } = sharing(SHARED);

    await sharer.startSession();
    await sharer.flush();

    expect(sharer.state()).toEqual({ ...SHARING_OFF, ...SHARED });
    expect(bodies).toEqual([]);
  });

  test('write nothing to the state while both switches are off', async () => {
    const { sharer, states } = sharing();

    await sharer.startSession();
    sharer.viewScreen('/(tabs)/(today)');
    sharer.endSession();
    sharer.erase(0);
    await sharer.flush();

    expect(states).toEqual([]);
  });

  test('wait for the next use when the Garden cannot be read', async () => {
    const { sharer, garden, sent } = sharing(USAGE);

    garden.unreadable = true;
    await sharer.startSession();
    await sharer.flush();
    expect(sharer.state()).toEqual({ ...SHARING_OFF, ...USAGE });

    garden.unreadable = false;
    await sharer.startSession();
    await sharer.flush();
    expect(sent()[0].events.map((event) => event.name)).toEqual([
      'install',
      'active_day',
      'active_week',
      'active_month',
    ]);
  });

  test('never hold back what waits, however long the Garden takes to read', async () => {
    const { sharer, garden, sent } = sharing({ ...SHARED, ...USAGE });
    garden.unanswered = true;

    void sharer.startSession();
    sharer.recordCrash('fatal', new Error('gone'), '/(tabs)/(today)');
    await sharer.flush();

    expect(sent()[0].events.map((event) => event.name)).toEqual(['crash']);
  });

  test('are made again where they were deleted before they went', async () => {
    const { sharer, sent } = sharing({}, { installDay: '2026-12-05' });
    const PINGS = ['install', 'active_day', 'active_week', 'active_month'];
    const waiting = () => sharer.state().queue.map((event) => event.name);

    sharer.shareUsage(true);
    await sharer.startSession();
    expect(waiting()).toEqual(PINGS);

    sharer.shareUsage(false);
    expect(waiting()).toEqual([]);
    sharer.shareUsage(true);
    await sharer.startSession();
    expect(waiting()).toEqual(PINGS);

    sharer.erase(0);
    sharer.shareUsage(true);
    await sharer.startSession();
    await sharer.flush();
    expect(sent()[1].events.map((event) => event.name)).toEqual(PINGS);

    sharer.shareUsage(false);
    sharer.shareUsage(true);
    await sharer.startSession();
    expect(waiting()).toEqual([]);
  });

  test('are made again at the next use where the collector refused them', async () => {
    const { sharer, collector, sent, useAt } = sharing(USAGE, { installDay: '2026-12-01' });
    const PINGS = ['install', 'active_day', 'active_week', 'active_month'];

    collector.answer = 400;
    await useAt(2026, 11, 5, 8);
    expect(sharer.state()).toMatchObject({ queue: [], lastActiveDay: null });

    collector.answer = 204;
    await useAt(2026, 11, 5, 9);
    await useAt(2026, 11, 5, 10);
    expect(sent().map((envelope) => envelope.events.map((event) => event.name))).toEqual([
      PINGS,
      PINGS,
    ]);
    expect(sharer.state().lastActiveDay).toBe('2026-12-05');
  });

  test('go once a day while nothing can be sent, and all together after', async () => {
    const { collector, sent, useAt } = sharing(USAGE, { installDay: '2026-12-01' });

    collector.offline = true;
    await useAt(2026, 11, 5, 8);
    await useAt(2026, 11, 5, 20);
    await useAt(2026, 11, 6, 8);
    await useAt(2026, 11, 6, 20);
    collector.offline = false;
    await useAt(2026, 11, 6, 21);

    expect(sent()[0].events.map(({ name, day }) => `${name} ${day}`)).toEqual([
      'install 2026-12-05',
      'active_day 2026-12-05',
      'active_week 2026-12-05',
      'active_month 2026-12-05',
      'active_day 2026-12-06',
    ]);
  });

  test('go once a day, once an ISO week and once a month', async () => {
    const { sent, useAt } = sharing(USAGE);
    const namesByDay: Record<string, string[]> = {};

    await useAt(2026, 11, 5, 8);
    await useAt(2026, 11, 5, 21);
    await useAt(2026, 11, 6, 9);
    await useAt(2026, 11, 7, 0);
    await useAt(2026, 11, 31, 23);
    await useAt(2027, 0, 1, 0);
    await useAt(2027, 0, 3, 12);
    await useAt(2027, 0, 4, 12);
    await useAt(2027, 1, 1, 12);

    for (const { name, day } of sent().flatMap((envelope) => envelope.events)) {
      (namesByDay[day] ??= []).push(name);
    }
    expect(namesByDay).toEqual({
      '2026-12-05': ['install', 'active_day', 'active_week', 'active_month'],
      '2026-12-06': ['active_day'],
      '2026-12-07': ['active_day', 'active_week'],
      '2026-12-31': ['active_day', 'active_week'],
      '2027-01-01': ['active_day', 'active_month'],
      '2027-01-03': ['active_day'],
      '2027-01-04': ['active_day', 'active_week'],
      '2027-02-01': ['active_day', 'active_week', 'active_month'],
    });
  });

  test('do not go again for a day the clock comes back to', async () => {
    const { sent, useAt } = sharing(USAGE);
    const days = () => sent().flatMap((envelope) => envelope.events.map((event) => event.day));

    await useAt(2026, 11, 31, 8);
    await useAt(2026, 11, 30, 8);
    await useAt(2026, 10, 30, 8);
    await useAt(2026, 11, 31, 20);
    expect(new Set(days())).toEqual(new Set(['2026-12-31']));
    expect(days()).toHaveLength(4);

    await useAt(2027, 0, 1, 8);
    expect(days().slice(4)).toEqual(['2027-01-01', '2027-01-01']);
  });

  test('go once for a day lived twice, flying west across the date line', async () => {
    const { sent, useAt } = sharing(USAGE, { installDay: '2026-12-01' });
    const pinged = () =>
      sent().flatMap((envelope) =>
        envelope.events.flatMap((event) =>
          event.name === 'active_day' ? [[event.day, event.fields.daysSinceInstall]] : [],
        ),
      );

    await useAt(2026, 11, 6, 1);
    await useAt(2026, 11, 5, 8);
    await useAt(2026, 11, 6, 8);
    await useAt(2026, 11, 7, 8);

    expect(pinged()).toEqual([
      ['2026-12-06', '5'],
      ['2026-12-07', '6'],
    ]);
  });
});

describe('Days since install', () => {
  const activeDays = (envelopes: Envelope[]) =>
    envelopes.flatMap((envelope) =>
      envelope.events.flatMap((event) => (event.name === 'active_day' ? [event.fields] : [])),
    );

  test.each([
    ['2026-12-05', '0'],
    ['2026-12-04', '1'],
    ['2026-11-05', '30'],
    ['2026-11-04', '31-60'],
    ['2026-10-06', '31-60'],
    ['2026-10-05', '61-90'],
    ['2026-09-06', '61-90'],
    ['2026-09-05', '91-180'],
    ['2026-06-08', '91-180'],
    ['2026-06-07', '181-365'],
    ['2025-12-05', '181-365'],
    ['2025-12-04', '366+'],
    ['2019-03-01', '366+'],
    ['2026-12-09', '0'],
  ])('installed on %j, read %j on 2026-12-05', async (installDay, daysSinceInstall) => {
    const { sharer, sent } = sharing(USAGE, { installDay });

    await sharer.startSession();
    await sharer.flush();

    expect(activeDays(sent())).toEqual([expect.objectContaining({ daysSinceInstall })]);
  });

  test('count calendar days, whatever hour the clocks changed in between', async () => {
    const { sharer, clock, sent } = sharing(USAGE, { installDay: '2026-09-26' });

    clock.now = new Date(2026, 8, 28, 0, 30);
    await sharer.startSession();
    await sharer.flush();

    expect(activeDays(sent())).toEqual([expect.objectContaining({ daysSinceInstall: '2' })]);
  });

  test('count from the day the Garden was made, however later usage came to be shared', async () => {
    const { sharer, clock, garden, sent } = sharing();
    await sharer.startSession();
    await sharer.flush();

    clock.now = new Date(2026, 11, 8, 9);
    garden.plantCount = 2;
    sharer.shareUsage(true);
    await sharer.startSession();
    await sharer.flush();

    expect(sent()[0].events.map(({ name, day }) => [name, day])).toEqual([
      ['install', '2026-12-08'],
      ['active_day', '2026-12-08'],
      ['active_week', '2026-12-08'],
      ['active_month', '2026-12-08'],
    ]);
    expect(activeDays(sent())).toEqual([
      expect.objectContaining({ daysSinceInstall: '3', plants: '2-3' }),
    ]);
    expect(JSON.stringify(sent())).not.toContain('2026-12-05');
  });

  test('drop the install day an earlier build kept', async () => {
    const { sharer, states } = sharing({
      ...USAGE,
      installDay: '2026-09-26',
    } as Partial<SharingState>);

    expect(sharer.state()).toEqual({ ...SHARING_OFF, ...USAGE });
    expect(sharer.state()).not.toHaveProperty('installDay');
    expect(states).toEqual([sharer.state()]);
    expect(states[0]).not.toHaveProperty('installDay');
  });

  test('read "pre" where the day the Garden was made cannot be read, and send no install', async () => {
    const { sharer, clock, sent } = sharing(USAGE, { installDay: null });

    await sharer.startSession();
    await sharer.flush();
    clock.now = new Date(2026, 11, 6, 8);
    await sharer.startSession();
    await sharer.flush();

    expect(sent().map((envelope) => envelope.events.map((event) => event.name))).toEqual([
      ['active_day', 'active_week', 'active_month'],
      ['active_day'],
    ]);
    expect(activeDays(sent())).toEqual([
      expect.objectContaining({ daysSinceInstall: 'pre' }),
      expect.objectContaining({ daysSinceInstall: 'pre' }),
    ]);
  });
});

describe('The plants an active day carries', () => {
  test.each([
    [0, '0'],
    [1, '1'],
    [2, '2-3'],
    [3, '2-3'],
    [4, '4-6'],
    [6, '4-6'],
    [7, '7-10'],
    [10, '7-10'],
    [11, '11-20'],
    [20, '11-20'],
    [21, '21-50'],
    [50, '21-50'],
    [51, '51+'],
    [400, '51+'],
  ])(
    '%j plants read %j, with the Daily Digest and the Season months as they are',
    async (plantCount, bucket) => {
      const { sharer, garden, sent } = sharing(USAGE, { installDay: '2026-12-01' });
      Object.assign(garden, {
        plantCount,
        digestOn: true,
        growingStartMonth: 9,
        growingEndMonth: 4,
      });

      await sharer.startSession();
      await sharer.flush();

      expect(sent()[0].events[1]).toEqual({
        name: 'active_day',
        day: '2026-12-05',
        fields: {
          daysSinceInstall: '4',
          plants: bucket,
          digestOn: true,
          growingStartMonth: 9,
          growingEndMonth: 4,
        },
      });
    },
  );
});

describe('A session', () => {
  const PINGED: Partial<SharingState> = {
    ...USAGE,
    lastActiveDay: '2026-12-05',
  };
  const sessions = (events: SharedEvent[]) =>
    events.flatMap((event) => (event.name === 'session' ? [event] : []));

  test('counts each screen’s views, from the screen it opened on until the app leaves', async () => {
    const { sharer, clock, sent } = sharing(PINGED);

    sharer.viewScreen('/(tabs)/(today)');
    void sharer.startSession();
    sharer.viewScreen('/plants/[id]');
    sharer.viewScreen('/plants/[id]/log');
    sharer.viewScreen('/plants/[id]');
    sharer.viewScreen('/(tabs)/(today)');
    clock.now = new Date(2026, 11, 5, 8, 0, 45);
    sharer.endSession();
    await sharer.flush();

    expect(sent()[0].events).toEqual([
      {
        name: 'session',
        day: '2026-12-05',
        fields: {
          views: ['/(tabs)/(today)=2', '/plants/[id]=2', '/plants/[id]/log=1'],
          duration: '30s-2min',
        },
      },
    ]);
  });

  test.each([
    [0, '<30s'],
    [29_999, '<30s'],
    [30_000, '30s-2min'],
    [119_999, '30s-2min'],
    [120_000, '2-10min'],
    [599_999, '2-10min'],
    [600_000, '>10min'],
    [3 * 24 * 60 * 60 * 1000, '>10min'],
    [-5 * 60 * 1000, '<30s'],
  ])('lasting %j ms reads %j', (lastedMs, duration) => {
    const { sharer, clock } = sharing(PINGED);

    void sharer.startSession();
    clock.now = new Date(NOW.getTime() + lastedMs);
    sharer.endSession();

    expect(sessions(sharer.state().queue).map((session) => session.fields.duration)).toEqual([
      duration,
    ]);
  });

  test('is one from the app coming forward to its leaving, dated by the day it began', () => {
    const { sharer, clock } = sharing(PINGED);
    sharer.viewScreen('/(tabs)/garden');

    clock.now = new Date(2026, 11, 5, 23, 59);
    void sharer.startSession();
    void sharer.startSession();
    clock.now = new Date(2026, 11, 6, 0, 3);
    sharer.endSession();
    sharer.endSession();
    sharer.viewScreen('/archived');
    void sharer.startSession();
    sharer.endSession();

    expect(sessions(sharer.state().queue)).toEqual([
      {
        name: 'session',
        day: '2026-12-05',
        fields: { views: ['/(tabs)/garden=1'], duration: '2-10min' },
      },
      { name: 'session', day: '2026-12-06', fields: { views: ['/archived=1'], duration: '<30s' } },
    ]);
  });

  test('is not recorded while usage is not shared, nor are the screens seen until then', async () => {
    const { sharer, clock, asker } = sharing({}, { installDay: '2026-12-01' });
    asker.answer = 'both';

    sharer.viewScreen('/(tabs)/garden');
    void sharer.startSession();
    sharer.viewScreen('/plants/new');
    sharer.endSession();
    expect(sharer.state().queue).toEqual([]);

    void sharer.startSession();
    sharer.viewScreen('/(tabs)/settings');
    clock.now = new Date(2026, 11, 5, 8, 20);
    await sharer.askOnce();
    sharer.viewScreen('/(tabs)/settings/sent');
    clock.now = new Date(2026, 11, 5, 8, 21);
    sharer.endSession();

    expect(sessions(sharer.state().queue)).toEqual([
      {
        name: 'session',
        day: '2026-12-05',
        fields: { views: ['/(tabs)/settings=1', '/(tabs)/settings/sent=1'], duration: '30s-2min' },
      },
    ]);
  });

  test('is dropped, with the Usage data that waits, when usage stops being shared', async () => {
    const { sharer, sent } = sharing({ ...SHARED, ...USAGE }, { installDay: '2026-12-01' });
    await sharer.startSession();
    await sharer.flush();
    sharer.endSession();
    void sharer.startSession();
    sharer.recordError('Could not import', new Error('damaged'), '/(tabs)/settings');
    expect(sharer.state().queue.map((event) => event.name)).toEqual(['session', 'error']);

    sharer.shareUsage(false);
    sharer.endSession();
    expect(sharer.state().queue.map((event) => event.name)).toEqual(['error']);

    await sharer.flush();
    expect(sent()[1].events.map((event) => event.name)).toEqual(['error']);
  });

  test('keeps a screen to a route’s characters, 30 screens and 999 views of each', () => {
    const { sharer } = sharing(PINGED);
    sharer.viewScreen('/plants/Monty the "plant"');
    void sharer.startSession();
    for (let count = 0; count < 600; count += 1) {
      sharer.viewScreen('/(tabs)/garden');
      sharer.viewScreen('/plants/[id]');
    }
    for (let count = 0; count < 40; count += 1) sharer.viewScreen(`/screen${count}`);
    sharer.viewScreen('/(tabs)/garden');
    sharer.endSession();

    const [{ views }] = sessions(sharer.state().queue).map((session) => session.fields);
    expect(views).toHaveLength(30);
    expect(views.slice(0, 4)).toEqual([
      '/plants/Monty_the__plant_=1',
      '/(tabs)/garden=601',
      '/plants/[id]=600',
      '/screen0=1',
    ]);

    void sharer.startSession();
    for (let count = 0; count < 1200; count += 1) {
      sharer.viewScreen('/plants/[id]');
      sharer.viewScreen('/(tabs)/garden');
    }
    sharer.endSession();
    expect(sessions(sharer.state().queue)[1].fields.views).toEqual([
      '/(tabs)/garden=999',
      '/plants/[id]=999',
    ]);
  });
});

describe('A feature event', () => {
  test('waits with its local day while usage is shared, until Share usage goes off', () => {
    const { sharer } = sharing(USAGE);

    sharer.recordUsage('plant_changed', { change: 'archive' });
    expect(sharer.state().queue).toEqual([
      { name: 'plant_changed', day: '2026-12-05', fields: { change: 'archive' } },
    ]);

    sharer.shareUsage(false);
    expect(sharer.state().queue).toEqual([]);
  });

  test('is not kept while usage is not shared', () => {
    const { sharer, states } = sharing(SHARED);

    sharer.recordUsage('plant_changed', { change: 'archive' });
    expect(states).toEqual([]);
  });
});

describe('Care timing', () => {
  const NO_CARE = {
    water: { state: 'unscheduled' },
    fertilize: { state: 'unscheduled' },
    repot: { state: 'unscheduled' },
  } as const;
  const due = (daysOverdue: number): CareStatus => ({
    state: 'due',
    dueOn: '2026-12-05',
    daysOverdue,
  });

  test.each<[CareStatus, string]>([
    [{ state: 'upcoming', dueOn: '2026-12-09' }, 'early'],
    [due(0), 'due'],
    [due(1), 'overdue-1'],
    [due(2), 'overdue-2-3'],
    [due(3), 'overdue-2-3'],
    [due(4), 'overdue-4-7'],
    [due(7), 'overdue-4-7'],
    [due(8), 'overdue-8+'],
    [due(400), 'overdue-8+'],
    [{ state: 'unscheduled' }, 'unscheduled'],
    [{ state: 'paused', until: '2027-03-01' }, 'unscheduled'],
  ])('watering at %j is %s', (water, timing) => {
    expect(careTiming('water', { ...NO_CARE, water })).toBe(timing);
  });

  test('is each Care Type’s own', () => {
    const care = { ...NO_CARE, fertilize: due(5), repot: due(0) };
    expect(careTiming('water', care)).toBe('unscheduled');
    expect(careTiming('fertilize', care)).toBe('overdue-4-7');
    expect(careTiming('repot', care)).toBe('due');
  });

  test('is watering’s for a Soil check, and none for a Note or a plant out of care', () => {
    const care = { ...NO_CARE, water: due(2) };
    expect(careTiming('soilCheck', care)).toBe('overdue-2-3');
    expect(careTiming('note', care)).toBe('unscheduled');
    expect(careTiming('note', undefined)).toBe('unscheduled');
  });
});

describe('Search results', () => {
  test.each([
    [0, '0'],
    [1, '1'],
    [2, '2-5'],
    [5, '2-5'],
    [6, '6+'],
    [458, '6+'],
  ])('%d found is %s', (found, results) => {
    expect(searchResultsBucket(found)).toBe(results);
  });
});

describe('The consent version', () => {
  test('stays as agreed when a switch goes off, and is the current one for a switch turned on', () => {
    const { sharer } = sharing({ usageShared: true, crashReportsShared: true, consentVersion: 0 });

    sharer.shareUsage(false);
    expect(sharer.state().consentVersion).toBe(0);

    sharer.shareUsage(true);
    expect(sharer.state().consentVersion).toBe(1);
  });

  test('is the current one once the ask is answered with something shared', async () => {
    const { sharer, asker } = sharing({ crashReportsShared: true, consentVersion: 0 });
    asker.answer = 'crashReports';

    await sharer.askOnce();

    expect(sharer.state().consentVersion).toBe(1);
  });
});

describe('The ask', () => {
  test('comes once, however often a plant is saved or care is logged', async () => {
    const { sharer, asker } = sharing();

    await Promise.all([sharer.askOnce(), sharer.askOnce()]);
    expect(asker.timesAsked).toBe(1);

    await sharer.askOnce();
    expect(asker.timesAsked).toBe(1);

    const relaunched = sharing(sharer.state());
    await relaunched.sharer.askOnce();
    expect(relaunched.asker.timesAsked).toBe(0);
  });

  test.each([
    ['both', { usageShared: true, crashReportsShared: true, consentVersion: 1 }],
    ['crashReports', { usageShared: false, crashReportsShared: true, consentVersion: 1 }],
    ['none', { usageShared: false, crashReportsShared: false, consentVersion: 0 }],
  ] as const)('answered %j, sets the switches it names', async (answer, switches) => {
    const { sharer, asker, states } = sharing();
    asker.answer = answer;

    await sharer.askOnce();

    expect(sharer.state()).toEqual({ ...SHARING_OFF, asked: true, ...switches });
    expect(states.at(-1)).toEqual(sharer.state());
  });

  test('has what goes carry the version of the words it was answered under', async () => {
    const { sharer, asker, sent } = sharing();
    asker.answer = 'crashReports';

    await sharer.askOnce();
    sharer.recordError('Could not import', new Error('This export is damaged'), '/(tabs)/settings');
    await sharer.flush();

    expect(sent()[0].consentVersion).toBe(1);
  });

  test('answered "none", deletes the Crash reports a switch turned on by hand had waiting', async () => {
    const { sharer, asker, bodies } = sharing(SHARED);
    sharer.recordError('Could not import', new Error('This export is damaged'), '/(tabs)/settings');
    asker.answer = 'none';

    await sharer.askOnce();
    expect(sharer.state()).toEqual({ ...SHARING_OFF, asked: true, consentVersion: 1 });

    sharer.shareCrashReports(true);
    sharer.recordCrash('fatal', new Error('gone'), '/(tabs)/(today)');
    expect(sharer.state().queue[0].fields).toMatchObject({ lastEventNames: [] });

    sharer.shareCrashReports(false);
    await sharer.flush();
    expect(bodies).toEqual([]);
  });
});

describe('See what’s sent', () => {
  test('shows the batch that waits as it will go, and the last one sent as it went', async () => {
    const { sharer, bodies, states } = sharing(SHARED);
    expect(sharer.waiting()).toBeNull();
    expect(sharer.state().lastSent).toBeNull();

    sharer.recordError('Could not import', new Error('This export is damaged'), '/(tabs)/settings');
    const waiting = sharer.waiting();
    expect(sharer.state().lastSent).toBeNull();

    await sharer.flush();
    expect(bodies).toEqual([waiting]);
    expect(sharer.waiting()).toBeNull();
    expect(states.at(-1)?.lastSent).toBe(bodies[0]);

    sharer.shareCrashReports(false);
    expect(states.at(-1)?.lastSent).toBe(bodies[0]);
  });

  test('shows a batch the collector could not take as waiting still, not as sent', async () => {
    const { sharer, collector, bodies } = sharing(SHARED);
    sharer.recordError('Could not import', new Error('This export is damaged'), '/(tabs)/settings');

    collector.answer = 503;
    await sharer.flush();

    expect(sharer.waiting()).toBe(bodies[0]);
    expect(sharer.state().lastSent).toBeNull();
  });

  test('sends a queue that was kept without a batch id', async () => {
    const earlier = sharing(SHARED).sharer;
    earlier.recordError('Could not import', new Error('damaged'), '/(tabs)/settings');
    const { sharer, sent, states } = sharing({ ...earlier.state(), batchId: null });
    expect(states).toEqual([]);

    await sharer.flush();

    expect(alerts(sent()[0].events)).toEqual(['Could not import']);
    expect(batchProblem(sent()[0])).toBeNull();
  });

  test('keeps a crash recorded before crypto.randomUUID is there, and sends it once it is', async () => {
    const installed = globalThis.crypto;
    const { sharer, sent } = sharing(SHARED);

    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
    try {
      sharer.recordCrash('fatal', new Error('gone'), '');
    } finally {
      Object.defineProperty(globalThis, 'crypto', { value: installed, configurable: true });
    }
    expect(sharer.state().queue).toHaveLength(1);
    expect(sharer.waiting()).toBeNull();

    await sharer.flush();
    expect(batchProblem(sent()[0])).toBeNull();
  });

  test('shows the next 200 as waiting once a batch has gone', async () => {
    const { sharer, bodies } = sharing(SHARED);
    for (let count = 0; count < 250; count += 1) sharer.recordError('Could not pair', '', '');

    await sharer.flush();
    const waiting = sharer.waiting();
    expect(JSON.parse(waiting ?? '').events).toHaveLength(50);

    await sharer.flush();
    expect(bodies[1]).toBe(waiting);
  });
});

describe('Erase all data', () => {
  test('turns both switches off, deletes what waits and has the ask come again', async () => {
    const { sharer, asker, collector, bodies, signals, sent } = sharing();
    asker.answer = 'both';
    await sharer.askOnce();
    await sharer.startSession();
    sharer.recordError('Could not import', new Error('This export is damaged'), '/(tabs)/settings');
    await sharer.flush();
    sharer.recordError('Could not export', new Error('No space left'), '/(tabs)/settings');

    collector.during = () => sharer.erase(0);
    await sharer.flush();
    expect(signals[1].aborted).toBe(true);
    sharer.endSession();
    expect(sharer.state()).toEqual({
      ...SHARING_OFF,
      lastActiveDay: '2026-12-05',
      lastSent: bodies[2],
    });

    await sharer.flush();
    expect(sent().map((envelope) => envelope.events.map((event) => event.name))[2]).toEqual([
      'erase_all',
    ]);
    expect(bodies).toHaveLength(3);

    await sharer.askOnce();
    expect(asker.timesAsked).toBe(2);
    sharer.recordCrash('fatal', new Error('gone'), '/(tabs)/(today)');
    expect(sharer.state().queue[0].fields).toMatchObject({ lastEventNames: [] });
  });

  test('leaves the install as it was: no second install, no second ping that day', async () => {
    const { sharer, asker, clock, sent } = sharing({}, { installDay: '2026-12-01' });
    const names = () => sent().map((envelope) => envelope.events.map((event) => event.name));
    asker.answer = 'both';
    await sharer.askOnce();
    await sharer.startSession();
    await sharer.flush();
    expect(names()).toEqual([['install', 'active_day', 'active_week', 'active_month']]);

    sharer.erase(0);
    await sharer.askOnce();
    await sharer.startSession();
    await sharer.flush();
    expect(names().slice(1)).toEqual([['erase_all']]);

    clock.now = new Date(2026, 11, 6, 8);
    await sharer.startSession();
    await sharer.flush();
    expect(names()[2]).toEqual(['active_day']);
    expect(sent()[2].events[0].fields).toMatchObject({ daysSinceInstall: '5' });
  });

  test('sends how it went as a last batch of its own, which See what’s sent then shows', async () => {
    const { sharer, bodies, sent } = sharing(USAGE);
    sharer.recordUsage('plant_changed', { change: 'archive' });

    sharer.erase(8);
    await sharer.flush();
    expect(sent().map((envelope) => envelope.events)).toEqual([
      [{ name: 'erase_all', day: '2026-12-05', fields: { outcome: 'ok', plants: '7-10' } }],
    ]);
    expect(sent()[0].consentVersion).toBe(CONSENT_VERSION);
    expect(sharer.state()).toEqual({ ...SHARING_OFF, lastSent: bodies[0] });
  });

  test('shows its batch as sent only once the collector has taken it', async () => {
    const { sharer, collector } = sharing(USAGE);
    collector.answer = 503;

    sharer.erase(8);
    await sharer.flush();
    expect(sharer.state()).toEqual(SHARING_OFF);
  });

  test('never shows its batch over one sent after it', async () => {
    const { sharer, collector, bodies } = sharing({ ...USAGE, lastActiveDay: '2026-12-05' });
    let answerErase = () => {};
    collector.answered = new Promise((resolve) => (answerErase = resolve));
    sharer.erase(8);

    sharer.shareUsage(true);
    sharer.recordUsage('plant_changed', { change: 'edit' });
    await sharer.flush();
    expect(sharer.state().lastSent).toBe(bodies[1]);

    answerErase();
    await sharer.flush();
    expect(sharer.state().lastSent).toBe(bodies[1]);
  });

  test('sends nothing while usage is not shared, or when the collector can’t be reached', async () => {
    const unshared = sharing(SHARED);
    unshared.sharer.erase(8);
    await unshared.sharer.flush();
    expect(unshared.bodies).toEqual([]);

    const offline = sharing(USAGE);
    offline.collector.offline = true;
    offline.sharer.erase(8);
    await offline.sharer.flush();
    expect(offline.sharer.state()).toEqual(SHARING_OFF);
  });
});

function recorded(error: unknown, screen = '/(tabs)/settings') {
  const { sharer } = sharing(SHARED);
  sharer.recordError('Could not import', error, screen);
  return errors(sharer.state().queue)[0];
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

describe('A crash', () => {
  test('is recorded with its kind and the error, scrubbed as an alert’s is', async () => {
    const { sharer, sent } = sharing(SHARED);
    const error = new TypeError('Cannot read property "nickname" of undefined');
    error.stack = [
      `TypeError: ${error.message}`,
      '    at PlantScreen (address at /private/var/containers/Bundle/Application/3F2B8C1E/GreenFriends.app/main.jsbundle:1:234567)',
    ].join('\n');

    sharer.recordCrash('render', error, '/plants/[id]');
    await sharer.flush();

    expect(sent()[0].events).toEqual([
      {
        name: 'crash',
        day: '2026-12-05',
        fields: {
          kind: 'render',
          name: 'TypeError',
          message: 'Cannot read property <quoted> of undefined',
          frames: ['PlantScreen@1:234567'],
          screen: '/plants/[id]',
          lastEventNames: [],
        },
      },
    ]);
  });

  test('carries the names of the 10 events before it, the oldest first', () => {
    const { sharer } = sharing(SHARED);
    const crashes = () =>
      sharer.state().queue.flatMap((event) => (event.name === 'crash' ? [event.fields] : []));

    sharer.recordError('Could not import', new Error('damaged'), '/(tabs)/settings');
    sharer.recordCrash('rejection', new Error('offline'), '/(tabs)/settings');
    for (let count = 0; count < 9; count += 1) sharer.recordError('Could not pair', '', '');
    sharer.recordCrash('fatal', new Error('gone'), '/(tabs)/(today)');
    sharer.recordCrash('fatal', new Error('gone again'), '/(tabs)/(today)');

    expect(crashes().map((crash) => crash.lastEventNames)).toEqual([
      ['error'],
      ['crash', ...Array(9).fill('error')],
      [...Array(9).fill('error'), 'crash'],
    ]);
  });

  test('carries the Usage data events before it too, but none from before crash reports were shared', async () => {
    const { sharer } = sharing(USAGE, { installDay: '2026-12-01' });
    const crashes = () =>
      sharer.state().queue.flatMap((event) => (event.name === 'crash' ? [event.fields] : []));
    await sharer.startSession();
    await sharer.flush();

    sharer.shareCrashReports(true);
    sharer.recordCrash('rejection', new Error('offline'), '/(tabs)/settings');
    sharer.endSession();
    sharer.recordCrash('fatal', new Error('gone'), '/(tabs)/(today)');

    expect(crashes().map((crash) => crash.lastEventNames)).toEqual([[], ['crash', 'session']]);
  });

  test('carries no Usage data event from before usage stopped being shared', async () => {
    const { sharer } = sharing({ ...SHARED, ...USAGE }, { installDay: '2026-12-01' });
    await sharer.startSession();
    sharer.recordError('Could not import', new Error('damaged'), '/(tabs)/settings');
    sharer.endSession();

    sharer.shareUsage(false);
    sharer.recordCrash('fatal', new Error('gone'), '/(tabs)/(today)');

    expect(sharer.state().queue.at(-1)?.fields).toMatchObject({ lastEventNames: ['error'] });
  });

  test('is not recorded while crash reports are not shared', async () => {
    const { sharer, bodies, states } = sharing();

    sharer.recordCrash('fatal', new Error('gone'), '/(tabs)/(today)');
    await sharer.flush();

    expect(sharer.state().queue).toEqual([]);
    expect(states).toEqual([]);
    expect(bodies).toEqual([]);
  });

  test('carries no name from before the switch went off, or from an earlier launch', () => {
    const { sharer } = sharing(SHARED);
    sharer.recordError('Could not import', new Error('damaged'), '/(tabs)/settings');

    const relaunched = sharing(sharer.state()).sharer;
    relaunched.recordCrash('fatal', new Error('gone'), '/(tabs)/(today)');
    expect(relaunched.state().queue.at(-1)?.fields).toMatchObject({ lastEventNames: [] });

    sharer.shareCrashReports(false);
    sharer.recordError('Could not import', new Error('damaged'), '/(tabs)/settings');
    sharer.shareCrashReports(true);
    sharer.recordCrash('fatal', new Error('gone'), '/(tabs)/(today)');
    expect(sharer.state().queue).toHaveLength(1);
    expect(sharer.state().queue[0].fields).toMatchObject({ lastEventNames: [] });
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
    expect(screens(queue)[0]).toBe('/1');
    expect(screens(queue)[499]).toBe('/500');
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
    expect(screens(queue).at(-1)).toBe('/screen199');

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
    expect(screens(sent()[0].events)[0]).toBe('/0');
    expect(screens(sent()[2].events)[49]).toBe('/449');
    expect(sharer.state().queue).toEqual([]);
  });
});

describe('The allowlist contract', () => {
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

  test('passes every error the app can record', async () => {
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

  test('passes every Usage data event the app can record', async () => {
    const installDays = [null, '2019-03-01', '2026-12-05', '2027-06-01'];
    const problems: (string | null)[] = [];
    for (const installDay of installDays) {
      for (const plantCount of [0, 1, 1e9]) {
        for (let month = 1; month <= 12; month += 1) {
          const { sharer, clock, garden, sent } = sharing(USAGE, { installDay });
          Object.assign(garden, {
            plantCount,
            digestOn: month % 2 === 0,
            growingStartMonth: month,
            growingEndMonth: 13 - month,
          });
          await sharer.startSession();
          sharer.viewScreen(`/${'[id]/'.repeat(40)} ?q=1`);
          for (let count = 0; count < 40; count += 1) sharer.viewScreen(`/Monty's "pot"/${count}`);
          clock.now = new Date(NOW.getTime() + plantCount * month * 1000);
          sharer.endSession();
          await sharer.flush();
          problems.push(...sent().map(batchProblem));
          expect(sent()[0].events.map((event) => event.name)).toEqual(
            expect.arrayContaining(['active_day', 'active_week', 'active_month', 'session']),
          );
        }
      }
    }

    expect(problems).toEqual(Array(installDays.length * 3 * 12).fill(null));
  });

  test('passes every feature event the app can record', async () => {
    const { sharer, sent } = sharing(USAGE);
    let recorded = 0;
    const record: typeof sharer.recordUsage = (name, fields) => {
      sharer.recordUsage(name, fields);
      recorded += 1;
    };
    const species = [...catalog.species.map(({ id }) => id), SPECIES_NONE];

    for (const [place, id] of species.entries()) {
      record('plant_added', { species: id, photo: PHOTO_SOURCES[place % PHOTO_SOURCES.length] });
      if (place % 100 === 0) await sharer.flush();
    }
    for (const change of PLANT_CHANGES) record('plant_changed', { change });
    for (const type of CARE_EVENT_TYPES) {
      for (const timing of CARE_TIMINGS) {
        record('care_logged', { type, timing, backdated: true, from: 'today' });
        record('care_logged', { type, timing, backdated: false, from: 'plant' });
      }
      for (const change of CARE_CHANGES) record('care_changed', { type, change });
      await sharer.flush();
    }
    for (const { id } of careGuides.profiles) record('guide_opened', { profile: id });
    for (const { id } of careGuides.symptoms) record('symptom_opened', { symptom: id });
    for (const outcome of SEARCH_OUTCOMES) {
      for (const resultCount of SEARCH_RESULT_STARTS) {
        record('species_search', { results: searchResultsBucket(resultCount), outcome });
      }
    }
    await sharer.flush();
    for (const name of ['export', 'import', 'erase_all'] as const) {
      for (const outcome of OUTCOMES) {
        for (const plantCount of PLANT_COUNT_STARTS) {
          record(name, { outcome, plants: plantsBucket(plantCount) });
        }
      }
    }
    record('digest_opened', {});
    while (sharer.state().queue.length > 0) await sharer.flush();

    expect(sent().flatMap((envelope) => envelope.events)).toHaveLength(recorded);
    expect(sent().map(batchProblem)).toEqual(sent().map(() => null));
  });

  test('passes the batch an erase sends', async () => {
    const { sharer, sent } = sharing(USAGE);
    sharer.erase(1e9);
    expect(sent().map(batchProblem)).toEqual([null]);
  });

  test('passes every crash the app can record', async () => {
    const { sharer, sent } = sharing(SHARED);
    for (const kind of CRASH_KINDS) {
      for (const error of thrown) sharer.recordCrash(kind, error, `/${'[id]/'.repeat(40)} ?q=1`);
      await sharer.flush();
    }

    expect(sent().map((envelope) => envelope.events.length)).toEqual(
      CRASH_KINDS.map(() => thrown.length),
    );
    expect(sent().at(-1)?.events.at(-1)?.fields).toMatchObject({
      lastEventNames: Array(10).fill('crash'),
    });
    expect(sent().map(batchProblem)).toEqual(CRASH_KINDS.map(() => null));
  });

  test('refuses a crash changed on its way', async () => {
    const { sharer, sent } = sharing(SHARED);
    sharer.recordError('Could not import', new Error('damaged'), '/(tabs)/settings');
    sharer.recordCrash('fatal', new Error('gone'), '/(tabs)/(today)');
    await sharer.flush();
    const [envelope] = sent();
    const [, crash] = envelope.events;
    const changed = (fields: object) =>
      batchProblem({ ...envelope, events: [{ ...crash, fields: { ...crash.fields, ...fields } }] });

    expect(changed({})).toBeNull();
    expect(changed({ kind: 'Monty' })).toBe('events[0].fields.kind');
    expect(changed({ alert: 'Could not import' })).toBe('events[0].fields.alert');
    expect(changed({ lastEventNames: ['watered Monty'] })).toBe('events[0].fields.lastEventNames');
    expect(changed({ lastEventNames: Array(11).fill('error') })).toBe(
      'events[0].fields.lastEventNames',
    );
    expect(changed({ lastEventNames: undefined })).toBe('events[0].fields.lastEventNames');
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
