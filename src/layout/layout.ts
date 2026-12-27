// Layout: positions and sizes for every node, computed with Yoga (single-axis flexbox, no wrapping),
// by Pen's rules:
//   - A frame lays its children out in a row unless `layout` says "vertical" or "none" (placed by x/y).
//     A group places its children by its x/y plus theirs (negative ones too) and its box is where
//     they reach, from the leftmost and topmost; in a row or column they start at its slot's corner.
//   - Sizes are pixels, "fill_container" (the parent's space; needs a parent with a layout) or
//     "fit_content" (the children's; needs a layout and children), each with an optional fallback in
//     pixels for when it can't apply: "fit_content(100)". Frames and groups fit their content by default.
//   - Text sizes by `textGrowth`: "auto" (the default) takes the text's own size and never wraps;
//     "fixed-width" wraps at its width and takes its height from the text; "fixed-width-height" is
//     the box it is given.
//   - `layoutPosition: "absolute"` takes a node out of its parent's layout, placed by x/y.
//   - A node switched off (`enabled: false`) takes no space.
// Text is measured with the same paragraphs the renderer draws.
import Yoga, {
  Align,
  Direction,
  Display,
  Edge,
  FlexDirection,
  Gutter,
  Justify,
  MeasureMode,
  PositionType,
  type Node as YogaNode,
} from "yoga-layout";
import type { NodeProps, Theme, TreeNode, Vars } from "../doc/schema.js";
import { contentText, resolveOr, withTheme } from "../doc/values.js";
import { FontsNeeded, type FontFace } from "../text/fonts.js";
import { resolveFaceParts, type TextEngine } from "../text/paragraph.js";
import { iconFace } from "../text/icon-fonts.js";

/** A node's box in page coordinates. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Read-only box lookup implemented by both Map<string, Box> and zero-copy ChunkedBoxMap. */
export interface BoxLookup {
  get(id: string): Box | undefined;
  has(id: string): boolean;
}

export type Boxes = Map<string, Box>;

/** Incremental layout output (Milestone 2 -> Milestone 3 & 4). */
export interface IncrementalLayoutResult {
  boxes: BoxLookup;
  /** Per-top-level-frame box maps for O(1) subtree reuse & bounds caching. */
  byTop: WeakMap<TreeNode, Map<string, Box>>;
}

const config = Yoga.Config.create();
// No rounding to whole pixels: rounding a measured text width down would make the text wrap.
config.setPointScaleFactor(0);

/** How a parent places its children: along a row or column, or each by its x/y. */
type ParentKind = "row" | "column" | "free";

export function num(v: unknown, vars: Vars, fallback = 0): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : fallback;
  if (v === undefined || v === null) return fallback;
  const r = resolveOr(v, vars, fallback);
  const n = typeof r === "number" ? r : typeof r === "string" && r.trim() !== "" ? Number(r) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

/** A size read: pixels, fill the parent, or fit the content (with a fallback). */
export type SizeRule = { kind: "px"; px: number } | { kind: "fill" | "fit"; fallback?: number };

const SIZE_RE = /^(fill_container|fit_content)(?:\(\s*(-?[\d.]+)\s*\))?$/;

export function sizeRule(value: unknown, vars: Vars): SizeRule | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "number") return Number.isFinite(value) ? { kind: "px", px: Math.max(0, value) } : undefined;
  const v = resolveOr(value, vars, undefined);
  if (typeof v === "number") return Number.isFinite(v) ? { kind: "px", px: Math.max(0, v) } : undefined;
  if (typeof v !== "string") return undefined;
  const trimmed = v.trim();
  const m = SIZE_RE.exec(trimmed);
  if (!m) {
    if (trimmed === "") return undefined;
    const n = Number(trimmed);
    return Number.isFinite(n) ? { kind: "px", px: Math.max(0, n) } : undefined;
  }
  return { kind: m[1] === "fill_container" ? "fill" : "fit", ...(m[2] !== undefined ? { fallback: Math.max(0, Number(m[2])) } : {}) };
}

/** [top, right, bottom, left]. */
export function padding(p: NodeProps["padding"], vars: Vars): [number, number, number, number] {
  if (p === undefined) return [0, 0, 0, 0];
  if (!Array.isArray(p)) {
    const n = num(p, vars);
    return [n, n, n, n];
  }
  if (p.length === 2) return [num(p[0], vars), num(p[1], vars), num(p[0], vars), num(p[1], vars)];
  return [num(p[0], vars), num(p[1], vars), num(p[2], vars), num(p[3], vars)];
}

/** Whether a node is switched off. */
export const isOff = (p: NodeProps, vars: Vars) =>
  p.enabled === false ? true : p.enabled === undefined || p.enabled === true ? false : resolveOr(p.enabled, vars, true) === false;

/** How a container places its children. */
export function kindOf(node: TreeNode): ParentKind {
  if (node.type === "group") return "free";
  if (node.type !== "frame") return "free";
  const l = node.props.layout;
  return l === "none" ? "free" : l === "vertical" ? "column" : "row";
}

const TEXTS = new Set(["note", "prompt", "context"]);
/** A note card's size in Pen, whatever the file says (measured from Pen). */
const CARD_MIN_WIDTH = 250;
const CARD_HEIGHT = 219;
const FIT_RULE: SizeRule = { kind: "fit" };

// ---- Cached theme resolution -------------------------------------------------------------------
const themeCache = new WeakMap<Vars, WeakMap<Theme, Vars>>();

export function resolveThemeVars(vars: Vars, theme: Theme | undefined): Vars {
  if (!theme) return vars;
  let byTheme = themeCache.get(vars);
  if (!byTheme) themeCache.set(vars, (byTheme = new WeakMap()));
  let resolved = byTheme.get(theme);
  if (!resolved) {
    resolved = withTheme(vars, theme);
    byTheme.set(theme, resolved);
  }
  return resolved;
}

// ---- Deduplicated & cached facesUsed -----------------------------------------------------------
const faceKey = (f: FontFace) => `${f.family}|${f.weight}|${f.italic ? "i" : ""}`;
const facesCache = new WeakMap<TreeNode, { vars: Vars; faces: FontFace[] }>();
const JB_400: FontFace = { family: "JetBrains Mono", weight: 400, italic: false };
const JB_500: FontFace = { family: "JetBrains Mono", weight: 500, italic: false };

function addFaceParts(family: string, weight: number, italic: boolean, outByFam: Map<string, Map<number, FontFace>>): void {
  const packed = weight * 2 + (italic ? 1 : 0);
  let m = outByFam.get(family);
  if (!m) {
    m = new Map();
    outByFam.set(family, m);
    m.set(packed, { family, weight, italic });
  } else if (!m.has(packed)) {
    m.set(packed, { family, weight, italic });
  }
}

function addFaceObj(f: FontFace, outByFam: Map<string, Map<number, FontFace>>): void {
  const packed = f.weight * 2 + (f.italic ? 1 : 0);
  let m = outByFam.get(f.family);
  if (!m) {
    m = new Map();
    outByFam.set(f.family, m);
    m.set(packed, f);
  } else if (!m.has(packed)) {
    m.set(packed, f);
  }
}

function collectFaces(node: TreeNode, vars: Vars, outByFam: Map<string, Map<number, FontFace>>): void {
  const v = node.props.theme ? resolveThemeVars(vars, node.props.theme) : vars;
  if (isOff(node.props, v)) return;
  const t = node.type;
  if (t === "text") {
    const [family, weight, italic] = resolveFaceParts(node.props, v);
    addFaceParts(family, weight, italic, outByFam);
  } else if (t === "note" || t === "prompt" || t === "context") {
    addFaceObj(JB_400, outByFam);
    addFaceObj(JB_500, outByFam);
  } else if (t === "script") {
    addFaceObj(JB_400, outByFam);
  } else if (t === "icon") {
    const face = iconFace(resolveOr(node.props.library, v, ""), resolveOr(node.props.weight, v, undefined));
    if (face) addFaceObj(face, outByFam);
  }
  const ch = node.children;
  for (let i = 0; i < ch.length; i++) collectFaces(ch[i]!, v, outByFam);
}

function flattenFaces(outByFam: Map<string, Map<number, FontFace>>): FontFace[] {
  const faces: FontFace[] = [];
  for (const m of outByFam.values()) {
    for (const f of m.values()) faces.push(f);
  }
  return faces;
}

function facesOfTop(top: TreeNode, vars: Vars): FontFace[] {
  const hit = facesCache.get(top);
  if (hit && hit.vars === vars) return hit.faces;
  const byFam = new Map<string, Map<number, FontFace>>();
  collectFaces(top, vars, byFam);
  const faces = flattenFaces(byFam);
  facesCache.set(top, { vars, faces });
  return faces;
}

/** Every font face the text in `root` uses (deduplicated and cached per node). */
export function facesUsed(root: TreeNode, vars: Vars): FontFace[] {
  const hit = facesCache.get(root);
  if (hit && hit.vars === vars) return hit.faces;
  const v = root.props.theme ? resolveThemeVars(vars, root.props.theme) : vars;
  if (isOff(root.props, v)) {
    const empty: FontFace[] = [];
    facesCache.set(root, { vars, faces: empty });
    return empty;
  }
  const outByFam = new Map<string, Map<number, FontFace>>();
  const rt = root.type;
  if (rt === "text") {
    const [family, weight, italic] = resolveFaceParts(root.props, v);
    addFaceParts(family, weight, italic, outByFam);
  } else if (rt === "note" || rt === "prompt" || rt === "context") {
    addFaceObj(JB_400, outByFam);
    addFaceObj(JB_500, outByFam);
  } else if (rt === "script") {
    addFaceObj(JB_400, outByFam);
  } else if (rt === "icon") {
    const face = iconFace(resolveOr(root.props.library, v, ""), resolveOr(root.props.weight, v, undefined));
    if (face) addFaceObj(face, outByFam);
  }
  const ch = root.children;
  for (let i = 0; i < ch.length; i++) {
    const childFaces = facesOfTop(ch[i]!, v);
    for (let j = 0; j < childFaces.length; j++) addFaceObj(childFaces[j]!, outByFam);
  }
  const faces = flattenFaces(outByFam);
  facesCache.set(root, { vars, faces });
  return faces;
}

// ---- Zero-Copy ChunkedBoxMap -------------------------------------------------------------------
export interface ChunkOwnerIndex {
  recToChunk: Map<string, number>;
  exact?: Map<string, number>;
}

const recIdOf = (id: string) => {
  const slash = id.indexOf("/");
  return slash === -1 ? id : id.slice(0, slash);
};

