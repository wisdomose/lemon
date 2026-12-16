// A document read from a file a little at a time: a file too big to read whole (tens of gigabytes)
// is indexed (doc/pen-index.ts), and the document holds only what is in view, what was changed, and
// the components, each top-level node read from its byte range in the file as it comes into view
// (show). What it holds stays under a budget: the nodes out of view, as they are in the file, are let
// go first (the least recently seen). Saving (save) writes the file afresh: the nodes left as they
// were are copied from the old file as bytes, the rest written from the document.
//
// The document is an ordinary one (doc/store.ts): the window, the agents and saving use it as they
// would any other. What it doesn't hold, they don't see. Reading and letting go of nodes are changes
// with the origin LOADING: not a person's or an agent's (not undone, not saved as changes). A node
// read gets the order key it would have had if the whole file had been read (keyAt), so the
// document's order is the file's. New ids are long (LONG_ID): the file's other nodes aren't known,
// and a short one might be one of theirs.
import * as Y from "yjs";
import {
  FIRST_PAGE_ID,
  FIRST_PAGE_NAME,
  PEN_VERSION,
  ROOT_ID,
  type PenNode,
} from "./schema.js";
import {
  childIndex,
  insertAsIs,
  metaOf,
  nodesOf,
  pageIds,
  variablesOf,
  type ChildIndex,
} from "./store.js";
import {
  FileError,
  headText,
  nodeText,
  pageHead,
  pageShell,
  readNode,
  tailText,
} from "./file.js";
import {
  Entries,
  HAS_COMPONENT,
  SIZED,
  type IndexedPage,
  type PenIndex,
} from "./pen-index.js";

/** The origin of reading nodes from the file and letting them go. */
export const LOADING = "on-demand";

/** Where the file's bytes are read from. */
export interface ByteSource {
  read(start: number, end: number): Promise<Uint8Array>;
}

/** Where a saved file's bytes go, in order. */
export type ByteSink = (bytes: Uint8Array) => Promise<void> | void;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OnDemandOptions {
  /** How many of the file's bytes the document may hold (what it holds costs some multiple of that). */
  budget: number;
  /** In view, more top-level nodes than this aren't read (they'd be too small to see): boxes stand for them. */
  maxInView?: number;
  /** Top-level nodes read in one change. */
  batch?: number;
}

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** The order key of a list's i-th node, as the keys a whole file is read with (fractional-indexing's, from the start). */
export function keyAt(i: number): string {
  let len = 1;
  let n = 62;
  while (i >= n) {
    i -= n;
    len++;
    n *= 62;
  }
  let s = "";
  for (let k = 0; k < len; k++) {
    s = DIGITS[i % 62] + s;
    i = Math.floor(i / 62);
  }
  return String.fromCharCode(96 + len) + s;
}

/** The order key of a list's i-th node (its rank's, or one of its own). */
export function keyOf(e: Entries, i: number): string {
  if (!e.ranks) return keyAt(i);
  const r = e.ranks[i]!;
  return r >= 0 ? keyAt(r) : e.keys!.get(i)!;
}

/** A node's place in the order, to keep in a list (its rank, or its key). */
const rankOf = (e: Entries, i: number): number | string =>
  !e.ranks ? i : e.ranks[i]! >= 0 ? e.ranks[i]! : e.keys!.get(i)!;

/** A new id for a node of a document read in part: long enough not to be any of the file's. */
export function longId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  let id = "";
  for (const b of bytes) id += DIGITS[b % 62];
  return id;
}

/** A top-level node the document holds. */
interface Held {
  /** Its record. */
  top: string;
  bytes: number;
  /** When it was last in view (a count of views). */
  seen: number;
  /** A component, or holds one: never let go. */
  pinned: boolean;
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();
/** Bytes copied from the old file at a time, when saving. */
const COPY_PIECE = 16 << 20;

export class OnDemand {
  /** The page records' ids, by the index's pages. */
  private pageId: string[] = [];
  /** The top-level nodes held, by page and entry. */
  private held: Map<number, Held>[] = [];
  /** A held top-level node's record → where it is in the index. */
  private entryOf = new Map<string, { page: number; entry: number }>();
  /** Every record read from the file or added since → its top-level node's record. */
  private topOf = new Map<string, string>();
  /** A top-level node's records (those it was read with, and added since). */
  private recordsOf = new Map<string, string[]>();
  /** Top-level nodes changed since the file was read or saved (by record). */
  private dirty = new Set<string>();
  /** Top-level nodes changed since the file was opened: kept (their changes can be undone). */
  private edited = new Set<string>();
  /** Entries deleted from the document (they aren't written). */
  private removed: Set<number>[] = [];
  /** Each page's bounds (worked out when asked). */
  private bounds: (Rect | null | undefined)[] = [];
  private views = 0;
  private generation = 0;
  private bytesHeld = 0;
  private readonly maxInView: number;
  private readonly batch: number;
  budget: number;

