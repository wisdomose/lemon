// The document as a tree, rebuilt only where it changed (as Pen marks what is dirty and keeps the rest).
// Each Yjs transaction says which records it changed (`changedRecords`); the next tree rebuilds those
// records, everything above them (where they are now and where they were), and every instance of a
// component that changed, and gives back the earlier node objects for the rest. So an unchanged
// subtree is the same object as before, and layout and drawing can tell, by identity alone, that
// nothing in it changed.
import type * as Y from "yjs";
import { ROOT_ID, type NodeProps, type NodeType, type TreeNode } from "./schema.js";
import { LOAD_ORIGIN } from "./live.js";
import { EMPTY_CHILDREN, currentPage, expandInstance, nodesOf, pickVariant, toTree, treeType, viewOf, type Overrides, type TreeIndex } from "./store.js";

const EMPTY_IDS: readonly string[] = [];

function removeFromList(list: string[], id: string): void {
  for (let i = 0; i < list.length; i++) {
    if (list[i] === id) {
      list.splice(i, 1);
      return;
    }
  }
}

/**
 * The records a transaction changed (added, removed or edited), or "all" when something every node may
 * read changed (variables, themes). Comments change nothing drawn; nor does a picture the document
 * starts or stops carrying (its bytes are the same wherever they are; whoever draws pictures watches
 * for them itself). Showing another page changes that page's record (the tree's root): the nodes on
 * it are the ones built when it last showed, where nothing in them changed since.
 */
export function changedRecords(doc: Y.Doc, tr: Y.Transaction): Set<string> | "all" {
  if (tr.origin === LOAD_ORIGIN) return "all";
  const nodes = nodesOf(doc) as unknown;
  const comments = doc.getMap("comments") as unknown;
  const assets = doc.getMap("assets") as unknown;
  const view = viewOf(doc) as unknown;
  const out = new Set<string>();
  for (const [type, keys] of tr.changed) {
    if ((type as unknown) === view) {
      out.add(currentPage(doc));
      continue;
    }
    if ((type as unknown) === nodes) {
      for (const k of keys) if (k !== null) out.add(k);
      continue;
    }
    // A record, or something inside one (a list in a property).
    let t: Y.AbstractType<unknown> | null = type as Y.AbstractType<unknown>;
    while (t && (t.parent as unknown) !== nodes && t.parent) t = t.parent as Y.AbstractType<unknown>;
    if (t && (t.parent as unknown) === nodes) {
      const id = t._item?.parentSub;
      if (id) out.add(id);
      continue;
    }
    if (t === comments || (type as unknown) === comments || (type as unknown) === assets) continue;
    return "all";
  }
  return out;
}

export class IncrementalTree {
  private prev = new Map<string, TreeNode>();
  /** Each record's parent when the last tree was built. */
  private parents = new Map<string, string>();
  private orders = new Map<string, string>();
  private withinOf = new Map<string, string>();
  private replacesOf = new Map<string, string>();
  private ordinaryIds = new Map<string, string[]>();
  private fillIds = new Map<string, Map<string, string[]>>();
  private replacements = new Map<string, Map<string, string>>();
  private refsTo = new Map<string, Set<string>>();
  private refTarget = new Map<string, string>();
  private dirty: Set<string> | "all" = "all";
  /** The last tree. */
  tree: TreeNode | undefined;

  private readonly byOrderId = (a: string, b: string): number => {
    const oa = this.orders.get(a)!;
    const ob = this.orders.get(b)!;
    return oa < ob ? -1 : oa > ob ? 1 : a < b ? -1 : 1;
  };

  private readonly treeIndex: TreeIndex = {
    children: (id) => this.ordinaryIds.get(id) ?? EMPTY_IDS,
    fills: (refId) => this.fillIds.get(refId),
    replacements: (refId) => this.replacements.get(refId),
  };

  constructor(
    private readonly doc: Y.Doc,
    /** Gives a script node its children (the editor's script outputs). */
    private readonly graft?: (node: TreeNode) => void,
  ) {}

  /** Records `ids` (or everything) as changed since the last tree. */
  mark(ids: Iterable<string> | "all"): void {
    if (this.dirty === "all") return;
    if (ids === "all") {
      this.dirty = "all";
      return;
    }
    for (const id of ids) this.dirty.add(id);
  }

