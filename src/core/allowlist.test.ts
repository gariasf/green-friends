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