  constructor(
    readonly doc: Y.Doc,
    public index: PenIndex,
    public source: ByteSource,
    options: OnDemandOptions,
  ) {
    this.budget = options.budget;
    this.maxInView = options.maxInView ?? 4000;
    this.batch = options.batch ?? 400;
    doc.on("afterTransaction", this.follow);
  }

  dispose(): void {
    this.doc.off("afterTransaction", this.follow);
    this.generation++;
  }

  /** Reads the file's top level, its pages and its components into the document. */
  async open(): Promise<void> {
    const { index } = this;
    // The file's own properties: all of it but its pages' list.
    const head = await this.source.read(0, index.open + 1);
    const tail = await this.source.read(index.close, index.size);
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(decoder.decode(head) + decoder.decode(tail)) as Record<
        string,
        unknown
      >;
    } catch (e) {
      throw new FileError(`This isn't a .pen file (${(e as Error).message}).`);
    }
    const version =
      typeof data.version === "string" ? data.version : PEN_VERSION;
    if (!version.startsWith("2."))
      throw new FileError(
        `This .pen file is version ${version}; only version 2 files can be opened.`,
      );
    // Older files are brought up to date as they are read, node by node; their nodes left as they
    // were couldn't be copied as they are when saving.
    if (older(version, "2.21"))
      throw new FileError(
        `This .pen file is version ${version}: too old to open a part at a time. Open it in Pen and save it again first.`,
      );
    const heads: PenNode[] = [];
    for (const p of index.pages) {
      if (p.start < 0) {
        heads.push({ type: "page", id: FIRST_PAGE_ID, name: FIRST_PAGE_NAME });
        continue;
      }
      const before = await this.source.read(p.start, p.open + 1);
      const after = await this.source.read(p.close, p.end);
      const page = JSON.parse(
        decoder.decode(before) + decoder.decode(after),
      ) as PenNode;
      delete page.children;
      heads.push(page);
    }
    // The pages' ids (a page without one, or with one taken, gets one).
    const seen = new Set<string>();
    for (const h of heads) {
      if (
        typeof h.id !== "string" ||
        !h.id ||
        h.id.includes("/") ||
        seen.has(h.id)
      )
        h.id = longId();
      seen.add(h.id);
    }
    this.pageId = heads.map((h) => h.id!);
    this.held = index.pages.map(() => new Map());
    this.removed = index.pages.map(() => new Set());
    this.doc.transact(() => {
      const meta = metaOf(this.doc);
      meta.set("version", version);
      for (const [k, v] of Object.entries(data))
        if (
          k !== "children" &&
          k !== "variables" &&
          k !== "version" &&
          v !== undefined
        )
          meta.set(k, v);
      const vars = variablesOf(this.doc);
      if (data.variables && typeof data.variables === "object")
        for (const [k, v] of Object.entries(data.variables))
          if (v && typeof v === "object") vars.set(k, v as never);
      heads.forEach((h, i) =>
        insertAsIs(this.doc, ROOT_ID, { ...h, children: [] }, keyAt(i)),
      );
    }, LOADING);
    // The components, wherever they are: instances anywhere show them.
    for (let p = 0; p < index.pages.length; p++) {
      const nodes = index.pages[p]!.nodes;
      const wanted: number[] = [];
      for (let i = 0; i < nodes.length; i++)
        if (nodes.flags[i]! & HAS_COMPONENT) wanted.push(i);
      await this.read(p, wanted, true);
    }
  }

  /** The index's page for a page record (undefined: a page made since, all held). */
  pageOf(id: string): number | undefined {
    const p = this.pageId.indexOf(id);
    return p < 0 ? undefined : p;
  }

