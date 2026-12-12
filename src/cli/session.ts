// A design file opened headless: the document, written back about a second after it changes (as the
// app's file tabs are, main/editor.ts), its script nodes run beside it, its browser pages, and its
// comments. `changed` fires (merged, at most every CHANGED_MS) so a live preview can follow it.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import * as Y from "yjs";
import { REPAIR, agentClientId, repairTree, touchesTree } from "../doc/live.js";
import { PICTURES_SAVED, setPictureReader } from "../doc/assets.js";
import { picturesBeside } from "../doc/picture-files.js";
import { readFile } from "../doc/file.js";
import { readPen, writePen } from "../main/pen-files.js";
import { Scripts } from "../main/scripts.js";
import { Comments } from "../main/comment-files.js";
import { designSystemText } from "../main/design-system-files.js";
import type { Editor } from "../main/mcp.js";
import { HeadlessPages } from "./pages.js";
import { homePath } from "./config.js";
import type { Runtime } from "./runtime.js";

const SAVE_AFTER_MS = 1000;
const CHANGED_MS = 150;

export interface OpenOptions {
  /** Start from this file (or `design-system:<id>`) instead of `path`; the result is written to `path`. */
  from?: string;
  /** Write changes to the file as they happen (default), or only on save(). */
  autosave?: boolean;
}

export class OpenFile implements Editor {
  readonly doc = new Y.Doc();
  readonly pages: HeadlessPages;
  readonly scripts: Scripts;
  readonly comments: Comments;
  selection: string[] = [];
  path: string;
  /** Changes since the last write. */
  dirty = false;
  /** Bumped on every change: a preview asks for pictures of this version. */
  version = 0;
  /** What reading the file left out (pictures that weren't beside it). */
  readonly missingPictures: string[] = [];
  readonly created: boolean;
  private saveTimer: NodeJS.Timeout | undefined;
  private changedTimer: NodeJS.Timeout | undefined;
  /** Where the document's pictures are read from: the file it came from, until it is first written. */
  private picturesAt: string | null;
  private readonly autosave: boolean;
  private listeners = new Set<(f: OpenFile) => void>();

  constructor(
    rt: Runtime,
    path: string,
    o: OpenOptions = {},
  ) {
    this.path = resolve(path);
    this.autosave = o.autosave ?? true;
    // Agents write to this copy directly; it loses same-moment ties to people (doc/live.ts).
    this.doc.clientID = agentClientId();
    const from = o.from?.startsWith("design-system:") ? o.from : o.from ? resolve(o.from) : undefined;
    this.created = !from && !existsSync(this.path);
    this.picturesAt = from && !from.startsWith("design-system:") ? from : this.path;
    if (from?.startsWith("design-system:")) {
      const id = from.slice("design-system:".length);
      const text = designSystemText(id);
      if (text === undefined) throw new Error(`There is no design system "${id}".`);
      readFile(text, this.doc);
    } else if (from || !this.created) {
      const source = from ?? this.path;
      if (!existsSync(source)) throw new Error(`There is no file at ${source}.`);
      this.missingPictures.push(...readPen(source, this.doc, () => this.picturesAt).missingPictures);
    }
    setPictureReader(this.doc, picturesBeside(() => this.picturesAt));
    this.pages = new HeadlessPages(this.doc);
    this.scripts = new Scripts(this.doc, rt.sandbox, () => this.path, () => undefined);
    this.comments = new Comments(this.doc, homePath("comments"));
    this.doc.on("update", (_u: Uint8Array, origin: unknown, _d: Y.Doc, tr: Y.Transaction) => {
      if (origin === PICTURES_SAVED) return;
      // Concurrent edits can leave nodes inside a deleted frame: only a change to the tree can.
      if (origin !== REPAIR && touchesTree(this.doc, tr)) repairTree(this.doc);
      this.version++;
      this.dirty = true;
      if (this.autosave) this.saveTimer ??= setTimeout(() => this.save(), SAVE_AFTER_MS);
      this.changedTimer ??= setTimeout(() => {
        this.changedTimer = undefined;
        void this.pages.sync().catch(() => {});
        for (const fn of this.listeners) fn(this);
      }, CHANGED_MS);
    });
    // A file started from another one is written where it was asked for at once.
    if (from || this.created) {
      this.dirty = true;
      if (this.autosave) this.save();
    }
    this.scripts.sync();
  }

  /** Calls `fn` (merged) after the document changes; returns a function that stops. */
  onChanged(fn: (f: OpenFile) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Writes the file (or a copy at `to`, which the file then is), with every picture it uses beside it. */
  save(to?: string): string {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    const target = to ? resolve(to) : this.path;
    const moving = target !== this.picturesAt;
    writePen(target, this.doc, moving ? { all: true } : {});
    this.path = target;
    this.picturesAt = target;
    this.dirty = false;
    this.scripts.sync(moving);
    return target;
  }

  close(): void {
    if (this.dirty && this.autosave) this.save();
    clearTimeout(this.saveTimer);
    clearTimeout(this.changedTimer);
    this.comments.dispose();
    this.scripts.dispose();
    this.pages.dispose();
    this.listeners.clear();
  }

}