function patchOwnerIndex(
  rootIdx: ChunkOwnerIndex,
  oldChunks: Map<string, Box>[],
  newChunks: Map<string, Box>[],
  dirty: number[],
): ChunkOwnerIndex {
  const recToChunk = new Map(rootIdx.recToChunk);
  let exact = rootIdx.exact ? new Map(rootIdx.exact) : undefined;
  // Phase 1: remove all old entries from the modified chunks.
  for (let di = 0; di < dirty.length; di++) {
    const ci = dirty[di]!;
    const oldM = oldChunks[ci];
    if (!oldM) continue;
    for (const oldId of oldM.keys()) {
      const rid = recIdOf(oldId);
      const cur = recToChunk.get(rid);
      if (cur === ci) {
        recToChunk.delete(rid);
      } else if (cur === -1 && exact) {
        if (exact.get(oldId) === ci) exact.delete(oldId);
      }
    }
  }
  // Phase 2: insert all new entries from the modified chunks.
  for (let di = 0; di < dirty.length; di++) {
    const ci = dirty[di]!;
    const newM = newChunks[ci]!;
    for (const newId of newM.keys()) {
      const rid = recIdOf(newId);
      const prev = recToChunk.get(rid);
      if (prev === undefined) {
        recToChunk.set(rid, ci);
      } else if (prev !== ci) {
        if (!exact) exact = new Map();
        if (prev !== -1) {
          const prevChunk = newChunks[prev]!;
          for (const prevId of prevChunk.keys()) {
            if (recIdOf(prevId) === rid) exact.set(prevId, prev);
          }
          recToChunk.set(rid, -1);
        }
        exact.set(newId, ci);
      }
    }
  }
  return { recToChunk, exact };
}

export class ChunkedBoxMap implements BoxLookup {
  private readonly chunks: Map<string, Box>[];
  private readonly byTopId: Map<string, Map<string, Box>> | undefined;
  private ownerIndex: ChunkOwnerIndex | undefined;
  private readonly singleIdx: number;
  private readonly singleOverlayTopId: string | undefined;
  private readonly singleOverlay: Map<string, Box> | undefined;
  private readonly dirtyIndices: number[] | undefined;
  private readonly dirtySet: Set<number> | undefined;
  private readonly dirtyMaps: Map<string, Box>[] | undefined;
  private readonly overlayByTopId: Map<string, Map<string, Box>> | undefined;
  private readonly overlay: Map<string, Box> | undefined;
  private readonly deleted: Set<string> | undefined;
  private readonly base: ChunkedBoxMap | undefined;
  readonly chainDepth: number;

  constructor(
    chunks: Map<string, Box>[],
    byTopId: Map<string, Map<string, Box>> | undefined,
    delta?: {
      singleIdx?: number;
      singleOverlayTopId?: string;
      singleOverlay?: Map<string, Box>;
      dirtyIndices?: number[];
      dirtySet?: Set<number>;
      dirtyMaps?: Map<string, Box>[];
      overlayByTopId?: Map<string, Map<string, Box>>;
      overlay?: Map<string, Box>;
      deleted?: Set<string>;
      base?: ChunkedBoxMap;
      chainDepth: number;
    },
    ownerIndex?: ChunkOwnerIndex,
  ) {
    this.chunks = chunks;
    this.byTopId = byTopId;
    this.ownerIndex = ownerIndex;
    if (delta) {
      this.singleIdx = delta.singleIdx ?? -1;
      this.singleOverlayTopId = delta.singleOverlayTopId;
      this.singleOverlay = delta.singleOverlay;
      this.dirtyIndices = delta.dirtyIndices;
      this.dirtySet = delta.dirtySet;
      this.dirtyMaps = delta.dirtyMaps;
      this.overlayByTopId = delta.overlayByTopId;
      this.overlay = delta.overlay;
      this.deleted = delta.deleted;
      this.base = delta.base;
      this.chainDepth = delta.chainDepth;
    } else {
      this.singleIdx = -1;
      this.chainDepth = 0;
    }
  }

  chunkOf(topId: string): Map<string, Box> | undefined {
    if (this.singleOverlayTopId === topId) return this.singleOverlay;
    if (this.overlayByTopId) {
      const m = this.overlayByTopId.get(topId);
      if (m !== undefined) return m;
    }
    if (this.byTopId) return this.byTopId.get(topId);
    return this.base?.chunkOf(topId);
  }

  chunkAt(i: number, topId: string): Map<string, Box> | undefined {
    const m = this.chunks[i];
    if (m && m.has(topId)) return m;
    return this.chunkOf(topId);
  }

  private ensureIndex(): ChunkOwnerIndex {
    if (this.ownerIndex) return this.ownerIndex;
    const recToChunk = new Map<string, number>();
    let exact: Map<string, number> | undefined;
    const chunks = this.chunks;
    for (let i = 0; i < chunks.length; i++) {
      const m = chunks[i]!;
      for (const id of m.keys()) {
        const rid = recIdOf(id);
        const prev = recToChunk.get(rid);
        if (prev === undefined) {
          recToChunk.set(rid, i);
        } else if (prev !== i) {
          if (!exact) exact = new Map();
          if (prev !== -1) {
            for (const prevId of chunks[prev]!.keys()) {
              if (recIdOf(prevId) === rid) exact.set(prevId, prev);
            }
            recToChunk.set(rid, -1);
          }
          exact.set(id, i);
        }
      }
    }
    this.ownerIndex = { recToChunk, exact };
    return this.ownerIndex;
  }

  get(id: string): Box | undefined {
    if (this.dirtyIndices !== undefined && this.base !== undefined) {
      if (this.singleOverlay !== undefined) {
        const v = this.singleOverlay.get(id);
        if (v !== undefined) return v;
      } else if (this.dirtyMaps !== undefined) {
        const maps = this.dirtyMaps;
        for (let i = 0; i < maps.length; i++) {
          const v = maps[i]!.get(id);
          if (v !== undefined) return v;
        }
      }
      const b = this.base;
      const idx = b.ensureIndex();
      const ci = idx.recToChunk.get(recIdOf(id));
      if (ci === undefined) return undefined;
      if (ci !== -1) {
        if (ci === this.singleIdx || (this.dirtySet !== undefined && this.dirtySet.has(ci))) return undefined;
        return b.chunks[ci]!.get(id);
      }
      const ei = idx.exact?.get(id);
      if (ei === undefined || ei === this.singleIdx || (this.dirtySet !== undefined && this.dirtySet.has(ei))) return undefined;
      return b.chunks[ei]!.get(id);
    }

    if (this.singleOverlay !== undefined) {
      const v = this.singleOverlay.get(id);
      if (v !== undefined) return v;
    }
    if (this.overlay !== undefined) {
      const v = this.overlay.get(id);
      if (v !== undefined) return v;
    }
    if (this.deleted !== undefined && this.deleted.has(id)) return undefined;
    if (this.base !== undefined) return this.base.get(id);
    const chunks = this.chunks;
    if (chunks.length <= 8) {
      for (let i = 0; i < chunks.length; i++) {
        const v = chunks[i]!.get(id);
        if (v !== undefined) return v;
      }
      return undefined;
    }
    const idx = this.ensureIndex();
    const ci = idx.recToChunk.get(recIdOf(id));
    if (ci === undefined) return undefined;
    if (ci !== -1) return chunks[ci]!.get(id);
    const ei = idx.exact?.get(id);
    return ei !== undefined ? chunks[ei]!.get(id) : undefined;
  }

  has(id: string): boolean {
    if (this.dirtyIndices !== undefined && this.base !== undefined) {
      if (this.singleOverlay !== undefined) {
        if (this.singleOverlay.has(id)) return true;
      } else if (this.dirtyMaps !== undefined) {
        const maps = this.dirtyMaps;
        for (let i = 0; i < maps.length; i++) {
          if (maps[i]!.has(id)) return true;
        }
      }
      const b = this.base;
      const idx = b.ensureIndex();
      const ci = idx.recToChunk.get(recIdOf(id));
      if (ci === undefined) return false;
      if (ci !== -1) {
        if (ci === this.singleIdx || (this.dirtySet !== undefined && this.dirtySet.has(ci))) return false;
        return b.chunks[ci]!.has(id);
      }
      const ei = idx.exact?.get(id);
      if (ei === undefined || ei === this.singleIdx || (this.dirtySet !== undefined && this.dirtySet.has(ei))) return false;
      return b.chunks[ei]!.has(id);
    }

    if (this.singleOverlay !== undefined && this.singleOverlay.has(id)) return true;
    if (this.overlay !== undefined && this.overlay.has(id)) return true;
    if (this.deleted !== undefined && this.deleted.has(id)) return false;
    if (this.base !== undefined) return this.base.has(id);
    const chunks = this.chunks;
    if (chunks.length <= 8) {
      for (let i = 0; i < chunks.length; i++) {
        if (chunks[i]!.has(id)) return true;
      }
      return false;
    }
    const idx = this.ensureIndex();
    const ci = idx.recToChunk.get(recIdOf(id));
    if (ci === undefined) return false;
    if (ci !== -1) return chunks[ci]!.has(id);
    const ei = idx.exact?.get(id);
    return ei !== undefined ? chunks[ei]!.has(id) : false;
  }

