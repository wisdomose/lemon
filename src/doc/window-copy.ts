// The window's share of a big document: the pages it has shown, every component (and the frames
// they sit in), and everything that isn't a node (variables, themes, comments, pictures). The main
// process keeps the whole document; the window gets this copy instead, so a file with ten pages of
// 10,000 screens each opens, and stays, about as quick as one page of them.
//
// The copy is a Y.Doc of its own. The window replicates it with Yjs as it would the whole document,
// so the window keeps its rules with agents (doc/live.ts): its undo history, and its edits winning
// same-moment ties (the copy's own client id is an agent's, as the whole document's is). Between
// the copy and the whole document, changes go record by record, property by property, in the same
// moment (both are here): what the window changed goes to the whole document as the window's
// change (PersonChange, so agents see it as a person's), and what anyone else changed comes to the
// copy when the copy holds that record or should.
//
// A record the copy holds stays in it (and keeps following the document) after it moves to a page
// the window hasn't loaded; the window only ever draws the page it shows.
import * as Y from "yjs";
import { ROOT_ID } from "./schema.js";
import { agentClientId } from "./live.js";
import type { PenNode } from "./schema.js";
import { currentPage, newId, nodesOf, viewOf, type Keep } from "./store.js";

/** A document with pages and at least this many records goes to the window a page at a time (this copy). */
export const WINDOW_COPY_RECORDS = 50_000;

/** The origin of what the copy takes from the whole document. */
export const FROM_DOCUMENT = "from-document";
/** The origin of a page loaded into the copy (sent to the window as the answer to its asking). */
export const PAGE_LOAD = "page-load";

type Rec = Y.Map<unknown>;
type Changed = Map<Y.AbstractType<Y.YEvent<any>>, Set<string | null>>;

/** What the copy holds, for a test or a check. */
export interface CopyStats {
  records: number;
  loadedPages: string[];
}

export class WindowCopy {
  /** What the window replicates. */
  readonly doc = new Y.Doc();
  /** Pages whose every record is in the copy (ROOT_ID: nodes on the document itself, in a file without pages). */
  private readonly loaded = new Set<string>([ROOT_ID]);
  /** Every id the copy has held: a window's new record with an id the document has elsewhere is told apart from a replaced one. */
  private readonly known = new Set<string>();
  /** The whole document, once there is one (see ahead). */
  private full: Y.Doc | undefined;
  /** The whole document's tree, kept as it changes. */
  private tree!: Tree;
  private stopFull: (() => void) | undefined;
  private readonly stopCopy: () => void;
  /** What the window changed before there was a whole document: by record (null: all of it), and other maps' keys by name. */
  private early:
    | {
        records: Map<string, Set<string> | null>;
        maps: Map<string, Set<string>>;
      }
    | undefined;

  /** A copy of `full` (as it is) for a window; without `full`, see ahead. */
  constructor(
    /** The origin the window's changes come in with (and go to the whole document with). */
    private readonly fromWindow: unknown,
    full?: Y.Doc,
  ) {
    this.doc.clientID = agentClientId();
    const onCopy = (tr: Y.Transaction) => {
      if (tr.origin !== this.fromWindow || !tr.changed.size) return;
      if (this.full) this.toFull(tr);
      else this.remember(tr);
    };
    this.doc.on("afterTransaction", onCopy);
    this.stopCopy = () => this.doc.off("afterTransaction", onCopy);
    if (!full) return;
    this.full = full;
    this.tree = new Tree(full);
    this.loaded.add(currentPage(full));
    const fullNodes = nodesOf(full);
    const want = this.wantedIds();
    this.doc.transact(() => {
      for (const [name, type] of full.share) {
        if (name === "nodes" || !(type instanceof Y.Map)) continue;
        const dst = this.doc.getMap(name);
        type.forEach((v, k) => dst.set(k, plain(v)));
      }
      const nodes = nodesOf(this.doc);
      for (const id of want) {
        nodes.set(id, cloneRecord(fullNodes.get(id)!));
        this.known.add(id);
      }
    }, FROM_DOCUMENT);
    this.follow();
  }

