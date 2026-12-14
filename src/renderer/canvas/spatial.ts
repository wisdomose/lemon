// Fast 2D STR-tree (Sort-Tile-Recursive R-tree) spatial index for O(log N) viewport culling,
// label culling, hit-testing, and intra-frame child culling (SPEC.md §5.3 & §6).
import type { TreeNode } from "../../doc/schema.js";
import type { Box } from "../../layout/layout.js";

export interface BoxLookup {
  get(id: string): Box | undefined;
  has(id: string): boolean;
}

export interface SpatialIndex<T> {
  queryRect(rect: Box): T[];
  queryPoint(x: number, y: number): T[];
  readonly size: number;
}

export const LARGE_FRAME_CHILDREN = 64;
const NODE_SIZE = 16;

const EMPTY_INDEX: SpatialIndex<never> = {
  size: 0,
  queryRect: () => [],
  queryPoint: () => [],
};

const QSORT_STACK = new Int32Array(128);

/** In-place iterative Hoare quicksort + insertion sort on `order[lo..hi)` by `keys[order[i]]`. */
function sortOrderByKey(order: Int32Array, keys: Float64Array, lo: number, hi: number): void {
  if (hi - lo <= 1) return;
  let sp = 0;
  QSORT_STACK[sp++] = lo;
  QSORT_STACK[sp++] = hi - 1;
  while (sp > 0) {
    const right = QSORT_STACK[--sp]!;
    const left = QSORT_STACK[--sp]!;
    if (right - left <= 20) {
      for (let i = left + 1; i <= right; i++) {
        const idx = order[i]!;
        const key = keys[idx]!;
        let j = i - 1;
        while (j >= left && keys[order[j]!]! > key) {
          order[j + 1] = order[j]!;
          j--;
        }
        order[j + 1] = idx;
      }
      continue;
    }
    const mid = (left + right) >> 1;
    const pivot = keys[order[mid]!]!;
    let i = left;
    let j = right;
    while (i <= j) {
      while (keys[order[i]!]! < pivot) i++;
      while (keys[order[j]!]! > pivot) j--;
      if (i <= j) {
        const tmp = order[i]!;
        order[i] = order[j]!;
        order[j] = tmp;
        i++;
        j--;
      }
    }
    if (j - left > right - i) {
      if (left < j) {
        QSORT_STACK[sp++] = left;
        QSORT_STACK[sp++] = j;
      }
      if (i < right) {
        QSORT_STACK[sp++] = i;
        QSORT_STACK[sp++] = right;
      }
    } else {
      if (i < right) {
        QSORT_STACK[sp++] = i;
        QSORT_STACK[sp++] = right;
      }
      if (left < j) {
        QSORT_STACK[sp++] = left;
        QSORT_STACK[sp++] = j;
      }
    }
  }
}

