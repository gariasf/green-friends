export const SCHEMA_VERSION = 1;
export const BATCH_MAX_BYTES = 64 * 1024;
export const BATCH_MAX_EVENTS = 200;
export const MESSAGE_MAX_CHARACTERS = 160;
export const ERROR_NAME_MAX_CHARACTERS = 40;
export const ERROR_MAX_FRAMES = 30;
export const SCREEN_MAX_CHARACTERS = 80;
export const CRASH_MAX_LAST_EVENT_NAMES = 10;
export const SESSION_MAX_SCREENS = 30;
export const SESSION_MAX_VIEWS = 999;

export const CHANNELS = ['store', 'owner'] as const;

export const ERROR_ALERTS = [
  'Could not add the plant',
  'Plant added without its photo',
  'Could not save the plant',
  'Could not add the photo',
  'Could not log it',
  'Could not save it',
  'Could not export',
  'Could not import',
  'Could not restore',
  'Could not reset sync',
  'Could not erase all data',
  'Could not pair',
] as const;

export type ErrorAlert = (typeof ERROR_ALERTS)[number];

export const CRASH_KINDS = ['fatal', 'rejection', 'render'] as const;

export type CrashKind = (typeof CRASH_KINDS)[number];

export const PRE_INSTALL = 'pre';

const DAILY_UNTIL_DAYS = 31;

// Labels and starts go place for place: a value's bucket is the last start it reaches.
export const DAYS_SINCE_INSTALL: readonly string[] = [
  ...Array.from(Array(DAILY_UNTIL_DAYS).keys(), String),
  '31-60',
  '61-90',
  '91-180',
  '181-365',
  '366+',
  PRE_INSTALL,
];
export const DAYS_SINCE_INSTALL_STARTS = [...Array(DAILY_UNTIL_DAYS).keys(), 31, 61, 91, 181, 366];

export const PLANT_COUNTS = ['0', '1', '2-3', '4-6', '7-10', '11-20', '21-50', '51+'] as const;
export const PLANT_COUNT_STARTS = [0, 1, 2, 4, 7, 11, 21, 51];

export const SESSION_DURATIONS = ['<30s', '30s-2min', '2-10min', '>10min'] as const;
export const SESSION_DURATION_STARTS_MS = [0, 30_000, 120_000, 600_000];

export const DUE_TIMINGS = [
  'due',
  'overdue-1',
  'overdue-2-3',
  'overdue-4-7',
  'overdue-8+',
] as const;
export const DUE_TIMING_STARTS_DAYS = [0, 1, 2, 4, 8];
export const CARE_TIMINGS = ['early', ...DUE_TIMINGS, 'unscheduled'] as const;

export type CareTiming = (typeof CARE_TIMINGS)[number];

export const SEARCH_RESULTS = ['0', '1', '2-5', '6+'] as const;
export const SEARCH_RESULT_STARTS = [0, 1, 2, 6];

export const SPECIES_NONE = 'none';
export const PHOTO_SOURCES = ['camera', 'library', 'none'] as const;
export const PLANT_CHANGES = ['edit', 'archive', 'unarchive', 'delete', 'photo', 'frame'] as const;
export const CARE_EVENT_TYPES = ['water', 'fertilize', 'repot', 'note', 'soilCheck'] as const;
export const CARE_LOGGED_FROM = ['today', 'plant'] as const;
export const CARE_CHANGES = ['edit', 'delete', 'undo'] as const;
export const SEARCH_OUTCOMES = ['picked', 'none', 'cancelled'] as const;
export const OUTCOMES = ['ok', 'error'] as const;

export type ThrownFields = { name: string; message: string; frames: string[]; screen: string };

export type ErrorEvent = {
  name: 'error';
  day: string;
  fields: { alert: ErrorAlert } & ThrownFields;
};

export type CrashEvent = {
  name: 'crash';
  day: string;
  fields: { kind: CrashKind } & ThrownFields & { lastEventNames: SharedEvent['name'][] };
};

