// Drawing the document with CanvasKit, by Pen's schema. Used for the editor's canvas and for the
// agent's screenshots, in Node and in the browser alike.
//
// A node is drawn as: its outer shadows, its background blur, its fills (in list order, each with its
// own opacity and blend mode), its inner shadows, its content (text, an icon, its children — clipped
// when `clip` is set), then its strokes. `opacity`, `rotation` (counter-clockwise around the top-left
// corner), `flipX`/`flipY` and a layer blur apply to all of it.
//
// Shader fills and effects are drawn where a ShaderHost runs them (the editor: CanvasKit RuntimeEffects on
// its GPU; the CLI: the same on the CPU, render/headless-shaders.ts); elsewhere (the agent's screenshots)
// they aren't. Not drawn yet: mesh gradients. Underline,
// strikethrough and a shadow's spread aren't drawn, as in Pen.
import type { Canvas, CanvasKit, Image, ImageFilter, MaskFilter, Paint as CKPaint, Paragraph, Path, Shader, Surface, TileMode } from "canvaskit-wasm";
import type { BlendMode, Effect, Fill, Fills, ImageFill, NodeProps, ShaderFill, TreeNode, Vars } from "../doc/schema.js";
import { isLocalUrl, type Assets } from "../doc/assets.js";
import { ICON_GRID, ICON_LINE, iconPath } from "./icons.js";
import { colorOf, resolveOr, withTheme, type RGBA } from "../doc/values.js";
import { isOff, num, type Box } from "../layout/layout.js";
import { isEnabled, textColor, type TextEngine } from "../text/paragraph.js";
import { iconFace, iconLigature } from "../text/icon-fonts.js";
import type { ScriptOutput } from "../main/scripts.js";

const PLACEHOLDER = "#d8d4cc";
const PLACEHOLDER_INK = "#8a857b";
const MAX_OFFSCREEN = 4096;
const SVG_PATH_CAP = 16384;
const TRANSFORMED_PATH_CAP = 32768;
const FILTER_CACHE_CAP = 512;
const PAINT_POOL_CAP = 64;
const BLUR_CUTOFF_PX = 0.35;

export interface DrawContext {
  ck: CanvasKit;
  text: TextEngine;
  vars: Vars;
  boxes: { get(id: string): Box | undefined; has?(id: string): boolean };
  /** The document's pictures, by url. */
  assets: Assets;
  /**
   * Device pixels per page unit, when the caller knows it: a picture is then decoded no larger than
   * it shows (see `picture`).
   */
  scale?: number;
  /** With `scale`: what would be under half a pixel isn't drawn, as in Pen (the canvas and small pictures of a page; not exports). */
  lod?: boolean;
  /**
   * The editor's pictures, loaded as they come into view (renderer/picture-store.ts): the picture at
   * about `wanted` pixels on its longest side (the best it has meanwhile), "loading" while none of it
   * has come, null when there is no such picture. Elsewhere pictures are decoded from `assets` as drawn.
   */
  pictures?: (url: string, wanted: number) => Shown | "loading" | null;
  /** A browser node's live page as it looks now (in the editor; elsewhere a browser shows its address bar). */
  pages?: (id: string) => Image | undefined;
  /** What a script node's script gave (in the editor; elsewhere a script shows its stand-in). */
  scripts?: (id: string) => ScriptOutput | undefined;
  /** Runs shader fills and effects (in the editor). */
  shaders?: ShaderHost;
  /** What is drawn behind `node` within `box`, without it (for a shader's "pencil:background"); kept by its maker. */
  backdrop?: (node: TreeNode, box: Box) => Image | null;
  /** Drawing stops at this node, which isn't drawn (see `backdrop`). */
  stop?: { id: string; hit: boolean };
  /** Nodes drawn without their shader effects (an effect's own input). */
  plain?: Set<string>;
  /** Optional node IDs to skip during drawing (used when baking static parent backdrops during drag/resize). */
  exclude?: ReadonlySet<string>;
  /** Interactive drag/resize hint: skip > 16 px Gaussian blur FBOs mid-gesture; exact blur restores on settle. */
  fastDrag?: boolean;
  /** Makes offscreen surfaces (the editor's are on its GPU); CanvasKit's CPU surfaces otherwise. */
  surface?: (width: number, height: number) => Surface | null;
  /**
   * Only what reaches this rect (page coordinates) is drawn: a node is skipped, with its children, when
   * `reach` (what it and its children paint, see render/damage.ts) is outside it.
   */
  cull?: { rect: Box; reach: (id: string) => Box | undefined };
  /** Optional intra-frame spatial query for containers with many children. */
  spatial?: (parent: TreeNode) => { queryRect(rect: Box): TreeNode[] } | undefined;
  /**
   * A node drawn as one picture of its box (a vector export draws a node with shaders so): the picture,
   * or null to draw the node as usual. Asked only of nodes `flatten.wants`.
   */
  flatten?: { wants: (node: TreeNode) => boolean; picture: (node: TreeNode, box: Box, vars: Vars) => Image | null };
}

/**
 * A shader's output over a node's box: a Shader placed at the box (drawn per pixel, a RuntimeEffect),
 * or a picture of the box (from the WebGL fallback).
 */
export type ShaderResult = { shader: Shader } | { image: Image };

/**
 * Runs a shader for a node: what it draws over `box` (node units), or null while it can't be drawn (its
 * file not read yet, or it doesn't compile). The host keeps what it gives (until its frame is over).
 */
export interface ShaderHost {
  /** Device pixels per node unit for the pictures a shader samples. */
  scale: number;
  draw(node: TreeNode, url: string, uniforms: ShaderFill["uniforms"], box: Box, inputs: ShaderInputs): ShaderResult | null;
}

/** The pictures a shader may sample, over the node's box, made only if it asks for them. */
export interface ShaderInputs {
  /** The node's own drawing under the shader ("pencil:object"). */
  object(): Image | null;
  /** What is behind the node ("pencil:background"). */
  background(): Image | null;
  /** The node's shape, white inside (for its @sdf). */
  shape(): Image | null;
  /** Changes when the shape does: the host keeps the node's @sdf until then. */
  shapeKey: string;
}

// ---- Reusable ck.Paint scratch pool ---------------------------------------------------------------
const paintPools = new WeakMap<CanvasKit, CKPaint[]>();

/** Acquires a reset `ck.Paint` (anti-alias on) from the per-CanvasKit pool. */
export function acquirePaint(ck: CanvasKit): CKPaint {
  const pool = paintPools.get(ck);
  if (pool && pool.length > 0) {
    const p = pool.pop()!;
    p.setAntiAlias(true);
    return p;
  }
  const p = new ck.Paint();
  p.setAntiAlias(true);
  return p;
}

/** Resets and returns a `ck.Paint` to the per-CanvasKit pool (deletes if over cap). */
export function releasePaint(ck: CanvasKit, paint: CKPaint): void {
  let pool = paintPools.get(ck);
  if (!pool) {
    pool = [];
    paintPools.set(ck, pool);
  }
  if (pool.length >= PAINT_POOL_CAP) {
    paint.delete();
    return;
  }
  paint.setShader(null);
  paint.setMaskFilter(null);
  paint.setImageFilter(null);
  paint.setPathEffect(null);
  paint.setBlendMode(ck.BlendMode.SrcOver);
  paint.setStyle(ck.PaintStyle.Fill);
  paint.setAlphaf(1);
  pool.push(paint);
}

// ---- Paragraph layout memoization -----------------------------------------------------------------
const autoWidths = new WeakMap<Paragraph, number>();

function layoutPara(text: TextEngine, para: Paragraph, width: number): void {
  const fn = (text as { layoutParagraph?: (p: Paragraph, w: number) => void }).layoutParagraph;
  if (fn) fn.call(text, para, width);
  else para.layout(width);
}

/** Draws into a picture of `box` at `scale` pixels per unit (page coordinates in, as on the canvas). */
export function offscreen(ck: CanvasKit, box: Box, scale: number, draw: (canvas: Canvas) => void, make?: DrawContext["surface"]): Image | null {
  if (box.w <= 0 || box.h <= 0) return null;
  const rawW = Math.max(1, Math.round(box.w * scale));
  const rawH = Math.max(1, Math.round(box.h * scale));
  const clamp = Math.min(1, MAX_OFFSCREEN / Math.max(rawW, rawH));
  const w = Math.max(1, Math.round(rawW * clamp));
  const h = Math.max(1, Math.round(rawH * clamp));
  const surface = make?.(w, h) ?? ck.MakeSurface(w, h);
  if (!surface) return null;
  const canvas = surface.getCanvas();
  canvas.clear(ck.TRANSPARENT);
  canvas.scale(w / box.w, h / box.h);
  canvas.translate(-box.x, -box.y);
  draw(canvas);
  const image = surface.makeImageSnapshot();
  surface.delete();
  return image;
}