  /**
   * Builds a new ChunkedBoxMap for `tops` using per-top maps `topMaps`.
   * Keeps same-structure incremental edits at chainDepth=1 indefinitely when <= 16 distinct top chunks
   * differ from the root base, and incrementally patches ownerIndex upon consolidation.
   */
  static build(
    tops: readonly TreeNode[],
    topMaps: Map<string, Box>[],
    prev?: ChunkedBoxMap,
    changedTopIndices?: number[],
    removedMaps?: Map<string, Box>[],
    sameStructure = false,
  ): ChunkedBoxMap {
    if (tops.length <= 8) {
      const byTopId = new Map<string, Map<string, Box>>();
      for (let i = 0; i < tops.length; i++) byTopId.set(tops[i]!.id, topMaps[i]!);
      return new ChunkedBoxMap(topMaps, byTopId);
    }

    if (prev && sameStructure && changedTopIndices && (prev.chainDepth === 0 || prev.dirtyIndices !== undefined)) {
      if (changedTopIndices.length === 0) return prev;
      const rootBase = prev.chainDepth === 0 ? prev : prev.base!;
      const prevDirty = prev.dirtyIndices;
      let mergedDirty: number[];
      if (!prevDirty || prevDirty.length === 0) {
        mergedDirty = changedTopIndices.slice();
      } else if (prevDirty.length === 1 && changedTopIndices.length === 1 && prevDirty[0] === changedTopIndices[0]) {
        mergedDirty = prevDirty;
      } else {
        const seen = new Set<number>(prevDirty);
        for (let i = 0; i < changedTopIndices.length; i++) seen.add(changedTopIndices[i]!);
        mergedDirty = [...seen];
      }

      if (mergedDirty.length === 1) {
        const idx = mergedDirty[0]!;
        return new ChunkedBoxMap(topMaps, undefined, {
          singleIdx: idx,
          singleOverlayTopId: tops[idx]!.id,
          singleOverlay: topMaps[idx]!,
          dirtyIndices: mergedDirty,
          base: rootBase,
          chainDepth: 1,
        });
      }

      if (mergedDirty.length <= 16) {
        const dirtySet = new Set<number>(mergedDirty);
        const dirtyMaps = new Array<Map<string, Box>>(mergedDirty.length);
        const overlayByTopId = new Map<string, Map<string, Box>>();
        for (let i = 0; i < mergedDirty.length; i++) {
          const ci = mergedDirty[i]!;
          const m = topMaps[ci]!;
          dirtyMaps[i] = m;
          overlayByTopId.set(tops[ci]!.id, m);
        }
        return new ChunkedBoxMap(topMaps, undefined, {
          dirtyIndices: mergedDirty,
          dirtySet,
          dirtyMaps,
          overlayByTopId,
          base: rootBase,
          chainDepth: 1,
        });
      }

      // > 16 distinct top chunks modified since rootBase: consolidate and patch ownerIndex incrementally.
      const byTopId = new Map<string, Map<string, Box>>();
      for (let i = 0; i < tops.length; i++) byTopId.set(tops[i]!.id, topMaps[i]!);
      const patchedIndex = rootBase.ownerIndex
        ? patchOwnerIndex(rootBase.ownerIndex, rootBase.chunks, topMaps, mergedDirty)
        : undefined;
      return new ChunkedBoxMap(topMaps, byTopId, undefined, patchedIndex);
    }

    if (prev && prev.chainDepth < 16 && changedTopIndices && changedTopIndices.length <= 16 && (!removedMaps || removedMaps.length <= 16)) {
      if (changedTopIndices.length === 0 && (!removedMaps || removedMaps.length === 0) && tops.length === prev.chunks.length) {
        return prev;
      }
      let deleted: Set<string> | undefined;
      if (removedMaps) {
        for (let ri = 0; ri < removedMaps.length; ri++) {
          for (const k of removedMaps[ri]!.keys()) {
            if (!deleted) deleted = new Set();
            deleted.add(k);
          }
        }
      }
      const byTopId = new Map<string, Map<string, Box>>();
      for (let i = 0; i < tops.length; i++) byTopId.set(tops[i]!.id, topMaps[i]!);
      let singleOverlay: Map<string, Box> | undefined;
      let overlay: Map<string, Box> | undefined;
      if (changedTopIndices.length === 1) {
        singleOverlay = topMaps[changedTopIndices[0]!]!;
        if (deleted) {
          for (const k of singleOverlay.keys()) deleted.delete(k);
        }
      } else if (changedTopIndices.length > 1) {
        overlay = new Map();
        for (let ci = 0; ci < changedTopIndices.length; ci++) {
          for (const [k, v] of topMaps[changedTopIndices[ci]!]!) {
            overlay.set(k, v);
            deleted?.delete(k);
          }
        }
      }
      if (deleted && deleted.size === 0) deleted = undefined;
      return new ChunkedBoxMap(topMaps, byTopId, {
        singleOverlay,
        overlay,
        deleted,
        base: prev,
        chainDepth: prev.chainDepth + 1,
      });
    }

    const byTopId = new Map<string, Map<string, Box>>();
    for (let i = 0; i < tops.length; i++) byTopId.set(tops[i]!.id, topMaps[i]!);
    return new ChunkedBoxMap(topMaps, byTopId);
  }
}

// ---- Template & Subtree Layout Engine ----------------------------------------------------------
interface Template {
  w: number;
  h: number;
  fromX: number;
  fromY: number;
  /** Pre-order DFS arrays relative to root's (0, 0) origin; index 0 is root (dx[0]=fromX, dy[0]=fromY). */
  dx: Float64Array;
  dy: Float64Array;
  dw: Float64Array;
  dh: Float64Array;
}

interface InnerCacheEntry {
  vars: Vars;
  inFlow: boolean;
  availW: number | undefined;
  availH: number | undefined;
  tpl: Template;
}

interface FreeFit {
  node: YogaNode;
  tree: TreeNode;
  w: boolean;
  h: boolean;
  inFlow: boolean;
}

const varIds = new WeakMap<Vars, number>();
let nextVarId = 1;
const varIdOf = (v: Vars): number => {
  let id = varIds.get(v);
  if (!id) varIds.set(v, (id = nextVarId++));
  return id;
};

const MAX_TEMPLATES = 32768;
const engineTemplates = new WeakMap<TextEngine, { fonts: number; templates: Map<string, Template> }>();

function getTplCache(text: TextEngine): Map<string, Template> {
  let m = engineTemplates.get(text);
  // Templates measured text: once a face that had failed loads, they are made again.
  if (!m || m.fonts !== text.fonts.generation) engineTemplates.set(text, (m = { fonts: text.fonts.generation, templates: new Map() }));
  return m.templates;
}

function sizeKey(v: unknown, vars: Vars): string {
  if (v === undefined) return "";
  if (typeof v === "number") return String(v);
  const r = resolveOr(v, vars, undefined);
  return r === undefined ? "" : String(r);
}

function padSig(p: NodeProps["padding"], vars: Vars): string {
  if (p === undefined) return "";
  if (typeof p === "number") return String(p);
  if (!Array.isArray(p)) return String(num(p, vars));
  if (p.length === 2) return `${num(p[0], vars)},${num(p[1], vars)}`;
  return `${num(p[0], vars)},${num(p[1], vars)},${num(p[2], vars)},${num(p[3], vars)}`;
}

function ownSignature(node: TreeNode, vars: Vars, parentKind: ParentKind, isRoot: boolean): string {
  const p = node.props;
  if (isOff(p, vars)) return "OFF";
  const lp = p.layoutPosition ?? "";
  const w = sizeKey(p.width, vars);
  const h = sizeKey(p.height, vars);
  const abs = !isRoot && (parentKind === "free" || lp === "absolute");
  const xy = abs ? `@${num(p.x, vars)},${num(p.y, vars)}` : "";
  if (node.type === "text") {
    const g = p.textGrowth ?? "auto";
    if (g === "fixed-width-height") return `Twh|${lp}|${w}|${h}${xy}`;
    const c = contentText(p.content, vars);
    const ff = p.fontFamily === undefined ? "" : String(resolveOr(p.fontFamily, vars, ""));
    const fs = p.fontSize === undefined ? "" : String(resolveOr(p.fontSize, vars, ""));
    const fw = p.fontWeight === undefined ? "" : String(resolveOr(p.fontWeight, vars, ""));
    const fst = p.fontStyle === undefined ? "" : String(resolveOr(p.fontStyle, vars, ""));
    const lh = p.lineHeight === undefined ? "" : String(resolveOr(p.lineHeight, vars, ""));
    const ls = p.letterSpacing === undefined ? "" : String(resolveOr(p.letterSpacing, vars, ""));
    return `T|${g}|${lp}|${w}|${h}${xy}|${c}|${ff}|${fs}|${fw}|${fst}|${lh}|${ls}|${p.textAlign ?? ""}`;
  }
  if (node.type === "frame") {
    const l = p.layout ?? "";
    if (l === "none") return `Fn|${lp}|${w}|${h}${xy}|${padSig(p.padding, vars)}`;
    return `F|${l}|${lp}|${w}|${h}${xy}|${padSig(p.padding, vars)}|${p.gap === undefined ? "" : num(p.gap, vars)}|${p.justifyContent ?? ""}|${p.alignItems ?? ""}`;
  }
  return `${node.type}|${lp}|${w}|${h}${xy}`;
}

function countSubtree(node: TreeNode): number {
  let c = 1;
  const ch = node.children;
  for (let i = 0; i < ch.length; i++) c += countSubtree(ch[i]!);
  return c;
}

const sigBuf: string[] = [];

function pushSubtreeSig(node: TreeNode, outerVars: Vars, parentKind: ParentKind, isRoot: boolean): boolean {
  if (node.type === "script") return false;
  const v = node.props.theme ? resolveThemeVars(outerVars, node.props.theme) : outerVars;
  const own = ownSignature(node, v, parentKind, isRoot);
  if (own === "OFF") {
    sigBuf.push(`OFF:${countSubtree(node)}`);
    return true;
  }
  sigBuf.push(own);
  const ch = node.children;
  if (ch.length === 0) return true;
  const childKind = kindOf(node);
  sigBuf.push("(");
  for (let i = 0; i < ch.length; i++) {
    if (i > 0) sigBuf.push(";");
    if (!pushSubtreeSig(ch[i]!, v, childKind, false)) return false;
  }
  sigBuf.push(")");
  return true;
}

function subtreeSignature(node: TreeNode, outerVars: Vars, parentKind: ParentKind, isRoot: boolean): string | undefined {
  sigBuf.length = 0;
  if (!pushSubtreeSig(node, outerVars, parentKind, isRoot)) {
    sigBuf.length = 0;
    return undefined;
  }
  const res = sigBuf.join("");
  sigBuf.length = 0;
  return res;
}

function axisStaticPx(rule: SizeRule | undefined): number | undefined {
  if (!rule) return undefined;
  if (rule.kind === "px") return rule.px;
  return rule.fallback;
}

function fillDisabled(node: TreeNode, ox: number, oy: number, out: Map<string, Box>): void {
  const b: Box = { x: ox, y: oy, w: 0, h: 0 };
  out.set(node.id, b);
  const ch = node.children;
  for (let i = 0; i < ch.length; i++) fillDisabled(ch[i]!, ox, oy, out);
}

function stampTemplate(node: TreeNode, tpl: Template, ox: number, oy: number, out: Map<string, Box>): void {
  const { dx, dy, dw, dh } = tpl;
  let i = 0;
  const walk = (n: TreeNode) => {
    out.set(n.id, { x: ox + dx[i]!, y: oy + dy[i]!, w: dw[i]!, h: dh[i]! });
    i++;
    const ch = n.children;
    for (let j = 0; j < ch.length; j++) walk(ch[j]!);
  };
  walk(node);
}

function captureTemplate(node: TreeNode, ox: number, oy: number, w: number, h: number, fromX: number, fromY: number, out: Map<string, Box>): Template {
  const total = countSubtree(node);
  const dx = new Float64Array(total);
  const dy = new Float64Array(total);
  const dw = new Float64Array(total);
  const dh = new Float64Array(total);
  let i = 0;
  const walk = (n: TreeNode) => {
    const b = out.get(n.id)!;
    dx[i] = b.x - ox;
    dy[i] = b.y - oy;
    dw[i] = b.w;
    dh[i] = b.h;
    i++;
    const ch = n.children;
    for (let j = 0; j < ch.length; j++) walk(ch[j]!);
  };
  walk(node);
  return { w, h, fromX, fromY, dx, dy, dw, dh };
}