  /**
   * A copy made before the whole document is (from the file, by `fill`, with page `page` all in it),
   * so the window can start meanwhile. What the window changes waits for attach.
   */
  static ahead(
    fromWindow: unknown,
    page: string,
    fill: (copy: Y.Doc) => void,
  ): WindowCopy {
    const copy = new WindowCopy(fromWindow);
    copy.loaded.add(page);
    copy.doc.transact(() => fill(copy.doc), FROM_DOCUMENT);
    for (const id of nodesOf(copy.doc).keys()) copy.known.add(id);
    copy.early = { records: new Map(), maps: new Map() };
    return copy;
  }

  /** Whether the copy follows the whole document yet (see ahead). */
  get attached(): boolean {
    return !!this.full;
  }

  /**
   * The whole document, made from the same file as the copy (ahead): what the window changed meanwhile
   * goes to it, what it has that the copy doesn't (comments, say) comes, and from now on they follow each other.
   */
  attach(full: Y.Doc): void {
    if (this.full) return;
    this.full = full;
    this.tree = new Tree(full);
    const early = this.early ?? { records: new Map(), maps: new Map() };
    this.early = undefined;
    const nodes = nodesOf(this.doc);
    const fullNodes = nodesOf(full);
    let clashes: Set<string> | undefined;
    for (const [id, keys] of early.records) {
      if (keys !== null || !nodes.has(id)) continue;
      if (!this.known.has(id) && fullNodes.has(id))
        (clashes ??= new Set()).add(id);
      else this.known.add(id);
    }
    const renamed = clashes ? this.rename(clashes) : [];
    full.transact(() => {
      for (const [id, keys] of early.records) {
        if (clashes?.has(id)) continue;
        // One the window made and deleted again: nothing of the document's.
        if (!nodes.has(id) && !this.known.has(id)) continue;
        const rec = nodes.get(id);
        const to = fullNodes.get(id);
        if (keys === null || !rec || !to) syncRecord(nodes, fullNodes, id);
        else for (const k of keys) syncKey(rec, to, k);
      }
      for (const id of renamed) syncRecord(nodes, fullNodes, id);
      for (const [name, keys] of early.maps) {
        const from = this.doc.getMap(name);
        const to = full.getMap(name);
        for (const k of keys) syncKey(from, to, k);
      }
    }, this.fromWindow);
    this.doc.transact(() => {
      for (const [name, type] of full.share) {
        if (name === "nodes" || !(type instanceof Y.Map)) continue;
        const touched = early.maps.get(name);
        const dst = this.doc.getMap(name);
        type.forEach((_v, k) => touched?.has(k) || syncKey(type, dst, k));
        for (const k of [...dst.keys()])
          if (!type.has(k) && !touched?.has(k)) dst.delete(k);
      }
    }, FROM_DOCUMENT);
    this.follow();
  }

  /** Starts following the whole document. */
  private follow(): void {
    const full = this.full!;
    const onFull = (tr: Y.Transaction) => {
      if (!tr.changed.size) return;
      this.tree.follow(tr);
      if (tr.origin === this.fromWindow) return;
      this.fromFull(tr);
      // Someone else chose the page the window shows (deleting the one it showed, say): it comes too.
      const page = viewOf(this.doc).get("page");
      if (typeof page === "string") this.load(page, FROM_DOCUMENT);
    };
    full.on("afterTransaction", onFull);
    this.stopFull = () => full.off("afterTransaction", onFull);
  }

  /** Notes what a change of the window's touched, for attach. */
  private remember(tr: Y.Transaction): void {
    const early = this.early!;
    const nodes = nodesOf(this.doc) as unknown;
    const names = new Map<unknown, string>();
    for (const [name, type] of this.doc.share) names.set(type, name);
    for (const [type, keys] of tr.changed) {
      const name = names.get(type);
      if (type === nodes) {
        for (const id of keys) if (id !== null) early.records.set(id, null);
      } else if (name !== undefined) {
        let set = early.maps.get(name);
        if (!set) early.maps.set(name, (set = new Set()));
        for (const k of keys) if (k !== null) set.add(k);
      } else {
        let t: Y.AbstractType<any> | null = type;
        while (t && t.parent && (t.parent as unknown) !== nodes)
          t = t.parent as Y.AbstractType<any>;
        const id =
          t && (t.parent as unknown) === nodes ? t._item?.parentSub : undefined;
        if (!id) continue;
        const had = early.records.get(id);
        if (had === null) continue;
        if (t !== type || keys.has(null)) {
          early.records.set(id, null);
          continue;
        }
        const set = had ?? new Set<string>();
        for (const k of keys) if (k !== null) set.add(k);
        early.records.set(id, set);
      }
    }
  }