export type FieldlessEvent = {
  name: 'install' | 'active_week' | 'active_month';
  day: string;
  fields: Record<string, never>;
};

export type ActiveDayEvent = {
  name: 'active_day';
  day: string;
  fields: {
    daysSinceInstall: string;
    plants: (typeof PLANT_COUNTS)[number];
    digestOn: boolean;
    growingStartMonth: number;
    growingEndMonth: number;
  };
};

export type SessionEvent = {
  name: 'session';
  day: string;
  fields: { views: string[]; duration: (typeof SESSION_DURATIONS)[number] };
};

type GardenOutcome = {
  outcome: (typeof OUTCOMES)[number];
  plants: (typeof PLANT_COUNTS)[number];
};

export type FeatureFields = {
  plant_added: { species: string; photo: (typeof PHOTO_SOURCES)[number] };
  plant_changed: { change: (typeof PLANT_CHANGES)[number] };
  care_logged: {
    type: (typeof CARE_EVENT_TYPES)[number];
    timing: CareTiming;
    backdated: boolean;
    from: (typeof CARE_LOGGED_FROM)[number];
  };
  care_changed: {
    type: (typeof CARE_EVENT_TYPES)[number];
    change: (typeof CARE_CHANGES)[number];
  };
  guide_opened: { profile: string };
  symptom_opened: { symptom: string };
  species_search: {
    results: (typeof SEARCH_RESULTS)[number];
    outcome: (typeof SEARCH_OUTCOMES)[number];
  };
  export: GardenOutcome;
  import: GardenOutcome;
  erase_all: GardenOutcome;
  digest_opened: Record<string, never>;
};

export type FeatureEvent = {
  [Name in keyof FeatureFields]: { name: Name; day: string; fields: FeatureFields[Name] };
}[keyof FeatureFields];

export type SharedEvent =
  ErrorEvent | CrashEvent | FieldlessEvent | ActiveDayEvent | SessionEvent | FeatureEvent;

export type Envelope = {
  schemaVersion: number;
  consentVersion: number;
  appVersion: string;
  build: string;
  channel: (typeof CHANNELS)[number];
  iosMajor: number;
  language: string;
  region: string;
  batchId: string;
  events: SharedEvent[];
};

type Check = (value: unknown) => boolean;
type Checks = Record<string, Check>;

const text =
  (pattern: RegExp, maxLength: number): Check =>
  (value) =>
    typeof value === 'string' && value.length <= maxLength && pattern.test(value);

const whole =
  (minimum: number, maximum: number): Check =>
  (value) =>
    Number.isInteger(value) && (value as number) >= minimum && (value as number) <= maximum;

const oneOf =
  (allowed: readonly unknown[]): Check =>
  (value) =>
    allowed.includes(value);

const list =
  (item: Check, maxItems: number): Check =>
  (value) =>
    Array.isArray(value) && value.length <= maxItems && value.every(item);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// The collector writes each map's values in this order: add at the end, never reorder or remove.
export const ENVELOPE_FIELDS: Checks = {
  schemaVersion: oneOf([SCHEMA_VERSION]),
  consentVersion: whole(1, 99),
  appVersion: text(/^\d+\.\d+\.\d+$/, 12),
  build: text(/^\d+$/, 6),
  channel: oneOf(CHANNELS),
  iosMajor: whole(1, 99),
  language: text(/^[a-z]{2,3}$/, 3),
  region: text(/^([A-Z]{2}|\d{3})$/, 3),
  batchId: text(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 36),
};

// Closed: crash's lastEventNames follows these, so a field added here would move its blob.
const THROWN_FIELDS: Checks = {
  name: text(/^[A-Za-z_$][\w$]*$/, ERROR_NAME_MAX_CHARACTERS),
  message: text(/^.*$/, MESSAGE_MAX_CHARACTERS),
  frames: list(text(/^[\w$.<>]+@\d+:\d+$/, 80), ERROR_MAX_FRAMES),
  screen: text(/^[\w()[\]/+-]*$/, SCREEN_MAX_CHARACTERS),
};

