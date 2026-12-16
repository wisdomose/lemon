// Files too big to read whole (doc/on-demand.ts) in the app: when a file is one, the index of it
// (made in a thread of its own, and kept for the next time it is opened), reading its bytes, saving it,
// and how much of it the app may hold: a cap on the memory it uses, so a huge file never takes all of
// the machine's.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, statSync } from "node:fs";
import {
  open,
  readFile,
  rename,
  statfs,
  writeFile,
  type FileHandle,
} from "node:fs/promises";
import { totalmem } from "node:os";
import { dirname, join } from "node:path";
import { getHeapStatistics } from "node:v8";
import { Worker } from "node:worker_threads";
import {
  PenScanner,
  indexBytes,
  indexFromBytes,
  packIndex,
  unpackIndex,
  type PenIndex,
} from "../doc/pen-index.js";
import { FileError } from "../doc/file.js";
import type { ByteSource, OnDemand } from "../doc/on-demand.js";

/** Files this big or bigger are read a part at a time, whatever the machine (the main process's heap can't hold much more read whole). */
export const HUGE_FILE_BYTES = 192 << 20;
/** What reading a file whole takes (both processes; measured on the 100,000-screen design), per byte of it. */
const WHOLE_PER_BYTE = 25;

/**
 * Whether a file is read a part at a time: one of HUGE_FILE_BYTES or more, or one that read whole
 * would take more than the memory cap. LEMON_ON_DEMAND=always|never, or a size in MB, overrides.
 */
export function isHuge(size: number): boolean {
  const mode = process.env.LEMON_ON_DEMAND;
  if (mode === "always") return true;
  if (mode === "never") return false;
  const mb = mode ? Number(mode) : NaN;
  if (Number.isFinite(mb)) return size >= mb * 2 ** 20;
  return size >= HUGE_FILE_BYTES || size * WHOLE_PER_BYTE > memoryCap().cap;
}

// What holding a file's bytes costs, measured (main: scripts/bench-huge.ts; the window: in the app): in the main process's document,
// and in the window's (its document, its layout and what it draws), per byte of the file held.
const MAIN_PER_BYTE = 20;
const WINDOW_PER_BYTE = 40;
/** What the app takes whatever it holds (both processes, the renderer's GPU caches). */
const BASE_BYTES = 1.2 * 2 ** 30;
/** A window's heap can't grow past about this (Electron's V8 cage). */
const WINDOW_HEAP = 3.5 * 2 ** 30;

export interface MemoryCap {
  /** The most memory the app's processes may take together, in bytes. */
  cap: number;
  /** How many of the file's bytes the document may hold for that. */
  budget: number;
}

/**
 * The cap on the app's memory: LEMON_MEMORY_CAP_MB, else half the machine's memory (a bigger machine
 * holds more). The document's budget follows from it, and from what each process's heap can take.
 * `fixed`: what else is held whatever the budget (the file's index).
 */
export function memoryCap(fixed = 0): MemoryCap {
  const mb = Number(process.env.LEMON_MEMORY_CAP_MB);
  const cap = Number.isFinite(mb) && mb > 0 ? mb * 2 ** 20 : totalmem() / 2;
  const mainHeap = getHeapStatistics().heap_size_limit;
  const budget = Math.max(
    4 << 20,
    Math.min(
      (cap - BASE_BYTES - fixed) / (MAIN_PER_BYTE + WINDOW_PER_BYTE),
      (mainHeap * 0.5) / MAIN_PER_BYTE,
      (WINDOW_HEAP * 0.5) / WINDOW_PER_BYTE,
    ),
  );
  return { cap, budget: Math.floor(budget) };
}

/** A file's bytes, read as asked. */
export class FileSource implements ByteSource {
  private constructor(private readonly file: FileHandle) {}

  static async open(path: string): Promise<FileSource> {
    return new FileSource(await open(path, "r"));
  }

  async read(start: number, end: number): Promise<Uint8Array> {
    const buf = Buffer.allocUnsafe(end - start);
    for (let done = 0; done < buf.length; ) {
      const { bytesRead } = await this.file.read(
        buf,
        done,
        buf.length - done,
        start + done,
      );
      if (!bytesRead)
        throw new FileError(
          "The file changed while it was open (it is shorter than it was).",
        );
      done += bytesRead;
    }
    return buf;
  }

  close(): Promise<void> {
    return this.file.close();
  }
}

/** Where a file's index is kept between openings: by its path, and only while its size and time are the same. */
function cachePath(cacheDir: string, path: string): string {
  return join(cacheDir, `${createHash("sha1").update(path).digest("hex")}.idx`);
}