const list = <T>(v: T | T[] | undefined): T[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

/** Corner radii [top-left, top-right, bottom-right, bottom-left], capped to the box. */
function radii(p: NodeProps, vars: Vars, box: Box): [number, number, number, number] {
  const r = p.cornerRadius;
  if (r === undefined) return [0, 0, 0, 0];
  const cap = Math.min(box.w, box.h) / 2;
  const one = (v: unknown) => Math.min(cap, Math.max(0, num(v, vars)));
  if (Array.isArray(r)) return [one(r[0]), one(r[1]), one(r[2]), one(r[3])];
  const n = one(r);
  return [n, n, n, n];
}

function rrect(box: Box, r: [number, number, number, number]): Float32Array {
  // CanvasKit's rounded rect: rect followed by x/y radii for each corner (TL, TR, BR, BL).
  return Float32Array.of(box.x, box.y, box.x + box.w, box.y + box.h, r[0], r[0], r[1], r[1], r[2], r[2], r[3], r[3]);
}

const deg = (d: number) => (d * Math.PI) / 180;

// ---- SVG & Transformed Path Caches ----------------------------------------------------------------
interface SvgEntry {
  id: number;
  path: Path | null;
  bounds: Float32Array | null;
  cmds: Float32Array | null;
}

let nextSvgId = 1;
const svgPaths = new WeakMap<CanvasKit, Map<string, SvgEntry>>();

function svgPathEntry(ck: CanvasKit, d: string): SvgEntry {
  let byD = svgPaths.get(ck);
  if (!byD) svgPaths.set(ck, (byD = new Map()));
  const hit = byD.get(d);
  if (hit) {
    byD.delete(d);
    byD.set(d, hit);
    return hit;
  }
  const path = ck.Path.MakeFromSVGString(d);
  const entry: SvgEntry = {
    id: nextSvgId++,
    path,
    bounds: path ? path.getBounds() : null,
    cmds: null,
  };
  byD.set(d, entry);
  if (byD.size > SVG_PATH_CAP) {
    const [k, old] = byD.entries().next().value!;
    byD.delete(k);
    old.path?.delete();
  }
  return entry;
}

/** A path's commands moved by an affine matrix [a, c, tx, b, d, ty] (x' = a·x + c·y + tx). */
function transformCmds(ck: CanvasKit, cmds: Float32Array, m: [number, number, number, number, number, number]): Float32Array {
  const out = Float32Array.from(cmds);
  const pts: Record<number, number> = { [ck.MOVE_VERB]: 1, [ck.LINE_VERB]: 1, [ck.QUAD_VERB]: 2, [ck.CONIC_VERB]: 2, [ck.CUBIC_VERB]: 3, [ck.CLOSE_VERB]: 0 };
  for (let i = 0; i < out.length; ) {
    const verb = out[i++]!;
    const n = pts[verb] ?? 0;
    for (let k = 0; k < n; k++, i += 2) {
      const [x, y] = [out[i]!, out[i + 1]!];
      out[i] = m[0] * x + m[1] * y + m[2];
      out[i + 1] = m[3] * x + m[4] * y + m[5];
    }
    if (verb === ck.CONIC_VERB) i++; // its weight
  }
  return out;
}

const transformedPaths = new WeakMap<CanvasKit, Map<string, Path>>();
const activeDrawPaths = new WeakMap<CanvasKit, Map<Path, number>>();
const pendingPathDeletes = new WeakMap<CanvasKit, Path[]>();
let drawNodeDepth = 0;

function pinPath(ck: CanvasKit, path: Path): void {
  let pins = activeDrawPaths.get(ck);
  if (!pins) activeDrawPaths.set(ck, (pins = new Map()));
  pins.set(path, (pins.get(path) ?? 0) + 1);
}

function unpinPath(ck: CanvasKit, path: Path): void {
  const pins = activeDrawPaths.get(ck);
  const count = pins?.get(path);
  if (!pins || !count) return;
  if (count <= 1) pins.delete(path);
  else pins.set(path, count - 1);
}

function deferPathDelete(ck: CanvasKit, path: Path): void {
  if (drawNodeDepth === 0 && !(activeDrawPaths.get(ck)?.get(path))) {
    if (!path.isDeleted()) path.delete();
    return;
  }
  let q = pendingPathDeletes.get(ck);
  if (!q) pendingPathDeletes.set(ck, (q = []));
  q.push(path);
}

function drainPendingPathDeletes(ck: CanvasKit): void {
  const q = pendingPathDeletes.get(ck);
  if (!q?.length) return;
  const pins = activeDrawPaths.get(ck);
  const kept: Path[] = [];
  for (let i = 0; i < q.length; i++) {
    const p = q[i]!;
    if (pins?.get(p)) kept.push(p);
    else if (!p.isDeleted()) p.delete();
  }
  q.length = 0;
  if (kept.length) q.push(...kept);
}

function getCachedPath(ck: CanvasKit, key: string): Path | undefined {
  const map = transformedPaths.get(ck);
  if (!map) return undefined;
  const hit = map.get(key);
  if (hit) {
    map.delete(key);
    map.set(key, hit);
  }
  return hit;
}

function putCachedPath(ck: CanvasKit, key: string, path: Path): Path {
  let map = transformedPaths.get(ck);
  if (!map) transformedPaths.set(ck, (map = new Map()));
  const prev = map.get(key);
  if (prev && prev !== path) deferPathDelete(ck, prev);
  map.set(key, path);
  if (map.size > TRANSFORMED_PATH_CAP) {
    const [k, old] = map.entries().next().value!;
    map.delete(k);
    if (old !== path) deferPathDelete(ck, old);
  }
  return path;
}

/** Shape abstraction: either a fast rect/rrect primitive or a cached/owned SkPath. */
type ShapeGeom =
  | { kind: "rect"; rect: Float32Array }
  | { kind: "rrect"; rect: Float32Array; rr: Float32Array }
  | { kind: "path"; path: Path; owned: boolean };

function drawShape(canvas: Canvas, s: ShapeGeom, paint: CKPaint): void {
  if (s.kind === "rect") canvas.drawRect(s.rect, paint);
  else if (s.kind === "rrect") canvas.drawRRect(s.rr, paint);
  else canvas.drawPath(s.path, paint);
}

function clipShape(ck: CanvasKit, canvas: Canvas, s: ShapeGeom, op: ReturnType<CanvasKit["ClipOp"]["Intersect"]["valueOf"]> extends never ? typeof ck.ClipOp.Intersect : typeof ck.ClipOp.Intersect): void {
  if (s.kind === "rect") canvas.clipRect(s.rect, op, true);
  else if (s.kind === "rrect") canvas.clipRRect(s.rr, op, true);
  else canvas.clipPath(s.path, op, true);
}

// ---- Blur Filter Caches -------------------------------------------------------------------------
const imageBlurFilters = new WeakMap<CanvasKit, Map<string, ImageFilter>>();
const maskBlurFilters = new WeakMap<CanvasKit, Map<number, MaskFilter>>();

function getImageBlurFilter(ck: CanvasKit, radius: number, clamp: boolean): ImageFilter | null {
  if (radius <= 0) return null;
  let map = imageBlurFilters.get(ck);
  if (!map) imageBlurFilters.set(ck, (map = new Map()));
  const key = `${radius}|${clamp ? 1 : 0}`;
  const hit = map.get(key);
  if (hit) {
    map.delete(key);
    map.set(key, hit);
    return hit;
  }
  const sigma = radius / 2;
  const tileMode: TileMode = clamp ? ck.TileMode.Clamp : ck.TileMode.Decal;
  const filter = ck.ImageFilter.MakeBlur(sigma, sigma, tileMode, null);
  if (filter) {
    map.set(key, filter);
    if (map.size > FILTER_CACHE_CAP) {
      const [k, old] = map.entries().next().value!;
      map.delete(k);
      old.delete();
    }
  }
  return filter;
}

function getMaskBlurFilter(ck: CanvasKit, blur: number): MaskFilter | null {
  if (blur <= 0) return null;
  let map = maskBlurFilters.get(ck);
  if (!map) maskBlurFilters.set(ck, (map = new Map()));
  const hit = map.get(blur);
  if (hit) {
    map.delete(blur);
    map.set(blur, hit);
    return hit;
  }
  const mask = ck.MaskFilter.MakeBlur(ck.BlurStyle.Normal, blur / 2, true);
  if (mask) {
    map.set(blur, mask);
    if (map.size > FILTER_CACHE_CAP) {
      const [k, old] = map.entries().next().value!;
      map.delete(k);
      old.delete();
    }
  }
  return mask;
}

/**
 * Builds a node's outline in page coordinates. Uses direct Rect/RRect primitives when `usePath` is
 * false (fast LOD path) and bounded LRU cached Paths when `usePath` is true (crisp export AA parity).
 */
function shapeOf(ck: CanvasKit, node: TreeNode, vars: Vars, box: Box, usePath = false): ShapeGeom | null {
  const p = node.props;
  switch (node.type) {
    case "rectangle":
    case "frame":
    case "group": {
      const r = radii(p, vars, box);
      const isRect = r[0] === 0 && r[1] === 0 && r[2] === 0 && r[3] === 0;
      if (!usePath) {
        const rect = ck.XYWHRect(box.x, box.y, box.w, box.h);
        if (isRect) return { kind: "rect", rect };
        return { kind: "rrect", rect, rr: rrect(box, r) };
      }
      const key = isRect
        ? `R|${box.x},${box.y},${box.w},${box.h}`
        : `RR|${box.x},${box.y},${box.w},${box.h}|${r[0]},${r[1]},${r[2]},${r[3]}`;
      const hit = getCachedPath(ck, key);
      if (hit) return { kind: "path", path: hit, owned: false };
      const b = new ck.PathBuilder();
      try {
        b.addRRect(rrect(box, r));
        const path = b.detach();
        path.setFillType(ck.FillType.Winding);
        return { kind: "path", path: putCachedPath(ck, key, path), owned: false };
      } finally {
        b.delete();
      }
    }
    case "ellipse": {
      const inner = Math.max(0, Math.min(1, num(p.innerRadius, vars, 0)));
      const start = num(p.startAngle, vars, 0);
      const sweep = Math.max(-360, Math.min(360, num(p.sweepAngle, vars, 360)));
      const key = `E|${box.x},${box.y},${box.w},${box.h}|${inner}|${start}|${sweep}`;
      const hit = getCachedPath(ck, key);
      if (hit) return { kind: "path", path: hit, owned: false };
      const b = new ck.PathBuilder();
      try {
        let fillType = ck.FillType.Winding;
        const oval = ck.XYWHRect(box.x, box.y, box.w, box.h);
        const iw = box.w * inner;
        const ih = box.h * inner;
        const innerOval = ck.XYWHRect(box.x + (box.w - iw) / 2, box.y + (box.h - ih) / 2, iw, ih);
        if (Math.abs(sweep) >= 360) {
          b.addOval(oval);
          if (inner > 0) {
            b.addOval(innerOval, true);
            fillType = ck.FillType.EvenOdd;
          }
        } else {
          // Angles run counter-clockwise from the right; CanvasKit's run clockwise.
          b.arcToOval(oval, -start, -sweep, true);
          if (inner > 0) b.arcToOval(innerOval, -start - sweep, sweep, false);
          else b.lineTo(box.x + box.w / 2, box.y + box.h / 2);
          b.close();
        }
        const path = b.detach();
        path.setFillType(fillType);
        return { kind: "path", path: putCachedPath(ck, key, path), owned: false };
      } finally {
        b.delete();
      }
    }
    case "polygon": {
      // Without a count Pen draws nothing.
      const count = Math.round(num(p.polygonCount, vars, 0));
      if (count < 3) return null;
      const r = Math.max(0, num(p.cornerRadius, vars, 0));
      const key = `G|${box.x},${box.y},${box.w},${box.h}|${count}|${r}`;
      const hit = getCachedPath(ck, key);
      if (hit) return { kind: "path", path: hit, owned: false };
      const b = new ck.PathBuilder();
      try {
        const cx = box.x + box.w / 2;
        const cy = box.y + box.h / 2;
        const pts: [number, number][] = [];
        for (let i = 0; i < count; i++) {
          const a = -Math.PI / 2 + (i * 2 * Math.PI) / count;
          pts.push([cx + (Math.cos(a) * box.w) / 2, cy + (Math.sin(a) * box.h) / 2]);
        }
        if (!r) b.addPolygon(pts.flat(), true);
        else {
          // Rounded corners: start halfway along the last side, then round each corner towards the next.
          const [lx, ly] = pts[count - 1]!;
          b.moveTo((lx + pts[0]![0]) / 2, (ly + pts[0]![1]) / 2);
          for (let i = 0; i < count; i++) {
            const [x1, y1] = pts[i]!;
            const [x2, y2] = pts[(i + 1) % count]!;
            const side = Math.hypot(x2 - x1, y2 - y1);
            b.arcToTangent(x1, y1, x2, y2, Math.min(r, side / 2));
          }
          b.close();
        }
        const path = b.detach();
        path.setFillType(ck.FillType.Winding);
        return { kind: "path", path: putCachedPath(ck, key, path), owned: false };
      } finally {
        b.delete();
      }
    }
    case "line": {
      const key = `L|${box.x},${box.y},${box.w},${box.h}`;
      const hit = getCachedPath(ck, key);
      if (hit) return { kind: "path", path: hit, owned: false };
      const b = new ck.PathBuilder();
      try {
        b.moveTo(box.x, box.y);
        b.lineTo(box.x + box.w, box.y + box.h);
        const path = b.detach();
        path.setFillType(ck.FillType.Winding);
        return { kind: "path", path: putCachedPath(ck, key, path), owned: false };
      } finally {
        b.delete();
      }
    }
    case "path": {
      if (typeof p.geometry !== "string") return null;
      const entry = svgPathEntry(ck, p.geometry);
      if (!entry.path || !entry.bounds) return null;
      const bounds = entry.bounds;
      const vb = Array.isArray(p.viewBox) && p.viewBox.length === 4 ? p.viewBox : [bounds[0]!, bounds[1]!, bounds[2]! - bounds[0]!, bounds[3]! - bounds[1]!];
      const evenOdd = p.fillRule === "evenodd";
      const key = `P|${entry.id}|${vb[0]},${vb[1]},${vb[2]},${vb[3]}|${box.x},${box.y},${box.w},${box.h}|${evenOdd ? 1 : 0}`;
      const hit = getCachedPath(ck, key);
      if (hit) return { kind: "path", path: hit, owned: false };
      entry.cmds ??= entry.path.toCmds();
      const sx = vb[2] ? box.w / vb[2] : 1;
      const sy = vb[3] ? box.h / vb[3] : 1;
      const moved = ck.Path.MakeFromCmds(transformCmds(ck, entry.cmds, [sx, 0, box.x - vb[0]! * sx, 0, sy, box.y - vb[1]! * sy]));
      if (!moved) return null;
      if (evenOdd) moved.setFillType(ck.FillType.EvenOdd);
      return { kind: "path", path: putCachedPath(ck, key, moved), owned: false };
    }
    default: {
      const r = radii(p, vars, box);
      const rect = ck.XYWHRect(box.x, box.y, box.w, box.h);
      if (r[0] === 0 && r[1] === 0 && r[2] === 0 && r[3] === 0) return { kind: "rect", rect };
      return { kind: "rrect", rect, rr: rrect(box, r) };
    }
  }
}

/** Whether a node is an open line (a line, or a path without its end joined back): stroked along, not around. */
const isOpenPath = (node: TreeNode) =>
  node.type === "line" || (node.type === "path" && typeof node.props.geometry === "string" && !/z\s*$/i.test(node.props.geometry.trim()));

/** A picture ready to draw: `image` may hold fewer pixels than the picture itself has (`width` × `height`). */
export interface Shown {
  image: Image;
  width: number;
  height: number;
}

/**
 * Pictures decoded here (everywhere but the editor's canvas, which has its own store), by url: the
 * picture whole, or, where it only ever shows small, a copy no bigger than SMALL on its longest side
 * (a 4000 × 3000 photo is 46 MB decoded, its small copy under 1 MB). The least recently drawn are let
 * go over KEEP_BYTES, so a board of thousands of photos never fills CanvasKit's memory (2 GB at most).
 */
const SMALL = 512;
const KEEP_BYTES = 256 * 1024 * 1024;
interface Kept {
  /** Null: not a picture. */
  whole?: Image | null;
  small?: Image;
  width: number;
  height: number;
  used: number;
}
const kept = new WeakMap<CanvasKit, { byUrl: Map<string, Kept>; tick: number }>();
const bytesOf = (i: Image | null | undefined) => (i ? i.width() * i.height() * 4 : 0);

/** The picture under `url` for drawing at about `wanted` pixels on its longest side; null when there is none (yet). */
export function picture(ck: CanvasKit, assets: Assets, url: string, wanted = Infinity): Shown | null {
  let store = kept.get(ck);
  if (!store) kept.set(ck, (store = { byUrl: new Map(), tick: 0 }));
  let k = store.byUrl.get(url);
  const fits = (k: Kept) => (wanted <= SMALL && k.small) || k.whole !== undefined;
  if (!k || !fits(k)) {
    const bytes = assets(url);
    // Not in this document (yet): try again next time.
    if (!bytes) return k?.small ? { image: k.small, width: k.width, height: k.height } : null;
    const whole = ck.MakeImageFromEncoded(bytes);
    k ??= { width: whole?.width() ?? 0, height: whole?.height() ?? 0, used: 0 };
    store.byUrl.set(url, k);
    const longest = Math.max(k.width, k.height);
    if (whole && wanted <= SMALL && longest > SMALL) {
      // Shown small: keep a small copy and let the decoded picture go.
      const [w, h] = [Math.max(1, Math.round((k.width * SMALL) / longest)), Math.max(1, Math.round((k.height * SMALL) / longest))];
      const surface = ck.MakeSurface(w, h);
      if (surface) {
        surface.getCanvas().drawImageRectOptions(whole, ck.XYWHRect(0, 0, k.width, k.height), ck.XYWHRect(0, 0, w, h), ck.FilterMode.Linear, ck.MipmapMode.Linear, null);
        k.small = surface.makeImageSnapshot();
        surface.delete();
        whole.delete();
      } else k.whole = whole;
    } else k.whole = whole;
  }
  k.used = ++store.tick;
  // Over the limit: the least recently drawn go (this one stays).
  let total = 0;
  for (const o of store.byUrl.values()) total += bytesOf(o.whole) + bytesOf(o.small);
  if (total > KEEP_BYTES) {
    for (const [u, o] of [...store.byUrl].sort((a, b) => a[1].used - b[1].used)) {
      if (total <= KEEP_BYTES || o === k) break;
      total -= bytesOf(o.whole) + bytesOf(o.small);
      o.whole?.delete();
      o.small?.delete();
      store.byUrl.delete(u);
    }
  }
  const image = (wanted <= SMALL && k.small) || k.whole || k.small;
  return image ? { image, width: k.width, height: k.height } : null;
}

/**
 * A picture's shader, placed in `box` by the fill's mode (and crop). Null when there is no picture to
 * show, "loading" while the editor fetches it.
 */
function pictureShader(c: DrawContext, fill: ImageFill, box: Box): Shader | "loading" | null {
  const { ck } = c;
  const url = fill.url;
  if (!isLocalUrl(url)) return null;
  // The crop: the part of the picture shown, in its 0..1 space (the inverse of the fill's transform).
  let [cx, cy, cw, ch] = [0, 0, 1, 1];
  const t = fill.transform;
  if (Array.isArray(t) && t.length === 6 && t[0] && t[3]) {
    cw = 1 / t[0];
    ch = 1 / t[3];
    cx = -t[4] * cw;
    cy = -t[5] * ch;
  }
  const get = (wanted: number) => (c.pictures ? c.pictures(url, wanted) : picture(ck, c.assets, url, wanted));
  // How big it shows, at first by its box (its own size isn't known until it has been read once).
  const scale = c.scale ?? Infinity;
  const guess = Math.max(box.w / Math.abs(cw), box.h / Math.abs(ch)) * scale;
  let shown = get(guess);
  if (!shown || shown === "loading") return shown;
  const mode = fill.mode ?? "cover";
  const [iw, ih] = [shown.width * cw, shown.height * ch];
  let [sx, sy] = [box.w / iw, box.h / ih];
  if (mode !== "stretch") sx = sy = mode === "contain" ? Math.min(sx, sy) : Math.max(sx, sy);
  // A picture shaped unlike its box shows bigger than the box (a panorama covering a square).
  const exact = Math.max(Math.abs(shown.width * sx), Math.abs(shown.height * sy)) * scale;
  if (exact > guess * 1.01) {
    const better = get(exact);
    if (better && better !== "loading") shown = better;
  }
  const { image } = shown;
  const tx = box.x + (box.w - iw * sx) / 2 - cx * shown.width * sx;
  const ty = box.y + (box.h - ih * sy) / 2 - cy * shown.height * sy;
  // From the pixels held to the picture's own, then to the page.
  const [kx, ky] = [shown.width / image.width(), shown.height / image.height()];
  // The editor's are textures without smaller copies of themselves (it holds each near the size it shows).
  const mips = c.pictures ? ck.MipmapMode.None : ck.MipmapMode.Linear;
  return image.makeShaderOptions(ck.TileMode.Decal, ck.TileMode.Decal, ck.FilterMode.Linear, mips, [sx * kx, 0, tx, 0, sy * ky, ty, 0, 0, 1]);
}

/** A gradient's shader. Positions are in the box's 0..1 space; rotation runs counter-clockwise from "up". */
function gradientShader(ck: CanvasKit, f: Extract<Fill, { type: "gradient" }>, vars: Vars, box: Box): Shader | null {
  const stops = [...list(f.colors)]
    .map((s) => ({ color: (() => { try { return colorOf(s.color, vars); } catch { return null; } })(), at: Math.max(0, Math.min(1, num(s.position, vars))) }))
    .filter((s): s is { color: [number, number, number, number]; at: number } => !!s.color)
    .sort((a, b) => a.at - b.at);
  if (!stops.length) return null;
  if (stops.length === 1) stops.push({ ...stops[0]! });
  const colors = stops.map((s) => ck.Color4f(...s.color));
  const positions = stops.map((s) => s.at);
  const cx = f.center?.x ?? 0.5;
  const cy = f.center?.y ?? 0.5;
  const sw = num(f.size?.width, vars, 1);
  const sh = num(f.size?.height, vars, 1);
  const r = num(f.rotation, vars, 0);
  // From the box's 0..1 space to the page.
  const toBox = [box.w, 0, box.x, 0, box.h, box.y, 0, 0, 1];
  const type = f.gradientType ?? "linear";
  if (type === "linear") {
    // The gradient runs along the direction `rotation` points (0: up), over `size.height`.
    const dx = -Math.sin(deg(r)) * (sh / 2);
    const dy = -Math.cos(deg(r)) * (sh / 2);
    return ck.Shader.MakeLinearGradient([cx - dx, cy - dy], [cx + dx, cy + dy], colors, positions, ck.TileMode.Clamp, toBox);
  }
  // Radial and angular: around the centre, an ellipse `size` across, turned by `rotation`.
  const c = Math.cos(deg(-r));
  const s = Math.sin(deg(-r));
  const local: number[] = multiply(toBox, [c * sw, -s * sh, cx, s * sw, c * sh, cy, 0, 0, 1]);
  if (type === "radial") return ck.Shader.MakeRadialGradient([0, 0], 0.5, colors, positions, ck.TileMode.Clamp, local);
  // Angular: starts at "up" and runs clockwise.
  return ck.Shader.MakeSweepGradient(0, 0, colors, positions, ck.TileMode.Clamp, multiply(local, [0, 1, 0, -1, 0, 0, 0, 0, 1]));
}

/** 3×3 matrices, row-major. */
function multiply(a: number[], b: number[]): number[] {
  const out = new Array<number>(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out[i * 3 + j] = a[i * 3]! * b[j]! + a[i * 3 + 1]! * b[3 + j]! + a[i * 3 + 2]! * b[6 + j]!;
  return out;
}

const BLEND: Partial<Record<BlendMode, keyof CanvasKit["BlendMode"]>> = {
  darken: "Darken",
  multiply: "Multiply",
  colorBurn: "ColorBurn",
  light: "Lighten",
  screen: "Screen",
  linearDodge: "Plus",
  colorDodge: "ColorDodge",
  overlay: "Overlay",
  softLight: "SoftLight",
  hardLight: "HardLight",
  difference: "Difference",
  exclusion: "Exclusion",
  hue: "Hue",
  saturation: "Saturation",
  color: "Color",
  luminosity: "Luminosity",
};

/**
 * Sets `paint` to one fill. "missing" for a picture that can't be shown (the caller draws a
 * placeholder), "loading" for one on its way (a plain stand-in); false for a fill that draws nothing
 * (switched off, not drawable yet, or unresolvable).
 */
function setFill(c: DrawContext, paint: CKPaint, f: Fill, vars: Vars, box: Box, alphaMul = 1): boolean | "missing" | "loading" {
  const { ck } = c;
  if (!isEnabled(f, vars)) return false;
  paint.setShader(null);
  paint.setAlphaf(1);
  const blend = typeof f === "object" && f.blendMode ? BLEND[f.blendMode] : undefined;
  paint.setBlendMode(blend ? (ck.BlendMode[blend] as typeof ck.BlendMode.SrcOver) : ck.BlendMode.SrcOver);
  try {
    if (typeof f === "string" || f.type === "color") {
      const [r, g, b, a] = colorOf(typeof f === "string" ? f : f.color, vars);
      paint.setColor(ck.Color4f(r, g, b, a * alphaMul));
      return true;
    }
    const opacity = Math.max(0, Math.min(1, num((f as { opacity?: unknown }).opacity, vars, 1)));
    let shader: Shader | null = null;
    if (f.type === "gradient") shader = gradientShader(ck, f, vars, box);
    else if (f.type === "image") {
      const made = pictureShader(c, f, box);
      if (!made) return "missing";
      if (made === "loading") return "loading";
      shader = made;
    }
    if (!shader) return false;
    paint.setColor(ck.Color4f(1, 1, 1, opacity * alphaMul));
    paint.setShader(shader);
    shader.delete();
    return true;
  } catch {
    return false;
  }
}

/** A picture on its way: its shape in a quiet grey until it comes. */
function drawLoading(c: DrawContext, canvas: Canvas, shape: ShapeGeom): void {
  const paint = acquirePaint(c.ck);
  paint.setColor(c.ck.Color4f(0.5, 0.5, 0.5, 0.18));
  drawShape(canvas, shape, paint);
  releasePaint(c.ck, paint);
}

/** A picture this document doesn't have: a hatched placeholder in the shape. */
function drawPlaceholder(c: DrawContext, canvas: Canvas, shape: ShapeGeom, box: Box): void {
  const { ck } = c;
  const paint = acquirePaint(ck);
  paint.setColor(ck.Color4f(...colorOf(PLACEHOLDER, {})));
  drawShape(canvas, shape, paint);
  canvas.save();
  clipShape(ck, canvas, shape, ck.ClipOp.Intersect);
  paint.setColor(ck.Color4f(...colorOf(PLACEHOLDER_INK, {})));
  paint.setAlphaf(0.18);
  paint.setStrokeWidth(1);
  paint.setStyle(ck.PaintStyle.Stroke);
  for (let d = -box.h; d < box.w; d += 16) canvas.drawLine(box.x + d, box.y + box.h, box.x + d + box.h, box.y, paint);
  canvas.restore();
  releasePaint(ck, paint);
}

/** A stroke's width on each side: [top, right, bottom, left]. */
export function strokeSides(width: unknown, vars: Vars): [number, number, number, number] {
  const one = (v: unknown) => Math.max(0, num(v, vars));
  if (width && typeof width === "object" && !Array.isArray(width)) {
    const w = width as Record<string, unknown>;
    return [one(w.top), one(w.right), one(w.bottom), one(w.left)];
  }
  if (Array.isArray(width)) return [one(width[0]), one(width[1]), one(width[2]), one(width[3])];
  // No width, no stroke (as in Pen).
  const w = one(width);
  return [w, w, w, w];
}

const shadows = (p: NodeProps, vars: Vars, kind: "inner" | "outer") =>
  list(p.effect).filter((e): e is Extract<Effect, { type: "shadow" }> => !!e && e.type === "shadow" && isEnabled(e, vars) && (e.shadowType ?? "outer") === kind);

/** The variables in force at node `id` (the themes its ancestors set), from the page's. */
export function varsAt(page: TreeNode, id: string, vars: Vars): Vars {
  const walk = (n: TreeNode, v: Vars): Vars | undefined => {
    const here = withTheme(v, n.props.theme);
    if (n.id === id) return here;
    for (const c of n.children) {
      const hit = walk(c, here);
      if (hit) return hit;
    }
    return undefined;
  };
  return walk(page, vars) ?? vars;
}

/** The node's fills `below` drawn into its shape (a shader fill's "pencil:object"). */
function drawFills(c: DrawContext, canvas: Canvas, shape: ShapeGeom, box: Box, below: Fill[]): void {
  const paint = acquirePaint(c.ck);
  for (const f of below) if (setFill(c, paint, f, c.vars, box) === true) drawShape(canvas, shape, paint);
  releasePaint(c.ck, paint);
}

/** What a shader sees, made when it asks; `done` deletes what was made. */
function shaderInputs(c: DrawContext, node: TreeNode, box: Box, object: () => Image | null, shape: () => Image | null, shapeKey: string): ShaderInputs & { done(): void } {
  const made: Image[] = [];
  const keep = (i: Image | null) => (i && made.push(i), i);
  let o: Image | null | undefined, b: Image | null | undefined, s: Image | null | undefined;
  return {
    object: () => (o === undefined ? (o = keep(object())) : o),
    // What's behind belongs to whoever made it (the editor keeps it while nothing behind changes).
    background: () => (b === undefined ? (b = c.backdrop?.(node, box) ?? null) : b),
    shape: () => (s === undefined ? (s = keep(shape())) : s),
    shapeKey,
    done: () => made.forEach((i) => i.delete()),
  };
}

/** Properties that don't change a node's outline (its @sdf is kept while only these change). */
const NOT_SHAPE = new Set(["fill", "stroke", "strokeWidth", "strokeAlignment", "strokeLinecap", "strokeLinejoin", "effect", "opacity", "name", "x", "y", "rotation", "flipX", "flipY", "enabled", "blendMode", "theme", "context", "layoutPosition"]);
const shapeKeys = new WeakMap<TreeNode, string>();
/** A key for a node's outline (`whole`: for its whole drawing, children included). */
function shapeKeyOf(node: TreeNode, whole: boolean): string {
  if (whole) {
    let k = shapeKeys.get(node);
    if (k === undefined) shapeKeys.set(node, (k = JSON.stringify(node)));
    return k;
  }
  return JSON.stringify([node.type, Object.entries(node.props).filter(([key]) => !NOT_SHAPE.has(key))]);
}

/** Draws what a shader gave over `box`: its shader per pixel, or its picture stretched over the box. */
function drawResult(c: DrawContext, canvas: Canvas, r: ShaderResult, box: Box, paint: CKPaint): void {
  const { ck } = c;
  if ("shader" in r) {
    paint.setShader(r.shader);
    canvas.drawRect(ck.XYWHRect(box.x, box.y, box.w, box.h), paint);
    paint.setShader(null);
  } else canvas.drawImageRect(r.image, ck.XYWHRect(0, 0, r.image.width(), r.image.height()), ck.XYWHRect(box.x, box.y, box.w, box.h), paint);
}

/** A shader fill: the shader drawn in the node's shape, with the fill's opacity and blend mode. */
function drawShaderFill(c: DrawContext, canvas: Canvas, node: TreeNode, shape: ShapeGeom, box: Box, f: ShaderFill, below: Fill[]): void {
  const { ck, vars } = c;
  if (!c.shaders || !isEnabled(f, vars) || !f.url) return;
  const scale = c.shaders.scale;
  const inputs = shaderInputs(
    c,
    node,
    box,
    () => offscreen(ck, box, scale, (o) => drawFills(c, o, shape, box, below), c.surface),
    // The shape is only read for its distance field: in memory, so reading it back is quick.
    () =>
      offscreen(ck, box, scale, (o) => {
        const p = acquirePaint(ck);
        p.setColor(ck.WHITE);
        drawShape(o, shape, p);
        releasePaint(ck, p);
      }),
    shapeKeyOf(node, false),
  );
  try {
    const result = c.shaders.draw(node, f.url, f.uniforms, box, inputs);
    if (!result) return;
    const paint = acquirePaint(ck);
    paint.setAlphaf(Math.max(0, Math.min(1, num(f.opacity, vars, 1))));
    const blend = f.blendMode ? BLEND[f.blendMode] : undefined;
    if (blend) paint.setBlendMode(ck.BlendMode[blend] as typeof ck.BlendMode.SrcOver);
    canvas.save();
    clipShape(ck, canvas, shape, ck.ClipOp.Intersect);
    drawResult(c, canvas, result, box, paint);
    canvas.restore();
    releasePaint(ck, paint);
  } finally {
    inputs.done();
  }
}

/**
 * A node with shader effects: drawn as usual but plain (no turn, flips, opacity or shader effects) into a
 * picture of its box, which each effect in turn draws over ("pencil:object" is the one before); the
 * last one is drawn in the node's place, turned, flipped and faded as the node is. False if the node
 * has no shader effects (it is drawn as usual).
 */
function drawWithShaderEffects(c: DrawContext, canvas: Canvas, node: TreeNode, box: Box): boolean {
  const { ck, vars } = c;
  const p = node.props;
  const effects = list(p.effect).filter((e): e is Extract<Effect, { type: "shader" }> => e?.type === "shader" && isEnabled(e, vars) && !!e.url);
  if (!effects.length || !c.shaders) return false;
  const scale = c.shaders.scale;
  const plain: TreeNode = { ...node, props: { ...p, rotation: 0, flipX: false, flipY: false, opacity: 1 } };
  const plainContext: DrawContext = { ...c, plain: new Set([...(c.plain ?? []), node.id]) };
  delete plainContext.cull;
  const made: Image[] = [];
  const content = offscreen(ck, box, scale, (o) => drawNode(plainContext, o, plain), c.surface);
  if (content) made.push(content);
  let result: ShaderResult | null = content ? { image: content } : null;
  const key = shapeKeyOf(node, true);
  for (const e of effects) {
    // The effect's object and its @sdf both come from what's drawn so far.
    let input: Image | null = null;
    if (result && "image" in result) input = result.image;
    else if (result) {
      const r = result;
      input = offscreen(
        ck,
        box,
        scale,
        (o) => {
          const paint = acquirePaint(ck);
          drawResult(c, o, r, box, paint);
          releasePaint(ck, paint);
        },
        c.surface,
      );
      if (input) made.push(input);
    }
    const inputs = shaderInputs(c, node, box, () => input, () => input, key);
    const next = c.shaders.draw(node, e.url, e.uniforms, box, { ...inputs, object: () => input, shape: () => input });
    inputs.done();
    if (next) result = next;
  }
  const saved = canvas.getSaveCount();
  canvas.save();
  const opacity = Math.max(0, Math.min(1, num(p.opacity, vars, 1)));
  const turn = num(p.rotation, vars, 0);
  if (turn) canvas.rotate(-turn, box.x, box.y);
  const flipX = resolveOr(p.flipX, vars, false) === true;
  const flipY = resolveOr(p.flipY, vars, false) === true;
  if (flipX || flipY) {
    canvas.translate(box.x, box.y);
    canvas.scale(flipX ? -1 : 1, flipY ? -1 : 1);
    canvas.translate(-box.x, -box.y);
  }
  if (result) {
    const paint = acquirePaint(ck);
    paint.setAlphaf(opacity);
    drawResult(c, canvas, result, box, paint);
    releasePaint(ck, paint);
  }
  canvas.restoreToCount(saved);
  made.forEach((i) => i.delete());
  return true;
}

/** Draws `node` and its children at their page coordinates on `canvas`. */
export function drawNode(c: DrawContext, canvas: Canvas, node: TreeNode): void {
  drawNodeDepth++;
  try {
    drawNodeImpl(c, canvas, node);
  } finally {
    drawNodeDepth--;
    if (drawNodeDepth === 0) drainPendingPathDeletes(c.ck);
  }
}

function drawNodeImpl(c: DrawContext, canvas: Canvas, node: TreeNode): void {
  const { ck, boxes } = c;
  if (c.exclude?.has(node.id)) return;
  if (c.stop?.hit) return;
  if (c.stop?.id === node.id) {
    c.stop.hit = true;
    return;
  }
  // First what costs least: most of a big board is outside any one tile.
  const reach = c.cull?.reach(node.id);
  if (c.cull && reach) {
    const r = c.cull.rect;
    if (reach.x >= r.x + r.w || reach.x + reach.w <= r.x || reach.y >= r.y + r.h || reach.y + reach.h <= r.y) return;
  }
  const box = boxes.get(node.id);
  const lowScale = !!c.lod && c.scale !== undefined && c.scale <= 0.05;
  if (c.lod && c.scale) {
    // Under half a pixel on screen, with everything in it: not drawn (as in Pen).
    const extent = reach ?? (node.children.length ? undefined : box);
    if (extent && Math.max(extent.w, extent.h) * c.scale < 0.5) return;
  }
  const vars = withTheme(c.vars, node.props.theme);
  const here = vars === c.vars ? c : { ...c, vars };
  const p = node.props;
  if (isOff(p, vars)) return;
  if (box && c.flatten?.wants(node)) {
    const pic = c.flatten.picture(node, box, c.vars);
    if (pic) {
      const paint = new ck.Paint();
      canvas.drawImageRect(pic, ck.XYWHRect(0, 0, pic.width(), pic.height()), ck.XYWHRect(box.x, box.y, box.w, box.h), paint);
      paint.delete();
      pic.delete();
      return;
    }
  }
  if (box && c.shaders && !c.plain?.has(node.id) && drawWithShaderEffects(here, canvas, node, box)) return;
  if (!box) {
    let kids: readonly TreeNode[] = node.children;
    if (c.cull && kids.length > 64 && !c.stop) {
      const idx = c.spatial?.(node);
      if (idx) kids = idx.queryRect(c.cull.rect);
    }
    for (const child of kids) drawNode(here, canvas, child);
    return;
  }
  const saved = canvas.getSaveCount();
  // Everything this node changes (rotation, flips, clips) is undone when it is drawn.
  canvas.save();
  const paint = acquirePaint(ck);
  const graphic = node.type !== "text" && node.type !== "icon" && node.type !== "group";
  const backdrop = lowScale
    ? undefined
    : (list(p.effect).find((e) => e?.type === "background_blur" && isEnabled(e, vars)) as { radius?: unknown } | undefined);
  const needShape = graphic || !!backdrop || (node.children.length > 0 && resolveOr(p.clip, vars, false) === true);
  const shape = needShape ? shapeOf(ck, node, vars, box, !c.lod) : null;
  if (shape?.kind === "path" && !shape.owned) pinPath(ck, shape.path);
  try {
    // The whole node: opacity, layer blur, rotation and flips.
    const opacity = Math.max(0, Math.min(1, num(p.opacity, vars, 1)));
    const layerBlur = lowScale
      ? undefined
      : (list(p.effect).find((e) => e?.type === "blur" && isEnabled(e, vars)) as { radius?: unknown } | undefined);
    const rawBlur = layerBlur ? num(layerBlur.radius, vars, 0) : 0;
    const blurRadius =
      lowScale || (c.fastDrag && rawBlur > 16) || (c.lod && c.scale !== undefined && rawBlur * c.scale < BLUR_CUTOFF_PX)
        ? 0
        : rawBlur;
    const open = isOpenPath(node);
    const outerShadows = !lowScale && shape && graphic && !open ? shadows(p, vars, "outer") : [];
    const innerShadows = !lowScale && shape && graphic && !open ? shadows(p, vars, "inner") : [];

    // Skip expensive saveLayer for simple leaf nodes with opacity < 1 and no blur/backdrop/multi-layering.
    let directOpacity = 1;
    if (opacity < 1 || blurRadius > 0) {
      let canSkipLayer = false;
      if (
        blurRadius === 0 &&
        node.children.length === 0 &&
        !backdrop &&
        node.type !== "note" &&
        node.type !== "prompt" &&
        node.type !== "context" &&
        node.type !== "script" &&
        node.type !== "browser"
      ) {
        if (node.type === "text" || node.type === "icon") {
          canSkipLayer = true;
        } else if (shape && graphic && outerShadows.length === 0 && innerShadows.length === 0) {
          const fills = open ? [] : list(p.fill);
          const activeFills = fills.filter((f) => isEnabled(f, vars));
          const strokeFills = list(p.stroke);
          const hasStroke =
            strokeFills.some((f) => isEnabled(f, vars)) && strokeSides(p.strokeWidth, vars).some((v) => v > 0);
          if (
            !hasStroke &&
            activeFills.length <= 1 &&
            activeFills.every((f) => typeof f === "string" || (f.type !== "shader" && f.type !== "image"))
          ) {
            canSkipLayer = true;
          } else if (activeFills.length === 0 && strokeFills.filter((f) => isEnabled(f, vars)).length <= 1) {
            canSkipLayer = true;
          }
        }
      }

      if (canSkipLayer) {
        directOpacity = opacity;
      } else {
        const layer = acquirePaint(ck);
        layer.setAlphaf(opacity);
        const filter = getImageBlurFilter(ck, blurRadius, false);
        if (filter) layer.setImageFilter(filter);
        const layerBounds = reach ? ck.XYWHRect(reach.x, reach.y, reach.w, reach.h) : null;
        canvas.saveLayer(layer, layerBounds);
        releasePaint(ck, layer);
      }
    }
    const turn = num(p.rotation, vars, 0);
    if (turn) canvas.rotate(-turn, box.x, box.y);
    const flipX = resolveOr(p.flipX, vars, false) === true;
    const flipY = resolveOr(p.flipY, vars, false) === true;
    // Flips mirror the node about its top-left corner, the point it also turns around (as in Pen).
    if (flipX || flipY) {
      canvas.translate(box.x, box.y);
      canvas.scale(flipX ? -1 : 1, flipY ? -1 : 1);
      canvas.translate(-box.x, -box.y);
    }

    // Outer shadows: the shape, moved and blurred (Pen ignores a shadow's `spread`).
    if (shape && outerShadows.length) {
      for (const s of outerShadows) {
        try {
          paint.setColor(ck.Color4f(...colorOf(s.color ?? "#00000040", vars)));
        } catch {
          continue;
        }
        const rawB = num(s.blur, vars, 0);
        const blur =
          (c.fastDrag && rawB > 16) || (c.lod && c.scale !== undefined && rawB * c.scale < BLUR_CUTOFF_PX) ? 0 : rawB;
        paint.setMaskFilter(getMaskBlurFilter(ck, blur));
        canvas.save();
        canvas.translate(num(s.offset?.x, vars), num(s.offset?.y, vars));
        drawShape(canvas, shape, paint);
        canvas.restore();
        paint.setMaskFilter(null);
      }
    }

    // Background blur: what's behind, blurred inside the shape.
    if (shape && backdrop && !open) {
      const r = num(backdrop.radius, vars, 0);
      if (r > 0 && (!c.fastDrag || r <= 16) && (!c.lod || c.scale === undefined || r * c.scale >= BLUR_CUTOFF_PX)) {
        const filter = getImageBlurFilter(ck, r, true);
        if (filter) {
          canvas.save();
          clipShape(ck, canvas, shape, ck.ClipOp.Intersect);
          canvas.saveLayer(undefined, null, filter);
          canvas.restore();
          canvas.restore();
        }
      }
    }

    // Fills, bottom to top.
    if (shape && graphic && !open) {
      const fills = list(p.fill);
      for (let i = 0; i < fills.length; i++) {
        const f = fills[i]!;
        if (typeof f === "object" && f.type === "shader") {
          drawShaderFill(here, canvas, node, shape, box, f, fills.slice(0, i));
          continue;
        }
        const set = setFill(here, paint, f, vars, box, directOpacity);
        if (set === "missing") drawPlaceholder(here, canvas, shape, box);
        else if (set === "loading") drawLoading(here, canvas, shape);
        else if (set) drawShape(canvas, shape, paint);
      }
      paint.setShader(null);
      paint.setBlendMode(ck.BlendMode.SrcOver);
    }

    // Inner shadows: the outside of the shape, moved and blurred, seen through the shape.
    if (shape && innerShadows.length) {
      canvas.save();
      clipShape(ck, canvas, shape, ck.ClipOp.Intersect);
      for (const s of innerShadows) {
        try {
          paint.setColor(ck.Color4f(...colorOf(s.color ?? "#00000040", vars)));
        } catch {
          continue;
        }
        const rawB = num(s.blur, vars, 0);
        const blur =
          (c.fastDrag && rawB > 16) || (c.lod && c.scale !== undefined && rawB * c.scale < BLUR_CUTOFF_PX) ? 0 : rawB;
        paint.setMaskFilter(getMaskBlurFilter(ck, blur));
        const rb = new ck.PathBuilder();
        const m = rawB * 2 + 100;
        rb.addRect(ck.XYWHRect(box.x - m, box.y - m, box.w + 2 * m, box.h + 2 * m));
        if (shape.kind === "rect") rb.addRect(shape.rect);
        else if (shape.kind === "rrect") rb.addRRect(shape.rr);
        else rb.addPath(shape.path);
        const ring = rb.detach();
        rb.delete();
        ring.setFillType(ck.FillType.EvenOdd);
        canvas.save();
        canvas.translate(num(s.offset?.x, vars), num(s.offset?.y, vars));
        canvas.drawPath(ring, paint);
        canvas.restore();
        ring.delete();
        paint.setMaskFilter(null);
      }
      canvas.restore();
    }

    if (node.type === "icon") drawIcon(here, canvas, p, box, directOpacity);
    if (node.type === "text") drawText(here, canvas, p, box, directOpacity);
    if (node.type === "note" || node.type === "prompt" || node.type === "context") drawCard(here, canvas, node, box);
    if (node.type === "script" || node.type === "browser") drawStandIn(here, canvas, node, box);

    if (node.children.length) {
      canvas.save();
      if (shape && resolveOr(p.clip, vars, false) === true) clipShape(ck, canvas, shape, ck.ClipOp.Intersect);
      let kids: readonly TreeNode[] = node.children;
      if (c.cull && kids.length > 64 && !c.stop) {
        const idx = c.spatial?.(node);
        if (idx) kids = idx.queryRect(c.cull.rect);
      }
      for (const child of kids) drawNode(here, canvas, child);
      canvas.restore();
    }

    if (shape && graphic) drawStrokes(here, canvas, node, shape, box, open, directOpacity);
  } finally {
    if (shape?.kind === "path") {
      if (shape.owned) shape.path.delete();
      else unpinPath(ck, shape.path);
    }
    releasePaint(ck, paint);
    canvas.restoreToCount(saved);
  }
}

/** A node's strokes: each stroke paint along its outline, inside, centred on or outside it. */
function drawStrokes(c: DrawContext, canvas: Canvas, node: TreeNode, shape: ShapeGeom, box: Box, open: boolean, alphaMul = 1): void {
  const { ck, vars } = c;
  const p = node.props;
  const fills = list(p.stroke);
  if (!fills.length) return;
  const sides = strokeSides(p.strokeWidth, vars);
  if (sides.every((v) => v <= 0)) return;
  const paint = acquirePaint(ck);
  // Centred on the outline unless the node says otherwise (Pen's default).
  const align = open ? "center" : (p.strokeAlignment ?? "center");
  try {
    for (const f of fills) {
      if (setFill(c, paint, f, vars, box, alphaMul) !== true) continue;
      const w = sides[0];
      if (sides.every((v) => v === w)) {
        paint.setStyle(ck.PaintStyle.Stroke);
        paint.setStrokeWidth(align === "center" ? w : w * 2);
        paint.setStrokeCap(p.strokeLinecap === "round" ? ck.StrokeCap.Round : p.strokeLinecap === "square" ? ck.StrokeCap.Square : ck.StrokeCap.Butt);
        paint.setStrokeJoin(p.strokeLinejoin === "round" ? ck.StrokeJoin.Round : p.strokeLinejoin === "bevel" ? ck.StrokeJoin.Bevel : ck.StrokeJoin.Miter);
        if (c.lod && node.type === "line") {
          canvas.drawLine(box.x, box.y, box.x + box.w, box.y + box.h, paint);
        } else if (align === "center") {
          drawShape(canvas, shape, paint);
        } else {
          canvas.save();
          clipShape(ck, canvas, shape, align === "inner" ? ck.ClipOp.Intersect : ck.ClipOp.Difference);
          drawShape(canvas, shape, paint);
          canvas.restore();
        }
      } else {
        // Lines on some sides only (a divider, an underline): bands along those edges, inside the shape.
        const [t, r, b, l] = sides;
        paint.setStyle(ck.PaintStyle.Fill);
        canvas.save();
        clipShape(ck, canvas, shape, ck.ClipOp.Intersect);
        if (t) canvas.drawRect(ck.XYWHRect(box.x, box.y, box.w, t), paint);
        if (r) canvas.drawRect(ck.XYWHRect(box.x + box.w - r, box.y, r, box.h), paint);
        if (b) canvas.drawRect(ck.XYWHRect(box.x, box.y + box.h - b, box.w, b), paint);
        if (l) canvas.drawRect(ck.XYWHRect(box.x, box.y, l, box.h), paint);
        canvas.restore();
      }
    }
  } finally {
    releasePaint(ck, paint);
  }
}

/**
 * Text drawn at a level of detail (overviews, zoomed out) with letters under this many pixels tall is
 * "greeked": a faint bar a line, where glyphs would be an unreadable smudge that costs as much to
 * shape and draw as legible text.
 */
export const GREEK_PX = 2;
const GREEK_INK = 0.35;

function greekText(c: DrawContext, canvas: Canvas, p: NodeProps, box: Box, alphaMul: number): void {
  const { ck, vars } = c;
  const col = textColor(p.fill, vars);
  const a = col[3] * alphaMul * GREEK_INK;
  if (a <= 0 || box.w <= 0 || box.h <= 0) return;
  const size = num(p.fontSize, vars, 14);
  const line = Math.max(1, size * (num(p.lineHeight, vars, 0) || 1.2));
  const lines = Math.max(1, Math.min(64, Math.round(box.h / line)));
  const paint = acquirePaint(ck);
  paint.setColor(ck.Color4f(col[0], col[1], col[2], a));
  const bar = Math.min(line, size * 0.6);
  const step = box.h / lines;
  for (let i = 0; i < lines; i++) canvas.drawRect(ck.XYWHRect(box.x, box.y + i * step + (step - bar) / 2, box.w, bar), paint);
  releasePaint(ck, paint);
}

/** Text: its paragraph laid out to the box, placed by `textAlignVertical` when the box is fixed. */
function drawText(c: DrawContext, canvas: Canvas, p: NodeProps, box: Box, alphaMul = 1): void {
  const { vars } = c;
  if (c.lod && c.scale !== undefined && num(p.fontSize, vars, 14) * c.scale < GREEK_PX) {
    greekText(c, canvas, p, box, alphaMul);
    return;
  }
  let para: Paragraph;
  try {
    if (alphaMul < 1) {
      const col = textColor(p.fill, vars);
      const modulated: RGBA = [col[0], col[1], col[2], col[3] * alphaMul];
      para = c.text.paragraph(p, vars, modulated);
    } else {
      para = c.text.paragraph(p, vars);
    }
  } catch {
    return;
  }
  const auto = (p.textGrowth ?? "auto") === "auto";
  if (auto) {
    let w = autoWidths.get(para);
    if (w === undefined) {
      layoutPara(c.text, para, 1e7);
      w = Math.max(1, Math.ceil(para.getMaxIntrinsicWidth()));
      autoWidths.set(para, w);
    }
    layoutPara(c.text, para, w);
    canvas.drawParagraph(para, box.x, box.y);
    return;
  }
  layoutPara(c.text, para, Math.max(1, box.w));
  const v = p.textAlignVertical ?? "top";
  const dy = p.textGrowth === "fixed-width-height" && v !== "top"
    ? (v === "middle" ? (box.h - para.getHeight()) / 2 : box.h - para.getHeight())
    : 0;
  canvas.drawParagraph(para, box.x, box.y + dy);
}

/**
 * An icon in its fill colour, scaled to fit its box and centred: Lucide's and Feather's lines, or a
 * glyph of an icon font (Material Symbols, Phosphor); a dashed square when the library has no such icon.
 */
function drawIcon(c: DrawContext, canvas: Canvas, p: NodeProps, box: Box, alphaMul = 1): void {
  const { ck, vars } = c;
  const scale = Math.min(box.w, box.h) / ICON_GRID;
  if (scale <= 0) return;
  const library = String(resolveOr(p.library ?? "lucide", vars, "lucide")).toLowerCase();
  const name = String(resolveOr(p.icon ?? "", vars, ""));
  const face = iconFace(library, resolveOr(p.weight, vars, undefined));
  if (face && name && drawGlyph(c, canvas, p, box, face.family, face.weight, iconLigature(face, name), alphaMul)) return;
  const path = library === "lucide" || library === "feather" ? iconPath(ck, name, library) : null;
  const paint = acquirePaint(ck);
  paint.setStyle(ck.PaintStyle.Stroke);
  paint.setStrokeCap(ck.StrokeCap.Round);
  paint.setStrokeJoin(ck.StrokeJoin.Round);
  const col = textColor(p.fill, vars);
  paint.setColor(ck.Color4f(col[0], col[1], col[2], col[3] * alphaMul));
  canvas.save();
  canvas.translate(box.x + (box.w - ICON_GRID * scale) / 2, box.y + (box.h - ICON_GRID * scale) / 2);
  canvas.scale(scale, scale);
  paint.setStrokeWidth(ICON_LINE);
  if (path) canvas.drawPath(path, paint);
  else {
    const dash = ck.PathEffect.MakeDash([3, 3], 0);
    paint.setPathEffect(dash);
    paint.setStrokeWidth(1.5);
    if (col[3] === 0) {
      const ph = colorOf(PLACEHOLDER_INK, {});
      paint.setColor(ck.Color4f(ph[0], ph[1], ph[2], ph[3] * alphaMul));
    }
    canvas.drawRRect(ck.RRectXY(ck.XYWHRect(3, 3, 18, 18), 3, 3), paint);
    paint.setPathEffect(null);
    dash.delete();
  }
  canvas.restore();
  releasePaint(ck, paint);
}

/** An icon font's glyph for `name` (by ligature), one em the size of the box's shorter side. False when it can't be drawn. */
function drawGlyph(c: DrawContext, canvas: Canvas, p: NodeProps, box: Box, family: string, weight: number, name: string, alphaMul = 1): boolean {
  const size = Math.min(box.w, box.h);
  let para: Paragraph;
  try {
    const color = alphaMul < 1
      ? (() => {
          const col = textColor(p.fill, c.vars);
          return [col[0], col[1], col[2], col[3] * alphaMul] as RGBA;
        })()
      : undefined;
    para = c.text.paragraph({ content: name, fontFamily: family, fontWeight: String(weight), fontSize: size, lineHeight: 1, fill: p.fill }, c.vars, color);
  } catch {
    return false; // its font is still loading
  }
  layoutPara(c.text, para, 1e7);
  const w = para.getMaxIntrinsicWidth();
  // A name the font has no icon for comes out as letters, wider than the icon's square.
  if (w > size * 1.5) return false;
  canvas.drawParagraph(para, box.x + (box.w - w) / 2, box.y + (box.h - para.getHeight()) / 2);
  return true;
}

/** Note, prompt and context cards, as Pen draws them (measured from Pen at 358%). */
export const CARD = {
  note: { label: "Note", header: "#fdefd5", body: "#fef6e4", border: "#8a6a1e", ink: "#6e4c0b" },
  prompt: { label: "Prompt", header: "#c2e6fc", body: "#e1f3fd", border: "#1a99e8", ink: "#0e76c2" },
  context: { label: "Context", header: "#ffffff", body: "#efefef", border: "#7a7a7a", ink: "#2b2b2b" },
} as const;
/** The cards' font, header height, padding and corner radius. */
export const CARD_FONT = "JetBrains Mono";
const CARD_HEADER = 44;
const CARD_PAD = 12;
const CARD_RADIUS = 8;
/** A prompt card's footer: the model's name and the Run button (as in Pen). */
const RUN = { w: 76, h: 34, pad: 12, radius: 6, fill: "#7ab8de", ink: "#ffffff" };
/** The model a prompt card shows when it names none. */
export const CARD_MODEL = "claude-opus-5-5";

export const isCard = (type: string) => type === "note" || type === "prompt" || type === "context";

/** A card's text as drawn: its style and where it sits (page coordinates), for drawing and typing into. */
export function cardBody(node: TreeNode, box: Box): { props: NodeProps; box: Box } {
  const look = CARD[node.type as keyof typeof CARD];
  return {
    props: { content: node.props.content ?? "", fontFamily: CARD_FONT, fontSize: 14, fontWeight: "400", lineHeight: 1.5, fill: look.ink },
    box: { x: box.x + CARD_PAD, y: box.y + CARD_HEADER + CARD_PAD, w: Math.max(1, box.w - 2 * CARD_PAD), h: Math.max(1, box.h - CARD_HEADER - CARD_PAD) },
  };
}

/** Where a prompt card's Run button is (page coordinates). */
export function runButton(box: Box): Box {
  return { x: box.x + box.w - RUN.pad - RUN.w, y: box.y + box.h - RUN.pad - RUN.h, w: RUN.w, h: RUN.h };
}

/** A card's header (its kind and the arrow that changes it), page coordinates. */
export function cardHeader(box: Box): Box {
  return { x: box.x, y: box.y, w: box.w, h: CARD_HEADER };
}

/** "Opus 5.5" for claude-opus-5-5, as Pen names models on a prompt card. */
function shortModel(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(id);
  return m ? `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}.${m[3]}` : id;
}

/** A note, prompt or context: a card with a header ("Note ⌄") over a dashed line, then its text. */
function drawCard(c: DrawContext, canvas: Canvas, node: TreeNode, box: Box): void {
  const { ck, vars } = c;
  const look = CARD[node.type as keyof typeof CARD];
  const card = ck.RRectXY(ck.XYWHRect(box.x + 0.5, box.y + 0.5, Math.max(0, box.w - 1), Math.max(0, box.h - 1)), CARD_RADIUS, CARD_RADIUS);
  const paint = acquirePaint(ck);
  canvas.save();
  canvas.clipRRect(card, ck.ClipOp.Intersect, true);
  paint.setColor(ck.Color4f(...colorOf(look.body, {})));
  canvas.drawRect(ck.XYWHRect(box.x, box.y, box.w, box.h), paint);
  paint.setColor(ck.Color4f(...colorOf(look.header, {})));
  canvas.drawRect(ck.XYWHRect(box.x, box.y, box.w, CARD_HEADER), paint);
  canvas.restore();
  paint.setStyle(ck.PaintStyle.Stroke);
  paint.setStrokeWidth(1);
  paint.setColor(ck.Color4f(...colorOf(look.border, {})));
  canvas.drawRRect(card, paint);
  const dash = ck.PathEffect.MakeDash([6, 4], 0);
  paint.setPathEffect(dash);
  canvas.drawLine(box.x + 1, box.y + CARD_HEADER, box.x + box.w - 1, box.y + CARD_HEADER, paint);
  paint.setPathEffect(null);
  dash.delete();
  try {
    const text = (content: string, weight: string) =>
      c.text.paragraph({ content, fontFamily: CARD_FONT, fontSize: 14, fontWeight: weight, lineHeight: 1.5, fill: look.ink }, {});
    const head = text(look.label, "500");
    layoutPara(c.text, head, 1e7);
    const hy = box.y + (CARD_HEADER - head.getHeight()) / 2;
    canvas.drawParagraph(head, box.x + CARD_PAD, hy);
    // The chevron after the label.
    const cx = box.x + CARD_PAD + head.getMaxIntrinsicWidth() + 8;
    const cy = box.y + CARD_HEADER / 2;
    const chevron = iconPath(ck, "chevron-down");
    if (chevron) {
      paint.setStrokeWidth(ICON_LINE);
      paint.setStrokeCap(ck.StrokeCap.Round);
      paint.setStrokeJoin(ck.StrokeJoin.Round);
      paint.setColor(ck.Color4f(...colorOf(look.ink, {})));
      canvas.save();
      canvas.translate(cx, cy - 6);
      canvas.scale(12 / ICON_GRID, 12 / ICON_GRID);
      canvas.drawPath(chevron, paint);
      canvas.restore();
    }
    const inner = cardBody(node, box);
    const body = text(String(resolveOr(node.props.content ?? "", vars, node.props.content ?? "")), "400");
    layoutPara(c.text, body, inner.box.w);
    canvas.save();
    canvas.clipRect(ck.XYWHRect(box.x, box.y + CARD_HEADER, box.w, Math.max(0, box.h - CARD_HEADER)), ck.ClipOp.Intersect, true);
    canvas.drawParagraph(body, inner.box.x, inner.box.y);
    canvas.restore();
    if (node.type === "prompt") drawRunFooter(c, canvas, node, box, look.ink, paint);
  } catch {
    /* its font isn't loaded yet */
  }
  releasePaint(ck, paint);
}

/** A prompt card's footer: the model ("Opus 5.5 ⌄") and a Run button, at the bottom right. */
function drawRunFooter(c: DrawContext, canvas: Canvas, node: TreeNode, box: Box, ink: string, paint: CKPaint): void {
  const { ck } = c;
  const run = runButton(box);
  paint.setStyle(ck.PaintStyle.Fill);
  paint.setPathEffect(null);
  paint.setColor(ck.Color4f(...colorOf(RUN.fill, {})));
  canvas.drawRRect(ck.RRectXY(ck.XYWHRect(run.x, run.y, run.w, run.h), RUN.radius, RUN.radius), paint);
  // The play triangle, then "Run".
  const tx = run.x + 14;
  const ty = run.y + run.h / 2;
  paint.setColor(ck.Color4f(...colorOf(RUN.ink, {})));
  const tb = new ck.PathBuilder();
  tb.moveTo(tx, ty - 5).lineTo(tx + 8, ty).lineTo(tx, ty + 5).close();
  const tri = tb.detachAndDelete();
  canvas.drawPath(tri, paint);
  tri.delete();
  const label = c.text.paragraph({ content: "Run", fontFamily: CARD_FONT, fontSize: 14, fontWeight: "500", lineHeight: 1.5, fill: RUN.ink }, {});
  layoutPara(c.text, label, 1e7);
  canvas.drawParagraph(label, tx + 14, ty - label.getHeight() / 2);
  const model = c.text.paragraph(
    { content: shortModel(String(resolveOr(node.props.model ?? CARD_MODEL, c.vars, CARD_MODEL))), fontFamily: CARD_FONT, fontSize: 14, fontWeight: "500", lineHeight: 1.5, fill: ink },
    {},
  );
  layoutPara(c.text, model, 1e7);
  const mw = model.getMaxIntrinsicWidth();
  const mx = run.x - 12 - 18 - mw;
  canvas.drawParagraph(model, mx, ty - model.getHeight() / 2);
  const chevron = iconPath(ck, "chevron-down");
  if (chevron) {
    paint.setStyle(ck.PaintStyle.Stroke);
    paint.setStrokeWidth(ICON_LINE);
    paint.setStrokeCap(ck.StrokeCap.Round);
    paint.setStrokeJoin(ck.StrokeJoin.Round);
    paint.setColor(ck.Color4f(...colorOf(ink, {})));
    canvas.save();
    canvas.translate(mx + mw + 4, ty - 6);
    canvas.scale(12 / ICON_GRID, 12 / ICON_GRID);
    canvas.drawPath(chevron, paint);
    canvas.restore();
  }
}

/** Script nodes in Pen's green; a script with no file says so under a "</>". */
const SCRIPT = { fill: "#51CA721A", ink: "#00C787" };
/** An empty browser node: no fill, a rounded outline and Pen's "Enter a URL" bar in the middle. */
const BROWSER = { outline: "#3a3b3e", bar: "#232426", barEdge: "#333436", hint: "#656668", icon: "#9a9a9a", ink: "#d4d4d8" };

/** A script or browser node, before (or instead of) what it shows: a script's output is its children. */
function drawStandIn(c: DrawContext, canvas: Canvas, node: TreeNode, box: Box): void {
  if (node.type === "browser") return drawBrowser(c, canvas, node, box);
  const out = node.props.scriptUri ? c.scripts?.(node.id) : undefined;
  if (out?.ok) return;
  if (out) return drawScriptError(c, canvas, out, box);
  const { ck } = c;
  const paint = acquirePaint(ck);
  paint.setColor(ck.Color4f(...colorOf(SCRIPT.fill, {})));
  canvas.drawRect(ck.XYWHRect(box.x, box.y, box.w, box.h), paint);
  paint.setStyle(ck.PaintStyle.Stroke);
  paint.setStrokeWidth(1);
  paint.setColor(ck.Color4f(...colorOf(SCRIPT.ink, {})));
  canvas.drawRect(ck.XYWHRect(box.x + 0.5, box.y + 0.5, Math.max(0, box.w - 1), Math.max(0, box.h - 1)), paint);
  try {
    const uri = node.props.scriptUri;
    const para = c.text.paragraph({ content: uri ? String(uri) : "No script file selected", fontSize: 14, fill: SCRIPT.ink, textAlign: "center" }, {});
    layoutPara(c.text, para, Math.max(1, box.w - 16));
    const cy = box.y + box.h / 2;
    canvas.drawParagraph(para, box.x + 8, cy - para.getHeight() / 2 + 6);
    const code = iconPath(ck, "code");
    if (code) {
      paint.setStrokeWidth(ICON_LINE);
      paint.setStrokeCap(ck.StrokeCap.Round);
      paint.setStrokeJoin(ck.StrokeJoin.Round);
      canvas.save();
      canvas.translate(box.x + box.w / 2 - 8, cy - para.getHeight() / 2 - 18);
      canvas.scale(16 / ICON_GRID, 16 / ICON_GRID);
      canvas.drawPath(code, paint);
      canvas.restore();
    }
  } catch {
    /* its font isn't loaded yet */
  }
  releasePaint(ck, paint);
}

/** A script that didn't run, in Pen's red: what went wrong, where, and the lines around it. */
const SCRIPT_ERROR = { ink: "#DC1F3B", fill: "#DC1F3B1F", code: "#141414", codeInk: "#979797" };

function drawScriptError(c: DrawContext, canvas: Canvas, out: Extract<ScriptOutput, { ok: false }>, box: Box): void {
  const { ck } = c;
  const paint = acquirePaint(ck);
  paint.setColor(ck.Color4f(...colorOf(SCRIPT_ERROR.fill, {})));
  canvas.drawRect(ck.XYWHRect(box.x, box.y, box.w, box.h), paint);
  paint.setStyle(ck.PaintStyle.Stroke);
  paint.setStrokeWidth(1);
  paint.setColor(ck.Color4f(...colorOf(SCRIPT_ERROR.ink, {})));
  canvas.drawRect(ck.XYWHRect(box.x + 0.5, box.y + 0.5, Math.max(0, box.w - 1), Math.max(0, box.h - 1)), paint);
  canvas.save();
  canvas.clipRect(ck.XYWHRect(box.x, box.y, box.w, box.h), ck.ClipOp.Intersect, true);
  try {
    const pad = 10;
    const width = Math.max(1, box.w - 2 * pad);
    const para = (content: string, size: number, weight = "400", fill = SCRIPT_ERROR.ink, family?: string, align: "center" | "left" = "center", w = width) => {
      const t = c.text.paragraph({ content, fontSize: size, fontWeight: weight, fill, textAlign: align, lineHeight: 1.35, ...(family ? { fontFamily: family } : {}) }, {});
      layoutPara(c.text, t, w);
      return t;
    };
    const title = para(out.kind === "missing" ? "Script not found" : out.title, 12);
    const body =
      out.kind === "missing"
        ? para(`We could not find "${out.file}" at this path. Check for typos or missing folders.`, 10)
        : para([out.message, ...out.stack].join("\n"), 10);
    const excerpt =
      out.kind === "error" && out.excerpt.length
        ? para(out.excerpt.map((l) => `${l.at ? ">" : " "} ${l.line}: ${l.text}`).join("\n"), 10, "400", SCRIPT_ERROR.codeInk, CARD_FONT, "left", Math.max(1, box.w - 6 * pad - 16))
        : null;
    const ICON = 14;
    const gap = 6;
    const block = excerpt ? excerpt.getHeight() + 16 : 0;
    const total = ICON + gap + title.getHeight() + 4 + body.getHeight() + (excerpt ? 20 + block : 0);
    // A missing file's message sits in the middle; an error's starts near the top to leave room for the code.
    let y = out.kind === "missing" ? box.y + Math.max(pad, (box.h - total) / 2) : box.y + pad;
    const x = box.x + pad;
    const icon = iconPath(ck, "circle-x");
    if (icon) {
      paint.setStrokeWidth(ICON_LINE);
      paint.setStrokeCap(ck.StrokeCap.Round);
      paint.setStrokeJoin(ck.StrokeJoin.Round);
      canvas.save();
      canvas.translate(box.x + box.w / 2 - ICON / 2, y);
      canvas.scale(ICON / ICON_GRID, ICON / ICON_GRID);
      canvas.drawPath(icon, paint);
      canvas.restore();
    }
    y += ICON + gap;
    canvas.drawParagraph(title, x, y);
    y += title.getHeight() + 4;
    canvas.drawParagraph(body, x, y);
    y += body.getHeight() + 20;
    if (excerpt) {
      paint.setStyle(ck.PaintStyle.Fill);
      paint.setColor(ck.Color4f(...colorOf(SCRIPT_ERROR.code, {})));
      // The code sits 30 in from the sides, as in Pen.
      canvas.drawRect(ck.XYWHRect(box.x + 3 * pad, y, Math.max(0, box.w - 6 * pad), block), paint);
      canvas.drawParagraph(excerpt, box.x + 3 * pad + 8, y + 8);
    }
  } catch {
    /* its font isn't loaded yet */
  }
  canvas.restore();
  releasePaint(ck, paint);
}

/** Where a browser node's address bar is (page coordinates): most of its width, in the middle. */
export function browserBar(box: Box): Box {
  const w = Math.min(box.w * 0.81, 972);
  const h = Math.min(86, box.h * 0.5);
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

function drawBrowser(c: DrawContext, canvas: Canvas, node: TreeNode, box: Box): void {
  const { ck, vars } = c;
  const paint = acquirePaint(ck);
  paint.setStyle(ck.PaintStyle.Stroke);
  paint.setStrokeWidth(1);
  paint.setColor(ck.Color4f(...colorOf(BROWSER.outline, {})));
  const r = num(Array.isArray(node.props.cornerRadius) ? node.props.cornerRadius[0] : (node.props.cornerRadius ?? 16), vars, 16);
  // A page that has loaded fills the node, inside its rounded corners.
  const live = node.props.url ? c.pages?.(node.id) : undefined;
  if (live) {
    canvas.save();
    canvas.clipRRect(ck.RRectXY(ck.XYWHRect(box.x, box.y, box.w, box.h), r, r), ck.ClipOp.Intersect, true);
    const look = acquirePaint(ck);
    canvas.drawImageRectOptions(live, ck.XYWHRect(0, 0, live.width(), live.height()), ck.XYWHRect(box.x, box.y, box.w, box.h), ck.FilterMode.Linear, ck.MipmapMode.Linear, look);
    releasePaint(ck, look);
    canvas.restore();
    releasePaint(ck, paint);
    return;
  }
  canvas.drawRRect(ck.RRectXY(ck.XYWHRect(box.x + 0.5, box.y + 0.5, Math.max(0, box.w - 1), Math.max(0, box.h - 1)), r, r), paint);
  const bar = browserBar(box);
  const pill = ck.RRectXY(ck.XYWHRect(bar.x, bar.y, bar.w, bar.h), bar.h / 2, bar.h / 2);
  paint.setStyle(ck.PaintStyle.Fill);
  paint.setColor(ck.Color4f(...colorOf(BROWSER.bar, {})));
  canvas.drawRRect(pill, paint);
  paint.setStyle(ck.PaintStyle.Stroke);
  paint.setStrokeWidth(2);
  paint.setColor(ck.Color4f(...colorOf(BROWSER.barEdge, {})));
  canvas.drawRRect(pill, paint);
  const unit = bar.h / 86;
  const icon = (name: string, x: number, size: number) => {
    const path = iconPath(ck, name);
    if (!path) return;
    paint.setStrokeWidth(ICON_LINE);
    paint.setStrokeCap(ck.StrokeCap.Round);
    paint.setStrokeJoin(ck.StrokeJoin.Round);
    paint.setColor(ck.Color4f(...colorOf(BROWSER.icon, {})));
    canvas.save();
    canvas.translate(x, bar.y + (bar.h - size) / 2);
    canvas.scale(size / ICON_GRID, size / ICON_GRID);
    canvas.drawPath(path, paint);
    canvas.restore();
  };
  icon("globe", bar.x + 28 * unit, 36 * unit);
  icon("corner-down-left", bar.x + bar.w - 64 * unit, 32 * unit);
  try {
    // Shown without "https://" and a closing "/", as in Pen.
    const url = node.props.url ? String(node.props.url).replace(/^https?:\/\//i, "").replace(/\/$/, "") : "";
    const para = c.text.paragraph({ content: url || "Enter a URL", fontSize: 32 * unit, fill: url ? BROWSER.ink : BROWSER.hint }, {});
    layoutPara(c.text, para, Math.max(1, bar.w - 180 * unit));
    canvas.drawParagraph(para, bar.x + 88 * unit, bar.y + (bar.h - para.getHeight()) / 2);
  } catch {
    /* its font isn't loaded yet */
  }
  releasePaint(ck, paint);
}

/** The fills a node paints (a list either way). */
export const fillsOf = (fills: Fills | undefined): Fill[] => list(fills);