const BUNDLED_ID = text(/^[a-z][a-z-]*$/, 40);

const GARDEN_OUTCOME: Checks = { outcome: oneOf(OUTCOMES), plants: oneOf(PLANT_COUNTS) };

const isEventName: Check = (value) =>
  typeof value === 'string' && Object.hasOwn(EVENT_FIELDS, value);

export const EVENT_FIELDS: Record<string, Checks> = {
  error: { alert: oneOf(ERROR_ALERTS), ...THROWN_FIELDS },
  crash: {
    kind: oneOf(CRASH_KINDS),
    ...THROWN_FIELDS,
    lastEventNames: list(isEventName, CRASH_MAX_LAST_EVENT_NAMES),
  },
  install: {},
  active_day: {
    daysSinceInstall: oneOf(DAYS_SINCE_INSTALL),
    plants: oneOf(PLANT_COUNTS),
    digestOn: oneOf([true, false]),
    growingStartMonth: whole(1, 12),
    growingEndMonth: whole(1, 12),
  },
  active_week: {},
  active_month: {},
  session: {
    views: list(text(/^[\w()[\]/+-]*=\d{1,3}$/, SCREEN_MAX_CHARACTERS + 4), SESSION_MAX_SCREENS),
    duration: oneOf(SESSION_DURATIONS),
  },
  plant_added: {
    species: text(new RegExp(`^(Q\\d+|${SPECIES_NONE})$`), 16),
    photo: oneOf(PHOTO_SOURCES),
  },
  plant_changed: { change: oneOf(PLANT_CHANGES) },
  care_logged: {
    type: oneOf(CARE_EVENT_TYPES),
    timing: oneOf(CARE_TIMINGS),
    backdated: oneOf([true, false]),
    from: oneOf(CARE_LOGGED_FROM),
  },
  care_changed: { type: oneOf(CARE_EVENT_TYPES), change: oneOf(CARE_CHANGES) },
  guide_opened: { profile: BUNDLED_ID },
  symptom_opened: { symptom: BUNDLED_ID },
  species_search: { results: oneOf(SEARCH_RESULTS), outcome: oneOf(SEARCH_OUTCOMES) },
  export: GARDEN_OUTCOME,
  import: GARDEN_OUTCOME,
  erase_all: GARDEN_OUTCOME,
  digest_opened: {},
};

const EVENT_PARTS: Checks = {
  name: isEventName,
  day: text(/^\d{4}-\d{2}-\d{2}$/, 10),
  fields: isRecord,
};

function wrongKey(record: Record<string, unknown>, checks: Checks): string | undefined {
  return (
    Object.keys(record).find((key) => !Object.hasOwn(checks, key)) ??
    Object.keys(checks).find((key) => !checks[key](record[key]))
  );
}

function eventProblem(event: unknown, place: number): string | null {
  if (!isRecord(event)) return `events[${place}]`;
  const key = wrongKey(event, EVENT_PARTS);
  if (key !== undefined) return `events[${place}].${key}`;
  const fields = event.fields as Record<string, unknown>;
  const field = wrongKey(fields, EVENT_FIELDS[event.name as string]);
  return field === undefined ? null : `events[${place}].fields.${field}`;
}

export function batchProblem(batch: unknown): string | null {
  if (!isRecord(batch)) return 'batch';
  const { events, ...envelope } = batch;
  const key = wrongKey(envelope, ENVELOPE_FIELDS);
  if (key !== undefined) return key;
  if (!Array.isArray(events) || events.length === 0 || events.length > BATCH_MAX_EVENTS) {
    return 'events';
  }
  for (const [place, event] of events.entries()) {
    const problem = eventProblem(event, place);
    if (problem !== null) return problem;
  }
  return null;
}