function buildFromArrays<T>(
  values: T[],
  leafMinX: Float64Array,
  leafMinY: Float64Array,
  leafMaxX: Float64Array,
  leafMaxY: Float64Array,
): SpatialIndex<T> {
  const n = values.length;
  if (n === 0) return EMPTY_INDEX;

  const order = new Int32Array(n);
  const cx = new Float64Array(n);
  const cy = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    order[i] = i;
    cx[i] = leafMinX[i]! + leafMaxX[i]!;
    cy[i] = leafMinY[i]! + leafMaxY[i]!;
  }

  // Compute upper bound of total tree nodes across all levels.
  let maxNodes = 0;
  let levelN = n;
  while (true) {
    const parents = Math.ceil(levelN / NODE_SIZE);
    maxNodes += parents;
    if (parents <= 1) break;
    levelN = parents;
  }

  const nodeMinX = new Float64Array(maxNodes);
  const nodeMinY = new Float64Array(maxNodes);
  const nodeMaxX = new Float64Array(maxNodes);
  const nodeMaxY = new Float64Array(maxNodes);
  const nodeStart = new Int32Array(maxNodes);
  const nodeEnd = new Int32Array(maxNodes);

  // Level 0: STR-pack leaves into leaf nodes.
  const leafCount = Math.ceil(n / NODE_SIZE);
  const sliceCount0 = Math.ceil(Math.sqrt(leafCount));
  const sliceCap0 = sliceCount0 * NODE_SIZE;
  sortOrderByKey(order, cx, 0, n);

  let nodeWrite = 0;
  for (let s = 0; s < sliceCount0; s++) {
    const sLo = s * sliceCap0;
    if (sLo >= n) break;
    const sHi = Math.min(n, sLo + sliceCap0);
    sortOrderByKey(order, cy, sLo, sHi);
    for (let pos = sLo; pos < sHi; pos += NODE_SIZE) {
      const end = Math.min(sHi, pos + NODE_SIZE);
      let x0 = Infinity,
        y0 = Infinity,
        x1 = -Infinity,
        y1 = -Infinity;
      for (let k = pos; k < end; k++) {
        const idx = order[k]!;
        const a = leafMinX[idx]!,
          b = leafMinY[idx]!,
          c = leafMaxX[idx]!,
          d = leafMaxY[idx]!;
        if (a < x0) x0 = a;
        if (b < y0) y0 = b;
        if (c > x1) x1 = c;
        if (d > y1) y1 = d;
      }
      nodeMinX[nodeWrite] = x0;
      nodeMinY[nodeWrite] = y0;
      nodeMaxX[nodeWrite] = x1;
      nodeMaxY[nodeWrite] = y1;
      nodeStart[nodeWrite] = pos;
      nodeEnd[nodeWrite] = end;
      nodeWrite++;
    }
  }

  // Higher levels: reorder the just-built level in-place with STR, then pack parents pointing to contiguous children.
  let levelStart = 0;
  let levelEnd = nodeWrite;
  while (levelEnd - levelStart > 1) {
    const count = levelEnd - levelStart;
    const perm = new Int32Array(count);
    const lx = new Float64Array(count);
    const ly = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      const ni = levelStart + i;
      perm[i] = i;
      lx[i] = nodeMinX[ni]! + nodeMaxX[ni]!;
      ly[i] = nodeMinY[ni]! + nodeMaxY[ni]!;
    }
    const parentCount = Math.ceil(count / NODE_SIZE);
    const sliceCount = Math.ceil(Math.sqrt(parentCount));
    const sliceCap = sliceCount * NODE_SIZE;
    sortOrderByKey(perm, lx, 0, count);
    for (let s = 0; s < sliceCount; s++) {
      const sLo = s * sliceCap;
      if (sLo >= count) break;
      const sHi = Math.min(count, sLo + sliceCap);
      sortOrderByKey(perm, ly, sLo, sHi);
    }

    // Reorder nodes in [levelStart..levelEnd) according to `perm`.
    const tmpMinX = new Float64Array(count);
    const tmpMinY = new Float64Array(count);
    const tmpMaxX = new Float64Array(count);
    const tmpMaxY = new Float64Array(count);
    const tmpStart = new Int32Array(count);
    const tmpEnd = new Int32Array(count);
    for (let i = 0; i < count; i++) {
      const src = levelStart + perm[i]!;
      tmpMinX[i] = nodeMinX[src]!;
      tmpMinY[i] = nodeMinY[src]!;
      tmpMaxX[i] = nodeMaxX[src]!;
      tmpMaxY[i] = nodeMaxY[src]!;
      tmpStart[i] = nodeStart[src]!;
      tmpEnd[i] = nodeEnd[src]!;
    }
    nodeMinX.set(tmpMinX, levelStart);
    nodeMinY.set(tmpMinY, levelStart);
    nodeMaxX.set(tmpMaxX, levelStart);
    nodeMaxY.set(tmpMaxY, levelStart);
    nodeStart.set(tmpStart, levelStart);
    nodeEnd.set(tmpEnd, levelStart);

    const nextStart = nodeWrite;
    for (let pos = levelStart; pos < levelEnd; pos += NODE_SIZE) {
      const end = Math.min(levelEnd, pos + NODE_SIZE);
      let x0 = Infinity,
        y0 = Infinity,
        x1 = -Infinity,
        y1 = -Infinity;
      for (let k = pos; k < end; k++) {
        const a = nodeMinX[k]!,
          b = nodeMinY[k]!,
          c = nodeMaxX[k]!,
          d = nodeMaxY[k]!;
        if (a < x0) x0 = a;
        if (b < y0) y0 = b;
        if (c > x1) x1 = c;
        if (d > y1) y1 = d;
      }
      nodeMinX[nodeWrite] = x0;
      nodeMinY[nodeWrite] = y0;
      nodeMaxX[nodeWrite] = x1;
      nodeMaxY[nodeWrite] = y1;
      nodeStart[nodeWrite] = pos;
      nodeEnd[nodeWrite] = end;
      nodeWrite++;
    }
    levelStart = nextStart;
    levelEnd = nodeWrite;
  }

  const root = nodeWrite - 1;
  const numLeafNodes = leafCount;

  const finalizeHits = (hits: number[]): T[] => {
    const len = hits.length;
    if (len === 0) return [];
    if (len === 1) return [values[hits[0]!]!];
    if (len <= 32) {
      for (let i = 1; i < len; i++) {
        const v = hits[i]!;
        let j = i - 1;
        while (j >= 0 && hits[j]! > v) {
          hits[j + 1] = hits[j]!;
          j--;
        }
        hits[j + 1] = v;
      }
    } else {
      hits.sort((a, b) => a - b);
    }
    const out = new Array<T>(len);
    for (let i = 0; i < len; i++) out[i] = values[hits[i]!]!;
    return out;
  };

  return {
    size: n,
    queryRect(rect: Box): T[] {
      if (rect.w < 0 || rect.h < 0) return [];
      const rMinX = rect.x;
      const rMinY = rect.y;
      const rMaxX = rect.x + rect.w;
      const rMaxY = rect.y + rect.h;
      if (nodeMinX[root]! > rMaxX || nodeMaxX[root]! < rMinX || nodeMinY[root]! > rMaxY || nodeMaxY[root]! < rMinY) {
        return [];
      }
      const hits: number[] = [];
      const stack = [root];
      while (stack.length > 0) {
        const k = stack.pop()!;
        const s = nodeStart[k]!;
        const e = nodeEnd[k]!;
        if (k < numLeafNodes) {
          for (let p = s; p < e; p++) {
            const idx = order[p]!;
            if (leafMinX[idx]! <= rMaxX && leafMaxX[idx]! >= rMinX && leafMinY[idx]! <= rMaxY && leafMaxY[idx]! >= rMinY) {
              hits.push(idx);
            }
          }
        } else {
          for (let c = s; c < e; c++) {
            if (nodeMinX[c]! <= rMaxX && nodeMaxX[c]! >= rMinX && nodeMinY[c]! <= rMaxY && nodeMaxY[c]! >= rMinY) {
              stack.push(c);
            }
          }
        }
      }
      return finalizeHits(hits);
    },

    queryPoint(x: number, y: number): T[] {
      if (nodeMinX[root]! > x || nodeMaxX[root]! < x || nodeMinY[root]! > y || nodeMaxY[root]! < y) {
        return [];
      }
      const hits: number[] = [];
      const stack = [root];
      while (stack.length > 0) {
        const k = stack.pop()!;
        const s = nodeStart[k]!;
        const e = nodeEnd[k]!;
        if (k < numLeafNodes) {
          for (let p = s; p < e; p++) {
            const idx = order[p]!;
            if (leafMinX[idx]! <= x && leafMaxX[idx]! >= x && leafMinY[idx]! <= y && leafMaxY[idx]! >= y) {
              hits.push(idx);
            }
          }
        } else {
          for (let c = s; c < e; c++) {
            if (nodeMinX[c]! <= x && nodeMaxX[c]! >= x && nodeMinY[c]! <= y && nodeMaxY[c]! >= y) {
              stack.push(c);
            }
          }
        }
      }
      return finalizeHits(hits);
    },
  };
}

