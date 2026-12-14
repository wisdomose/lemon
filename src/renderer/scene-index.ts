// Incremental O(1) scene node, parent, top-frame, card, and theme-variable index (SPEC.md §5.4 & §6).
import type { TreeNode, Vars } from "../doc/schema.js";
import { resolveThemeVars } from "../layout/layout.js";

/** O(1) scene node & parent lookup (Milestone 4 -> Milestone 3 & UI). */
export interface SceneIndex {
  readonly byId: ReadonlyMap<string, TreeNode>;
  readonly parentOf: ReadonlyMap<string, TreeNode>;
  readonly topOf: ReadonlyMap<string, TreeNode>;
  readonly cardNodes: readonly TreeNode[];
  varsAt(id: string, rootVars: Vars): Vars;
}

const isInteractiveCard = (type: TreeNode["type"]) =>
  type === "note" || type === "prompt" || type === "context" || type === "browser";

const recIdOf = (id: string): string => {
  const slash = id.indexOf("/");
  return slash === -1 ? id : id.slice(0, slash);
};

interface TopData {
  byId: Map<string, TreeNode>;
  parentOf: Map<string, TreeNode>;
}

function buildTopData(top: TreeNode): TopData {
  const byId = new Map<string, TreeNode>();
  const parentOf = new Map<string, TreeNode>();
  const walk = (n: TreeNode) => {
    byId.set(n.id, n);
    const ch = n.children;
    for (let i = 0; i < ch.length; i++) {
      const c = ch[i]!;
      parentOf.set(c.id, n);
      walk(c);
    }
  };
  walk(top);
  return { byId, parentOf };
}

class ByIdView implements ReadonlyMap<string, TreeNode> {
  constructor(private readonly idx: IncrementalSceneIndex) {}
  get size(): number {
    return this.idx._allSize();
  }
  has(id: string): boolean {
    return this.idx._getById(id) !== undefined;
  }
  get(id: string): TreeNode | undefined {
    return this.idx._getById(id);
  }
  forEach(cb: (value: TreeNode, key: string, map: ReadonlyMap<string, TreeNode>) => void, thisArg?: unknown): void {
    for (const [k, v] of this.entries()) cb.call(thisArg, v, k, this);
  }
  *entries(): MapIterator<[string, TreeNode]> {
    const root = this.idx._getRoot();
    if (root) yield [root.id, root];
    for (const top of this.idx._getTops()) {
      for (const entry of this.idx._getTopData(top).byId) yield entry;
    }
  }
  *keys(): MapIterator<string> {
    for (const [k] of this.entries()) yield k;
  }
  *values(): MapIterator<TreeNode> {
    for (const [, v] of this.entries()) yield v;
  }
  [Symbol.iterator](): MapIterator<[string, TreeNode]> {
    return this.entries();
  }
}

class ParentOfView implements ReadonlyMap<string, TreeNode> {
  constructor(private readonly idx: IncrementalSceneIndex) {}
  get size(): number {
    return Math.max(0, this.idx._allSize() - 1);
  }
  has(id: string): boolean {
    return this.idx._getParentOf(id) !== undefined;
  }
  get(id: string): TreeNode | undefined {
    return this.idx._getParentOf(id);
  }
  forEach(cb: (value: TreeNode, key: string, map: ReadonlyMap<string, TreeNode>) => void, thisArg?: unknown): void {
    for (const [k, v] of this.entries()) cb.call(thisArg, v, k, this);
  }
  *entries(): MapIterator<[string, TreeNode]> {
    const root = this.idx._getRoot();
    if (!root) return;
    for (const top of this.idx._getTops()) {
      yield [top.id, root];
      for (const entry of this.idx._getTopData(top).parentOf) yield entry;
    }
  }
  *keys(): MapIterator<string> {
    for (const [k] of this.entries()) yield k;
  }
  *values(): MapIterator<TreeNode> {
    for (const [, v] of this.entries()) yield v;
  }
  [Symbol.iterator](): MapIterator<[string, TreeNode]> {
    return this.entries();
  }
}