  /** Applies a change the window made (a Yjs update of the copy). */
  push(update: Uint8Array): void {
    Y.applyUpdate(this.doc, update, this.fromWindow);
  }

  /** The copy, for the window to start from. */
  state(): Uint8Array {
    return Y.encodeStateAsUpdate(this.doc);
  }

  /** Whether every record of page `id` is in the copy. */
  hasPage(id: string): boolean {
    return this.loaded.has(id);
  }

  /**
   * Brings every record of page `id` into the copy. Returns that change as an update for the window
   * (it isn't sent on its own: origin PAGE_LOAD), or undefined when the page was in the copy already.
   */
  loadPage(id: string): Uint8Array | undefined {
    const before = Y.encodeStateVector(this.doc);
    return this.load(id, PAGE_LOAD)
      ? Y.encodeStateAsUpdate(this.doc, before)
      : undefined;
  }

  /** Brings page `id`'s records into the copy, in a change with `origin`; whether anything came. */
  private load(id: string, origin: unknown): boolean {
    if (
      this.loaded.has(id) ||
      nodesOf(this.full!).get(id)?.get("type") !== "page"
    )
      return false;
    this.loaded.add(id);
    this.doc.transact(() => this.bring(this.tree.below(id)), origin);
    return true;
  }

  stats(): CopyStats {
    return {
      records: nodesOf(this.doc).size,
      loadedPages: [...this.loaded].filter((p) => p !== ROOT_ID),
    };
  }

  dispose(): void {
    this.stopFull?.();
    this.stopCopy();
    this.doc.destroy();
  }

  // ---- What goes in the copy -------------------------------------------------------------------

  /** Pages, the loaded pages' records, components with all inside them, and the frames they sit in. */
  private wantedIds(): Set<string> {
    const { tree } = this;
    const out = new Set<string>();
    for (const top of tree.children(ROOT_ID)) {
      out.add(top);
      if (!this.tree.isPage(top) || this.loaded.has(top))
        for (const id of tree.below(top)) out.add(id);
    }
    for (const c of tree.components) {
      if (out.has(c) || tree.pageOf(c) === undefined) continue;
      out.add(c);
      for (const id of tree.below(c)) out.add(id);
      // The frames a component sits in, up to its page (not their other children).
      for (
        let p = tree.parentOf.get(c);
        p && p !== ROOT_ID && !out.has(p);
        p = tree.parentOf.get(p)
      )
        out.add(p);
    }
    return out;
  }

  /** Copies records `ids` from the document into the copy, those it hasn't (in a transaction of the copy). */
  private bring(ids: Iterable<string>): void {
    const nodes = nodesOf(this.doc);
    const fullNodes = nodesOf(this.full!);
    for (const id of ids) {
      if (nodes.has(id)) continue;
      const rec = fullNodes.get(id);
      if (!rec) continue;
      nodes.set(id, cloneRecord(rec));
      this.known.add(id);
    }
  }

  /** Whether record `id` (not in the copy) belongs in it now: on a loaded page, a page, or in a component. */
  private wanted(id: string): boolean {
    const nodes = nodesOf(this.full!);
    let component = false;
    let p: string | undefined = id;
    for (let n = 0; p && n < 10_000; n++) {
      if (p === ROOT_ID) return true;
      const rec = nodes.get(p);
      if (!rec) return false;
      if (rec.get("type") === "page")
        return p === id || component || this.loaded.has(p);
      if (rec.get("reusable")) component = true;
      p = rec.get("parent") as string | undefined;
    }
    return false;
  }

  // ---- From the whole document to the copy -----------------------------------------------------

