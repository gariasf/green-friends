import { File, Paths } from 'expo-file-system';
import * as Notifications from 'expo-notifications';
import { useEffect, useSyncExternalStore } from 'react';

import { scheduleDigests, type Digest, type PendingNotifications } from '@/src/core/digest';
import { db } from '@/src/db/client';
import { namesLine, plantsNeedYou } from '@/src/ui/words';
import { useAfterWritesOrForeground } from '@/src/ui/useAfterWrites';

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

/** The phone's pending notifications, which hold the Daily Digests and nothing else. */
const pending: PendingNotifications = {
  async replace(digests) {
    await Notifications.cancelAllScheduledNotificationsAsync();
    if (digests.length > 0 && !(await allowed())) return tell(NOTIFICATIONS_OFF);
    await Promise.all(digests.map(schedule));
    tell(null);
  },
  // A file, as Sync's status is: the phone's own, gone with the app, and no database change.
  remembered() {
    try {
      return rememberedFile.exists ? JSON.parse(rememberedFile.textSync()) : undefined;
    } catch {
      return undefined;
    }
  },
  remember(digest) {
    if (digest) rememberedFile.write(JSON.stringify(digest));
    else if (rememberedFile.exists) rememberedFile.delete();
  },
};

const rememberedFile = new File(Paths.document, 'digest.json');

/**
 * Whether iOS lets the app notify, asked the first time there is something to remind about: an
 * alert and its sound, never a badge.
 */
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
    identifier: `digest-${day}`,
    content: { title: plantsNeedYou(displayNames.length), body: namesLine(displayNames) },
    // Calendar fields, not an instant: an instant already past is refused, while a day and time
    // keep to the local clock wherever the phone is.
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

/**
 * Plans the digests again once the last replan is done, so an older plan never lands on a newer
 * one.
 */
function replan(): void {
  lastReplan = lastReplan
    .then(() => scheduleDigests(db, pending))
    .catch((error) =>
      tell(
        `The Daily Digests couldn't be planned: ${error instanceof Error ? error.message : error}`,
      ),
    );
}

/**
 * Keeps the pending Daily Digests a projection of the database (ADR-0001): planned at launch,
 * after every burst of writes, back in the foreground and at midnight, where the day turns.
 */
export function useDigests(): void {
  useAfterWritesOrForeground(replan);
  useEffect(replan, []);
}