class TopOfView implements ReadonlyMap<string, TreeNode> {
  constructor(private readonly idx: IncrementalSceneIndex) {}
  get size(): number {
    return Math.max(0, this.idx._allSize() - 1);
  }
  has(id: string): boolean {
    return this.idx._getTopOf(id) !== undefined;
  }
  get(id: string): TreeNode | undefined {
    return this.idx._getTopOf(id);
  }
  forEach(cb: (value: TreeNode, key: string, map: ReadonlyMap<string, TreeNode>) => void, thisArg?: unknown): void {
    for (const [k, v] of this.entries()) cb.call(thisArg, v, k, this);
  }
  *entries(): MapIterator<[string, TreeNode]> {
    for (const top of this.idx._getTops()) {
      for (const id of this.idx._getTopData(top).byId.keys()) yield [id, top];
    }
  }
  *keys(): MapIterator<string> {
    for (const [k] of this.entries()) yield k;
  }
  *values(): MapIterator<TreeNode> {
    for (const [, v] of this.entries()) yield v;
  }
  [Symbol.iterator](): MapIterator<[string, TreeNode]> {
    return this.entries();
  }
}

export class IncrementalSceneIndex implements SceneIndex {
  private readonly _ownerTop = new Map<string, TreeNode>();
  private readonly _topData = new WeakMap<TreeNode, TopData>();
  private readonly _cardsByTop = new Map<string, TreeNode[]>();
  private _cardNodes: TreeNode[] = [];
  private _prevTops: readonly TreeNode[] = [];
  private _prevTopSet = new Set<TreeNode>();
  private _root: TreeNode | undefined;

  readonly byId: ReadonlyMap<string, TreeNode>;
  readonly parentOf: ReadonlyMap<string, TreeNode>;
  readonly topOf: ReadonlyMap<string, TreeNode>;

  constructor() {
    this.byId = new ByIdView(this);
    this.parentOf = new ParentOfView(this);
    this.topOf = new TopOfView(this);
  }

  get cardNodes(): readonly TreeNode[] {
    return this._cardNodes;
  }

  /** @internal */
  _getRoot(): TreeNode | undefined {
    return this._root;
  }

  /** @internal */
  _getTops(): readonly TreeNode[] {
    return this._prevTops;
  }

  /** @internal */
  _getTopData(top: TreeNode): TopData {
    let data = this._topData.get(top);
    if (!data) {
      data = buildTopData(top);
      this._topData.set(top, data);
    }
    return data;
  }

  /** @internal */
  _allSize(): number {
    if (!this._root) return 0;
    let total = 1;
    for (let i = 0; i < this._prevTops.length; i++) {
      total += this._getTopData(this._prevTops[i]!).byId.size;
    }
    return total;
  }

  /** @internal */
  _getById(id: string): TreeNode | undefined {
    const root = this._root;
    if (!root) return undefined;
    if (id === root.id) return root;
    const top = this._ownerTop.get(recIdOf(id));
    if (!top) return undefined;
    if (id === top.id) return top;
    return this._getTopData(top).byId.get(id);
  }

  /** @internal */
  _getParentOf(id: string): TreeNode | undefined {
    const root = this._root;
    if (!root || id === root.id) return undefined;
    const top = this._ownerTop.get(recIdOf(id));
    if (!top) return undefined;
    if (id === top.id) return root;
    return this._getTopData(top).parentOf.get(id);
  }

  /** @internal */
  _getTopOf(id: string): TreeNode | undefined {
    const root = this._root;
    if (!root || id === root.id) return undefined;
    const top = this._ownerTop.get(recIdOf(id));
    if (!top) return undefined;
    if (id === top.id) return top;
    return this._getTopData(top).byId.has(id) ? top : undefined;
  }