  private fromFull(tr: Y.Transaction): void {
    const nodes = nodesOf(this.doc);
    const fullNodes = nodesOf(this.full!);
    const added: string[] = [];
    this.doc.transact(() => {
      mirror(this.full!, this.doc, tr.changed, {
        want: (id) => this.wanted(id),
        addChanged: true,
        onAdd: (id) => {
          this.known.add(id);
          added.push(id);
        },
      });
      // A node that moved onto a loaded page, or into a component, or became one: what is inside it
      // comes too (it was elsewhere, and so perhaps not here).
      for (const [type, keys] of tr.changed) {
        if (
          (type.parent as unknown) !== fullNodes ||
          !(keys.has("parent") || keys.has("reusable"))
        )
          continue;
        const id = type._item?.parentSub;
        if (
          id &&
          nodes.has(id) &&
          (fullNodes.get(id) as unknown) === type &&
          this.wanted(id)
        )
          this.bring(this.tree.below(id));
      }
      // The frames a record that came in sits in (a component on a page the copy hasn't loaded).
      for (const id of added) {
        for (
          let p = this.tree.parentOf.get(id);
          p && p !== ROOT_ID && !nodes.has(p);
          p = this.tree.parentOf.get(p)
        )
          this.bring([p]);
      }
    }, FROM_DOCUMENT);
  }

  // ---- From the window (through the copy) to the whole document --------------------------------

  private toFull(tr: Y.Transaction): void {
    const nodes = nodesOf(this.doc);
    const fullNodes = nodesOf(this.full!);
    // A new record whose id the document already has, on a page the window hasn't loaded: it gets
    // another id (in the copy, so in the window too) rather than replace that one.
    const top = tr.changed.get(
      nodes as unknown as Y.AbstractType<Y.YEvent<any>>,
    );
    let clashes: Set<string> | undefined;
    if (top) {
      for (const id of top) {
        if (id === null) continue;
        // Made and deleted again in the one change: nothing of the document's.
        if (!nodes.has(id)) {
          if (!this.known.has(id)) (clashes ??= new Set()).add(id);
          continue;
        }
        if (!this.known.has(id) && fullNodes.has(id))
          (clashes ??= new Set()).add(id);
        else this.known.add(id);
      }
    }
    const renamed = clashes
      ? this.rename(new Set([...clashes].filter((id) => nodes.has(id))))
      : [];
    this.full!.transact(() => {
      mirror(this.doc, this.full!, tr.changed, {
        want: () => true,
        addChanged: false,
        ...(clashes ? { skip: clashes } : {}),
      });
      for (const id of renamed) syncRecord(nodes, fullNodes, id);
    }, this.fromWindow);
  }

  /** Gives the copy's records `ids` new ids; returns every record that changed for it (the new ids among them). */
  private rename(ids: Set<string>): string[] {
    const nodes = nodesOf(this.doc);
    const touched: string[] = [];
    this.doc.transact(() => {
      for (const old of ids) {
        const rec = nodes.get(old);
        if (!rec) continue;
        let fresh = newId(this.full!);
        while (nodes.has(fresh)) fresh = newId(this.full!);
        nodes.set(fresh, cloneRecord(rec));
        nodes.delete(old);
        this.known.add(fresh);
        touched.push(fresh);
        for (const [id, r] of nodes) {
          let changed = false;
          if (r.get("parent") === old)
            (r.set("parent", fresh), (changed = true));
          if (r.get("type") === "ref" && r.get("ref") === old)
            (r.set("ref", fresh), (changed = true));
          if (changed) touched.push(id);
        }
      }
    }, FROM_DOCUMENT);
    return touched;
  }
}

// ---- Helpers ---------------------------------------------------------------------------------------

/**
 * The document's tree as parent and children by id, kept as the document changes (each change costs
 * what it touched, so a page's records, or what is inside a node, are found without a walk over all).
 */
export class Tree {
  readonly parentOf = new Map<string, string>();
  private readonly kids = new Map<string, Set<string>>();
  /** Records that are components (`reusable`). */
  readonly components = new Set<string>();
  private readonly nodes: Y.Map<Rec>;

  constructor(readonly doc: Y.Doc) {
    this.nodes = nodesOf(doc);
    const items = (this.nodes as unknown as { _map: Map<string, Y.Item> })._map;
    for (const [id, item] of items)
      if (!item.deleted)
        this.place(id, (item.content as Y.ContentType).type as Rec);
  }