const stamp = (path: string) => {
  const s = statSync(path);
  return `${s.size}:${s.mtimeMs}`;
};

/** Keeps `index` as `path`'s, for the next time it is opened. */
export async function keepIndex(
  cacheDir: string,
  path: string,
  index: PenIndex,
): Promise<void> {
  try {
    mkdirSync(cacheDir, { recursive: true });
    const head = new TextEncoder().encode(stamp(path).padEnd(64));
    const target = cachePath(cacheDir, path);
    await writeFile(`${target}.part`, [head, ...indexBytes(packIndex(index))]);
    await rename(`${target}.part`, target);
  } catch {
    // Only a time saver.
  }
}

/**
 * The index of a .pen file (doc/pen-index.ts): kept from the last time, or made afresh in a thread of
 * its own (`worker`: the built index-worker.js; without one, here, a piece at a time).
 */
export async function indexFile(
  path: string,
  options: {
    cacheDir?: string;
    worker?: string;
    progress?: (done: number) => void;
    log?: (msg: string) => void;
  } = {},
): Promise<{ index: PenIndex; kept: boolean }> {
  const { cacheDir, worker, progress, log } = options;
  if (cacheDir) {
    const kept = cachePath(cacheDir, path);
    if (existsSync(kept)) {
      try {
        const bytes = await readFile(kept);
        const was = new TextDecoder().decode(bytes.subarray(0, 64)).trim();
        if (was === stamp(path))
          return {
            index: unpackIndex(indexFromBytes(bytes.subarray(64))),
            kept: true,
          };
        log?.(
          `the index kept is of the file as it was (${was}; now ${stamp(path)})`,
        );
      } catch (e) {
        log?.(
          `the index kept couldn't be read: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
  }
  let index: PenIndex;
  if (worker && existsSync(worker)) {
    index = await new Promise<PenIndex>((resolve, reject) => {
      const w = new Worker(worker, { workerData: path });
      w.on(
        "message",
        (m: {
          progress?: number;
          index?: Parameters<typeof unpackIndex>[0];
          error?: string;
        }) => {
          if (m.progress !== undefined) progress?.(m.progress);
          else if (m.index) resolve(unpackIndex(m.index));
          else if (m.error) reject(new FileError(m.error));
        },
      );
      w.on("error", reject);
      w.on(
        "exit",
        (code) => code && reject(new Error(`indexing stopped (${code})`)),
      );
    });
  } else {
    const file = await open(path, "r");
    try {
      const size = (await file.stat()).size;
      const scanner = new PenScanner();
      const buf = new Uint8Array(8 << 20);
      let done = 0;
      for (
        let n;
        (n = (await file.read(buf, 0, buf.length, null)).bytesRead) > 0;
      ) {
        scanner.feed(buf.subarray(0, n));
        done += n;
        progress?.(done / size);
      }
      index = scanner.done();
    } finally {
      await file.close();
    }
  }
  if (cacheDir) await keepIndex(cacheDir, path, index);
  return { index, kept: false };
}

/** Bytes gathered before they go to the file. */
const WRITE_PIECE = 8 << 20;

/**
 * Writes a huge document's file text to `temp` (OnDemand.save), checking first that the disk has
 * room for it. Returns the new file's index: OnDemand.adopt it once `temp` is in the file's place.
 */
export async function writeHuge(od: OnDemand, temp: string): Promise<PenIndex> {
  const need = od.index.size * 1.05 + (64 << 20);
  try {
    const fs = await statfs(dirname(temp));
    const free = fs.bavail * fs.bsize;
    if (free < need)
      throw new FileError(
        `There isn't room on the disk to save (it needs about ${(need / 2 ** 30).toFixed(1)} GB free; ${(free / 2 ** 30).toFixed(1)} GB is).`,
      );
  } catch (e) {
    if (e instanceof FileError) throw e;
  }
  const file = await open(temp, "w");
  try {
    let pieces: Uint8Array[] = [];
    let size = 0;
    let at = 0;
    const flush = async () => {
      if (!size) return;
      const bytes = pieces.length === 1 ? pieces[0]! : Buffer.concat(pieces);
      pieces = [];
      size = 0;
      for (let done = 0; done < bytes.length; )
        done += (await file.write(bytes, done, bytes.length - done, at + done))
          .bytesWritten;
      at += bytes.length;
    };
    const index = await od.save(async (b) => {
      pieces.push(b);
      size += b.length;
      if (size >= WRITE_PIECE) await flush();
    });
    await flush();
    await file.sync();
    return index;
  } finally {
    await file.close();
  }
}
