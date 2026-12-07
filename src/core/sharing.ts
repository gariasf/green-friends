import {
  BATCH_MAX_BYTES,
  BATCH_MAX_EVENTS,
  CRASH_MAX_LAST_EVENT_NAMES,
  DAYS_SINCE_INSTALL,
  DAYS_SINCE_INSTALL_STARTS,
  ERROR_MAX_FRAMES,
  ERROR_NAME_MAX_CHARACTERS,
  MESSAGE_MAX_CHARACTERS,
  DUE_TIMINGS,
  DUE_TIMING_STARTS_DAYS,
  PLANT_COUNTS,
  PLANT_COUNT_STARTS,
  PRE_INSTALL,
  SCHEMA_VERSION,
  SCREEN_MAX_CHARACTERS,
  SEARCH_RESULTS,
  SEARCH_RESULT_STARTS,
  SESSION_DURATIONS,
  SESSION_DURATION_STARTS_MS,
  SESSION_MAX_SCREENS,
  SESSION_MAX_VIEWS,
  type CareTiming,
  type CrashKind,
  type Envelope,
  type ErrorAlert,
  type FeatureEvent,
  type FeatureFields,
  type FieldlessEvent,
  type ThrownFields,
  type SharedEvent,
} from './allowlist';
import type { CareStatus } from './care';
import type { CareEventType } from './careLog';
import { daysBetween, isoWeek, localDay } from './dates';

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

function bucket<Label>(labels: readonly Label[], starts: readonly number[], value: number): Label {
  return labels[Math.max(0, starts.filter((start) => value >= start).length - 1)];
}

export function careTiming(
  type: CareEventType,
  care: Partial<Record<CareEventType, CareStatus>> | undefined,
): CareTiming {
  const status = care?.[type === 'soilCheck' ? 'water' : type];
  if (status?.state === 'upcoming') return 'early';
  if (status?.state !== 'due') return 'unscheduled';
  return bucket(DUE_TIMINGS, DUE_TIMING_STARTS_DAYS, status.daysOverdue);
}

export function plantsBucket(plantCount: number): (typeof PLANT_COUNTS)[number] {
  return bucket(PLANT_COUNTS, PLANT_COUNT_STARTS, plantCount);
}

export function searchResultsBucket(resultCount: number): (typeof SEARCH_RESULTS)[number] {
  return bucket(SEARCH_RESULTS, SEARCH_RESULT_STARTS, resultCount);
}

function untaken(httpStatus: number): boolean {
  return httpStatus === 408 || httpStatus === 429 || httpStatus >= 500;
}

export type SharingState = {
  asked: boolean;
  usageShared: boolean;
  crashReportsShared: boolean;
  consentVersion: number;
  lastActiveDay: string | null;
  queue: SharedEvent[];
  batchId: string | null;
  lastSent: string | null;
};

export const SHARING_OFF: SharingState = {
  asked: false,
  usageShared: false,
  crashReportsShared: false,
  consentVersion: 0,
  lastActiveDay: null,
  queue: [],
  batchId: null,
  lastSent: null,
};

export type Collector = { send(batch: string, signal: AbortSignal): Promise<number> };

export type GardenFacts = {
  installDay: string | null;
  plantCount: number;
  digestOn: boolean;
  growingStartMonth: number;
  growingEndMonth: number;
};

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

function lastActiveDayIn(events: SharedEvent[]): string | undefined {
  return events.flatMap((event) => (event.name === 'active_day' ? [event.day] : [])).pop();
}

function plainScreen(screen: string): string {
  return screen.replace(/[^\w()[\]/+-]/g, '_').slice(0, SCREEN_MAX_CHARACTERS);
}

function thrownFields(error: unknown, route: string): ThrownFields {
  const screen = plainScreen(route);
  if (!(error instanceof Error)) {
    return { name: 'Error', message: scrubMessage(String(error)), frames: [], screen };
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
    screen,
  };
}