  /** What a page's top-level nodes cover, as the file gives them (undefined: none). */
  pageBounds(id: string): Rect | undefined {
    const p = this.pageOf(id);
    if (p === undefined) return undefined;
    if (this.bounds[p] === undefined) {
      const e = this.index.pages[p]!.nodes;
      let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < e.length; i++) {
        const [x, y, w, h] = boxOf(e, i);
        if (x < l) l = x;
        if (y < t) t = y;
        if (x + w > r) r = x + w;
        if (y + h > b) b = y + h;
      }
      this.bounds[p] =
        l === Infinity ? null : { x: l, y: t, w: r - l, h: b - t };
    }
    return this.bounds[p] ?? undefined;
  }

  /**
   * The part of page `id` in `view`: the top-level nodes there are read (unless there are too many to
   * see), and the document lets go of others while it holds more than its budget. Resolves once they
   * are read; a later view stops this one's reading.
   */
  async show(id: string, view: Rect, around?: Rect): Promise<void> {
    const gen = ++this.generation;
    while (this.saving) await this.saving;
    if (gen !== this.generation) return;
    const p = this.pageOf(id);
    const tick = ++this.views;
    if (p === undefined) return;
    const e = this.index.pages[p]!.nodes;
    const held = this.held[p]!;
    const removed = this.removed[p]!;
    // What is in view, then (`around` it: read ahead) what is near, while they aren't too many.
    const inView: number[] = [];
    const near: number[] = [];
    const outer = around ?? view;
    let tooMany = false;
    for (let i = 0; i < e.length; i++) {
      if (!overlaps(e, i, outer)) continue;
      const h = held.get(i);
      if (h) {
        h.seen = tick;
        continue;
      }
      if (removed.has(i)) continue;
      if (overlaps(e, i, view)) {
        inView.push(i);
        if (inView.length > this.maxInView) {
          tooMany = true;
          break;
        }
      } else near.push(i);
    }
    const missing: number[] = [];
    if (!tooMany) {
      // Nearest the middle first.
      const cx = view.x + view.w / 2;
      const cy = view.y + view.h / 2;
      const d = (i: number) => {
        const [x, y, w, h] = boxOf(e, i);
        return (x + w / 2 - cx) ** 2 + (y + h / 2 - cy) ** 2;
      };
      missing.push(...inView.sort((a, b) => d(a) - d(b)));
      if (inView.length + near.length <= this.maxInView)
        missing.push(...near.sort((a, b) => d(a) - d(b)));
    }
    for (let at = 0; at < missing.length; at += this.batch) {
      if (gen !== this.generation) return;
      const some = missing.slice(at, at + this.batch);
      // Room first: a view never takes more than the budget.
      const need = some.reduce((n, i) => n + (e.end[i]! - e.start[i]!), 0);
      this.letGo(this.budget - need, tick);
      if (this.bytesHeld + need > this.budget) break;
      await this.read(p, some, false, tick);
    }
    this.letGo(this.budget, tick);
  }

  /**
   * Boxes standing for page `id`'s top-level nodes in `view` that the document doesn't hold: x, y,
   * width, height for each. Past `max` of them, a coarser cover: the cells of a grid over the view
   * that some lie in (runs of them along a row as one box).
   */
  ghosts(id: string, view: Rect, max = 50_000): Float32Array {
    const p = this.pageOf(id);
    if (p === undefined) return new Float32Array();
    const e = this.index.pages[p]!.nodes;
    const held = this.held[p]!;
    const removed = this.removed[p]!;
    const out: number[] = [];
    let count = 0;
    for (let i = 0; i < e.length; i++) {
      if (!overlaps(e, i, view) || held.has(i) || removed.has(i)) continue;
      if (++count > max) break;
      out.push(...boxOf(e, i));
    }
    if (count <= max) return new Float32Array(out);
    const G = 512;
    const cw = view.w / G;
    const ch = view.h / G;
    const cells = new Uint8Array(G * G);
    for (let i = 0; i < e.length; i++) {
      if (!overlaps(e, i, view) || held.has(i) || removed.has(i)) continue;
      const [x, y, w, h] = boxOf(e, i);
      const c0 = Math.max(0, Math.floor((x - view.x) / cw));
      const c1 = Math.min(G - 1, Math.floor((x + w - view.x) / cw));
      const r0 = Math.max(0, Math.floor((y - view.y) / ch));
      const r1 = Math.min(G - 1, Math.floor((y + h - view.y) / ch));
      for (let r = r0; r <= r1; r++) cells.fill(1, r * G + c0, r * G + c1 + 1);
    }
    const runs: number[] = [];
    for (let r = 0; r < G; r++) {
      for (let c = 0; c < G; c++) {
        if (!cells[r * G + c]) continue;
        let c1 = c;
        while (c1 + 1 < G && cells[r * G + c1 + 1]) c1++;
        runs.push(view.x + c * cw, view.y + r * ch, (c1 - c + 1) * cw, ch);
        c = c1;
      }
    }
    return new Float32Array(runs);
  }

  /** What the document holds of the file, in the file's bytes; and how many top-level nodes. */
  stats(): { bytes: number; nodes: number; budget: number; dirty: number } {
    let nodes = 0;
    for (const h of this.held) nodes += h.size;
    return {
      bytes: this.bytesHeld,
      nodes,
      budget: this.budget,
      dirty: this.dirty.size,
    };
  }

  /** Whether anything changed since the file was read or saved. */
  get changed(): boolean {
    return this.dirty.size > 0;
  }

  /** Reads entries `which` of page `p` into the document (in batches of one change each). */
  private async read(
    p: number,
    which: number[],
    pinned: boolean,
    seen = this.views,
  ): Promise<void> {
    if (!which.length) return;
    const e = this.index.pages[p]!.nodes;
    const page = this.pageId[p]!;
    const held = this.held[p]!;
    which = [...which].sort((a, b) => a - b);
    // Neighbours in the file are read at once.
    const bytes = new Map<number, Uint8Array>();
    for (let k = 0; k < which.length; ) {
      let j = k;
      while (
        j + 1 < which.length &&
        which[j + 1] === which[j]! + 1 &&
        e.end[which[j + 1]!]! - e.start[which[k]!]! < COPY_PIECE
      )
        j++;
      const from = e.start[which[k]!]!;
      const run = await this.source.read(from, e.end[which[j]!]!);
      for (let m = k; m <= j; m++) {
        const i = which[m]!;
        bytes.set(i, run.subarray(e.start[i]! - from, e.end[i]! - from));
      }
      k = j + 1;
    }
    const urls = new Set<string>();
    const nodes = nodesOf(this.doc);
    this.doc.transact(() => {
      for (const i of which) {
        if (held.has(i) || !nodes.has(page)) continue;
        let spec: PenNode;
        try {
          spec = readNode(
            JSON.parse(decoder.decode(bytes.get(i)!)),
            `${p + 1}.${i + 1}`,
            urls,
          );
        } catch (err) {
          throw err instanceof FileError
            ? err
            : new FileError(
                `Node ${i + 1} of page ${p + 1} isn't valid JSON (${(err as Error).message}).`,
              );
        }
        const records = giveIds(spec, nodes);
        const top = insertAsIs(this.doc, page, spec, keyOf(e, i));
        const size = e.end[i]! - e.start[i]!;
        held.set(i, { top, bytes: size, seen, pinned });
        this.bytesHeld += size;
        this.entryOf.set(top, { page: p, entry: i });
        this.recordsOf.set(top, records);
        for (const r of records) this.topOf.set(r, top);
      }
    }, LOADING);
  }

  /** Lets go of top-level nodes out of view (the least recently seen first) until the document holds at most `bytes`. */
  private letGo(bytes: number, now: number): void {
    if (this.bytesHeld <= bytes) return;
    const can: { p: number; i: number; h: Held }[] = [];
    this.held.forEach((m, p) => {
      for (const [i, h] of m)
        if (
          !h.pinned &&
          h.seen < now &&
          !this.edited.has(h.top) &&
          !this.dirty.has(h.top)
        )
          can.push({ p, i, h });
    });
    can.sort((a, b) => a.h.seen - b.h.seen);
    const nodes = nodesOf(this.doc);
    this.doc.transact(() => {
      for (const { p, i, h } of can) {
        if (this.bytesHeld <= bytes) break;
        for (const r of this.recordsOf.get(h.top) ?? []) {
          nodes.delete(r);
          this.topOf.delete(r);
        }
        this.recordsOf.delete(h.top);
        this.entryOf.delete(h.top);
        this.held[p]!.delete(i);
        this.bytesHeld -= h.bytes;
      }
    }, LOADING);
  }

  /** A change by anyone but this: the top-level nodes it touched are changed (and kept). */
  private follow = (tr: Y.Transaction): void => {
    if (tr.origin === LOADING) return;
    const nodes = nodesOf(this.doc);
    const touched = new Set<string>();
    for (const [type, keys] of tr.changed) {
      if ((type as unknown) === nodes)
        for (const k of keys) if (k) touched.add(k);
      if ((type.parent as unknown) === nodes) {
        const id = (type as unknown as { _item: { parentSub: string | null } })
          ._item?.parentSub;
        if (id) touched.add(id);
      }
    }
    for (const id of touched) {
      const was = this.topOf.get(id);
      if (was) this.mark(was);
      const rec = nodes.get(id);
      if (!rec) {
        // Deleted: a top-level node read from the file isn't written any more.
        const at = this.entryOf.get(id);
        if (at) {
          const h = this.held[at.page]!.get(at.entry);
          if (h) {
            this.held[at.page]!.delete(at.entry);
            this.bytesHeld -= h.bytes;
          }
          this.removed[at.page]!.add(at.entry);
        }
        continue;
      }
      if (rec.get("type") === "page") continue;
      const top = this.topRecord(id);
      if (!top) continue;
      this.topOf.set(id, top);
      if (was !== top) {
        const list = this.recordsOf.get(top);
        if (list) list.push(id);
        else this.recordsOf.set(top, [id]);
      }
      // Back after a delete (undone).
      const at = this.entryOf.get(id);
      if (at && this.removed[at.page]!.delete(at.entry)) {
        const bytes = entryBytes(this.index.pages[at.page]!.nodes, at.entry);
        this.held[at.page]!.set(at.entry, {
          top: id,
          bytes,
          seen: this.views,
          pinned: false,
        });
        this.bytesHeld += bytes;
      }
      this.mark(top);
    }
  };

  private mark(top: string): void {
    this.dirty.add(top);
    this.edited.add(top);
    this.dirtyDuring?.add(top);
  }

  /** Top-level nodes changed while a save is under way (they are changed still once it is adopted). */
  private dirtyDuring: Set<string> | undefined;
  /** A save under way: nothing is read or let go meanwhile. */
  private saving: Promise<void> | undefined;

  /** The top-level node a record is in (its own, for a page's node). */
  private topRecord(id: string): string | undefined {
    const nodes = nodesOf(this.doc);
    for (let n = 0, at = id; n < 10_000; n++) {
      const parent = nodes.get(at)?.get("parent") as string | undefined;
      if (!parent || parent === ROOT_ID) return undefined;
      if (nodes.get(parent)?.get("type") === "page") return at;
      at = parent;
    }
    return undefined;
  }

  /**
   * Writes the file afresh to `sink`: the document's pages, each top-level node in order, copied from
   * the old file if the document doesn't hold it or holds it as it was, else written from the
   * document. Returns the new file's index; `adopt` it once the new file is in the old one's place.
   */
  async save(sink: ByteSink): Promise<PenIndex> {
    while (this.saving) await this.saving;
    this.dirtyDuring = new Set();
    // Nothing is read or let go until the new file is adopted (or the save given up: abandon).
    this.saving = new Promise<void>((r) => (this.saved_ = r));
    try {
      return await this.write(sink);
    } catch (e) {
      this.abandon();
      throw e;
    }
  }

  /** A save that didn't make it to the file: the document goes on from the old one. */
  abandon(): void {
    for (const t of this.dirtyDuring ?? []) this.dirty.add(t);
    this.dirtyDuring = undefined;
    this.saved = new Map();
    this.unlock();
  }

  private saved_: (() => void) | undefined;
  private unlock(): void {
    this.saving = undefined;
    this.saved_?.();
    this.saved_ = undefined;
  }

  private async write(sink: ByteSink): Promise<PenIndex> {
    const { doc } = this;
    const nodes = nodesOf(doc);
    const index = childIndex(doc);
    let pos = 0;
    const put = async (s: string | Uint8Array) => {
      const b = typeof s === "string" ? encoder.encode(s) : s;
      await sink(b);
      pos += b.length;
    };
    const head = headText(doc);
    await put(head);
    const out: PenIndex = { size: 0, open: pos - 2, close: 0, pages: [] };
    const ids = pageIds(doc);
    this.saved = new Map();
    for (let pi = 0; pi < ids.length; pi++) {
      const id = ids[pi]!;
      if (pi) await put(",\n");
      const start = pos + 4;
      const [before, after] = pageShell(pageHead(doc, id, nodes));
      await put(before);
      const page: IndexedPage = {
        start,
        end: 0,
        open: pos - 2,
        close: 0,
        nodes: new Entries(),
      };
      await this.writeNodes(id, pi, index, page.nodes, put, () => pos);
      page.close = pos + after.indexOf("]");
      await put(after);
      page.end = pos;
      page.nodes.trim();
      out.pages.push(page);
    }
    const tail = tailText(doc);
    out.close = pos + tail.indexOf("]");
    await put(tail);
    out.size = pos;
    out.pageIds = ids;
    return out;
  }

  /** Where saving put each held top-level node (record → entry): for adopt. */
  private saved = new Map<string, { page: number; entry: number }>();

  /** A page's top-level nodes, in order: copied, or written from the document. */
  private async writeNodes(
    id: string,
    pi: number,
    index: ChildIndex,
    into: Entries,
    put: (s: string | Uint8Array) => Promise<void>,
    at: () => number,
  ): Promise<void> {
    const nodes = nodesOf(this.doc);
    const p = this.pageOf(id);
    const e = p === undefined ? undefined : this.index.pages[p]!.nodes;
    const held = p === undefined ? undefined : this.held[p]!;
    const removed = p === undefined ? undefined : this.removed[p]!;
    const kids = index.children(id);
    const keyOf_ = (r: string) => nodes.get(r)!.get("order") as string;
    // Which of the file's entries go as they are: not held (and not deleted), or held unchanged.
    const asIs = (i: number) => {
      if (removed!.has(i)) return false;
      const h = held!.get(i);
      return !h || !this.dirty.has(h.top);
    };
    let k = 0; // into kids
    let i = 0; // into the file's entries
    let first = true;
    const sep = async () => {
      if (!first) await put(",\n");
      first = false;
    };
    const n = e?.length ?? 0;
    while (k < kids.length || i < n) {
      // Skip the file's entries that aren't written as they are (held changed ones come from kids).
      while (i < n && !asIs(i)) i++;
      // Held unchanged ones are in kids too: skip them there.
      while (k < kids.length && this.isAsIs(kids[k]!, p)) k++;
      const fileKey = i < n ? keyOf(e!, i) : undefined;
      const kidKey = k < kids.length ? keyOf_(kids[k]!) : undefined;
      if (fileKey === undefined && kidKey === undefined) break;
      if (kidKey !== undefined && (fileKey === undefined || kidKey < fileKey)) {
        const r = kids[k++]!;
        // (Deleted since saving started.)
        if (!nodes.has(r)) continue;
        await sep();
        const text = nodeText(this.doc, r, index, nodes);
        const start = at() + 8;
        await put(text);
        const rec = nodes.get(r)!;
        const num = (v: unknown) => (typeof v === "number" ? v : NaN);
        const box = [
          num(rec.get("x")),
          num(rec.get("y")),
          num(rec.get("width")),
          num(rec.get("height")),
        ] as [number, number, number, number];
        const comp = holdsComponent(r, index, nodes);
        this.saved.set(r, { page: pi, entry: into.length });
        into.add(
          start,
          at(),
          ...box,
          (comp ? HAS_COMPONENT : 0) | (box.every(Number.isFinite) ? SIZED : 0),
          keyOf_(r),
        );
        continue;
      }
      // A run of the file's entries as they are, copied at once.
      let j = i;
      while (
        j + 1 < n &&
        asIs(j + 1) &&
        (kidKey === undefined || keyOf(e!, j + 1) < kidKey) &&
        e!.end[j + 1]! - e!.start[i]! < COPY_PIECE
      )
        j++;
      await sep();
      const base = at() - e!.start[i]!;
      await put(await this.source.read(e!.start[i]!, e!.end[j]!));
      for (let m = i; m <= j; m++) {
        const h = held!.get(m);
        if (h) this.saved.set(h.top, { page: pi, entry: into.length });
        into.add(
          e!.start[m]! + base,
          e!.end[m]! + base,
          e!.box[m * 4]!,
          e!.box[m * 4 + 1]!,
          e!.box[m * 4 + 2]!,
          e!.box[m * 4 + 3]!,
          e!.flags[m]!,
          rankOf(e!, m),
        );
      }
      i = j + 1;
    }
  }

  /** Whether a page's top-level record is one of the file's, held unchanged, on its page (it is copied with the file's entries). */
  private isAsIs(r: string, p: number | undefined): boolean {
    const at = this.entryOf.get(r);
    return !!at && at.page === p && !this.dirty.has(r);
  }

  /**
   * The file saved (save) is now where the document's file is: the document goes on from it. Its held
   * top-level nodes are now its entries (and are unchanged). Order keys stay as they were: the new
   * file's entries keep theirs (Entries.ranks), so what undo brings back goes where it was.
   */
  adopt(index: PenIndex, source: ByteSource): void {
    const ids = index.pageIds ?? [];
    const nodes = nodesOf(this.doc);
    this.index = index;
    this.source = source;
    this.bounds = [];
    const old = this.held;
    const pinned = new Set<string>();
    for (const m of old)
      for (const h of m.values()) if (h.pinned) pinned.add(h.top);
    this.pageId = ids;
    this.held = ids.map(() => new Map());
    this.removed = ids.map(() => new Set());
    this.entryOf.clear();
    this.bytesHeld = 0;
    for (const [r, { page: p, entry }] of this.saved) {
      // (Deleted since: not held.)
      if (!nodes.has(r)) continue;
      const e = index.pages[p]!.nodes;
      const bytes = entryBytes(e, entry);
      this.held[p]!.set(entry, {
        top: r,
        bytes,
        seen: this.views,
        pinned: pinned.has(r) || !!(e.flags[entry]! & HAS_COMPONENT),
      });
      this.entryOf.set(r, { page: p, entry });
      this.bytesHeld += bytes;
    }
    this.saved = new Map();
    this.dirty = this.dirtyDuring ?? new Set();
    this.dirtyDuring = undefined;
    this.unlock();
  }
}

