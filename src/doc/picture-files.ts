// A document's pictures as files beside its .pen file (Node only: the main process, the scripts'
// process, tests and scripts). See doc/assets.ts for how a document finds its pictures.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import type { PictureReader } from "./assets.js";

/** Where a picture url in a .pen file points: relative to the file's folder. */
export const pictureFile = (penPath: string, url: string) => resolve(dirname(penPath), decodeURIComponent(url.replace(/^file:\/\//, "")));

/** Reads the pictures beside the .pen file at `path()` (wherever the file is now), one at a time, when asked. */
export function picturesBeside(path: () => string | null | undefined): PictureReader {
  const file = (url: string) => {
    const pen = path();
    return pen ? pictureFile(pen, url) : undefined;
  };
  return {
    read(url) {
      const f = file(url);
      try {
        return f ? new Uint8Array(readFileSync(f)) : undefined;
      } catch {
        return undefined;
      }
    },
    has(url) {
      const f = file(url);
      return !!f && existsSync(f);
    },
    hasMany(urls) {
      const pen = path();
      if (!pen) return [...urls];
      const base = dirname(pen);
      const dirs = new Map<string, Set<string> | null>();
      const missing: string[] = [];
      const fold = process.platform === "win32";
      for (const url of urls) {
        const resolved = resolve(base, decodeURIComponent(url.replace(/^file:\/\//, "")));
        const dir = dirname(resolved);
        let entries = dirs.get(dir);
        if (entries === undefined) {
          try {
            const list = readdirSync(dir);
            entries = new Set(fold ? list.map((n) => n.toLowerCase()) : list);
          } catch {
            entries = null;
          }
          dirs.set(dir, entries);
        }
        const name = fold ? basename(resolved).toLowerCase() : basename(resolved);
        // The listing is a fast path. A name it lacks is checked the way the file system looks names up,
        // which may ignore case or Unicode normalisation (macOS does both by default).
        if (!entries?.has(name) && !existsSync(resolved)) missing.push(url);
      }
      return missing;
    },
  };
}