// Zero-allocation axis reader: axKind = 0 (none) | 1 (px) | 2 (fill) | 3 (fit); axVal = px or fallback (NaN if none).
const AX_NONE = 0;
const AX_PX = 1;
const AX_FILL = 2;
const AX_FIT = 3;
let axKind = 0;
let axVal = NaN;

function readAxis(value: unknown, vars: Vars, defaultFit: boolean): void {
  if (typeof value === "number") {
    if (Number.isFinite(value)) {
      axKind = AX_PX;
      axVal = value > 0 ? value : 0;
    } else {
      axKind = defaultFit ? AX_FIT : AX_NONE;
      axVal = NaN;
    }
    return;
  }
  if (value === undefined || value === null) {
    axKind = defaultFit ? AX_FIT : AX_NONE;
    axVal = NaN;
    return;
  }
  if (value === "fill_container") {
    axKind = AX_FILL;
    axVal = NaN;
    return;
  }
  if (value === "fit_content") {
    axKind = AX_FIT;
    axVal = NaN;
    return;
  }
  const v = typeof value === "string" && value.startsWith("$") ? resolveOr(value, vars, undefined) : value;
  if (typeof v === "number") {
    if (Number.isFinite(v)) {
      axKind = AX_PX;
      axVal = v > 0 ? v : 0;
    } else {
      axKind = defaultFit ? AX_FIT : AX_NONE;
      axVal = NaN;
    }
    return;
  }
  if (typeof v !== "string") {
    axKind = defaultFit ? AX_FIT : AX_NONE;
    axVal = NaN;
    return;
  }
  if (v === "fill_container") {
    axKind = AX_FILL;
    axVal = NaN;
    return;
  }
  if (v === "fit_content") {
    axKind = AX_FIT;
    axVal = NaN;
    return;
  }
  const trimmed = v.trim();
  const m = SIZE_RE.exec(trimmed);
  if (!m) {
    if (trimmed === "") {
      axKind = defaultFit ? AX_FIT : AX_NONE;
      axVal = NaN;
      return;
    }
    const n = Number(trimmed);
    if (Number.isFinite(n)) {
      axKind = AX_PX;
      axVal = n > 0 ? n : 0;
    } else {
      axKind = defaultFit ? AX_FIT : AX_NONE;
      axVal = NaN;
    }
    return;
  }
  axKind = m[1] === "fill_container" ? AX_FILL : AX_FIT;
  axVal = m[2] !== undefined ? Math.max(0, Number(m[2])) : NaN;
}

let padT = 0, padR = 0, padB = 0, padL = 0;
function readPadding(p: NodeProps["padding"], vars: Vars): void {
  if (p === undefined) {
    padT = padR = padB = padL = 0;
    return;
  }
  if (typeof p === "number") {
    const n = Number.isFinite(p) ? p : 0;
    padT = padR = padB = padL = n;
    return;
  }
  if (!Array.isArray(p)) {
    padT = padR = padB = padL = num(p, vars);
    return;
  }
  if (p.length === 2) {
    const v = num(p[0], vars);
    const h = num(p[1], vars);
    padT = padB = v;
    padR = padL = h;
    return;
  }
  padT = num(p[0], vars);
  padR = num(p[1], vars);
  padB = num(p[2], vars);
  padL = num(p[3], vars);
}

function measureLeafDirect(
  node: TreeNode,
  p: NodeProps,
  v: Vars,
  text: TextEngine,
  wk: number,
  wv: number,
  hk: number,
  hv: number,
  knownAvailW?: number,
  knownAvailH?: number,
): void {
  if (node.type === "note" || node.type === "prompt" || node.type === "context") {
    outW = Math.max(CARD_MIN_WIDTH, wk === AX_PX ? wv : 0);
    outH = CARD_HEIGHT;
    return;
  }
  if (node.type === "text") {
    const growth = p.textGrowth ?? "auto";
    if (growth === "fixed-width-height") {
      outW = wk === AX_FILL && knownAvailW !== undefined ? knownAvailW : wk !== AX_NONE && wv === wv ? wv : 0;
      outH = hk === AX_FILL && knownAvailH !== undefined ? knownAvailH : hk !== AX_NONE && hv === hv ? hv : 0;
      return;
    }
    if (growth === "fixed-width") {
      const hasW = wk === AX_FILL ? knownAvailW !== undefined : wk !== AX_NONE && wv === wv;
      const wPx = wk === AX_FILL ? knownAvailW! : wv;
      const m = text.measureText(p, v, "fixed-width", hasW ? wPx : 0, hasW ? MeasureMode.Exactly : MeasureMode.Undefined);
      outW = m.width;
      outH = m.height;
      return;
    }
    const m = text.measureText(p, v, "auto", 0, MeasureMode.Undefined);
    outW = m.width;
    outH = m.height;
    return;
  }
  outW = wk === AX_FILL && knownAvailW !== undefined ? knownAvailW : wk !== AX_NONE && wv === wv ? wv : 0;
  outH = hk === AX_FILL && knownAvailH !== undefined ? knownAvailH : hk !== AX_NONE && hv === hv ? hv : 0;
}

// ---- Reusable depth-indexed scratch buffers for flex frames (zero per-frame array allocations) ----
interface FlexScratch {
  state: Uint8Array;
  crossFill: Uint8Array;
  wk: Uint8Array;
  hk: Uint8Array;
  wv: Float64Array;
  hv: Float64Array;
  cw: Float64Array;
  ch: Float64Array;
  cvars: Vars[];
}
const flexScratchPool: FlexScratch[] = [];
function getFlexScratch(depth: number, minLen: number): FlexScratch {
  let s = flexScratchPool[depth];
  if (!s || s.state.length < minLen) {
    const cap = Math.max(minLen, 16);
    s = {
      state: new Uint8Array(cap),
      crossFill: new Uint8Array(cap),
      wk: new Uint8Array(cap),
      hk: new Uint8Array(cap),
      wv: new Float64Array(cap),
      hv: new Float64Array(cap),
      cw: new Float64Array(cap),
      ch: new Float64Array(cap),
      cvars: new Array(cap),
    };
    flexScratchPool[depth] = s;
  }
  return s;
}

// Scalar output registers for `layoutDirect` (zero `{ w, h, fromX, fromY }` heap allocations)
let outW = 0;
let outH = 0;
let outFromX = 0;
let outFromY = 0;

function isCacheWorthyInstance(_node: TreeNode): boolean {
  return false;
}

/**
 * Direct top-down layout writing `{ x, y, w, h }` directly into `out`, returning `(outW, outH, outFromX, outFromY)`.
 * Zero `Float64Array` or `Template` allocations unless caching a `node.instance` template or large `innerReuse` subtree!
 */
function layoutDirect(
  node: TreeNode,
  outerVars: Vars,
  text: TextEngine,
  out: Map<string, Box>,
  tplCache: Map<string, Template>,
  innerReuse: WeakMap<TreeNode, InnerCacheEntry> | undefined,
  ox: number,
  oy: number,
  inFlow: boolean,
  availW: number | undefined,
  availH: number | undefined,
  depth: number,
  useInnerReuse: boolean,
): void {
  const v = node.props.theme ? resolveThemeVars(outerVars, node.props.theme) : outerVars;
  const p = node.props;
  if (isOff(p, v)) {
    fillDisabled(node, ox, oy, out);
    outW = 0;
    outH = 0;
    outFromX = 0;
    outFromY = 0;
    return;
  }

  // Check inner subtree reuse (for large frames / incremental edits)
  if (innerReuse && node.children.length > 0) {
    const hit = innerReuse.get(node);
    if (hit && hit.vars === outerVars && hit.inFlow === inFlow && hit.availW === availW && hit.availH === availH) {
      stampTemplate(node, hit.tpl, ox, oy, out);
      outW = hit.tpl.w;
      outH = hit.tpl.h;
      outFromX = hit.tpl.fromX;
      outFromY = hit.tpl.fromY;
      return;
    }
  }

  let tplKey: string | undefined;
  const nt = node.type;
  if (nt !== "frame" && nt !== "group" && nt !== "script" && node.children.length === 0) {
    readAxis(p.width, v, false);
    const wk = axKind, wv = axVal;
    readAxis(p.height, v, false);
    measureLeafDirect(node, p, v, text, wk, wv, axKind, axVal, availW, availH);
    out.set(node.id, { x: ox, y: oy, w: outW, h: outH });
    outFromX = 0;
    outFromY = 0;
    return;
  }

  const kind = kindOf(node);
  if (kind === "free" && nt !== "script") {
    const container = nt === "frame" || nt === "group";
    readAxis(p.width, v, container);
    const wk = axKind, wv = axVal;
    readAxis(p.height, v, container);
    const hk = axKind, hv = axVal;
    if (!container) {
      measureLeafDirect(node, p, v, text, wk, wv, hk, hv, availW, availH);
      out.set(node.id, { x: ox, y: oy, w: outW, h: outH });
      outFromX = 0;
      outFromY = 0;
      return;
    }
    const ch = node.children;
    let w = wk === AX_FILL && availW !== undefined ? availW : wk !== AX_NONE && wv === wv ? wv : NaN;
    let h = hk === AX_FILL && availH !== undefined ? availH : hk !== AX_NONE && hv === hv ? hv : NaN;
    let fromX = 0;
    let fromY = 0;
    if (ch.length === 0) {
      w = w === w ? w : 0;
      h = h === h ? h : 0;
    } else {
      let minX = Infinity;
      let minY = Infinity;
      let maxRight = 0;
      let maxBottom = 0;
      let shownCount = 0;
      for (let i = 0; i < ch.length; i++) {
        const c = ch[i]!;
        const cp = c.props;
        const cv = cp.theme ? resolveThemeVars(v, cp.theme) : v;
        const cOff = isOff(cp, cv);
        const shown = cp.theme ? !isOff(cp, v) : !cOff;
        if (cOff) {
          fillDisabled(c, ox, oy, out);
          if (shown) {
            shownCount++;
            if (0 < minX) minX = 0;
            if (0 < minY) minY = 0;
          }
          continue;
        }
        const cx = num(cp.x, cv);
        const cy = num(cp.y, cv);
        if (c.type !== "frame" && c.type !== "group" && c.type !== "script" && c.children.length === 0) {
          readAxis(cp.width, cv, false);
          const cwk = axKind, cwv = axVal;
          readAxis(cp.height, cv, false);
          measureLeafDirect(c, cp, cv, text, cwk, cwv, axKind, axVal, undefined, undefined);
          out.set(c.id, { x: ox + cx, y: oy + cy, w: outW, h: outH });
        } else {
          layoutDirect(c, v, text, out, tplCache, innerReuse, ox + cx, oy + cy, false, undefined, undefined, depth + 1, useInnerReuse);
        }
        if (shown) {
          shownCount++;
          if (cx < minX) minX = cx;
          if (cy < minY) minY = cy;
          const cr = cx + outW;
          const cb = cy + outH;
          if (cr > maxRight) maxRight = cr;
          if (cb > maxBottom) maxBottom = cb;
        }
      }
      if (node.type === "group" && shownCount > 0) {
        if (!inFlow) {
          fromX = minX;
          fromY = minY;
          maxRight = Math.max(0, maxRight - fromX);
          maxBottom = Math.max(0, maxBottom - fromY);
        } else if (Math.abs(minX) > 0.01 || Math.abs(minY) > 0.01) {
          for (let i = 0; i < ch.length; i++) {
            const c = ch[i]!;
            if (!isOff(c.props, v)) shiftSubtreeInMap(c, -minX, -minY, out);
          }
          maxRight = Math.max(0, maxRight - minX);
          maxBottom = Math.max(0, maxBottom - minY);
        }
      }
      const wFit = availW === undefined && (wk === AX_NONE || wk === AX_FIT);
      const hFit = availH === undefined && (hk === AX_NONE || hk === AX_FIT);
      w = wFit ? maxRight : (w === w ? w : 0);
      h = hFit ? maxBottom : (h === h ? h : 0);
    }
    if (node.type === "frame" && p.padding !== undefined) {
      readPadding(p.padding, v);
      if (w < padL + padR) w = padL + padR;
      if (h < padT + padB) h = padT + padB;
    }
    out.set(node.id, { x: ox + fromX, y: oy + fromY, w, h });
    outW = w;
    outH = h;
    outFromX = fromX;
    outFromY = fromY;
  } else {
    const ok =
      node.type === "frame" &&
      (kind === "row" || kind === "column") &&
      tryLayoutFlexDirect(node, v, kind, text, out, tplCache, innerReuse, ox, oy, availW, availH, depth, useInnerReuse);
    if (!ok) {
      layoutWithYogaDirect(node, outerVars, text, out, tplCache, innerReuse, ox, oy, availW, availH, depth, useInnerReuse);
    }
  }

  if (tplKey !== undefined || (innerReuse && useInnerReuse && node.children.length >= 2)) {
    const tpl = captureTemplate(node, ox, oy, outW, outH, outFromX, outFromY, out);
    if (tplKey !== undefined) {
      tplCache.set(tplKey, tpl);
      if (tplCache.size > MAX_TEMPLATES) {
        const oldest = tplCache.keys().next().value!;
        tplCache.delete(oldest);
      }
    }
    if (innerReuse && useInnerReuse && node.children.length >= 2) {
      innerReuse.set(node, { vars: outerVars, inFlow, availW, availH, tpl });
    }
  }
}

