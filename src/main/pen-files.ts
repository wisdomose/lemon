// Reading and writing a design file, with its pictures beside it: no Electron, so the headless CLI
// (src/cli) reads and writes files the same way as the app.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync, writeSync } from "node:fs";
import { mkdir, open, readFile as readFileAsync, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type * as Y from "yjs";
import { fileTextParts, parsePen, picturesOf, readFile, writeFileText, type PenParts, type ReadReport } from "../doc/file.js";
import { assetLookup, imageUrls, releaseAssets } from "../doc/assets.js";
import { pictureFile, picturesBeside } from "../doc/picture-files.js";
import { PRODUCT } from "../product.js";

export const EXT = `.${PRODUCT.fileExtension}`;

/** Writes beside the file first and then swaps it in, so the file is always whole. */
export function writeWhole(path: string, text: string | Uint8Array): void {
  const temp = `${path}.saving`;
  writeFileSync(temp, text);
  renameSync(temp, path);
}

/** Non-blocking `writeWhole`. */
export async function writeWholeAsync(path: string, text: string | Uint8Array): Promise<void> {
  const temp = `${path}.saving`;
  await writeFile(temp, text);
  await rename(temp, path);
}

/** Pieces of text are gathered up to this many characters before they go to the file. */
const WRITE_CHUNK = 1 << 20;

/** Writes the document's file text beside `path`, piece by piece (a huge board's text is longer than a string can be), then swaps it in. */
function writeDocText(path: string, doc: Y.Doc): void {
  const temp = `${path}.saving`;
  const fd = openSync(temp, "w");
  try {
    let buf: string[] = [];
    let size = 0;
    const flush = () => {
      if (size) writeSync(fd, buf.join(""));
      buf = [];
      size = 0;
    };
    for (const part of fileTextParts(doc)) {
      buf.push(part);
      size += part.length;
      if (size >= WRITE_CHUNK) flush();
    }
    flush();
  } finally {
    closeSync(fd);
  }
  renameSync(temp, path);
}

/** Non-blocking `writeDocText`: yields while it serializes and writes (writeFileText). */
async function writeDocTextAsync(path: string, doc: Y.Doc): Promise<void> {
  const temp = `${path}.saving`;
  const file = await open(temp, "w");
  try {
    let buf: string[] = [];
    let size = 0;
    let at = 0;
    const flush = async () => {
      if (!size) return;
      const bytes = Buffer.from(buf.join(""), "utf8");
      buf = [];
      size = 0;
      for (let done = 0; done < bytes.length; ) done += (await file.write(bytes, done, bytes.length - done, at + done)).bytesWritten;
      at += bytes.length;
    };
    await writeFileText(doc, {
      async write(text) {
        buf.push(text);
        size += text.length;
        if (size >= WRITE_CHUNK) await flush();
      },
      async restart() {
        buf = [];
        size = 0;
        at = 0;
        await file.truncate(0);
      },
    });
    await flush();
  } finally {
    await file.close();
  }
  await rename(temp, path);
}

/** Reads a .pen file into an empty document. Its pictures stay beside it, read when drawn (from `at()` if the file moves). */
export function readPen(path: string, into: Y.Doc, at: () => string | null | undefined = () => path): ReadReport {
  // As bytes: a huge board's file can be longer than a string can be (readFile takes it apart).
  return readFile(readFileSync(path), into, picturesBeside(at));
}

/** Non-blocking `readPen`: reads the file asynchronously before hydrating `into`. */
export async function readPenAsync(path: string, into: Y.Doc, at: () => string | null | undefined = () => path): Promise<ReadReport> {
  const bytes = await readFileAsync(path);
  return readFile(bytes, into, picturesBeside(at));
}

/** Reads and checks a .pen file, for documents to be filled from (doc/file.ts fillMeta, store.ts insertBatchSteps). */
export async function readPenParts(path: string): Promise<PenParts> {
  return parsePen(await readFileAsync(path));
}

/**
 * Writes the document as a .pen file, with the pictures it carries (added since the last save) beside
 * it; they then leave the document, unless `keep`. With `all` (the file is going somewhere new), every
 * picture it uses is brought along from where the document reads them now.
 */
export function writePen(path: string, doc: Y.Doc, options: { all?: boolean; keep?: boolean } = {}): void {
  const put = (url: string, bytes: Uint8Array | undefined) => {
    const file = pictureFile(path, url);
    if (!bytes || existsSync(file)) return;
    mkdirSync(dirname(file), { recursive: true });
    writeWhole(file, bytes);
  };
  const carried = picturesOf(doc);
  if (options.all) {
    const read = assetLookup(doc);
    for (const url of imageUrls(doc)) if (!existsSync(pictureFile(path, url))) put(url, read(url));
  } else for (const { url, bytes } of carried) put(url, bytes);
  writeDocText(path, doc);
  if (!options.keep) releaseAssets(doc, carried.map((p) => p.url).filter((url) => existsSync(pictureFile(path, url))));
}

/**
 * Non-blocking `writePen`: yields during large JSON serialization and writes via `fs.promises`. With
 * `text`, that writes the file's text to the temporary file it is given (a huge file: main/huge-file.ts).
 */
export async function writePenAsync(path: string, doc: Y.Doc, options: { all?: boolean; keep?: boolean; text?: (temp: string) => Promise<void> } = {}): Promise<void> {
  const put = async (url: string, bytes: Uint8Array | undefined) => {
    const file = pictureFile(path, url);
    if (!bytes || existsSync(file)) return;
    await mkdir(dirname(file), { recursive: true });
    await writeWholeAsync(file, bytes);
  };
  const carried = picturesOf(doc);
  if (options.all) {
    const read = assetLookup(doc);
    for (const url of imageUrls(doc)) if (!existsSync(pictureFile(path, url))) await put(url, read(url));
  } else {
    for (const { url, bytes } of carried) await put(url, bytes);
  }
  if (options.text) {
    const temp = `${path}.saving`;
    await options.text(temp);
    await rename(temp, path);
  } else await writeDocTextAsync(path, doc);
  if (!options.keep) releaseAssets(doc, carried.map((p) => p.url).filter((url) => existsSync(pictureFile(path, url))));
}