/** Gives a node read from the file, and those in it, ids free in the document (theirs where they are; in place). Returns them all. */
function giveIds(spec: PenNode, nodes: Y.Map<Y.Map<unknown>>): string[] {
  const out: string[] = [];
  const mine = new Set<string>();
  const visit = (s: PenNode) => {
    const id = s.id;
    if (
      typeof id !== "string" ||
      !id ||
      id.includes("/") ||
      mine.has(id) ||
      nodes.has(id)
    )
      s.id = longId();
    mine.add(s.id!);
    out.push(s.id!);
    const list = (l: unknown) => {
      if (Array.isArray(l))
        for (const c of l) if (c && typeof c === "object") visit(c as PenNode);
    };
    // As assignIds: an instance's children, its slots' fills, then its replacements.
    if (s.type === "ref") {
      list(s.children);
      const desc = s.descendants;
      if (desc && typeof desc === "object") {
        for (const path in desc) {
          const entry = desc[path];
          if (
            entry &&
            typeof entry === "object" &&
            typeof entry.type !== "string"
          )
            list(entry.children);
        }
        for (const path in desc) {
          const entry = desc[path];
          if (
            entry &&
            typeof entry === "object" &&
            typeof entry.type === "string"
          )
            visit(entry as PenNode);
        }
      }
    } else list(s.children);
  };
  visit(spec);
  return out;
}

function holdsComponent(
  id: string,
  index: ChildIndex,
  nodes: Y.Map<Y.Map<unknown>>,
): boolean {
  if (nodes.get(id)?.get("reusable") === true) return true;
  for (const c of index.all(id))
    if (holdsComponent(c, index, nodes)) return true;
  return false;
}

/** An entry's box (a node without numbers for it: where the file puts it, else 0, and 100 wide and high). */
function boxOf(e: Entries, i: number): [number, number, number, number] {
  const b = e.box;
  const x = b[i * 4]!;
  const y = b[i * 4 + 1]!;
  const w = b[i * 4 + 2]!;
  const h = b[i * 4 + 3]!;
  return [
    x === x ? x : 0,
    y === y ? y : 0,
    w === w ? w : 100,
    h === h ? h : 100,
  ];
}

function overlaps(e: Entries, i: number, r: Rect): boolean {
  const [x, y, w, h] = boxOf(e, i);
  return x < r.x + r.w && x + w > r.x && y < r.y + r.h && y + h > r.y;
}

const entryBytes = (e: Entries, i: number) => e.end[i]! - e.start[i]!;

function older(a: string, b: string): boolean {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++)
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0);
  return false;
}