/** Bulk-loads an STR-tree from `{ item, box }` entries in O(N log N). */
export function buildSpatialIndex<T>(items: readonly { item: T; box: Box }[]): SpatialIndex<T> {
  const n = items.length;
  if (n === 0) return EMPTY_INDEX;
  const values = new Array<T>(n);
  const minX = new Float64Array(n);
  const minY = new Float64Array(n);
  const maxX = new Float64Array(n);
  const maxY = new Float64Array(n);
  let write = 0;
  for (let i = 0; i < n; i++) {
    const entry = items[i]!;
    const b = entry.box;
    if (!Number.isFinite(b.x) || !Number.isFinite(b.y) || !Number.isFinite(b.w) || !Number.isFinite(b.h)) continue;
    values[write] = entry.item;
    minX[write] = b.x;
    minY[write] = b.y;
    maxX[write] = b.x + Math.max(0, b.w);
    maxY[write] = b.y + Math.max(0, b.h);
    write++;
  }
  if (write === 0) return EMPTY_INDEX;
  if (write < n) {
    values.length = write;
    return buildFromArrays(values, minX.subarray(0, write), minY.subarray(0, write), maxX.subarray(0, write), maxY.subarray(0, write));
  }
  return buildFromArrays(values, minX, minY, maxX, maxY);
}