  /** Follows a change to the document. */
  follow(tr: Y.Transaction): void {
    const nodes = this.nodes;
    for (const [type, keys] of tr.changed) {
      if ((type as unknown) === nodes) {
        for (const id of keys) if (id !== null) this.place(id, nodes.get(id));
      } else if (
        (type.parent as unknown) === nodes &&
        (keys.has("parent") || keys.has("reusable"))
      ) {
        const id = type._item?.parentSub;
        if (id && (nodes.get(id) as unknown) === type)
          this.place(id, type as unknown as Rec);
      }
    }
  }

  /** Record `id` is `rec` now (undefined: gone). */
  private place(id: string, rec: Rec | undefined): void {
    const was = this.parentOf.get(id);
    const parent = rec?.get("parent");
    const now = typeof parent === "string" ? parent : undefined;
    if (was !== now) {
      if (was !== undefined) this.kids.get(was)?.delete(id);
      if (now === undefined) this.parentOf.delete(id);
      else {
        this.parentOf.set(id, now);
        let set = this.kids.get(now);
        if (!set) this.kids.set(now, (set = new Set()));
        set.add(id);
      }
    }
    if (rec?.get("reusable")) this.components.add(id);
    else this.components.delete(id);
  }

  children(id: string): Iterable<string> {
    return this.kids.get(id) ?? [];
  }

  /** Every record inside `id` (not `id` itself). */
  *below(id: string): Generator<string> {
    const stack = [id];
    const seen = new Set<string>([id]);
    while (stack.length) {
      const set = this.kids.get(stack.pop()!);
      if (!set) continue;
      for (const c of set) {
        if (seen.has(c) || !this.nodes.has(c)) continue;
        seen.add(c);
        stack.push(c);
        yield c;
      }
    }
  }

  isPage(id: string): boolean {
    return this.nodes.get(id)?.get("type") === "page";
  }

  /** The page record `id` is on (itself for a page; ROOT_ID for a node on the document itself), or undefined when it hangs from nothing. */
  pageOf(id: string): string | undefined {
    let p = id;
    for (let n = 0; n < 10_000; n++) {
      if (!this.nodes.has(p)) return undefined;
      const parent = this.parentOf.get(p);
      if (parent === ROOT_ID) return this.isPage(p) ? p : ROOT_ID;
      if (parent === undefined) return undefined;
      p = parent;
    }
    return undefined;
  }
}

/** A value as the other document keeps it (a nested Yjs type, which no record has today, as plain data). */
function plain(v: unknown): unknown {
  return v instanceof Y.AbstractType ? v.toJSON() : v;
}

function cloneRecord(rec: Rec): Rec {
  const m = new Y.Map<unknown>();
  rec.forEach((v, k) => m.set(k, plain(v)));
  return m;
}

/**
 * Which of a file's nodes (its pages, ids assigned) go in a window's copy made from it ahead of the
 * whole document: the first page (the one shown) all; other pages, their components with everything
 * in them, and the frames those sit in.
 */
export function windowShare(pages: PenNode[]): { page: string; keep: Keep } {
  const page = pages[0]?.id ?? ROOT_ID;
  /** Nodes with a component inside. */
  const holding = new WeakSet<PenNode>();
  const holds = (n: PenNode): boolean => {
    let any = false;
    if (n.type !== "ref" && Array.isArray(n.children))
      for (const c of n.children)
        if (c && typeof c === "object" && (holds(c) || c.reusable)) any = true;
    if (any) holding.add(n);
    return any;
  };
  for (const p of pages) if (p.id !== page) holds(p);
  const keep: Keep = (n) => {
    if (n.type === "page") return n.id === page ? "all" : "some";
    if (n.reusable) return "all";
    return holding.has(n) ? "some" : "none";
  };
  return { page, keep };
}

/** Makes `to`'s key `k` the same as `from`'s. */
function syncKey(from: Y.Map<unknown>, to: Y.Map<unknown>, k: string): void {
  if (!from.has(k)) {
    if (to.has(k)) to.delete(k);
    return;
  }
  const v = from.get(k);
  if (!same(to.get(k), v)) to.set(k, plain(v));
}

