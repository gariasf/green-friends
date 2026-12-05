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

export const CONSENT_VERSION = 1;

const QUEUE_MAX_EVENTS = 500;

const UNSENT_BATCH_ID = '00000000-0000-0000-0000-000000000000';

export type SharingState = {
  crashReportsShared: boolean;
  consentVersion: number;
  queue: SharedEvent[];
  batchId: string | null;
};

export const SHARING_OFF: SharingState = {
  crashReportsShared: false,
  consentVersion: 0,
  queue: [],
  batchId: null,
};

export type Collector = { send(batch: string, signal: AbortSignal): Promise<number> };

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
  shareCrashReports(on: boolean): void;
  recordError(alert: ErrorAlert, error: unknown, screen: string): void;
  recordCrash(kind: CrashKind, error: unknown, screen: string): void;
  flush(): Promise<void>;
};

export function createSharing({
  collector,
  sender,
  state: initial,
  onState,
  now = () => new Date(),
}: {
  collector: Collector;
  sender: () => Sender;
  state: SharingState;
  onState: (state: SharingState) => void;
  now?: () => Date;
}): Sharing {
  let state = initial;
  let sending: Promise<void> | null = null;
  let upload: AbortController | null = null;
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

  const send = async () => {
    const batch = state.queue.slice(0, BATCH_MAX_EVENTS);
    if (!state.crashReportsShared || batch.length === 0) return;
    // Kept until the batch lands: sent twice, it carries one id, so its copy can be dropped.
    const batchId = state.batchId ?? crypto.randomUUID();
    if (state.batchId === null) set({ batchId });
    upload = new AbortController();
    let httpStatus: number;
    try {
      httpStatus = await collector.send(envelope(batch, batchId), upload.signal);
    } catch {
      return;
    }
    if (httpStatus === 408 || httpStatus === 429 || httpStatus >= 500) return;
    set({ queue: state.queue.filter((event) => !batch.includes(event)), batchId: null });
  };

  const record = (event: SharedEvent) => {
    const queue = [...state.queue, event].slice(-QUEUE_MAX_EVENTS);
    while (new TextEncoder().encode(envelope(queue, UNSENT_BATCH_ID)).length > BATCH_MAX_BYTES) {
      queue.shift();
    }
    // A batch id names each event by its place: once the oldest go, the places are new.
    set({ queue, batchId: queue[0] === state.queue[0] ? state.batchId : null });
    lastEventNames = [...lastEventNames, event.name].slice(-CRASH_MAX_LAST_EVENT_NAMES);
  };

  return {
    state: () => state,
    shareCrashReports(on) {
      if (on) return set({ crashReportsShared: true, consentVersion: CONSENT_VERSION });
      upload?.abort();
      lastEventNames = [];
      set({ crashReportsShared: false, queue: [], batchId: null });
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
    flush() {
      return (sending ??= Promise.resolve()
        .then(send)
        .finally(() => (sending = null)));
    },
  };
}