  /** Whether anything changed since the last tree. */
  get stale(): boolean {
    return this.dirty === "all" || this.dirty.size > 0 || !this.tree;
  }

  private rebuildAndBuildFull(nodes: Y.Map<Y.Map<unknown>>): TreeNode {
    this.prev.clear();
    this.parents.clear();
    this.orders.clear();
    this.withinOf.clear();
    this.replacesOf.clear();
    this.ordinaryIds.clear();
    this.fillIds.clear();
    this.replacements.clear();
    this.refsTo.clear();
    this.refTarget.clear();

    const { prev, parents, orders, withinOf, replacesOf, ordinaryIds, fillIds, replacements, refsTo, refTarget } = this;
    const prebuilt = new Map<string, TreeNode>();
    const refData = new Map<string, { props: NodeProps; overrides: Overrides | undefined; of: string }>();

    let curType: NodeType | undefined;
    let curParent: unknown;
    let curOrder: unknown;
    let curWithin: unknown;
    let curReplaces: unknown;
    let curRef: unknown;
    let curProps: Record<string, unknown> = {};
    let curOverrides: Overrides | undefined;

    const collectField = (v: unknown, k: string) => {
      if (k.charCodeAt(0) === 47) {
        (curOverrides ??= {})[k.slice(1)] = v as Partial<NodeProps>;
      } else if (k === "type") {
        curType = v as NodeType;
      } else if (k === "parent") {
        curParent = v;
      } else if (k === "order") {
        curOrder = v;
      } else if (k === "within") {
        curWithin = v;
      } else if (k === "replaces") {
        curReplaces = v;
      } else if (k === "ref") {
        curRef = v;
      } else {
        curProps[k] = v;
      }
    };

    nodes.forEach((rec, id) => {
      curType = undefined;
      curParent = undefined;
      curOrder = undefined;
      curWithin = undefined;
      curReplaces = undefined;
      curRef = undefined;
      curProps = {};
      curOverrides = undefined;
      rec.forEach(collectField);

      if (typeof curParent === "string") {
        const order = curOrder as string;
        parents.set(id, curParent);
        orders.set(id, order);
        if (typeof curWithin === "string") {
          withinOf.set(id, curWithin);
          let fm = fillIds.get(curParent);
          if (!fm) fillIds.set(curParent, (fm = new Map()));
          let list = fm.get(curWithin);
          if (!list) fm.set(curWithin, (list = []));
          list.push(id);
        } else if (typeof curReplaces === "string") {
          replacesOf.set(id, curReplaces);
          let rm = replacements.get(curParent);
          if (!rm) replacements.set(curParent, (rm = new Map()));
          rm.set(curReplaces, id);
        } else {
          let list = ordinaryIds.get(curParent);
          if (!list) ordinaryIds.set(curParent, (list = []));
          list.push(id);
        }
      }

      if (curType === "ref") {
        const of = curRef as string;
        refTarget.set(id, of);
        let set = refsTo.get(of);
        if (!set) refsTo.set(of, (set = new Set()));
        set.add(id);
        refData.set(id, { props: curProps as NodeProps, overrides: curOverrides, of });
      } else {
        if (curRef !== undefined) curProps.ref = curRef;
        prebuilt.set(id, { id, type: treeType(curType!), props: curProps as NodeProps, children: EMPTY_CHILDREN });
      }
    });

    const sortIfNeeded = (list: string[]) => {
      const len = list.length;
      if (len <= 1) return;
      if (len === 2) {
        const a = list[0]!;
        const b = list[1]!;
        const oa = orders.get(a)!;
        const ob = orders.get(b)!;
        if (oa > ob || (oa === ob && a > b)) {
          list[0] = b;
          list[1] = a;
        }
        return;
      }
      let prevOrder = orders.get(list[0]!)!;
      let prevId = list[0]!;
      for (let i = 1; i < len; i++) {
        const curId = list[i]!;
        const cur = orders.get(curId)!;
        if (prevOrder > cur || (prevOrder === cur && prevId > curId)) {
          list.sort(this.byOrderId);
          return;
        }
        prevOrder = cur;
        prevId = curId;
      }
    };

    for (const list of ordinaryIds.values()) sortIfNeeded(list);
    for (const fm of fillIds.values()) {
      for (const list of fm.values()) sortIfNeeded(list);
    }

    const mains = new Map<string, TreeNode>();
    const reading = new Set<string>();
    const mainTree = (of: string): TreeNode | undefined => {
      const cached = mains.get(of);
      if (cached) return cached;
      if (reading.has(of) || (!prebuilt.has(of) && !refData.has(of))) return undefined;
      reading.add(of);
      const t = build(of);
      reading.delete(of);
      mains.set(of, t);
      return t;
    };

    const buildKids = (ids: readonly string[] | undefined): TreeNode[] => {
      if (!ids || ids.length === 0) return EMPTY_CHILDREN;
      const len = ids.length;
      const out = new Array<TreeNode>(len);
      for (let i = 0; i < len; i++) out[i] = build(ids[i]!);
      return out;
    };

    const build = (id: string): TreeNode => {
      const existing = prev.get(id);
      if (existing) return existing;
      if (id === ROOT_ID) {
        const root: TreeNode = { id, type: "frame", props: { layout: "none" }, children: buildKids(ordinaryIds.get(id)) };
        prev.set(id, root);
        return root;
      }
      const raw = prebuilt.get(id);
      if (raw) {
        prev.set(id, raw);
        const kids = ordinaryIds.get(id);
        if (kids && kids.length) raw.children = buildKids(kids);
        if (raw.type === "script") this.graft?.(raw);
        return raw;
      }
      const rd = refData.get(id)!;
      const main = mainTree(rd.of);
      const node = !main
        ? { id, type: "frame" as const, props: rd.props, children: EMPTY_CHILDREN, instance: rd.of }
        : expandInstance(pickVariant(main, rd.props.variant), id, rd.props, rd.overrides, rd.of, fillIds.get(id), replacements.get(id), build);
      prev.set(id, node);
      return node;
    };

    return build(currentPage(this.doc));
  }

