import { File, Paths } from 'expo-file-system';
import * as Notifications from 'expo-notifications';
import { useEffect, useSyncExternalStore } from 'react';

import { scheduleDigests, type Digest, type PendingNotifications } from '@/src/core/digest';
import { db } from '@/src/db/client';
import { namesLine, plantsNeedYou } from '@/src/ui/words';
import { useAfterWritesOrForeground } from '@/src/ui/useAfterWrites';

export const DIGEST_ID_PREFIX = 'digest-';

export const NOTIFICATIONS_OFF =
  'Notifications are off for Green Friends, so no Daily Digest arrives.';

let problem: string | null = null;
const listeners = new Set<() => void>();

function tell(next: string | null): void {
  if (next === problem) return;
  problem = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useDigestProblem(): string | null {
  return useSyncExternalStore(subscribe, () => problem);
}

const pending: PendingNotifications = {
  async replace(digests) {
    await Notifications.cancelAllScheduledNotificationsAsync();
    if (digests.length > 0 && !(await allowed())) return tell(NOTIFICATIONS_OFF);
    await Promise.all(digests.map(schedule));
    tell(null);
  },
  remembered() {
    try {
      return rememberedFile.exists ? JSON.parse(rememberedFile.textSync()) : undefined;
    } catch {
      return undefined;
    }
  },
  remember(digest) {
    if (digest) rememberedFile.writeSync(JSON.stringify(digest));
    else if (rememberedFile.exists) rememberedFile.delete();
  },
};

const rememberedFile = new File(Paths.document, 'digest.json');

async function allowed(): Promise<boolean> {
  const { granted, canAskAgain } = await Notifications.getPermissionsAsync();
  if (granted || !canAskAgain) return granted;
  const request = { ios: { allowAlert: true, allowSound: true } };
  return (await Notifications.requestPermissionsAsync(request)).granted;
}

function schedule({ day, time, displayNames }: Digest): Promise<string> {
  const [year, month, date] = day.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  return Notifications.scheduleNotificationAsync({
    identifier: `${DIGEST_ID_PREFIX}${day}`,
    content: { title: plantsNeedYou(displayNames.length), body: namesLine(displayNames) },
    // Calendar fields, not an instant: iOS refuses an instant already past.
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.CALENDAR,
      year,
      month,
      day: date,
      hour,
      minute,
    },
  });
}

let lastReplan = Promise.resolve();

// Behind the last replan, so an older plan never lands on a newer one.
function replan(): void {
  lastReplan = lastReplan
    .then(() => scheduleDigests(db, pending))
    .catch((error) =>
      tell(
        `The Daily Digests couldn't be planned: ${error instanceof Error ? error.message : error}`,
      ),
    );
}

export function useDigests(): void {
  useAfterWritesOrForeground(replan);
  useEffect(replan, []);
}
