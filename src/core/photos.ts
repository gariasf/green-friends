import { and, desc, eq, isNull } from 'drizzle-orm';

import { photos, plants } from '../db/schema';
import type { Db } from '../db/types';

export type Photo = typeof photos.$inferSelect;

export type Focus = { x: number; y: number; aspect: number };

export function framePosition(focus: Focus | null, frameAspect: number): { x: number; y: number } {
  if (!focus) return { x: 0.5, y: 0.5 };
  const wide = focus.aspect / frameAspect;
  const slide = (point: number, length: number) =>
    length <= 1 ? 0.5 : round(Math.min(1, Math.max(0, (point * length - 0.5) / (length - 1))));
  return { x: slide(focus.x, wide), y: slide(focus.y, 1 / wide) };
}

export function coverFrame(
  focus: Focus,
  width: number,
  height: number,
): { width: number; height: number; left: number; top: number } {
  const frameAspect = width / height;
  const wide = focus.aspect > frameAspect;
  const coverWidth = wide ? height * focus.aspect : width;
  const coverHeight = wide ? height : width / focus.aspect;
  const { x, y } = framePosition(focus, frameAspect);
  return {
    width: coverWidth,
    height: coverHeight,
    left: (width - coverWidth) * x,
    top: (height - coverHeight) * y,
  };
}

function round(fraction: number): number {
  return Math.round(fraction * 10000) / 10000;
}

export const livePhotoJoin = and(eq(photos.plantId, plants.id), isNull(photos.deletedAt));

export type PhotoFiles = {
  store(source: string, filename: string): void;
  write(filename: string, bytes: Uint8Array): void;
  read(filename: string): Uint8Array;
  remove(filename: string): void;
  removeAll(): void;
};

export const focusColumns = { x: photos.focusX, y: photos.focusY, aspect: photos.aspect };

export function toFocus(
  columns: {
    x: number | null;
    y: number | null;
    aspect: number | null;
  } | null,
): Focus | null {
  if (!columns || columns.x === null || columns.y === null || columns.aspect === null) return null;
  return { x: columns.x, y: columns.y, aspect: columns.aspect };
}

export function setPlantPhoto(
  db: Db,
  files: PhotoFiles,
  plantId: string,
  source: string,
  focus: Focus | null = null,
  now: Date = new Date(),
): Photo {
  const plant = db
    .select({ id: plants.id })
    .from(plants)
    .where(and(eq(plants.id, plantId), isNull(plants.deletedAt)))
    .get();
  if (!plant) throw new Error(`No plant ${plantId}`);
  if (focus) validateFocus(focus);
  const stamp = now.toISOString();
  const id = crypto.randomUUID();
  const photo: Photo = {
    id,
    plantId,
    filename: `${id}.jpg`,
    focusX: focus?.x ?? null,
    focusY: focus?.y ?? null,
    aspect: focus?.aspect ?? null,
    createdAt: stamp,
    updatedAt: stamp,
    deletedAt: null,
  };
  // The file goes in before its row and out after it, so no live row ever lacks its file.
  // ponytail: a failure in between leaves an orphan file; sweep the folder if orphans ever matter.
  files.store(source, photo.filename);
  const replaced = db.transaction((transaction) => {
    const old = deletePhotos(transaction, plantId, stamp);
    transaction.insert(photos).values(photo).run();
    return old;
  });
  removePhotoFiles(files, replaced);
  return photo;
}

export function setPhotoFocus(db: Db, photoId: string, focus: Focus, now: Date = new Date()): void {
  validateFocus(focus);
  db.update(photos)
    .set({ focusX: focus.x, focusY: focus.y, aspect: focus.aspect, updatedAt: now.toISOString() })
    .where(and(eq(photos.id, photoId), isNull(photos.deletedAt), isNull(photos.focusX)))
    .run();
}

export function photosWithoutFocus(db: Db): Pick<Photo, 'id' | 'filename'>[] {
  return db
    .select({ id: photos.id, filename: photos.filename })
    .from(photos)
    .where(and(isNull(photos.deletedAt), isNull(photos.focusX)))
    .orderBy(photos.createdAt)
    .all();
}

// The caller removes the returned files only once its transaction commits.
export function deletePhotos(transaction: Db, plantId: string, stamp: string): string[] {
  const live = and(eq(photos.plantId, plantId), isNull(photos.deletedAt));
  const filenames = transaction
    .select({ filename: photos.filename })
    .from(photos)
    .where(live)
    .all();
  transaction.update(photos).set({ updatedAt: stamp, deletedAt: stamp }).where(live).run();
  return filenames.map((row) => row.filename);
}

export function removePhotoFiles(files: PhotoFiles, filenames: string[]): void {
  for (const filename of filenames) {
    try {
      files.remove(filename);
    } catch {
      // The rows are tombstones already; nothing refers to the file.
    }
  }
}

export function listPhotoRows(db: Db): Photo[] {
  return db.select().from(photos).orderBy(photos.createdAt).all();
}

export function livePhotoFiles(db: Db): Set<string> {
  const live = db
    .select({ filename: photos.filename })
    .from(photos)
    .where(isNull(photos.deletedAt));
  return new Set(live.all().map((photo) => photo.filename));
}

export function validatePhoto(photo: Photo): void {
  if (photo.filename !== `${photo.id}.jpg`) {
    throw new Error(`A photo's file must be named <its id>.jpg, not ${photo.filename}`);
  }
  const { focusX: x, focusY: y, aspect } = photo;
  if (x === null && y === null && aspect === null) return;
  if (x === null || y === null || aspect === null) {
    throw new Error("A photo's Focal point needs its x, y and aspect together");
  }
  validateFocus({ x, y, aspect });
}

function validateFocus({ x, y, aspect }: Focus): void {
  const onIt = (at: unknown) => typeof at === 'number' && at >= 0 && at <= 1;
  if (!onIt(x) || !onIt(y)) {
    throw new Error(`A photo's Focal point must be on it, from 0 to 1, not ${x}, ${y}`);
  }
  if (!(typeof aspect === 'number' && aspect > 0 && Number.isFinite(aspect))) {
    throw new Error(`A photo's aspect must be a width over a height, not ${aspect}`);
  }
}

export function keepNewestPhotos(transaction: Db, stamp: string): void {
  const live = transaction
    .select()
    .from(photos)
    .where(isNull(photos.deletedAt))
    .orderBy(desc(photos.createdAt), desc(photos.id))
    .all();
  const kept = new Set<string>();
  for (const photo of live) {
    if (!kept.has(photo.plantId)) {
      kept.add(photo.plantId);
      continue;
    }
    transaction
      .update(photos)
      .set({ updatedAt: stamp, deletedAt: stamp })
      .where(eq(photos.id, photo.id))
      .run();
  }
}