  private patchIncremental(nodes: Y.Map<Y.Map<unknown>>, dirty: Set<string>): Set<string> {
    const rebuild = new Set<string>([ROOT_ID]);
    const queue = [...dirty];
    const parentNow = (id: string): string | undefined => {
      if (dirty.has(id)) {
        const p = nodes.get(id)?.get("parent");
        return typeof p === "string" ? p : undefined;
      }
      return this.parents.get(id);
    };
    const parentBefore = (id: string): string | undefined => this.parents.get(id);
    const up = (id: string, getParent: (x: string) => string | undefined) => {
      for (let p: string | undefined = id, n = 0; p && n < 10_000; p = getParent(p), n++) {
        if (rebuild.has(p) && p !== id) return;
        if (!rebuild.has(p)) {
          rebuild.add(p);
          queue.push(p);
        }
      }
    };
    while (queue.length) {
      const id = queue.pop()!;
      rebuild.add(id);
      up(id, parentNow);
      const before = this.parents.get(id);
      if (before) up(before, parentBefore);
      const refs = this.refsTo.get(id);
      if (refs) for (const ref of refs) if (!rebuild.has(ref)) (rebuild.add(ref), queue.push(ref));
    }

    const dirtyOrdinary = new Set<string>();
    const dirtyFills = new Map<string, Set<string>>();
    const markFill = (refId: string, path: string) => {
      let s = dirtyFills.get(refId);
      if (!s) dirtyFills.set(refId, (s = new Set()));
      s.add(path);
    };
    const removeOldPlacement = (id: string, oldParent: string, oldWithin: string | undefined, oldReplaces: string | undefined) => {
      if (oldWithin !== undefined) {
        const fm = this.fillIds.get(oldParent);
        const list = fm?.get(oldWithin);
        if (list) {
          removeFromList(list, id);
          if (list.length === 0) {
            fm!.delete(oldWithin);
            if (fm!.size === 0) this.fillIds.delete(oldParent);
          }
        }
      } else if (oldReplaces !== undefined) {
        const rm = this.replacements.get(oldParent);
        if (rm?.get(oldReplaces) === id) rm.delete(oldReplaces);
      } else {
        const list = this.ordinaryIds.get(oldParent);
        if (list) {
          removeFromList(list, id);
          if (list.length === 0) this.ordinaryIds.delete(oldParent);
        }
      }
    };

    for (const id of dirty) {
      const rec = nodes.get(id);
      const oldParent = this.parents.get(id);
      const oldOrder = this.orders.get(id);
      const oldWithin = this.withinOf.get(id);
      const oldReplaces = this.replacesOf.get(id);

      if (!rec) {
        this.prev.delete(id);
        this.parents.delete(id);
        this.orders.delete(id);
        if (oldWithin !== undefined) this.withinOf.delete(id);
        if (oldReplaces !== undefined) this.replacesOf.delete(id);
        if (oldParent !== undefined) removeOldPlacement(id, oldParent, oldWithin, oldReplaces);
        const prevTarget = this.refTarget.get(id);
        if (prevTarget !== undefined) {
          this.refsTo.get(prevTarget)?.delete(id);
          this.refTarget.delete(id);
        }
        continue;
      }

      const p = rec.get("parent");
      const order = rec.get("order") as string;
      const rawWithin = rec.get("within");
      const rawReplaces = rec.get("replaces");
      const within = typeof rawWithin === "string" ? rawWithin : undefined;
      const replaces = typeof rawReplaces === "string" ? rawReplaces : undefined;

      const samePlace =
        oldParent === p &&
        oldOrder === order &&
        oldWithin === within &&
        oldReplaces === replaces;

      if (!samePlace) {
        if (oldParent !== undefined) removeOldPlacement(id, oldParent, oldWithin, oldReplaces);
        if (oldWithin !== undefined && within === undefined) this.withinOf.delete(id);
        if (oldReplaces !== undefined && replaces === undefined) this.replacesOf.delete(id);
        if (typeof p === "string") {
          this.parents.set(id, p);
          this.orders.set(id, order);
          if (within !== undefined) {
            this.withinOf.set(id, within);
            let fm = this.fillIds.get(p);
            if (!fm) this.fillIds.set(p, (fm = new Map()));
            let list = fm.get(within);
            if (!list) fm.set(within, (list = []));
            list.push(id);
            if (list.length > 1) markFill(p, within);
          } else if (replaces !== undefined) {
            this.replacesOf.set(id, replaces);
            let rm = this.replacements.get(p);
            if (!rm) this.replacements.set(p, (rm = new Map()));
            rm.set(replaces, id);
          } else {
            let list = this.ordinaryIds.get(p);
            if (!list) this.ordinaryIds.set(p, (list = []));
            list.push(id);
            if (list.length > 1) dirtyOrdinary.add(p);
          }
        } else {
          this.parents.delete(id);
          this.orders.delete(id);
          this.withinOf.delete(id);
          this.replacesOf.delete(id);
        }
      }

      const newTarget = rec.get("type") === "ref" ? (rec.get("ref") as string) : undefined;
      const prevTarget = this.refTarget.get(id);
      if (newTarget !== prevTarget) {
        if (prevTarget !== undefined) this.refsTo.get(prevTarget)?.delete(id);
        if (newTarget !== undefined) {
          this.refTarget.set(id, newTarget);
          let set = this.refsTo.get(newTarget);
          if (!set) this.refsTo.set(newTarget, (set = new Set()));
          set.add(id);
        } else {
          this.refTarget.delete(id);
        }
      }
    }

    const cmp = this.byOrderId;
    for (const p of dirtyOrdinary) {
      const list = this.ordinaryIds.get(p);
      if (list && list.length > 1) list.sort(cmp);
    }

    for (const [refId, paths] of dirtyFills) {
      const fm = this.fillIds.get(refId);
      if (!fm) continue;
      for (const path of paths) {
        const list = fm.get(path);
        if (list && list.length > 1) list.sort(cmp);
      }
    }

    return rebuild;
  }

  /** The tree now: the last one if nothing changed, else rebuilt where it changed. */
  build(): TreeNode {
    if (this.tree && !this.stale) return this.tree;
    const nodes = nodesOf(this.doc);
    const all = this.dirty === "all" || !this.tree;
    let tree: TreeNode;
    if (all) {
      tree = this.rebuildAndBuildFull(nodes);
    } else {
      const rebuild = this.patchIncremental(nodes, this.dirty as Set<string>);
      // Nodes kept from other pages (shown before) are given back when their page shows again: not
      // those that changed meanwhile, nor anything above them.
      for (const id of rebuild) this.prev.delete(id);
      tree = toTree(this.doc, currentPage(this.doc), {
        prev: this.prev,
        rebuild,
        made: this.prev,
        index: this.treeIndex,
        ...(this.graft ? { graft: this.graft } : {}),
      });
    }
    this.dirty = new Set();
    this.tree = tree;
    return tree;
  }
}