function tryLayoutFlexDirect(
  node: TreeNode,
  v: Vars,
  kind: "row" | "column",
  text: TextEngine,
  out: Map<string, Box>,
  tplCache: Map<string, Template>,
  innerReuse: WeakMap<TreeNode, InnerCacheEntry> | undefined,
  ox: number,
  oy: number,
  availW: number | undefined,
  availH: number | undefined,
  depth: number,
  useInnerReuse: boolean,
): boolean {
  const p = node.props;
  const justify = p.justifyContent ?? "start";
  if (justify === "space_around") return false;

  const isRow = kind === "row";
  readAxis(p.width, v, true);
  const wk = axKind, wv = axVal;
  readAxis(p.height, v, true);
  const hk = axKind, hv = axVal;
  const ch = node.children;
  const n = ch.length;
  const hasKids = n > 0;

  let wDef: number | undefined;
  if (availW !== undefined) wDef = availW;
  else if (wk === AX_PX) wDef = wv;
  else if (wk === AX_FILL) wDef = wv === wv ? wv : undefined;
  else if (!hasKids) wDef = wv === wv ? wv : 0;

  let hDef: number | undefined;
  if (availH !== undefined) hDef = availH;
  else if (hk === AX_PX) hDef = hv;
  else if (hk === AX_FILL) hDef = hv === hv ? hv : undefined;
  else if (!hasKids) hDef = hv === hv ? hv : 0;

  readPadding(p.padding, v);
  const pt = padT, pr = padR, pb = padB, pl = padL;
  if (n === 0) {
    const finalW = Math.max(wDef ?? 0, pl + pr);
    const finalH = Math.max(hDef ?? 0, pt + pb);
    out.set(node.id, { x: ox, y: oy, w: finalW, h: finalH });
    outW = finalW;
    outH = finalH;
    outFromX = 0;
    outFromY = 0;
    return true;
  }
  const padMainStart = isRow ? pl : pt;
  const padMainEnd = isRow ? pr : pb;
  const padCrossStart = isRow ? pt : pl;
  const padCrossEnd = isRow ? pb : pr;
  const mainDef = isRow ? wDef : hDef;
  const crossDef = isRow ? hDef : wDef;
  const innerCrossAvail = crossDef !== undefined ? Math.max(0, crossDef - padCrossStart - padCrossEnd) : undefined;
  const innerMainAvail = mainDef !== undefined ? Math.max(0, mainDef - padMainStart - padMainEnd) : undefined;

  const sc = getFlexScratch(depth, n);
  const cState = sc.state;
  const cCrossFill = sc.crossFill;
  const cWk = sc.wk;
  const cHk = sc.hk;
  const cWv = sc.wv;
  const cHv = sc.hv;
  const cW = sc.cw;
  const cH = sc.ch;
  const cVars = sc.cvars;

  const cBase = sc.cw; // Reuse cw temporarily during pre-scan for mainFill child padding base!
  let flowCount = 0;
  let mainFillCount = 0;
  let crossFillCount = 0;
  let totalMainFillBase = 0;
  let usedNonFillMain = 0;

  for (let i = 0; i < n; i++) {
    const c = ch[i]!;
    const cv = c.props.theme ? resolveThemeVars(v, c.props.theme) : v;
    cVars[i] = cv;
    if (isOff(c.props, cv)) {
      cState[i] = 0;
      continue;
    }
    if (c.type === "script") return false;
    const cp = c.props;
    if (cp.layoutPosition === "absolute") {
      cState[i] = 1;
      continue;
    }
    flowCount++;
    const cContainer = c.type === "frame" || c.type === "group";
    readAxis(cp.width, cv, cContainer);
    const cwk = axKind, cwv = axVal;
    readAxis(cp.height, cv, cContainer);
    const chk = axKind, chv = axVal;
    const mainFill = (isRow ? cwk : chk) === AX_FILL;
    const crossFill = (isRow ? chk : cwk) === AX_FILL;
    if (mainFill && mainDef === undefined) return false;
    if (crossFill && crossDef === undefined) return false;
    if (!isRow && mainFill && c.type === "text" && (cp.textGrowth ?? "auto") !== "fixed-width-height") return false;
    if (crossFill) {
      cCrossFill[i] = 1;
      crossFillCount++;
    } else {
      cCrossFill[i] = 0;
    }
    const isLeaf = !cContainer && c.children.length === 0;
    if (isLeaf) {
      cWk[i] = cwk;
      cWv[i] = cwv;
      cHk[i] = chk;
      cHv[i] = chv;
      cState[i] = mainFill ? 5 : 4;
      if (mainFill) {
        mainFillCount++;
        cBase[i] = 0;
      }
    } else {
      cState[i] = mainFill ? 3 : 2;
      if (mainFill) {
        mainFillCount++;
        let basePad = 0;
        if (c.type === "frame" && cp.padding !== undefined) {
          readPadding(cp.padding, cv);
          basePad = isRow ? padL + padR : padT + padB;
        }
        cBase[i] = basePad;
        totalMainFillBase += basePad;
      }
    }
  }

  const rawGap = num(p.gap, v);
  const gap = rawGap > 0 ? rawGap : 0;
  const align = p.alignItems ?? "start";
  if (justify === "start" && mainFillCount === 0 && (align === "start" || crossFillCount === flowCount)) {
    let pos = padMainStart;
    let maxChildCross = 0;
    let seenFlow = 0;
    for (let i = 0; i < n; i++) {
      const c = ch[i]!;
      const st = cState[i]!;
      if (st === 0) {
        fillDisabled(c, ox, oy, out);
        continue;
      }
      const cv = cVars[i]!;
      if (st === 1) {
        layoutDirect(c, v, text, out, tplCache, innerReuse, ox + num(c.props.x, cv), oy + num(c.props.y, cv), false, undefined, undefined, depth + 1, useInnerReuse);
        continue;
      }
      if (seenFlow > 0) pos += gap;
      seenFlow++;
      const childAvailW = !isRow && cCrossFill[i] ? innerCrossAvail : undefined;
      const childAvailH = isRow && cCrossFill[i] ? innerCrossAvail : undefined;
      const cx = isRow ? pos : padCrossStart;
      const cy = isRow ? padCrossStart : pos;
      if (st === 4) {
        measureLeafDirect(c, c.props, cv, text, cWk[i]!, cWv[i]!, cHk[i]!, cHv[i]!, childAvailW, childAvailH);
        out.set(c.id, { x: ox + cx, y: oy + cy, w: outW, h: outH });
      } else {
        layoutDirect(c, v, text, out, tplCache, innerReuse, ox + cx, oy + cy, true, childAvailW, childAvailH, depth + 1, useInnerReuse);
      }
      const cw = outW;
      const chh = outH;
      pos += isRow ? cw : chh;
      const cc = isRow ? chh : cw;
      if (cc > maxChildCross) maxChildCross = cc;
    }
    const totalChildrenMain = seenFlow > 0 ? pos - padMainStart : 0;
    const innerMain = mainDef !== undefined ? innerMainAvail! : totalChildrenMain;
    const mainSize = Math.max(mainDef !== undefined ? mainDef : innerMain + padMainStart + padMainEnd, padMainStart + padMainEnd);
    const innerCross = crossDef !== undefined ? innerCrossAvail! : maxChildCross;
    const crossSize = Math.max(crossDef !== undefined ? crossDef : innerCross + padCrossStart + padCrossEnd, padCrossStart + padCrossEnd);
    const finalW = isRow ? mainSize : crossSize;
    const finalH = isRow ? crossSize : mainSize;
    out.set(node.id, { x: ox, y: oy, w: finalW, h: finalH });
    outW = finalW;
    outH = finalH;
    outFromX = 0;
    outFromY = 0;
    return true;
  }

  for (let i = 0; i < n; i++) {
    const c = ch[i]!;
    const st = cState[i]!;
    if (st === 0) {
      fillDisabled(c, ox, oy, out);
      continue;
    }
    const cv = cVars[i]!;
    if (st === 1) {
      layoutDirect(c, v, text, out, tplCache, innerReuse, ox + num(c.props.x, cv), oy + num(c.props.y, cv), false, undefined, undefined, depth + 1, useInnerReuse);
      continue;
    }
    if (st === 4) {
      const childAvailW = !isRow && cCrossFill[i] ? innerCrossAvail : undefined;
      const childAvailH = isRow && cCrossFill[i] ? innerCrossAvail : undefined;
      measureLeafDirect(c, c.props, cv, text, cWk[i]!, cWv[i]!, cHk[i]!, cHv[i]!, childAvailW, childAvailH);
      cW[i] = outW;
      cH[i] = outH;
      usedNonFillMain += isRow ? outW : outH;
    } else if (st === 2) {
      const childAvailW = !isRow && cCrossFill[i] ? innerCrossAvail : undefined;
      const childAvailH = isRow && cCrossFill[i] ? innerCrossAvail : undefined;
      layoutDirect(c, v, text, out, tplCache, innerReuse, ox, oy, true, childAvailW, childAvailH, depth + 1, useInnerReuse);
      cW[i] = outW;
      cH[i] = outH;
      usedNonFillMain += isRow ? outW : outH;
    }
  }

  const totalGaps = gap * Math.max(0, flowCount - 1);
  if (mainFillCount > 0) {
    const rem = innerMainAvail! - usedNonFillMain - totalMainFillBase - totalGaps;
    const eachFill = rem > 0 ? rem / mainFillCount : 0;
    for (let i = 0; i < n; i++) {
      const st = cState[i]!;
      if (st !== 3 && st !== 5) continue;
      const c = ch[i]!;
      const targetMain = cBase[i]! + eachFill;
      const childAvailW = isRow ? targetMain : cCrossFill[i] ? innerCrossAvail : undefined;
      const childAvailH = isRow ? (cCrossFill[i] ? innerCrossAvail : undefined) : targetMain;
      if (st === 5) {
        measureLeafDirect(c, c.props, cVars[i]!, text, cWk[i]!, cWv[i]!, cHk[i]!, cHv[i]!, childAvailW, childAvailH);
      } else {
        layoutDirect(c, v, text, out, tplCache, innerReuse, ox, oy, true, childAvailW, childAvailH, depth + 1, useInnerReuse);
      }
      cW[i] = outW;
      cH[i] = outH;
    }
  }

  let totalChildrenMain = totalGaps;
  let maxChildCross = 0;
  for (let i = 0; i < n; i++) {
    if (cState[i]! < 2) continue;
    totalChildrenMain += isRow ? cW[i]! : cH[i]!;
    const cc = isRow ? cH[i]! : cW[i]!;
    if (cc > maxChildCross) maxChildCross = cc;
  }

  const innerMain = mainDef !== undefined ? innerMainAvail! : totalChildrenMain;
  const mainSize = Math.max(mainDef !== undefined ? mainDef : innerMain + padMainStart + padMainEnd, padMainStart + padMainEnd);
  const innerCross = crossDef !== undefined ? innerCrossAvail! : maxChildCross;
  const crossSize = Math.max(crossDef !== undefined ? crossDef : innerCross + padCrossStart + padCrossEnd, padCrossStart + padCrossEnd);

  let pos = padMainStart;
  let stepGap = gap;
  if (justify === "center") pos = padMainStart + (innerMain - totalChildrenMain) / 2;
  else if (justify === "end") pos = padMainStart + (innerMain - totalChildrenMain);
  else if (justify === "space_between" && flowCount > 1) {
    const extra = innerMain - totalChildrenMain;
    if (extra > 0) stepGap = gap + extra / (flowCount - 1);
  }

  for (let i = 0; i < n; i++) {
    const st = cState[i]!;
    if (st < 2) continue;
    const childCross = isRow ? cH[i]! : cW[i]!;
    let crossPos: number;
    if (cCrossFill[i] || align === "start") crossPos = padCrossStart;
    else if (align === "center") crossPos = padCrossStart + (innerCross - childCross) / 2;
    else crossPos = padCrossStart + (innerCross - childCross);
    let cx: number;
    let cy: number;
    if (isRow) {
      cx = pos;
      cy = crossPos;
      pos += cW[i]! + stepGap;
    } else {
      cx = crossPos;
      cy = pos;
      pos += cH[i]! + stepGap;
    }
    if (st >= 4) {
      out.set(ch[i]!.id, { x: ox + cx, y: oy + cy, w: cW[i]!, h: cH[i]! });
    } else if (cx !== 0 || cy !== 0) {
      shiftSubtreeInMap(ch[i]!, cx, cy, out);
    }
  }

  const finalW = isRow ? mainSize : crossSize;
  const finalH = isRow ? crossSize : mainSize;
  out.set(node.id, { x: ox, y: oy, w: finalW, h: finalH });
  outW = finalW;
  outH = finalH;
  outFromX = 0;
  outFromY = 0;
  return true;
}

