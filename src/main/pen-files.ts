// Reading and writing a design file, with its pictures beside it: no Electron, so the headless CLI
// (src/cli) reads and writes files the same way as the app.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { mkdir, readFile as readFileAsync, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type * as Y from "yjs";
import { fileText, fileTextAsync, picturesOf, readFile, type ReadReport } from "../doc/file.js";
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

/** Reads a .pen file into an empty document. Its pictures stay beside it, read when drawn (from `at()` if the file moves). */
export function readPen(path: string, into: Y.Doc, at: () => string | null | undefined = () => path): ReadReport {
  return readFile(readFileSync(path, "utf8"), into, picturesBeside(at));
}

/** Non-blocking `readPen`: reads the file asynchronously before hydrating `into`. */
export async function readPenAsync(path: string, into: Y.Doc, at: () => string | null | undefined = () => path): Promise<ReadReport> {
  const text = await readFileAsync(path, "utf8");
  return readFile(text, into, picturesBeside(at));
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
  writeWhole(path, fileText(doc));
  if (!options.keep) releaseAssets(doc, carried.map((p) => p.url).filter((url) => existsSync(pictureFile(path, url))));
}

/** Non-blocking `writePen`: yields during large JSON serialization and writes via `fs.promises`. */
export async function writePenAsync(path: string, doc: Y.Doc, options: { all?: boolean; keep?: boolean } = {}): Promise<void> {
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
  const text = await fileTextAsync(doc);
  await writeWholeAsync(path, text);
  if (!options.keep) releaseAssets(doc, carried.map((p) => p.url).filter((url) => existsSync(pictureFile(path, url))));
}
