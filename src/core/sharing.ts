import {
  BATCH_MAX_BYTES,
  BATCH_MAX_EVENTS,
  CRASH_MAX_LAST_EVENT_NAMES,
  ERROR_MAX_FRAMES,
  ERROR_NAME_MAX_CHARACTERS,
  MESSAGE_MAX_CHARACTERS,
  SCHEMA_VERSION,
  SCREEN_MAX_CHARACTERS,
  type CrashKind,
  type Envelope,
  type ErrorAlert,
  type ThrownFields,
  type SharedEvent,
} from './allowlist';
import { localDay } from './dates';

export const COLLECTOR_URL = 'https://t.your-green-friends.com';

// The version of ASK's words: changing them takes a new one.
export const CONSENT_VERSION = 1;

export const ASK = {
  title: 'Help improve Green Friends?',
  message:
    "Share anonymous usage counts and crash reports. They never include your plants' names, notes, photos or anything you type. You can change this anytime in Settings.",
  answers: { both: 'Share both', crashReports: 'Only crash reports', none: "Don't share" },
} as const;

const QUEUE_MAX_EVENTS = 500;

const UNSENT_BATCH_ID = '00000000-0000-0000-0000-000000000000';

const CRASH_REPORT_EVENTS: readonly SharedEvent['name'][] = ['error', 'crash'];

export type SharingState = {
  asked: boolean;
  usageShared: boolean;
  crashReportsShared: boolean;
  consentVersion: number;
  queue: SharedEvent[];
  batchId: string | null;
  lastSent: string | null;
};

export const SHARING_OFF: SharingState = {
  asked: false,
  usageShared: false,
  crashReportsShared: false,
  consentVersion: 0,
  queue: [],
  batchId: null,
  lastSent: null,
};

export type Collector = { send(batch: string, signal: AbortSignal): Promise<number> };

export type SharingAnswer = 'both' | 'crashReports' | 'none';

export type Ask = () => Promise<SharingAnswer>;

export type Sender = Pick<
  Envelope,
  'appVersion' | 'build' | 'channel' | 'iosMajor' | 'language' | 'region'
>;

export function localeOf(
  preferredLanguage: string,
  appleLocale: string,
): Pick<Sender, 'language' | 'region'> {
  const region =
    /\brg=([a-z]{2})zzzz/.exec(appleLocale)?.[1].toUpperCase() ??
    /_([A-Z]{2}|\d{3})\b/.exec(appleLocale)?.[1];
  return {
    language: /^[a-z]{2,3}(?=-|$)/.exec(preferredLanguage)?.[0] ?? 'und',
    region: region ?? 'ZZ',
  };
}

