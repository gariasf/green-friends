import { BATCH_MAX_EVENTS, batchProblem, type Envelope } from './allowlist';

function batch(): Envelope {
  return {
    schemaVersion: 1,
    consentVersion: 1,
    appVersion: '1.1.0',
    build: '4',
    channel: 'store',
    iosMajor: 27,
    language: 'ca',
    region: 'ES',
    batchId: '0b0e7c1e-4d5f-4a3b-9c2d-1e2f3a4b5c6d',
    events: [
      {
        name: 'error',
        day: '2026-12-05',
        fields: {
          alert: 'Could not import',
          name: 'Error',
          message: 'This file is not a Green Friends export',
          frames: ['importExport@1:234567', 'anonymous@1:99'],
          screen: '/(tabs)/settings',
        },
      },
    ],
  };
}

function changed(change: (envelope: any) => void): unknown {
  const envelope = batch();
  change(envelope);
  return envelope;
}

describe('The allowlist', () => {
  test('passes a batch holding an error', () => {
    expect(batchProblem(batch())).toBeNull();
  });

  test('refuses an event it does not name', () => {
    expect(batchProblem(changed((envelope) => (envelope.events[0].name = 'keystroke')))).toBe(
      'events[0].name',
    );
    expect(batchProblem(changed((envelope) => (envelope.events[0].name = 'toString')))).toBe(
      'events[0].name',
    );
  });

  test('refuses an extra field, on the envelope, the event or its fields', () => {
    expect(batchProblem(changed((envelope) => (envelope.installId = 'abc')))).toBe('installId');
    expect(batchProblem(changed((envelope) => (envelope.events[0].time = '09:41')))).toBe(
      'events[0].time',
    );
    expect(batchProblem(changed((envelope) => (envelope.events[0].fields.plant = 'Monty')))).toBe(
      'events[0].fields.plant',
    );
  });

  test('refuses a missing field', () => {
    expect(batchProblem(changed((envelope) => delete envelope.region))).toBe('region');
    expect(batchProblem(changed((envelope) => delete envelope.events[0].fields.screen))).toBe(
      'events[0].fields.screen',
    );
  });

  test('refuses a string too long', () => {
    expect(
      batchProblem(changed((envelope) => (envelope.events[0].fields.message = 'x'.repeat(161)))),
    ).toBe('events[0].fields.message');
    expect(
      batchProblem(
        changed((envelope) => (envelope.events[0].fields.frames = Array(31).fill('a@1:1'))),
      ),
    ).toBe('events[0].fields.frames');
  });

  test('refuses a value outside its enumeration', () => {
    expect(
      batchProblem(changed((envelope) => (envelope.events[0].fields.alert = 'Could not Monty'))),
    ).toBe('events[0].fields.alert');
    expect(batchProblem(changed((envelope) => (envelope.channel = 'beta')))).toBe('channel');
  });

  test('refuses a value of the wrong shape', () => {
    expect(batchProblem(changed((envelope) => (envelope.schemaVersion = 2)))).toBe('schemaVersion');
    expect(batchProblem(changed((envelope) => (envelope.events[0].day = '2026-12-05T09:41')))).toBe(
      'events[0].day',
    );
    expect(
      batchProblem(
        changed(
          (envelope) => (envelope.events[0].fields.frames = ['/var/mobile/main.jsbundle:1:2']),
        ),
      ),
    ).toBe('events[0].fields.frames');
    expect(
      batchProblem(changed((envelope) => (envelope.events[0].fields.message = 'one\ntwo'))),
    ).toBe('events[0].fields.message');
    expect(batchProblem(changed((envelope) => (envelope.batchId = 'my-phone')))).toBe('batchId');
  });

  test('passes a batch holding each Usage data event', () => {
    const usage = changed((envelope) => {
      envelope.events = [
        { name: 'install', day: '2026-12-05', fields: {} },
        {
          name: 'active_day',
          day: '2026-12-05',
          fields: {
            daysSinceInstall: '0',
            plants: '2-3',
            digestOn: true,
            growingStartMonth: 3,
            growingEndMonth: 10,
          },
        },
        { name: 'active_week', day: '2026-12-05', fields: {} },
        { name: 'active_month', day: '2026-12-05', fields: {} },
        {
          name: 'session',
          day: '2026-12-05',
          fields: { views: ['/(tabs)/(today)=2', '/plants/[id]/log=1'], duration: '30s-2min' },
        },
      ];
    });

    expect(batchProblem(usage)).toBeNull();
  });

  test.each([
    ['31-60', null],
    ['366+', null],
    ['pre', null],
    ['31', 'events[0].fields.daysSinceInstall'],
    ['2026-11-01', 'events[0].fields.daysSinceInstall'],
    [0, 'events[0].fields.daysSinceInstall'],
  ])('takes days since install as a bucket only: %j', (daysSinceInstall, problem) => {
    const activeDay = changed((envelope) => {
      envelope.events = [
        {
          name: 'active_day',
          day: '2026-12-05',
          fields: {
            daysSinceInstall,
            plants: '51+',
            digestOn: false,
            growingStartMonth: 1,
            growingEndMonth: 12,
          },
        },
      ];
    });

    expect(batchProblem(activeDay)).toBe(problem);
  });

  test('refuses a Usage data event changed on its way', () => {
    const activeDay = (change: object) =>
      changed((envelope) => {
        envelope.events = [
          {
            name: 'active_day',
            day: '2026-12-05',
            fields: {
              daysSinceInstall: '30',
              plants: '0',
              digestOn: true,
              growingStartMonth: 3,
              growingEndMonth: 10,
              ...change,
            },
          },
        ];
      });
    const session = (change: object) =>
      changed((envelope) => {
        envelope.events = [
          {
            name: 'session',
            day: '2026-12-05',
            fields: { views: ['/(tabs)/garden=1'], duration: '<30s', ...change },
          },
        ];
      });
    const install = (fields: object) =>
      changed((envelope) => {
        envelope.events = [{ name: 'install', day: '2026-12-05', fields }];
      });

    expect(batchProblem(activeDay({ plants: 3 }))).toBe('events[0].fields.plants');
    expect(batchProblem(activeDay({ plants: '3' }))).toBe('events[0].fields.plants');
    expect(batchProblem(activeDay({ digestOn: '09:00' }))).toBe('events[0].fields.digestOn');
    expect(batchProblem(activeDay({ growingStartMonth: 0 }))).toBe(
      'events[0].fields.growingStartMonth',
    );
    expect(batchProblem(activeDay({ growingEndMonth: 13 }))).toBe(
      'events[0].fields.growingEndMonth',
    );
    expect(batchProblem(activeDay({ plantNames: 'Monty' }))).toBe('events[0].fields.plantNames');
    expect(batchProblem(session({ duration: '47s' }))).toBe('events[0].fields.duration');
    expect(batchProblem(session({ views: ['/plants/Monty the plant=1'] }))).toBe(
      'events[0].fields.views',
    );
    expect(batchProblem(session({ views: ['/(tabs)/garden=1000'] }))).toBe(
      'events[0].fields.views',
    );
    expect(batchProblem(session({ views: ['/(tabs)/garden'] }))).toBe('events[0].fields.views');
    expect(batchProblem(session({ views: Array(31).fill('/archived=1') }))).toBe(
      'events[0].fields.views',
    );
    expect(batchProblem(install({ day: '2026-11-01' }))).toBe('events[0].fields.day');
  });

  test('refuses more events than a batch holds, and anything that is no batch', () => {
    const event = batch().events[0];
    expect(
      batchProblem(
        changed((envelope) => (envelope.events = Array(BATCH_MAX_EVENTS + 1).fill(event))),
      ),
    ).toBe('events');
    expect(batchProblem(changed((envelope) => (envelope.events = [])))).toBe('events');
    expect(batchProblem(null)).toBe('batch');
    expect(batchProblem([batch()])).toBe('batch');
    expect(batchProblem(changed((envelope) => (envelope.events[0] = null)))).toBe('events[0]');
  });
});