/** Bulk-loads an STR-tree directly from a node list and a BoxLookup without intermediate entry objects. */
export function buildTreeNodeSpatialIndex(nodes: readonly TreeNode[], boxes: BoxLookup): SpatialIndex<TreeNode> {
  const n = nodes.length;
  if (n === 0) return EMPTY_INDEX;
  const values: TreeNode[] = [];
  const minX = new Float64Array(n);
  const minY = new Float64Array(n);
  const maxX = new Float64Array(n);
  const maxY = new Float64Array(n);
  let write = 0;
  for (let i = 0; i < n; i++) {
    const node = nodes[i]!;
    const b = boxes.get(node.id);
    if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y) || !Number.isFinite(b.w) || !Number.isFinite(b.h)) continue;
    values.push(node);
    minX[write] = b.x;
    minY[write] = b.y;
    maxX[write] = b.x + Math.max(0, b.w);
    maxY[write] = b.y + Math.max(0, b.h);
    write++;
  }
  if (write === 0) return EMPTY_INDEX;
  if (write < n) {
    return buildFromArrays(values, minX.subarray(0, write), minY.subarray(0, write), maxX.subarray(0, write), maxY.subarray(0, write));
  }
  return buildFromArrays(values, minX, minY, maxX, maxY);
}

const sceneCache = new WeakMap<object, SpatialIndex<TreeNode>>();
const childCache = new WeakMap<object, WeakMap<TreeNode, SpatialIndex<TreeNode>>>();

/** Top-level spatial index cached by `key` (e.g. `Bounds` or `Scene`). */
export function sceneSpatialIndex(key: object, children: readonly TreeNode[], boxes: BoxLookup): SpatialIndex<TreeNode> {
  let idx = sceneCache.get(key);
  if (!idx) {
    idx = buildTreeNodeSpatialIndex(children, boxes);
    sceneCache.set(key, idx);
  }
  return idx;
}

/** Lazy per-large-frame spatial index (`children.length > 64`), scoped by `scope` (e.g. `Bounds` or `Scene`). */
export function childSpatialIndex(scope: object, parent: TreeNode, boxes: BoxLookup): SpatialIndex<TreeNode> | undefined {
  if (parent.children.length <= LARGE_FRAME_CHILDREN) return undefined;
  let byParent = childCache.get(scope);
  if (!byParent) {
    byParent = new WeakMap();
    childCache.set(scope, byParent);
  }
  let idx = byParent.get(parent);
  if (!idx) {
    idx = buildTreeNodeSpatialIndex(parent.children, boxes);
    byParent.set(parent, idx);
  }
  return idx;
}
