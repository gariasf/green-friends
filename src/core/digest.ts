import type { Db } from '../db/types';
import { forecastCare, needsAttention } from './care';
import { localDay, localTime, shiftDays } from './dates';
import { getSettings } from './settings';

// iOS keeps only an app's 64 soonest pending notifications.
// ponytail: a phone not opened through 64 digests goes quiet; a background task could replan.
const DIGEST_CAP = 64;

const HORIZON_DAYS = 366;

export type Digest = { day: string; time: string; displayNames: string[] };

export type DigestTime = Pick<Digest, 'day' | 'time'>;

export function planDigests(db: Db, now: Date = new Date(), shownToday = false): Digest[] {
  const { digestTime: time } = getSettings(db);
  const careOn = forecastCare(db);
  const today = localDay(now);
  // ponytail: moving the digest time earlier than now, before today's has shown, drops today's;
  // fine while nobody retimes it daily.
  let day = !shownToday && localTime(now) < time ? today : shiftDays(today, 1);
  const digests: Digest[] = [];
  for (
    let ahead = 0;
    ahead < HORIZON_DAYS && digests.length < DIGEST_CAP;
    ahead++, day = shiftDays(day, 1)
  ) {
    const displayNames = careOn(day)
      .filter(needsAttention)
      .map((plant) => plant.displayName);
    if (displayNames.length > 0) digests.push({ day, time, displayNames });
  }
  return digests;
}

export type PendingNotifications = {
  replace(digests: Digest[]): Promise<void>;
  remembered(): DigestTime | undefined;
  remember(digest: DigestTime | undefined): void;
};

export async function scheduleDigests(
  db: Db,
  pending: PendingNotifications,
  now: Date = new Date(),
): Promise<void> {
  const last = pending.remembered();
  // ponytail: a local day and time, so flying west after today's has shown brings it again at
  // the new zone's digest time; store the instant it fires if travel ever matters.
  const shownToday = last?.day === localDay(now) && last.time <= localTime(now);
  const digests = planDigests(db, now, shownToday);
  await pending.replace(digests);
  const soonest = digests[0] && { day: digests[0].day, time: digests[0].time };
  pending.remember(shownToday ? last : soonest);
}