function layoutWithYogaDirect(
  node: TreeNode,
  outerVars: Vars,
  text: TextEngine,
  out: Map<string, Box>,
  tplCache: Map<string, Template>,
  innerReuse: WeakMap<TreeNode, InnerCacheEntry> | undefined,
  ox: number,
  oy: number,
  forcedAvailW: number | undefined,
  forcedAvailH: number | undefined,
  depth: number,
  useInnerReuse: boolean,
): void {
  const nodes = new Map<string, YogaNode>();
  const freeFits: FreeFit[] = [];
  const leafSubs = new Map<string, { w: number; h: number; fromX: number; fromY: number }>();
  const page = Yoga.Node.create(config);

  const build = (n: TreeNode, parent: ParentKind, pv: Vars, isRoot: boolean, availW: number | undefined, availH: number | undefined): YogaNode => {
    const v = n.props.theme ? resolveThemeVars(pv, n.props.theme) : pv;
    const np = n.props;
    if (isOff(np, v)) {
      const yn = Yoga.Node.create(config);
      nodes.set(n.id, yn);
      yn.setDisplay(Display.None);
      return yn;
    }
    const absolute = parent === "free" || np.layoutPosition === "absolute";
    const flows = !absolute;
    const kind = kindOf(n);
    const container = n.type === "frame" || n.type === "group";
    const hasKids = n.children.length > 0;
    const wRule = sizeRule(np.width, v) ?? (container ? FIT_RULE : undefined);
    const hRule = sizeRule(np.height, v) ?? (container ? FIT_RULE : undefined);

    if (!isRoot && n.type !== "script") {
      const wIsFill = flows && wRule?.kind === "fill";
      const hIsFill = flows && hRule?.kind === "fill";
      if ((!hIsFill || availH !== undefined) && (!wIsFill || availW !== undefined)) {
        layoutDirect(n, pv, text, out, tplCache, innerReuse, 0, 0, flows, wIsFill ? availW : undefined, hIsFill ? availH : undefined, depth + 1, useInnerReuse);
        const yn = Yoga.Node.create(config);
        nodes.set(n.id, yn);
        if (absolute) {
          yn.setPositionType(PositionType.Absolute);
          yn.setPosition(Edge.Left, num(np.x, v));
          yn.setPosition(Edge.Top, num(np.y, v));
        }
        yn.setWidth(outW);
        yn.setHeight(outH);
        if (n.type === "text" && (np.textGrowth ?? "auto") === "auto") yn.setFlexShrink(0);
        leafSubs.set(n.id, { w: outW, h: outH, fromX: outFromX, fromY: outFromY });
        return yn;
      }
    }

    const yn = Yoga.Node.create(config);
    nodes.set(n.id, yn);
    if (absolute && !isRoot) {
      yn.setPositionType(PositionType.Absolute);
      yn.setPosition(Edge.Left, num(np.x, v));
      yn.setPosition(Edge.Top, num(np.y, v));
    } else if (isRoot) {
      yn.setPositionType(PositionType.Absolute);
      yn.setPosition(Edge.Left, 0);
      yn.setPosition(Edge.Top, 0);
    }

    const applyAxis = (a: "w" | "h", rule: SizeRule | undefined): "fit-free" | undefined => {
      const set = (px: number) => (a === "w" ? yn.setWidth(px) : yn.setHeight(px));
      if (!rule) return;
      if (rule.kind === "px") return void set(rule.px);
      if (rule.kind === "fill") {
        if (a === "w" && availW !== undefined) {
          set(availW);
          return;
        }
        if (a === "h" && availH !== undefined) {
          set(availH);
          return;
        }
        if (!flows) return void (rule.fallback !== undefined ? set(rule.fallback) : undefined);
        const mainAxis = (parent === "row") === (a === "w");
        if (mainAxis) {
          yn.setFlexGrow(1);
          yn.setFlexShrink(1);
          yn.setFlexBasis(0);
        } else yn.setAlignSelf(Align.Stretch);
        return;
      }
      if (container && hasKids && kind !== "free") return;
      if (container && hasKids && kind === "free") return "fit-free";
      if (rule.fallback !== undefined) set(rule.fallback);
      else if (container) set(0);
    };

    if (n.type === "text") {
      const growth = np.textGrowth ?? "auto";
      if (growth === "fixed-width-height") {
        applyAxis("w", wRule);
        applyAxis("h", hRule);
      } else {
        if (growth === "fixed-width") applyAxis("w", wRule);
        yn.setMeasureFunc((width, widthMode) => text.measureText(np, v, growth, width, widthMode));
        if (growth === "auto") yn.setFlexShrink(0);
      }
      return yn;
    }

    if (TEXTS.has(n.type)) {
      yn.setWidth(Math.max(CARD_MIN_WIDTH, wRule?.kind === "px" ? wRule.px : 0));
      yn.setHeight(CARD_HEIGHT);
      return yn;
    }

    if (isRoot && availW !== undefined) {
      yn.setWidth(availW);
    } else {
      const fw = applyAxis("w", wRule);
      if (fw) freeFits.push({ node: yn, tree: n, w: true, h: false, inFlow: flows });
    }
    if (isRoot && availH !== undefined) {
      yn.setHeight(availH);
    } else {
      const fh = applyAxis("h", hRule);
      if (fh) {
        const last = freeFits[freeFits.length - 1];
        if (last && last.node === yn) last.h = true;
        else freeFits.push({ node: yn, tree: n, w: false, h: true, inFlow: flows });
      }
    }

    if (!container) {
      if (n.type === "script") {
        for (let i = 0; i < n.children.length; i++) yn.insertChild(build(n.children[i]!, "free", v, false, undefined, undefined), i);
      }
      return yn;
    }

    yn.setFlexDirection(kind === "row" ? FlexDirection.Row : FlexDirection.Column);
    let childAvailW: number | undefined;
    let childAvailH: number | undefined;
    if (n.type === "frame") {
      const [pt, pr, pb, pl] = padding(np.padding, v);
      yn.setPadding(Edge.Top, pt);
      yn.setPadding(Edge.Right, pr);
      yn.setPadding(Edge.Bottom, pb);
      yn.setPadding(Edge.Left, pl);
      yn.setGap(Gutter.All, num(np.gap, v));
      const j = np.justifyContent;
      yn.setJustifyContent(
        j === "center" ? Justify.Center : j === "end" ? Justify.FlexEnd : j === "space_between" ? Justify.SpaceBetween : j === "space_around" ? Justify.SpaceAround : Justify.FlexStart,
      );
      const a = np.alignItems;
      yn.setAlignItems(a === "center" ? Align.Center : a === "end" ? Align.FlexEnd : Align.FlexStart);
      if (kind === "column") {
        const ownW = isRoot && availW !== undefined ? availW : wRule?.kind === "px" ? wRule.px : undefined;
        if (ownW !== undefined) childAvailW = Math.max(0, ownW - pl - pr);
      } else {
        const ownH = isRoot && availH !== undefined ? availH : hRule?.kind === "px" ? hRule.px : undefined;
        if (ownH !== undefined) childAvailH = Math.max(0, ownH - pt - pb);
      }
    }
    for (let i = 0; i < n.children.length; i++) yn.insertChild(build(n.children[i]!, kind, v, false, childAvailW, childAvailH), i);
    return yn;
  };

  const rootYn = build(node, "free", outerVars, true, forcedAvailW, forcedAvailH);
  page.insertChild(rootYn, 0);
  try {
    page.calculateLayout(undefined, undefined, Direction.LTR);
    const reach = fitFree(page, freeFits, nodes, outerVars);
    const walk = (n: TreeNode, curX: number, curY: number, v: Vars) => {
      const tv = n.props.theme ? resolveThemeVars(v, n.props.theme) : v;
      if (isOff(n.props, tv)) {
        fillDisabled(n, curX, curY, out);
        return;
      }
      const ynNode = nodes.get(n.id)!;
      const x = curX + ynNode.getComputedLeft();
      const y = curY + ynNode.getComputedTop();
      const sub = leafSubs.get(n.id);
      if (sub) {
        if (x !== 0 || y !== 0) shiftSubtreeInMap(n, x, y, out);
        return;
      }
      const from = reach.get(n.id);
      const fx = from ? from.x : 0;
      const fy = from ? from.y : 0;
      out.set(n.id, { x: x + fx, y: y + fy, w: ynNode.getComputedWidth(), h: ynNode.getComputedHeight() });
      for (let i = 0; i < n.children.length; i++) walk(n.children[i]!, x, y, tv);
    };
    walk(node, ox, oy, outerVars);
    outW = rootYn.getComputedWidth();
    outH = rootYn.getComputedHeight();
    const rf = reach.get(node.id);
    outFromX = rf ? rf.x : 0;
    outFromY = rf ? rf.y : 0;
  } finally {
    page.freeRecursive();
  }
}

