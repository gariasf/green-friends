import Constants from 'expo-constants';
import { Directory, File, Paths, UploadType } from 'expo-file-system';
import * as Notifications from 'expo-notifications';
import { useSegments } from 'expo-router';
import { useEffect, useSyncExternalStore } from 'react';
import { Alert, AppState, Platform, Settings } from 'react-native';

import type { CrashKind, ErrorAlert, FeatureFields } from '@/src/core/allowlist';
import type { PlantCare } from '@/src/core/care';
import type { CareEventType } from '@/src/core/careLog';
import { localDay } from '@/src/core/dates';
import { listPlants } from '@/src/core/plants';
import { getSettings } from '@/src/core/settings';
import {
  ASK,
  COLLECTOR_URL,
  SHARING_OFF,
  careTiming,
  createSharing,
  localeOf,
  plantsBucket,
  type Ask,
  type Collector,
  type GardenFacts,
  type Sender,
  type SharingState,
} from '@/src/core/sharing';
import { databaseFile, db } from '@/src/db/client';
import { HAS_APP_TOKEN } from '@/src/ui/appToken';
import { DIGEST_ID_PREFIX } from '@/src/ui/useDigests';

// A development build never reaches the collector: its batches go to `wrangler dev` only.
const BATCH_URL = `${__DEV__ ? 'http://localhost:8787' : COLLECTOR_URL}/v1/batch`;

// A file, not a table: an Export must not carry it, and a reinstall starts with sharing off.
const stateFile = new File(Paths.document, 'sharing.json');

function storedState(): SharingState {
  try {
    if (!stateFile.exists) return SHARING_OFF;
    return { ...SHARING_OFF, ...JSON.parse(stateFile.textSync()) };
  } catch {
    return SHARING_OFF;
  }
}

function sender(): Sender {
  const [preferredLanguage = ''] = (Settings.get('AppleLanguages') as string[] | undefined) ?? [];
  return {
    appVersion: Constants.expoConfig?.version ?? '0.0.0',
    build: Constants.expoConfig?.ios?.buildNumber ?? '0',
    channel: HAS_APP_TOKEN ? 'owner' : 'store',
    iosMajor: Number.parseInt(String(Platform.Version), 10),
    ...localeOf(String(preferredLanguage), String(Settings.get('AppleLocale') ?? '')),
  };
}

// Emptied at launch: an earlier run's waiting upload is out of reach here, but for its file.
const batchFolder = new Directory(Paths.cache, 'sharing');
if (batchFolder.exists) batchFolder.delete();

const collector: Collector = {
  // From a file through a background session: a batch sent as the app leaves still lands.
  async send(batch, signal) {
    if (!batchFolder.exists) batchFolder.create();
    const file = new File(batchFolder, `batch-${Date.now()}.json`);
    file.writeSync(batch);
    try {
      const { status } = await file.upload(BATCH_URL, {
        httpMethod: 'POST',
        uploadType: UploadType.BINARY_CONTENT,
        headers: { 'Content-Type': 'application/json' },
        sessionType: 'background',
        signal,
      });
      return status;
    } finally {
      if (file.exists) file.delete();
    }
  },
};

const ask: Ask = () =>
  new Promise((resolve) =>
    Alert.alert(ASK.title, ASK.message, [
      { text: ASK.answers.both, onPress: () => resolve('both') },
      { text: ASK.answers.crashReports, onPress: () => resolve('crashReports') },
      { text: ASK.answers.none, style: 'cancel', onPress: () => resolve('none') },
    ]),
  );

function databaseDay(): string | null {
  try {
    const { creationTime } = databaseFile.info();
    return creationTime ? localDay(new Date(creationTime)) : null;
  } catch {
    return null;
  }
}

async function garden(): Promise<GardenFacts> {
  const { growingStartMonth, growingEndMonth } = getSettings(db);
  const { granted } = await Notifications.getPermissionsAsync();
  return {
    installDay: databaseDay(),
    plantCount: listPlants(db).length,
    digestOn: granted,
    growingStartMonth,
    growingEndMonth,
  };
}

const listeners = new Set<() => void>();

export const sharing = createSharing({
  collector,
  ask,
  garden,
  sender,
  state: storedState(),
  onState(state) {
    stateFile.writeSync(JSON.stringify(state));
    listeners.forEach((listener) => listener());
  },
});

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSharingState(): SharingState {
  return useSyncExternalStore(subscribe, sharing.state);
}

let screen = '';

const routeOf = (segments: string[]) => `/${segments.join('/')}`;

function quietly(record: () => void): void {
  try {
    record();
  } catch {
    // What can't be kept must not stop what it came from: an alert, a failure, the app leaving.
  }
}

export function recordError(alert: ErrorAlert, error: unknown): void {
  quietly(() => sharing.recordError(alert, error, screen));
}

export function recordCrash(kind: CrashKind, error: unknown, segments?: string[]): void {
  quietly(() => sharing.recordCrash(kind, error, segments ? routeOf(segments) : screen));
}

export function recordUsage<Name extends keyof FeatureFields>(
  name: Name,
  fields: FeatureFields[Name],
): void {
  quietly(() => sharing.recordUsage(name, fields));
}

// The care as it stood before the log: read after it, nothing is due.
export function recordCareLogged(
  type: CareEventType,
  care: PlantCare['care'] | undefined,
  from: FeatureFields['care_logged']['from'],
  backdated = false,
): void {
  recordUsage('care_logged', { type, timing: careTiming(type, care), backdated, from });
}

export function recordGardenOutcome(
  name: 'export' | 'import' | 'erase_all',
  outcome: FeatureFields['export']['outcome'],
  plantCount?: number,
): void {
  quietly(() =>
    sharing.recordUsage(name, {
      outcome,
      plants: plantsBucket(plantCount ?? listPlants(db).length),
    }),
  );
}

const reactNativeHandler = ErrorUtils.getGlobalHandler();
// Recorded before the hand-over: React Native's handler ends the app on a fatal error.
ErrorUtils.setGlobalHandler((error, isFatal) => {
  if (isFatal) recordCrash('fatal', error);
  reactNativeHandler(error, isFatal);
});

type RejectionTracking = {
  enablePromiseRejectionTracker?(options: {
    allRejections: boolean;
    onUnhandled(id: number, rejection: unknown): void;
  }): void;
};

(HermesInternal as RejectionTracking | null)?.enablePromiseRejectionTracker?.({
  allRejections: true,
  onUnhandled(id, rejection) {
    recordCrash('rejection', rejection);
    if (__DEV__) reactNativeHandler(rejection, false);
  },
});

export function useSharing(): void {
  const segments = useSegments();
  useEffect(() => {
    screen = routeOf(segments);
    sharing.viewScreen(screen);
  }, [segments]);
  const tapped = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!tapped?.notification.request.identifier.startsWith(DIGEST_ID_PREFIX)) return;
    // Cleared: mounted again, this would count the same tap twice.
    Notifications.clearLastNotificationResponse();
    recordUsage('digest_opened', {});
  }, [tapped]);
  useEffect(() => {
    // iOS can launch the app in the background, where nobody uses it: no session, no ping.
    if (AppState.currentState === 'active') void sharing.startSession();
    void sharing.flush();
    const moves = AppState.addEventListener('change', (state) => {
      if (state === 'active') void sharing.startSession();
      if (state !== 'background') return;
      quietly(sharing.endSession);
      void sharing.flush();
    });
    return () => moves.remove();
  }, []);
}