const SCRUBS: [RegExp, string][] = [
  [/".*"|".*$|`.*`|`.*$|“.*”|“.*$|‘.*’|‘.*$/g, '<quoted>'],
  [/(^|[^\w])'(?:.*'(?!\w)|.*$)/g, '$1<quoted>'],
  [/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>'],
  [/\S+@\S+\.\S+/g, '<email>'],
  [/\S*[/\\]\S*/g, '<path>'],
  [/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>'],
  [/\d{1,2}:\d{2}(?::\d{2})?/g, '<time>'],
  [/\d{3,}/g, '<number>'],
];

const EXPO_CAUSE = '→ Caused by: ';

// Past the first line only Expo's causes: a failed query's second line lists the values typed.
function scrubMessage(message: string): string {
  const [firstLine, ...otherLines] = message.split(/[\n\r\u2028\u2029]+/);
  const kept = [firstLine, ...otherLines.filter((line) => line.startsWith(EXPO_CAUSE))].join(' ');
  return SCRUBS.reduce((text, [pattern, mark]) => text.replace(pattern, mark), kept)
    .trim()
    .slice(0, MESSAGE_MAX_CHARACTERS);
}

const FRAME = /^\s*at (?:(.*?) \()?.*?:(\d+):(\d+)\)?$/;

// From after the message: a stack opens with it, and a line of it can read as a frame.
function scrubFrames(stack: string, message: string): string[] {
  const messageAt = stack.indexOf(message);
  return (messageAt < 0 ? stack : stack.slice(messageAt + message.length))
    .split('\n')
    .flatMap((line) => {
      const [, name = '', row, column] = FRAME.exec(line) ?? [];
      const plainName = name.replace(/[^\w$.<>]/g, '_').slice(0, 60) || 'anonymous';
      return row === undefined ? [] : [`${plainName}@${row}:${column}`];
    })
    .slice(0, ERROR_MAX_FRAMES);
}

function thrownFields(error: unknown, screen: string): ThrownFields {
  const plainScreen = screen.replace(/[^\w()[\]/+-]/g, '_').slice(0, SCREEN_MAX_CHARACTERS);
  if (!(error instanceof Error)) {
    return { name: 'Error', message: scrubMessage(String(error)), frames: [], screen: plainScreen };
  }
  const name: unknown = error.name;
  const message = String(error.message);
  const plainName =
    typeof name === 'string' &&
    name.length <= ERROR_NAME_MAX_CHARACTERS &&
    /^[A-Za-z_$][\w$]*$/.test(name);
  return {
    name: plainName ? name : 'Error',
    message: scrubMessage(message),
    frames: scrubFrames(String(error.stack ?? ''), message),
    screen: plainScreen,
  };
}

export type Sharing = {
  state(): SharingState;
  shareUsage(on: boolean): void;
  shareCrashReports(on: boolean): void;
  askOnce(): Promise<void>;
  erase(): void;
  recordError(alert: ErrorAlert, error: unknown, screen: string): void;
  recordCrash(kind: CrashKind, error: unknown, screen: string): void;
  waiting(): string | null;
  flush(): Promise<void>;
};

export function createSharing({
  collector,
  ask,
  sender,
  state: initial,
  onState,
  now = () => new Date(),
}: {
  collector: Collector;
  ask: Ask;
  sender: () => Sender;
  state: SharingState;
  onState: (state: SharingState) => void;
  now?: () => Date;
}): Sharing {
  let state = initial;
  let sending: Promise<void> | null = null;
  let upload: AbortController | null = null;
  let asking = false;
  let lastEventNames: SharedEvent['name'][] = [];

  const set = (patch: Partial<SharingState>) => {
    state = { ...state, ...patch };
    onState(state);
  };

  const envelope = (events: SharedEvent[], batchId: string): string =>
    JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      consentVersion: state.consentVersion,
      ...sender(),
      batchId,
      events,
    } satisfies Envelope);

  // Hermes has no crypto until the app installs it at boot, after this is created: no id until then.
  const newBatchId = (): string | null => globalThis.crypto?.randomUUID?.() ?? null;

  // A batch id names each event by its place, so a batch sent twice can be told: new places, new id.
  const withBatchId = (queue: SharedEvent[]): Pick<SharingState, 'queue' | 'batchId'> => {
    if (queue.length === 0) return { queue, batchId: null };
    const placesKept = queue[0] === state.queue[0] && queue.length >= state.queue.length;
    return { queue, batchId: (placesKept ? state.batchId : null) ?? newBatchId() };
  };

  const nextBatch = () => state.queue.slice(0, BATCH_MAX_EVENTS);

  const waiting = (): string | null =>
    state.batchId === null ? null : envelope(nextBatch(), state.batchId);

  const send = async () => {
    if (state.queue.length > 0 && state.batchId === null) set(withBatchId(state.queue));
    const batch = nextBatch();
    const body = waiting();
    if (body === null || !(state.usageShared || state.crashReportsShared)) return;
    upload = new AbortController();
    const { signal } = upload;
    let httpStatus: number;
    try {
      httpStatus = await collector.send(body, signal);
    } catch {
      return;
    }
    if (signal.aborted || httpStatus === 408 || httpStatus === 429 || httpStatus >= 500) return;
    set({ ...withBatchId(state.queue.filter((event) => !batch.includes(event))), lastSent: body });
  };

  const record = (event: SharedEvent) => {
    const queue = [...state.queue, event].slice(-QUEUE_MAX_EVENTS);
    while (new TextEncoder().encode(envelope(queue, UNSENT_BATCH_ID)).length > BATCH_MAX_BYTES) {
      queue.shift();
    }
    set(withBatchId(queue));
    lastEventNames = [...lastEventNames, event.name].slice(-CRASH_MAX_LAST_EVENT_NAMES);
  };

  const choose = (
    choice: Partial<Pick<SharingState, 'asked' | 'usageShared' | 'crashReportsShared'>>,
  ) => {
    const { usageShared, crashReportsShared } = { ...state, ...choice };
    const queue = state.queue.filter((event) =>
      CRASH_REPORT_EVENTS.includes(event.name) ? crashReportsShared : usageShared,
    );
    const turnsOn =
      (usageShared && !state.usageShared) || (crashReportsShared && !state.crashReportsShared);
    const answersYes = choice.asked === true && (usageShared || crashReportsShared);
    if (queue.length < state.queue.length) upload?.abort();
    if (!crashReportsShared) lastEventNames = [];
    set({
      ...choice,
      consentVersion: turnsOn || answersYes ? CONSENT_VERSION : state.consentVersion,
      ...withBatchId(queue),
    });
  };

  return {
    state: () => state,
    shareUsage: (on) => choose({ usageShared: on }),
    shareCrashReports: (on) => choose({ crashReportsShared: on }),
    async askOnce() {
      if (state.asked || asking) return;
      asking = true;
      try {
        const answer = await ask();
        choose({
          asked: true,
          usageShared: answer === 'both',
          crashReportsShared: answer !== 'none',
        });
      } finally {
        asking = false;
      }
    },
    erase() {
      upload?.abort();
      lastEventNames = [];
      set(SHARING_OFF);
    },
    recordError(alert, error, screen) {
      if (!state.crashReportsShared) return;
      record({
        name: 'error',
        day: localDay(now()),
        fields: { alert, ...thrownFields(error, screen) },
      });
    },
    recordCrash(kind, error, screen) {
      if (!state.crashReportsShared) return;
      record({
        name: 'crash',
        day: localDay(now()),
        fields: { kind, ...thrownFields(error, screen), lastEventNames },
      });
    },
    waiting,
    flush() {
      return (sending ??= Promise.resolve()
        .then(send)
        .finally(() => (sending = null)));
    },
  };
}