/**
 * Sizes free containers (groups, frames without a layout) that fit their content to how far their
 * children reach, deepest first, laying out again until nothing changes. Returns, for each group,
 * where its children start relative to its own x/y (its box starts there).
 */
function fitFree(root: YogaNode, freeFits: FreeFit[], nodes: Map<string, YogaNode>, vars: Vars): Map<string, { x: number; y: number }> {
  const reach = new Map<string, { x: number; y: number }>();
  if (!freeFits.length) return reach;
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (let fi = freeFits.length - 1; fi >= 0; fi--) {
      const f = freeFits[fi]!;
      const shown: YogaNode[] = [];
      const ch = f.tree.children;
      for (let i = 0; i < ch.length; i++) {
        if (!isOff(ch[i]!.props, vars)) shown.push(nodes.get(ch[i]!.id)!);
      }
      const from = { x: 0, y: 0 };
      if (f.tree.type === "group" && shown.length) {
        let minX = Infinity;
        let minY = Infinity;
        for (let i = 0; i < shown.length; i++) {
          const l = shown[i]!.getComputedLeft();
          const t = shown[i]!.getComputedTop();
          if (l < minX) minX = l;
          if (t < minY) minY = t;
        }
        if (!f.inFlow) {
          from.x = minX;
          from.y = minY;
        } else if (Math.abs(minX) > 0.01 || Math.abs(minY) > 0.01) {
          for (let i = 0; i < shown.length; i++) {
            const cn = shown[i]!;
            cn.setPosition(Edge.Left, cn.getComputedLeft() - minX);
            cn.setPosition(Edge.Top, cn.getComputedTop() - minY);
          }
          changed = true;
        }
        reach.set(f.tree.id, from);
      }
      let w = 0;
      let h = 0;
      for (let i = 0; i < shown.length; i++) {
        const cn = shown[i]!;
        const rw = cn.getComputedLeft() + cn.getComputedWidth() - from.x;
        const rh = cn.getComputedTop() + cn.getComputedHeight() - from.y;
        if (rw > w) w = rw;
        if (rh > h) h = rh;
      }
      if (f.w && Math.abs(f.node.getComputedWidth() - w) > 0.01) (f.node.setWidth(w), (changed = true));
      if (f.h && Math.abs(f.node.getComputedHeight() - h) > 0.01) (f.node.setHeight(h), (changed = true));
    }
    if (!changed) return reach;
    root.calculateLayout(undefined, undefined, Direction.LTR);
  }
  return reach;
}

function countSubtreeAtLeast(node: TreeNode, minCount: number): boolean {
  let rem = minCount - 1;
  const stack: TreeNode[] = [node];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    const ch = cur.children;
    for (let i = 0; i < ch.length; i++) {
      if (--rem <= 0) return true;
      if (ch[i]!.children.length > 0) stack.push(ch[i]!);
    }
  }
  return false;
}

/** Lays out a single top-level node into a fresh `Map<string, Box>`. */
function layoutTop(
  top: TreeNode,
  vars: Vars,
  text: TextEngine,
  tplCache: Map<string, Template>,
  innerReuse: WeakMap<TreeNode, InnerCacheEntry> | undefined,
  isEdit = false,
  allowInner = true,
): Map<string, Box> {
  const out = new Map<string, Box>();
  const tv = top.props.theme ? resolveThemeVars(vars, top.props.theme) : vars;
  if (isOff(top.props, tv)) {
    fillDisabled(top, 0, 0, out);
    return out;
  }
  const ox = num(top.props.x, tv);
  const oy = num(top.props.y, tv);
  const useInner = !isEdit && allowInner && (top.children.length >= 64 || (top.children.length > 0 && countSubtreeAtLeast(top, 1024)));
  layoutDirect(top, vars, text, out, tplCache, isEdit || useInner ? innerReuse : undefined, ox, oy, false, undefined, undefined, 0, useInner);
  return out;
}

// ---- O(depth) Diff for Non-Layout & Position-Only Fast Paths -------------------------------------
function samePadding(a: NodeProps["padding"], b: NodeProps["padding"], va: Vars, vb: Vars): boolean {
  if (a === b && va === vb) return true;
  if (a === undefined && b === undefined) return true;
  if (a === undefined || b === undefined) return false;
  const pa = padding(a, va);
  const pb = padding(b, vb);
  return pa[0] === pb[0] && pa[1] === pb[1] && pa[2] === pb[2] && pa[3] === pb[3];
}

function ownLayoutPropsSame(a: TreeNode, b: TreeNode, va: Vars, vb: Vars, abs: boolean, ignoreXY: boolean): boolean {
  if (a.type !== b.type) return false;
  const pa = a.props;
  const pb = b.props;
  if (isOff(pa, va) !== isOff(pb, vb)) return false;
  if (isOff(pa, va)) return true;
  if ((pa.layoutPosition ?? "auto") !== (pb.layoutPosition ?? "auto")) return false;
  if (sizeKey(pa.width, va) !== sizeKey(pb.width, vb)) return false;
  if (sizeKey(pa.height, va) !== sizeKey(pb.height, vb)) return false;
  if (abs && !ignoreXY) {
    if (num(pa.x, va) !== num(pb.x, vb) || num(pa.y, va) !== num(pb.y, vb)) return false;
  }
  if (a.type === "text") {
    const ga = pa.textGrowth ?? "auto";
    const gb = pb.textGrowth ?? "auto";
    if (ga !== gb) return false;
    if (ga !== "fixed-width-height") {
      if (
        contentText(pa.content, va) !== contentText(pb.content, vb) ||
        resolveOr(pa.fontFamily, va, undefined) !== resolveOr(pb.fontFamily, vb, undefined) ||
        resolveOr(pa.fontSize, va, undefined) !== resolveOr(pb.fontSize, vb, undefined) ||
        resolveOr(pa.fontWeight, va, undefined) !== resolveOr(pb.fontWeight, vb, undefined) ||
        resolveOr(pa.fontStyle, va, undefined) !== resolveOr(pb.fontStyle, vb, undefined) ||
        resolveOr(pa.lineHeight, va, undefined) !== resolveOr(pb.lineHeight, vb, undefined) ||
        resolveOr(pa.letterSpacing, va, undefined) !== resolveOr(pb.letterSpacing, vb, undefined) ||
        (pa.textAlign ?? "left") !== (pb.textAlign ?? "left")
      ) {
        return false;
      }
    }
  } else if (a.type === "frame") {
    const la = pa.layout ?? "horizontal";
    const lb = pb.layout ?? "horizontal";
    if (la !== lb) return false;
    if (!samePadding(pa.padding, pb.padding, va, vb)) return false;
    if (la !== "none") {
      if (num(pa.gap, va) !== num(pb.gap, vb)) return false;
      if ((pa.justifyContent ?? "start") !== (pb.justifyContent ?? "start")) return false;
      if ((pa.alignItems ?? "start") !== (pb.alignItems ?? "start")) return false;
    }
  }
  return true;
}

type FastEditDiff =
  | { kind: "none" }
  | { kind: "shift"; node: TreeNode; dx: number; dy: number }
  | { kind: "full" };

function parentBlocksShift(parent: TreeNode, pv: Vars): boolean {
  if (parent.type === "group") return true;
  if (parent.type !== "frame") return true;
  if ((parent.props.layout ?? "horizontal") !== "none") return false;
  const wr = sizeRule(parent.props.width, pv) ?? FIT_RULE;
  const hr = sizeRule(parent.props.height, pv) ?? FIT_RULE;
  return wr.kind !== "px" || hr.kind !== "px";
}

