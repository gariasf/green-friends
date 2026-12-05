import type { PhotoFiles } from '../core/photos';

export function photoStore() {
  const stored = new Map<string, string>();
  const files: PhotoFiles = {
    store: (source, filename) => void stored.set(filename, source),
    write: (filename, bytes) => void stored.set(filename, new TextDecoder().decode(bytes)),
    read: (filename) => {
      const source = stored.get(filename);
      if (source === undefined) throw new Error(`No file ${filename}`);
      return new TextEncoder().encode(source);
    },
    remove: (filename) => void stored.delete(filename),
    removeAll: () => stored.clear(),
  };
  return { files, stored: () => Object.fromEntries(stored) };
}
