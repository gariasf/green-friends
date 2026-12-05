import Constants from 'expo-constants';
import { Directory, File, Paths, UploadType } from 'expo-file-system';
import { useSegments } from 'expo-router';
import { useEffect, useSyncExternalStore } from 'react';
import { Alert, AppState, Platform, Settings } from 'react-native';

import type { CrashKind, ErrorAlert } from '@/src/core/allowlist';
import {
  ASK,
  COLLECTOR_URL,
  SHARING_OFF,
  createSharing,
  localeOf,
  type Ask,
  type Collector,
  type Sender,
  type SharingState,
} from '@/src/core/sharing';
import { HAS_APP_TOKEN } from '@/src/ui/appToken';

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
    file.write(batch);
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

const listeners = new Set<() => void>();

export const sharing = createSharing({
  collector,
  ask,
  sender,
  state: storedState(),
  onState(state) {
    stateFile.write(JSON.stringify(state));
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

export function recordError(alert: ErrorAlert, error: unknown): void {
  try {
    sharing.recordError(alert, error, screen);
  } catch {
    // A report that can't be kept must not stop the alert it came from.
  }
}

export function recordCrash(kind: CrashKind, error: unknown, segments?: string[]): void {
  try {
    sharing.recordCrash(kind, error, segments ? routeOf(segments) : screen);
  } catch {
    // A report that can't be kept must not stop the failure it came from.
  }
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
  }, [segments]);
  useEffect(() => {
    void sharing.flush();
    const moves = AppState.addEventListener('change', (state) => {
      if (state === 'background') void sharing.flush();
    });
    return () => moves.remove();
  }, []);
}