function diffTopForFastEdit(oldTop: TreeNode, newTop: TreeNode, vars: Vars): FastEditDiff {
  let shift: { node: TreeNode; dx: number; dy: number } | undefined;
  const walk = (a: TreeNode, b: TreeNode, va: Vars, vb: Vars, parent: TreeNode | undefined, pv: Vars, parentKind: ParentKind): boolean => {
    if (a === b && va === vb) return true;
    if (a.id !== b.id || a.type !== b.type) return false;
    const tva = a.props.theme ? resolveThemeVars(va, a.props.theme) : va;
    const tvb = b.props.theme ? resolveThemeVars(vb, b.props.theme) : vb;
    const abs = parent === undefined || parentKind === "free" || b.props.layoutPosition === "absolute";
    if (!ownLayoutPropsSame(a, b, tva, tvb, abs, false)) {
      if (
        abs &&
        !isOff(a.props, tva) &&
        !isOff(b.props, tvb) &&
        (parent === undefined || !parentBlocksShift(parent, pv)) &&
        ownLayoutPropsSame(a, b, tva, tvb, abs, true) &&
        !shift
      ) {
        const dx = num(b.props.x, tvb) - num(a.props.x, tva);
        const dy = num(b.props.y, tvb) - num(a.props.y, tva);
        shift = { node: b, dx, dy };
      } else {
        return false;
      }
    }
    const ca = a.children;
    const cb = b.children;
    if (ca.length !== cb.length) return false;
    const ck = kindOf(b);
    for (let i = 0; i < ca.length; i++) {
      if (!walk(ca[i]!, cb[i]!, tva, tvb, b, tvb, ck)) return false;
    }
    return true;
  };
  if (!walk(oldTop, newTop, vars, vars, undefined, vars, "free")) return { kind: "full" };
  return shift ? { kind: "shift", node: shift.node, dx: shift.dx, dy: shift.dy } : { kind: "none" };
}

function shiftSubtreeInMap(node: TreeNode, dx: number, dy: number, map: Map<string, Box>): void {
  const b = map.get(node.id);
  if (b) {
    b.x += dx;
    b.y += dy;
  }
  const ch = node.children;
  for (let i = 0; i < ch.length; i++) shiftSubtreeInMap(ch[i]!, dx, dy, map);
}

function cloneMapWithShift(src: Map<string, Box>, target: TreeNode, dx: number, dy: number): Map<string, Box> {
  const out = new Map(src);
  if (dx === 0 && dy === 0) return out;
  const shift = (n: TreeNode) => {
    const b = out.get(n.id);
    if (b) out.set(n.id, { x: b.x + dx, y: b.y + dy, w: b.w, h: b.h });
    const ch = n.children;
    for (let i = 0; i < ch.length; i++) shift(ch[i]!);
  };
  shift(target);
  return out;
}

// ---- Incremental State & Public API ------------------------------------------------------------
interface IncrementalState {
  lastVars: Vars | undefined;
  /** The fonts' generation the kept layouts were measured with (see FontLibrary.generation). */
  lastFonts: number;
  lastTops: readonly TreeNode[];
  lastById: Map<string, TreeNode>;
  lastBoxes: ChunkedBoxMap | undefined;
  innerReuse: WeakMap<TreeNode, InnerCacheEntry>;
}

const stateOfReuse = new WeakMap<WeakMap<TreeNode, unknown>, IncrementalState>();

function getState(reuse: WeakMap<TreeNode, unknown>): IncrementalState {
  let st = stateOfReuse.get(reuse);
  if (!st) {
    st = { lastVars: undefined, lastFonts: 0, lastTops: [], lastById: new Map(), lastBoxes: undefined, innerReuse: new WeakMap() };
    stateOfReuse.set(reuse, st);
  }
  return st;
}

/**
 * Each top-level node's boxes, by the node object: a top-level node stands on its own, so while its
 * object is the same (doc/incremental.ts keeps unchanged subtrees) and the variables are, its boxes are.
 * Make a new one when the variables change.
 */
export type LayoutReuse = WeakMap<TreeNode, Boxes>;

/**
 * Incremental layout returning a zero-copy `ChunkedBoxMap` (`BoxLookup`) and per-top-frame `byTop`
 * maps. Avoids copying 377k+ entries on edits and skips Yoga for free/leaf/template/unchanged subtrees.
 */
export function layoutIncremental(
  root: TreeNode,
  vars: Vars,
  text: TextEngine,
  reuse: WeakMap<TreeNode, unknown> = new WeakMap(),
): IncrementalLayoutResult {
  const state = getState(reuse);
  // A face that had failed to load has since: what was laid out with the fallback is laid out again.
  const varsMatch = state.lastVars === vars && state.lastFonts === text.fonts.generation;
  if (!varsMatch) {
    state.lastTops = [];
    state.lastById.clear();
    state.lastBoxes = undefined;
    state.innerReuse = new WeakMap();
  }

  const tops = root.children;
  const fresh: TreeNode[] = [];
  for (let i = 0; i < tops.length; i++) {
    const top = tops[i]!;
    if (!varsMatch || !reuse.has(top)) fresh.push(top);
  }
  if (fresh.length) {
    const byFam = new Map<string, Map<number, FontFace>>();
    for (let i = 0; i < fresh.length; i++) {
      const f = facesOfTop(fresh[i]!, vars);
      for (let j = 0; j < f.length; j++) addFaceObj(f[j]!, byFam);
    }
    const missing = text.fonts.missing(flattenFaces(byFam));
    if (missing.length) throw new FontsNeeded(missing);
  }

  const tplCache = getTplCache(text);
  const topMaps: Map<string, Box>[] = new Array(tops.length);
  const changedIndices: number[] = [];
  const sameStructure = varsMatch && tops.length === state.lastTops.length;
  let structureExact = sameStructure;

  const allowInner = tops.length <= 32;
  for (let i = 0; i < tops.length; i++) {
    const top = tops[i]!;
    if (structureExact && state.lastTops[i]!.id !== top.id) structureExact = false;
    const known = varsMatch ? (reuse.get(top) as Map<string, Box> | undefined) : undefined;
    if (known) {
      topMaps[i] = known;
      continue;
    }
    changedIndices.push(i);
    const oldTop = varsMatch ? state.lastById.get(top.id) : undefined;
    const oldBoxes = oldTop ? (reuse.get(oldTop) as Map<string, Box> | undefined) : undefined;
    let own: Map<string, Box> | undefined;
    if (oldTop && oldBoxes) {
      const diff = diffTopForFastEdit(oldTop, top, vars);
      if (diff.kind === "none") {
        own = oldBoxes;
      } else if (diff.kind === "shift") {
        own = cloneMapWithShift(oldBoxes, diff.node, diff.dx, diff.dy);
      }
    }
    if (!own) {
      own = layoutTop(top, vars, text, tplCache, state.innerReuse, !!oldTop, allowInner || top.children.length >= 64);
    }
    topMaps[i] = own;
    reuse.set(top, own);
  }

  let removedMaps: Map<string, Box>[] | undefined;
  if (varsMatch && state.lastById.size > 0) {
    for (let ci = 0; ci < changedIndices.length; ci++) {
      const idx = changedIndices[ci]!;
      const top = tops[idx]!;
      const oldTop = state.lastById.get(top.id);
      if (oldTop && oldTop !== top) {
        const oldM = reuse.get(oldTop) as Map<string, Box> | undefined;
        if (oldM && oldM !== topMaps[idx]) (removedMaps ??= []).push(oldM);
      }
    }
    if (!structureExact) {
      const nextIds = new Set<string>();
      for (let i = 0; i < tops.length; i++) nextIds.add(tops[i]!.id);
      for (const [id, oldTop] of state.lastById) {
        if (!nextIds.has(id)) {
          const m = reuse.get(oldTop) as Map<string, Box> | undefined;
          if (m) (removedMaps ??= []).push(m);
        }
      }
      state.lastById.clear();
      for (let i = 0; i < tops.length; i++) state.lastById.set(tops[i]!.id, tops[i]!);
    } else {
      for (let ci = 0; ci < changedIndices.length; ci++) {
        const top = tops[changedIndices[ci]!]!;
        state.lastById.set(top.id, top);
      }
    }
  } else {
    state.lastById.clear();
    for (let i = 0; i < tops.length; i++) state.lastById.set(tops[i]!.id, tops[i]!);
  }

  const boxes = ChunkedBoxMap.build(tops, topMaps, varsMatch ? state.lastBoxes : undefined, changedIndices, removedMaps, structureExact);
  state.lastVars = vars;
  state.lastFonts = text.fonts.generation;
  state.lastTops = tops;
  state.lastBoxes = boxes;

  return { boxes, byTop: reuse as WeakMap<TreeNode, Map<string, Box>> };
}

/**
 * Lays out every top-level node of `root` (the document) and returns page-coordinate boxes for all
 * nodes. Throws FontsNeeded (before doing any work) if some text's font isn't loaded yet. With `reuse`,
 * top-level nodes laid out before are not laid out again.
 */
export function layout(root: TreeNode, vars: Vars, text: TextEngine, reuse?: LayoutReuse): Map<string, Box> {
  const state = reuse ? getState(reuse) : undefined;
  const varsMatch = state ? state.lastVars === vars && state.lastFonts === text.fonts.generation : true;
  if (state && !varsMatch) {
    state.lastTops = [];
    state.lastById.clear();
    state.innerReuse = new WeakMap();
  }

  const tops = root.children;
  const fresh: TreeNode[] = [];
  for (let i = 0; i < tops.length; i++) {
    const top = tops[i]!;
    if (!reuse || !varsMatch || !reuse.has(top)) fresh.push(top);
  }
  if (fresh.length) {
    const byFam = new Map<string, Map<number, FontFace>>();
    for (let i = 0; i < fresh.length; i++) {
      const f = facesOfTop(fresh[i]!, vars);
      for (let j = 0; j < f.length; j++) addFaceObj(f[j]!, byFam);
    }
    const missing = text.fonts.missing(flattenFaces(byFam));
    if (missing.length) throw new FontsNeeded(missing);
  }

  const tplCache = getTplCache(text);
  const boxes = new Map<string, Box>();

  for (let i = 0; i < tops.length; i++) {
    const top = tops[i]!;
    const known = reuse && varsMatch ? (reuse.get(top) as Map<string, Box> | undefined) : undefined;
    if (known) {
      for (const [id, b] of known) boxes.set(id, b);
      continue;
    }
    const oldTop = state && varsMatch ? state.lastById.get(top.id) : undefined;
    const oldBoxes = oldTop && reuse ? (reuse.get(oldTop) as Map<string, Box> | undefined) : undefined;
    let own: Map<string, Box> | undefined;
    if (oldTop && oldBoxes) {
      const diff = diffTopForFastEdit(oldTop, top, vars);
      if (diff.kind === "none") own = oldBoxes;
      else if (diff.kind === "shift") own = cloneMapWithShift(oldBoxes, diff.node, diff.dx, diff.dy);
    }
    if (!own) own = layoutTop(top, vars, text, tplCache, state?.innerReuse, !!oldTop, tops.length <= 32 || top.children.length >= 64);
    for (const [id, b] of own) boxes.set(id, b);
    reuse?.set(top, own);
    state?.lastById.set(top.id, top);
  }

  if (state) {
    state.lastVars = vars;
    state.lastFonts = text.fonts.generation;
    state.lastTops = tops;
  }
  return boxes;
}