  /**
   * Incrementally updates the index for `tree` by diffing top-level frame object identity
   * (`oldTop === newTop`). Only non-part record IDs are registered in `_ownerTop`; per-top
   * `byId`/`parentOf` maps are built lazily per touched frame on first lookup.
   */
  update(tree: TreeNode): this {
    if (this._root === tree) return this;
    this._root = tree;

    const nextTops = tree.children;
    const prevTops = this._prevTops;
    let cardsDirty = false;
    const ownerTop = this._ownerTop;

    let currentRemovingTop: TreeNode | undefined;
    const removeOwners = (n: TreeNode) => {
      if (!n.id.includes("/") || n === currentRemovingTop) ownerTop.delete(n.id);
      const ch = n.children;
      for (let k = 0; k < ch.length; k++) removeOwners(ch[k]!);
    };

    const indexTop = (top: TreeNode) => {
      let cards: TreeNode[] | undefined;
      const walk = (n: TreeNode) => {
        if (!n.id.includes("/")) ownerTop.set(n.id, top);
        if (isInteractiveCard(n.type)) (cards ??= []).push(n);
        const ch = n.children;
        for (let k = 0; k < ch.length; k++) walk(ch[k]!);
      };
      ownerTop.set(top.id, top);
      walk(top);
      if (cards) {
        this._cardsByTop.set(top.id, cards);
        cardsDirty = true;
      }
    };

    // Fast path when top-level array length matches (common edit case): diff in place with zero Set allocation.
    if (prevTops.length === nextTops.length && prevTops.length > 0) {
      let reordered = false;
      const changedIdx: number[] = [];
      for (let i = 0; i < nextTops.length; i++) {
        const oldTop = prevTops[i]!;
        const newTop = nextTops[i]!;
        if (oldTop === newTop) continue;
        if (oldTop.id !== newTop.id) {
          reordered = true;
          break;
        }
        changedIdx.push(i);
      }
      if (!reordered) {
        for (let ci = 0; ci < changedIdx.length; ci++) {
          const oldTop = prevTops[changedIdx[ci]!]!;
          currentRemovingTop = oldTop;
          removeOwners(oldTop);
          if (this._cardsByTop.delete(oldTop.id)) cardsDirty = true;
          this._prevTopSet.delete(oldTop);
        }
        for (let ci = 0; ci < changedIdx.length; ci++) {
          const newTop = nextTops[changedIdx[ci]!]!;
          indexTop(newTop);
          this._prevTopSet.add(newTop);
        }
      } else {
        const nextTopSet = new Set<TreeNode>(nextTops);
        for (let i = 0; i < prevTops.length; i++) {
          const oldTop = prevTops[i]!;
          if (nextTopSet.has(oldTop)) continue;
          currentRemovingTop = oldTop;
          removeOwners(oldTop);
          if (this._cardsByTop.delete(oldTop.id)) cardsDirty = true;
        }
        for (let i = 0; i < nextTops.length; i++) {
          const top = nextTops[i]!;
          if (!this._prevTopSet.has(top)) indexTop(top);
        }
        this._prevTopSet = nextTopSet;
      }
    } else {
      const nextTopSet = new Set<TreeNode>();
      for (let i = 0; i < nextTops.length; i++) nextTopSet.add(nextTops[i]!);

      // 1. Remove owner entries for top-level frames that were replaced or deleted.
      for (let i = 0; i < prevTops.length; i++) {
        const oldTop = prevTops[i]!;
        if (nextTopSet.has(oldTop)) continue;
        currentRemovingTop = oldTop;
        removeOwners(oldTop);
        if (this._cardsByTop.delete(oldTop.id)) cardsDirty = true;
      }

      // 2. Register owners & cards for new/changed top-level frames.
      for (let i = 0; i < nextTops.length; i++) {
        const top = nextTops[i]!;
        if (this._prevTopSet.has(top)) continue;
        indexTop(top);
      }
      this._prevTopSet = nextTopSet;
    }

    if (cardsDirty) {
      const cards: TreeNode[] = [];
      for (const list of this._cardsByTop.values()) {
        for (let i = 0; i < list.length; i++) cards.push(list[i]!);
      }
      this._cardNodes = cards;
    }

    this._prevTops = nextTops;
    return this;
  }

  /** Variables in force at `id` in O(depth) by walking `parentOf` instead of full-tree DFS. */
  varsAt(id: string, rootVars: Vars): Vars {
    let cur = this._getById(id);
    if (!cur) return rootVars;
    const chain: TreeNode[] = [];
    while (cur) {
      if (cur.props.theme) chain.push(cur);
      cur = this._getParentOf(cur.id);
    }
    if (!chain.length) return rootVars;
    let v = rootVars;
    for (let i = chain.length - 1; i >= 0; i--) {
      v = resolveThemeVars(v, chain[i]!.props.theme);
    }
    return v;
  }
}

const fallbackIndexes = new WeakMap<TreeNode, SceneIndex>();

/** Returns `s.index` when present, else builds and caches a `SceneIndex` keyed by `s.tree`. */
export function sceneIndex(s: { tree: TreeNode; index?: SceneIndex }): SceneIndex {
  if (s.index) return s.index;
  let idx = fallbackIndexes.get(s.tree);
  if (!idx) {
    idx = new IncrementalSceneIndex().update(s.tree);
    fallbackIndexes.set(s.tree, idx);
  }
  return idx;
}
