import { and, desc, eq, isNull, max } from 'drizzle-orm';

import { CARE_EVENT_TYPES, careEvents, plants } from '../db/schema';
import type { Db } from '../db/types';
import { checkPastOrToday, isCalendarDay, localDay } from './dates';
import { checkPotSize, checkTrimmed, getPlant, trimToNull } from './plants';

export { CARE_EVENT_TYPES };

export type CareEvent = typeof careEvents.$inferSelect;
export type CareEventType = (typeof CARE_EVENT_TYPES)[number];

export type NewCareEvent = {
  plantId: string;
  type: CareEventType;
  occurredOn?: string;
  note?: string | null;
  potSizeCm?: number | null;
  soil?: string | null;
};

export function listCareEvents(db: Db, plantId: string): CareEvent[] {
  return db
    .select()
    .from(careEvents)
    .where(and(eq(careEvents.plantId, plantId), isNull(careEvents.deletedAt)))
    .orderBy(desc(careEvents.occurredOn), desc(careEvents.createdAt))
    .all();
}

export function listCareEventRows(db: Db): CareEvent[] {
  return db.select().from(careEvents).orderBy(careEvents.createdAt).all();
}

export function logCareEvent(db: Db, input: NewCareEvent, now: Date = new Date()): CareEvent {
  const stamp = now.toISOString();
  const today = localDay(now);
  const event: CareEvent = {
    id: crypto.randomUUID(),
    plantId: input.plantId,
    type: input.type,
    occurredOn: input.occurredOn ?? today,
    note: trimToNull(input.note),
    potSizeCm: input.potSizeCm ?? null,
    soil: trimToNull(input.soil),
    createdAt: stamp,
    updatedAt: stamp,
    deletedAt: null,
  };
  checkPastOrToday(event.occurredOn, today);
  validateCareEvent(event);
  const plant = getPlant(db, event.plantId);
  const { potSizeCm, soil } = event;
  const setsCurrentPot =
    event.type === 'repot' &&
    (potSizeCm !== null || soil !== null) &&
    event.occurredOn >= newestRepotDay(db, plant.id);
  db.transaction((transaction) => {
    transaction.insert(careEvents).values(event).run();
    if (setsCurrentPot) {
      transaction
        .update(plants)
        .set({
          potSizeCm: potSizeCm ?? plant.potSizeCm,
          soil: soil ?? plant.soil,
          updatedAt: stamp,
        })
        .where(eq(plants.id, plant.id))
        .run();
    }
  });
  return event;
}

export function getCareEvent(db: Db, id: string): CareEvent {
  const event = db
    .select()
    .from(careEvents)
    .where(and(eq(careEvents.id, id), isNull(careEvents.deletedAt)))
    .get();
  if (!event) throw new Error(`No care event ${id}`);
  return event;
}

const EDITABLE = [
  'occurredOn',
  'note',
  'potSizeCm',
  'soil',
] as const satisfies readonly (keyof CareEvent)[];

export type CareEventPatch = Partial<Pick<CareEvent, (typeof EDITABLE)[number]>>;

export function editCareEvent(
  db: Db,
  id: string,
  patch: CareEventPatch,
  now: Date = new Date(),
): CareEvent {
  const next = getCareEvent(db, id);
  for (const key of EDITABLE) {
    if (patch[key] !== undefined) Object.assign(next, { [key]: patch[key] });
  }
  next.note = trimToNull(next.note);
  next.soil = trimToNull(next.soil);
  next.updatedAt = now.toISOString();
  checkPastOrToday(next.occurredOn, localDay(now));
  validateCareEvent(next);
  db.update(careEvents).set(next).where(eq(careEvents.id, id)).run();
  return next;
}

// No future-day check here: an Import from a timezone ahead may carry a day that is tomorrow here.
export function validateCareEvent(event: CareEvent): void {
  if (!CARE_EVENT_TYPES.includes(event.type)) {
    throw new Error(`Not a Care Event type: ${event.type}`);
  }
  if (!isCalendarDay(event.occurredOn)) throw new Error(`Not a calendar day: ${event.occurredOn}`);
  checkTrimmed('Note', event.note);
  checkTrimmed('Soil', event.soil);
  if (event.type === 'note' && event.note === null) throw new Error('A Note needs some text');
  if (event.type === 'soilCheck' && event.note !== null) {
    throw new Error('A Soil check records only its day');
  }
  if (event.type !== 'repot' && (event.potSizeCm !== null || event.soil !== null)) {
    throw new Error(`Only a repot records a pot size or soil, not a ${event.type}`);
  }
  checkPotSize(event.potSizeCm);
}

export function deleteCareEvent(db: Db, id: string, now: Date = new Date()): CareEvent {
  const stamp = now.toISOString();
  const tombstone = db
    .update(careEvents)
    .set({ updatedAt: stamp, deletedAt: stamp })
    .where(and(eq(careEvents.id, id), isNull(careEvents.deletedAt)))
    .returning()
    .get();
  if (!tombstone) throw new Error(`No care event ${id}`);
  return tombstone;
}

function newestRepotDay(db: Db, plantId: string): string {
  const row = db
    .select({ on: max(careEvents.occurredOn) })
    .from(careEvents)
    .where(
      and(
        eq(careEvents.plantId, plantId),
        eq(careEvents.type, 'repot'),
        isNull(careEvents.deletedAt),
      ),
    )
    .get();
  return row?.on ?? '';
}