export type Sharing = {
  state(): SharingState;
  shareUsage(on: boolean): void;
  shareCrashReports(on: boolean): void;
  askOnce(): Promise<void>;
  erase(plantCount: number): void;
  recordError(alert: ErrorAlert, error: unknown, screen: string): void;
  recordCrash(kind: CrashKind, error: unknown, screen: string): void;
  recordUsage<Name extends keyof FeatureFields>(name: Name, fields: FeatureFields[Name]): void;
  startSession(): Promise<void>;
  viewScreen(route: string): void;
  endSession(): void;
  waiting(): string | null;
  flush(): Promise<void>;
};

export function createSharing({
  collector,
  ask,
  garden,
  sender,
  state: initial,
  onState,
  now = () => new Date(),
}: {
  collector: Collector;
  ask: Ask;
  garden: () => Promise<GardenFacts>;
  sender: () => Sender;
  state: SharingState;
  onState: (state: SharingState) => void;
  now?: () => Date;
}): Sharing {
  const { installDay: earlierBuildInstallDay, ...stateWithoutInstallDay } =
    initial as SharingState & { installDay?: string };
  let state: SharingState = stateWithoutInstallDay;
  if (earlierBuildInstallDay !== undefined) onState(state);
  let sending: Promise<void> | null = null;
  let upload: AbortController | null = null;
  let asking = false;
  let lastEventNames: SharedEvent['name'][] = [];
  let pings = Promise.resolve();
  let currentScreen = '';
  let session: { startedAt: Date; views: Map<string, number> } | null = null;

  const set = (patch: Partial<SharingState>) => {
    const next = { ...state, ...patch };
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    state = next;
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
    if (signal.aborted || untaken(httpStatus)) return;
    const accepted = httpStatus >= 200 && httpStatus < 300;
    set({
      ...withBatchId(state.queue.filter((event) => !batch.includes(event))),
      lastSent: body,
      lastActiveDay: (accepted ? lastActiveDayIn(batch) : undefined) ?? state.lastActiveDay,
    });
  };

  const record = (events: SharedEvent[]) => {
    const queue = [...state.queue, ...events].slice(-QUEUE_MAX_EVENTS);
    while (new TextEncoder().encode(envelope(queue, UNSENT_BATCH_ID)).length > BATCH_MAX_BYTES) {
      queue.shift();
    }
    set(withBatchId(queue));
    if (!state.crashReportsShared) return;
    lastEventNames = [...lastEventNames, ...events.map((event) => event.name)].slice(
      -CRASH_MAX_LAST_EVENT_NAMES,
    );
  };

  const ping = async () => {
    const today = localDay(now());
    // ponytail: a clock set ahead then back pings nothing until that day comes; drop a mark more
    // than two days ahead (no time zone goes back further) if it shows in the counts.
    const owed = () => {
      const lastPinged = lastActiveDayIn(state.queue) ?? state.lastActiveDay;
      return state.usageShared && (lastPinged === null || today > lastPinged);
    };
    if (!owed()) return;
    const facts = await garden();
    if (!owed()) return;
    const { installDay } = facts;
    const lastPinged = lastActiveDayIn(state.queue) ?? state.lastActiveDay;
    const first = lastPinged === null;
    const fieldless = (name: FieldlessEvent['name']): FieldlessEvent => ({
      name,
      day: today,
      fields: {},
    });
    record([
      ...(first && installDay !== null ? [fieldless('install')] : []),
      {
        name: 'active_day',
        day: today,
        fields: {
          daysSinceInstall:
            installDay === null
              ? PRE_INSTALL
              : bucket(
                  DAYS_SINCE_INSTALL,
                  DAYS_SINCE_INSTALL_STARTS,
                  daysBetween(installDay, today),
                ),
          plants: plantsBucket(facts.plantCount),
          digestOn: facts.digestOn,
          growingStartMonth: facts.growingStartMonth,
          growingEndMonth: facts.growingEndMonth,
        },
      },
      ...(first || isoWeek(today) !== isoWeek(lastPinged) ? [fieldless('active_week')] : []),
      ...(first || today.slice(0, 7) !== lastPinged.slice(0, 7) ? [fieldless('active_month')] : []),
    ]);
  };

  const countView = () =>
    session?.views.set(currentScreen, (session.views.get(currentScreen) ?? 0) + 1);

  const startSession = () => {
    pings = pings.then(ping).catch(() => {});
    if (state.usageShared && !session) {
      session = { startedAt: now(), views: new Map() };
      countView();
    }
    return pings;
  };

  const choose = (
    choice: Partial<Pick<SharingState, 'asked' | 'usageShared' | 'crashReportsShared'>>,
  ) => {
    const { usageShared, crashReportsShared } = { ...state, ...choice };
    const queue = state.queue.filter((event) =>
      CRASH_REPORT_EVENTS.includes(event.name) ? crashReportsShared : usageShared,
    );
    const turnsUsageOn = usageShared && !state.usageShared;
    const turnsOn = turnsUsageOn || (crashReportsShared && !state.crashReportsShared);
    const answersYes = choice.asked === true && (usageShared || crashReportsShared);
    if (queue.length < state.queue.length) upload?.abort();
    if (!crashReportsShared) lastEventNames = [];
    if (!usageShared) {
      session = null;
      lastEventNames = lastEventNames.filter((name) => CRASH_REPORT_EVENTS.includes(name));
    }
    set({
      ...choice,
      consentVersion: turnsOn || answersYes ? CONSENT_VERSION : state.consentVersion,
      ...withBatchId(queue),
    });
    if (turnsUsageOn) void startSession();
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
    erase(plantCount) {
      const erased: FeatureEvent = {
        name: 'erase_all',
        day: localDay(now()),
        fields: { outcome: 'ok', plants: plantsBucket(plantCount) },
      };
      const batchId = state.usageShared ? newBatchId() : null;
      const erasedBatch = batchId === null ? null : envelope([erased], batchId);
      upload?.abort();
      lastEventNames = [];
      session = null;
      set({ ...SHARING_OFF, lastActiveDay: state.lastActiveDay });
      if (erasedBatch === null) return;
      // Past the queue: with the switches off, nothing recorded would be kept or sent.
      void collector.send(erasedBatch, new AbortController().signal).then(
        (httpStatus) => {
          if (!untaken(httpStatus) && state.lastSent === null) set({ lastSent: erasedBatch });
        },
        () => {},
      );
    },
    recordError(alert, error, screen) {
      if (!state.crashReportsShared) return;
      record([
        {
          name: 'error',
          day: localDay(now()),
          fields: { alert, ...thrownFields(error, screen) },
        },
      ]);
    },
    recordCrash(kind, error, screen) {
      if (!state.crashReportsShared) return;
      record([
        {
          name: 'crash',
          day: localDay(now()),
          fields: { kind, ...thrownFields(error, screen), lastEventNames },
        },
      ]);
    },
    recordUsage(name, fields) {
      if (!state.usageShared) return;
      record([{ name, day: localDay(now()), fields } as FeatureEvent]);
    },
    startSession,
    viewScreen(route) {
      currentScreen = plainScreen(route);
      countView();
    },
    endSession() {
      if (!session) return;
      const { startedAt, views } = session;
      session = null;
      record([
        {
          name: 'session',
          day: localDay(startedAt),
          fields: {
            views: [...views]
              .slice(0, SESSION_MAX_SCREENS)
              .map(([viewed, count]) => `${viewed}=${Math.min(count, SESSION_MAX_VIEWS)}`),
            duration: bucket(
              SESSION_DURATIONS,
              SESSION_DURATION_STARTS_MS,
              now().getTime() - startedAt.getTime(),
            ),
          },
        },
      ]);
    },
    waiting,
    flush() {
      return (sending ??= Promise.resolve()
        .then(send)
        .finally(() => (sending = null)));
    },
  };
}