/** Makes `dst`'s record `id` the same as `src`'s (all of it). */
function syncRecord(src: Y.Map<Rec>, dst: Y.Map<Rec>, id: string): void {
  const from = src.get(id);
  if (!from) {
    if (dst.has(id)) dst.delete(id);
    return;
  }
  const to = dst.get(id);
  if (!to) {
    dst.set(id, cloneRecord(from));
    return;
  }
  from.forEach((v, k) => {
    if (!same(to.get(k), v)) to.set(k, plain(v));
  });
  for (const k of [...to.keys()]) if (!from.has(k)) to.delete(k);
}

interface MirrorOptions {
  /** Whether a record `dst` doesn't have should come. */
  want(id: string): boolean;
  /** Records left alone. */
  skip?: Set<string>;
  /** Whether a record `dst` doesn't have comes when only some of its properties changed (else only a new or replaced record comes). */
  addChanged: boolean;
  /** A record came into `dst`; `existing`: it was in `src` before this change (moved, or changed into something `dst` wants). */
  onAdd?(id: string, existing: boolean): void;
}

/** Copies what a transaction changed in `src` into `dst` (run inside a transaction of `dst`). */
function mirror(
  src: Y.Doc,
  dst: Y.Doc,
  changed: Changed,
  o: MirrorOptions,
): void {
  const srcNodes = nodesOf(src);
  const dstNodes = nodesOf(dst);
  const names = new Map<unknown, string>();
  for (const [name, type] of src.share) names.set(type, name);
  const nested: [Rec, Set<string | null>][] = [];
  for (const [type, keys] of changed) {
    const name = names.get(type);
    if (name === "nodes") {
      for (const id of keys) {
        if (id === null || o.skip?.has(id)) continue;
        const rec = srcNodes.get(id);
        if (!rec) {
          if (dstNodes.has(id)) dstNodes.delete(id);
        } else if (dstNodes.has(id) || o.want(id)) {
          const isNew = !dstNodes.has(id);
          dstNodes.set(id, cloneRecord(rec));
          if (isNew) o.onAdd?.(id, false);
        }
      }
    } else if (name !== undefined) {
      if (!(type instanceof Y.Map)) continue;
      const to = dst.getMap(name);
      for (const k of keys) {
        if (k === null) continue;
        if (!type.has(k)) {
          if (to.has(k)) to.delete(k);
        } else {
          const v = type.get(k);
          if (!same(to.get(k), v)) to.set(k, plain(v));
        }
      }
    } else {
      // A record (or, were there any, something inside one).
      let t: Y.AbstractType<any> | null = type;
      while (t && t.parent && (t.parent as unknown) !== srcNodes)
        t = t.parent as Y.AbstractType<any>;
      if (!t || (t.parent as unknown) !== srcNodes) continue;
      nested.push([t as Rec, t === type ? keys : new Set([null])]);
    }
  }
  for (const [rec, keys] of nested) {
    const id = rec._item?.parentSub;
    if (!id || o.skip?.has(id) || srcNodes.get(id) !== rec) continue;
    const to = dstNodes.get(id);
    if (!to) {
      // Changed in `src` but not in `dst`: one that moved in, or (from the window) one deleted here meanwhile.
      if (!o.addChanged || !o.want(id)) continue;
      dstNodes.set(id, cloneRecord(rec));
      o.onAdd?.(id, true);
      continue;
    }
    if (keys.has(null)) {
      syncRecord(srcNodes, dstNodes, id);
      continue;
    }
    for (const k of keys) {
      if (k === null) continue;
      if (!rec.has(k)) {
        if (to.has(k)) to.delete(k);
      } else {
        const v = rec.get(k);
        if (!same(to.get(k), v)) to.set(k, plain(v));
      }
    }
  }
}

/** Whether two property values are the same (plain data, as records hold). */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    typeof a !== "object" ||
    typeof b !== "object" ||
    a === null ||
    b === null
  )
    return false;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (
      !(a instanceof Uint8Array) ||
      !(b instanceof Uint8Array) ||
      a.length !== b.length
    )
      return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka)
    if (
      !Object.prototype.hasOwnProperty.call(b, k) ||
      !same(
        (a as Record<string, unknown>)[k],
        (b as Record<string, unknown>)[k],
      )
    )
      return false;
  return true;
}
