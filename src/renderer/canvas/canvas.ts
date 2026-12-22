// The design canvas: draws the document with CanvasKit on a direct WebGL GPU compositor backed by
// a bounded multi-tier FrameCache and 2D SpatialIndex, plus the editor's overlays (frame names, hover
// and selection outlines, size pill, agent cursor), and handles panning, zooming and selecting.
import type { Canvas, Image, Paint as CKPaint, Surface } from "canvaskit-wasm";
import { acquirePaint, drawNode, offscreen, releasePaint, varsAt, type DrawContext } from "../../render/draw.js";
import { damage, overlaps, sceneBounds, withBehind, type Bounds, type BoundsCache } from "../../render/damage.js";
import { EditorShaders } from "./shaders.js";
import { ICON_GRID, ICON_LINE, iconPath } from "../../render/icons.js";
import type { TreeNode } from "../../doc/schema.js";
import type { Box } from "../../layout/layout.js";
import { CANVAS_UI_FONT, assets, bridge, currentScene, doc, engine, pictureBytes, type Scene } from "../scene.js";
import { PictureStore } from "../picture-store.js";
import { pageImage, pagesVersion, startLivePages } from "./live-pages.js";
import { scriptOutput } from "../scripts.js";
import { store } from "../store.js";
import { overlay } from "./overlay.js";
import { index, unionBox } from "./pick.js";
import { COPY_COLOUR, MAIN_COLOUR, kindOf } from "../components.js";
import { drawTextEditing } from "./text-edit.js";
import { colorOf } from "../../doc/values.js";
import { getSettings } from "../settings.js";
import { childSpatialIndex, sceneSpatialIndex, type BoxLookup, type SpatialIndex } from "./spatial.js";
import {
  CHUNK_SIZE,
  DENSE_FRAME_DESCENDANTS,
  FrameCache,
  browserNodes,
  descendantCount,
  frameImageUrls,
  hasBackgroundBlur,
  hasBrowser,
  hasPictures,
  hasShaders,
  overviewChunkSize,
  pickChunkScale,
  pickMipScale,
} from "./frame-cache.js";
import { linksFrom } from "../prototype.js";
import { drawGhosts, isHuge, pageBox, viewIs } from "../huge.js";

// Overlay look. Selection, guides and frame labels follow the theme (Graphite's select, guide and
// frame-label colours), so they change with light and dark.
const sel = () => theme().select;
/** A selected script's outline and size pill (measured from Pen). */
const SCRIPT_GREEN = "#00C787";
/** Frame names use the theme's frame-label colour. */
const label = () => theme().label;
const LABEL_SIZE = 12;
/** A frame label's top above the frame (measured from Pen at its corner). */
const LABEL_LIFT = LABEL_SIZE + 10;
const HANDLE = 8;
const PILL_H = 20;
const PILL_GAP = 6;
const BADGE = 16;
const RADIUS_HANDLE = 8;
const RADIUS_INSET = 12;
/** Snapping guides (capture 35) and the selection box's tint (capture 37). */

/** A frame an agent is building: outline, tint and "Generating" label (measured from captures 22a and 23). */
const LIVE = "#607dff";
const LIVE_RGB = [96 / 255, 125 / 255, 255 / 255] as const;
/** The tint's strength at the bottom of the frame; it fades to nothing at the top. */
const LIVE_TINT = 0.36;
// The agent cursor moves like a hand: it glides to a spot, rests there a moment, and if the agent has
// moved on meanwhile goes straight to the newest spot rather than visiting each one in turn.
/** How long the cursor takes to glide to a new spot, and to draw across a box it just made. */
const GLIDE_MS = 450;
const DRAW_MS = 380;
/** How long it rests on a spot before moving on (and between the steps of drawing a box). */
const REST_MS = 280;
const DRAW_PAUSE_MS = 60;

/** Zoom steps for the zoom buttons and Ctrl +/−. */
export const ZOOM_PRESETS = [0.02, 0.03, 0.05, 0.08, 0.125, 0.25, 0.5, 1, 2, 4, 8, 16, 32];

/** Page coordinates at the canvas's top-left corner, and the zoom. */
export const view = { x: 0, y: 0, zoom: 1 };

/**
 * The view before draw() snapped it to whole device pixels. Panning adds to this, not to the snapped
 * view: rounding the view after every small wheel step dropped up to half a pixel each frame, so slow
 * or fine scrolling (a trackpad's glide, its slow tail) moved in uneven 0/1/2-pixel steps and could stall.
 */
let unsnapped = { x: 0, y: 0, zoom: 1, snappedX: NaN, snappedY: NaN };
function exactView(): { x: number; y: number } {
  const same = view.zoom === unsnapped.zoom;
  return {
    x: same && view.x === unsnapped.snappedX ? unsnapped.x : view.x,
    y: same && view.y === unsnapped.snappedY ? unsnapped.y : view.y,
  };
}

/** Moves the view by (dx, dy) page units, keeping fractions of a device pixel for the next move. */
export function panBy(dx: number, dy: number): void {
  const at = exactView();
  view.x = at.x + dx;
  view.y = at.y + dy;
  unsnapped.snappedX = NaN;
  unsnapped.snappedY = NaN;
}
type Point = { x: number; y: number };
/**
 * An agent's cursor (page coordinates): gliding from `from` to `to` over `ms` from `movedAt`, then the
 * rest of its path (`path`); `next` is the newest spot it was sent to while busy. One per agent, by
 * its place in the team (0 when one agent works alone).
 */
interface Cursor {
  name: string;
  color: string;
  since: number;
  from: Point;
  to: Point;
  movedAt: number;
  ms: number;
  path: Point[];
  next: Point[] | undefined;
}
const cursors = new Map<number, Cursor>();

/** Starts the next leg once the cursor has arrived and rested: the rest of a box being drawn, or a new spot. */
function advance(c: Cursor, now: number): void {
  const rest = c.path.length ? DRAW_PAUSE_MS : REST_MS;
  if (now < c.movedAt + c.ms + rest) return;
  let ms = DRAW_MS;
  if (!c.path.length) {
    if (!c.next) return;
    c.path = c.next;
    c.next = undefined;
    ms = GLIDE_MS;
  }
  Object.assign(c, { from: c.to, to: c.path.shift()!, movedAt: now, ms });
}

function cursorAt(c: Cursor, now: number): Point {
  advance(c, now);
  const k = c.ms ? Math.min(1, (now - c.movedAt) / c.ms) : 1;
  const e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
  return { x: c.from.x + (c.to.x - c.from.x) * e, y: c.from.y + (c.to.y - c.from.y) * e };
}

/**
 * Sends an agent's cursor along a path of page points (one spot, or a box's corners to draw it): it
 * fades in at the start the first time; while busy, the newest path waits and replaces older ones.
 */
export function moveCursor(path: Point[], who: { agent: number; name: string; color: string }): void {
  if (!path.length) return;
  const now = performance.now();
  const c = cursors.get(who.agent);
  if (!c) {
    cursors.set(who.agent, { name: who.name, color: who.color, since: now, from: path[0]!, to: path[0]!, movedAt: now, ms: 0, path: path.slice(1), next: undefined });
  } else c.next = path;
  schedule();
}

/** Hides one agent's cursor, or every cursor. */
export function hideCursor(agent?: number): void {
  if (agent === undefined) cursors.clear();
  else cursors.delete(agent);
  schedule();
}

/**
 * Elements an outside agent pointed the person at (its highlight tool): outlined, with who and its
 * note beside them, until the person clicks or HIGHLIGHT_MS pass.
 */
type Highlight = { ids: string[]; note?: string; who: string; since: number };
let highlighted: Highlight | undefined;
const HIGHLIGHT_MS = 15_000;
const HIGHLIGHT_COLOUR = "#f59e0b";

/** Moves the view to these elements and outlines them. */
export function highlight(ids: string[], note: string | undefined, who: string): void {
  const s = currentScene();
  const box = s && unionBox(s.boxes, ids);
  if (!box) return;
  highlighted = { ids, ...(note ? { note } : {}), who, since: performance.now() };
  // Room round them for the outline and the note.
  const pad = Math.max(48, Math.max(box.w, box.h) * 0.08);
  zoomToFit(true, { x: box.x - pad, y: box.y - pad * 1.5, w: box.w + pad * 2, h: box.h + pad * 2.5 }, 1);
  schedule();
}

export function clearHighlight(): void {
  if (!highlighted) return;
  highlighted = undefined;
  schedule();
}

let el: HTMLCanvasElement;
let surface: Surface | null = null;
let queued = false;
let fitted = false;

/** Things on top of the canvas that keep to a place on the page (comment pins): placed as it draws. */
const followers = new Set<() => void>();

/** Calls `place` in every frame the canvas draws, so it moves with the view in that same frame. */
export function follow(place: () => void): () => void {
  followers.add(place);
  place();
  return () => void followers.delete(place);
}

export function schedule(): void {
  if (queued || !el) return;
  queued = true;
  requestAnimationFrame(draw);
}

function detectMaxTextureSize(canvasEl: HTMLCanvasElement): number {
  try {
    const gl = (canvasEl.getContext("webgl2") ?? canvasEl.getContext("webgl")) as WebGLRenderingContext | null;
    if (gl) {
      const val = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      if (typeof val === "number" && Number.isFinite(val) && val > 0) return Math.min(4096, val);
    }
  } catch {
    /* ignore */
  }
  return 4096;
}

function makeSurface() {
  const dpr = devicePixelRatio || 1;
  el.width = Math.round(el.clientWidth * dpr);
  el.height = Math.round(el.clientHeight * dpr);
  surface?.delete();
  frameCache.clear();
  dropDragBackdrop();
  pictureStore?.reset();
  for (const b of behind.values()) b.image?.delete();
  behind.clear();
  shown = undefined;
  settled = undefined;
  // WebGL when the machine has a GPU; CanvasKit's software surface otherwise.
  try {
    surface =
      engine.ck.MakeWebGLCanvasSurface(el, undefined, { alpha: 0, antialias: 0, depth: 0, stencil: 1 }) ??
      engine.ck.MakeWebGLCanvasSurface(el);
  } catch {
    surface = null;
  }
  surface ??= engine.ck.MakeSWCanvasSurface(el);
  frameCache.setMaxTextureSize(detectMaxTextureSize(el));
}

/** Exposes the active WebGL canvas surface and max texture cap for shared GPU export. */
export function getActiveSurface(): { surface: Surface; maxTex: number } | null {
  return surface ? { surface, maxTex: frameCache.maxTextureSize } : null;
}

/** Allocates an offscreen GPU surface on the active WebGL context (clamped to maxTex). */
export function makeSharedSurface(width: number, height: number): Surface | null {
  if (!surface) return null;
  const { ck } = engine;
  const w = Math.max(1, Math.min(frameCache.maxTextureSize, Math.round(width)));
  const h = Math.max(1, Math.min(frameCache.maxTextureSize, Math.round(height)));
  return surface.makeSurface({
    width: w,
    height: h,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Premul,
    colorSpace: ck.ColorSpace.SRGB,
  });
}

export const toScreen = (px: number, py: number) => [(px - view.x) * view.zoom, (py - view.y) * view.zoom] as const;
export const toPage = (sx: number, sy: number) => [view.x + sx / view.zoom, view.y + sy / view.zoom] as const;

export function setZoom(zoom: number, sx = el.clientWidth / 2, sy = el.clientHeight / 2): void {
  zoom = Math.min(32, Math.max(0.02, zoom));
  const [px, py] = toPage(sx, sy); // keep this point under the cursor
  view.zoom = zoom;
  view.x = px - sx / zoom;
  view.y = py - sy / zoom;
  zoomedAt = performance.now();
  settled = undefined;
  store.set({ zoom });
  schedule();
}

export function zoomStep(dir: 1 | -1): void {
  const next =
    dir > 0
      ? ZOOM_PRESETS.find((p) => p > view.zoom + 1e-6)
      : [...ZOOM_PRESETS].reverse().find((p) => p < view.zoom - 1e-6);
  if (next) setZoom(next);
}

let animation: number | undefined;
/** Fits `box` (default: all top-level frames) in the free area right of the panels. */
export function zoomToFit(animate = true, box?: Box, maxZoom = 1): void {
  const s = currentScene();
  if (!s) return;
  if (!box) {
    let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const f of s.tree.children) {
      const bx = s.boxes.get(f.id);
      if (!bx) continue;
      [l, t, r, b] = [Math.min(l, bx.x), Math.min(t, bx.y), Math.max(r, bx.x + bx.w), Math.max(b, bx.y + bx.h)];
    }
    // A huge file's page: all of it, read or not.
    const all = pageBox(s.tree.id);
    if (all) [l, t, r, b] = [Math.min(l, all.x), Math.min(t, all.y), Math.max(r, all.x + all.w), Math.max(b, all.y + all.h)];
    if (l === Infinity) return;
    box = { x: l, y: t, w: r - l, h: b - t };
  }
  const left = obstructionLeft();
  const pad = 64;
  const availW = el.clientWidth - left - pad * 2;
  const availH = el.clientHeight - pad * 2;
  const zoom = Math.min(maxZoom, availW / box.w, availH / box.h);
  const target = {
    zoom,
    x: box.x - (left + pad + (availW - box.w * zoom) / 2) / zoom,
    y: box.y - (pad + (availH - box.h * zoom) / 2) / zoom,
  };
  if (animation) cancelAnimationFrame(animation);
  if (!animate) {
    Object.assign(view, target);
    zoomedAt = -Infinity;
    pannedAt = -Infinity;
    settled = undefined;
    store.set({ zoom });
    return schedule();
  }
  const from = { ...view };
  const start = performance.now();
  const tick = (now: number) => {
    const k = Math.min(1, (now - start) / 300);
    const e = 1 - (1 - k) ** 3; // ease out, as measured in the recordings
    view.zoom = from.zoom + (target.zoom - from.zoom) * e;
    view.x = from.x + (target.x - from.x) * e;
    view.y = from.y + (target.y - from.y) * e;
    settled = undefined;
    store.set({ zoom: view.zoom });
    schedule();
    animation = k < 1 ? requestAnimationFrame(tick) : undefined;
  };
  animation = requestAnimationFrame(tick);
}

/** The part of the page in view: the canvas right of the tool rail. */
export function pageInView(): Box {
  const left = obstructionLeft();
  const [x, y] = toPage(left, 0);
  return { x, y, w: (el.clientWidth - left) / view.zoom, h: el.clientHeight / view.zoom };
}

function obstructionLeft(): number {
  const rail = document.querySelector("[data-rail]")?.getBoundingClientRect();
  return rail ? rail.right : 0;
}

// ---- Spatial & Scene Indexing ---------------------------------------------------------------------
type SceneWithExtras = Scene & {
  index?: {
    readonly byId: ReadonlyMap<string, TreeNode>;
    readonly topOf?: ReadonlyMap<string, TreeNode>;
  };
  spatial?: SpatialIndex<TreeNode>;
};

const boxSpatials = new WeakMap<Scene, SpatialIndex<TreeNode>>();
function getBoxSpatial(s: Scene): SpatialIndex<TreeNode> {
  const ext = s as SceneWithExtras;
  if (ext.spatial) return ext.spatial;
  let sp = boxSpatials.get(s);
  if (!sp) {
    sp = sceneSpatialIndex(s.tree, s.tree.children, s.boxes as BoxLookup);
    boxSpatials.set(s, sp);
  }
  return sp;
}

const reachSpatials = new WeakMap<Bounds, SpatialIndex<TreeNode>>();
function getReachSpatial(s: Scene, bounds: Bounds): SpatialIndex<TreeNode> {
  let sp = reachSpatials.get(bounds);
  if (!sp) {
    sp = sceneSpatialIndex(bounds, s.tree.children, bounds.reach as BoxLookup);
    reachSpatials.set(bounds, sp);
  }
  return sp;
}

// ---- Hit testing ----------------------------------------------------------------------------------
/** Frames narrower than this (page units) had no label in the last frame drawn (a crowded view), so none to click. */
let hiddenLabelsBelow = 0;
/** The top-level frame whose name label is at page (x, y): clicking a label selects its frame. */
export function labelAt(x: number, y: number): string | null {
  const s = currentScene();
  if (!s) return null;
  const sp = getBoxSpatial(s);
  const padX = Math.max(320 / Math.max(0.01, view.zoom), 1);
  const padY = (LABEL_LIFT + 4) / Math.max(0.01, view.zoom);
  const candidates = sp.queryRect({ x: x - padX, y, w: padX, h: padY });
  for (let i = candidates.length - 1; i >= 0; i--) {
    const f = candidates[i]!;
    const b = s.boxes.get(f.id);
    if (b && b.w >= hiddenLabelsBelow && labelHit(f, b, x, y)) return f.id;
  }
  return null;
}

export function labelHit(f: TreeNode, b: Box, x: number, y: number): boolean {
  if (!hasLabel(f)) return false;
  const [sx, sy] = toScreen(b.x, b.y);
  const [px, py] = toScreen(x, y);
  const w = labelWidth(f, b);
  return px >= sx && px <= sx + w && py >= sy - LABEL_LIFT - 2 && py <= sy - 2;
}

// ---- Drawing --------------------------------------------------------------------------------------
/** Every node of a scene by id (uses SceneIndex when available, else built once per scene). */
const indexes = new WeakMap<Scene, Map<string, TreeNode>>();
function nodeIn(s: Scene, id: string): TreeNode | undefined {
  const ext = s as SceneWithExtras;
  if (ext.index) return ext.index.byId.get(id);
  let byId = indexes.get(s);
  if (!byId) indexes.set(s, (byId = index(s.tree)));
  return byId.get(id);
}

const topIdSets = new WeakMap<TreeNode, Set<string>>();
function isTopLevel(tree: TreeNode, id: string): boolean {
  let set = topIdSets.get(tree);
  if (!set) {
    set = new Set(tree.children.map((c) => c.id));
    topIdSets.set(tree, set);
  }
  return set.has(id);
}

const placeholderFlags = new WeakMap<TreeNode, boolean>();
function hasAnyPlaceholder(tree: TreeNode): boolean {
  let flag = placeholderFlags.get(tree);
  if (flag === undefined) {
    flag = tree.children.some((f) => !!f.props.placeholder);
    placeholderFlags.set(tree, flag);
  }
  return flag;
}

/** The outline colour for nodes: magenta for a main component, violet (dashed for the copy itself) inside a copy. */
function accent(s: Scene, ids: string[]): { color: string; dashed: boolean } {
  // Scripts are outlined in their own green (as in Pen).
  if (ids.length && ids.every((id) => nodeIn(s, id)?.type === "script")) return { color: SCRIPT_GREEN, dashed: false };
  const kinds = new Set(ids.map((id) => kindOf(nodeIn(s, id))));
  if (kinds.size !== 1) return { color: sel(), dashed: false };
  const [k] = kinds;
  if (k === "main") return { color: MAIN_COLOUR, dashed: false };
  if (k === "instance" || k === "part") return { color: COPY_COLOUR, dashed: k === "instance" };
  return { color: sel(), dashed: false };
}

function layoutUiPara(p: ReturnType<typeof uiText>, w: number): void {
  const fn = (engine.text as { layoutParagraph?: (para: ReturnType<typeof uiText>, width: number) => void }).layoutParagraph;
  if (fn) fn.call(engine.text, p, w);
  else p.layout(w);
}

function uiText(text: string, size: number, color: string, weight = 400) {
  return engine.text.paragraph({ content: text, fontFamily: CANVAS_UI_FONT, fontSize: size, fontWeight: String(weight), fill: color, lineHeight: 1.2 }, {});
}
/**
 * As in Pen, only top-level frames are labelled: by name, a component or a copy of one after its icon
 * (the icon alone when it has no name), and a plain frame without a name not at all. A placeholder an
 * agent builds reads "Generating: <name>" after a sparkle.
 */
function hasLabel(f: TreeNode): boolean {
  if (f.type !== "frame") return false;
  return !!(f.props.placeholder || f.props.name || f.instance || f.props.reusable);
}
const labelText = (f: TreeNode) => (f.props.placeholder ? `Generating: ${f.props.name ?? "Frame"}` : (f.props.name ?? ""));
/** The space before the text taken by the sparkle, or a component's or copy's icon (12px, then 7px; measured in Pen). */
const SPARKLE_W = 17;
const KIND_ICON = 12;
const KIND_W = 19;
const leadOf = (f: TreeNode) => (f.props.placeholder ? SPARKLE_W : f.instance || f.props.reusable ? KIND_W : 0);
/** The narrowest a label gets on a small frame: room for a letter or two and "…" (as Pen's "La…"). */
const LABEL_MIN_W = 24;
/** More labelled frames in view than this, and the ones too small for a label go without (see draw). */
const CROWDED_LABELS = 24;

/** A frame's label as drawn: one line, cut with "…" to the frame's width on screen (as in Pen). */
function labelParagraph(f: TreeNode, b: Box, color: string) {
  const room = b.w * view.zoom - leadOf(f);
  return fitLabel(labelText(f), color, Math.max(LABEL_MIN_W, room));
}

function labelWidth(f: TreeNode, b: Box) {
  const text = labelText(f) ? labelParagraph(f, b, label()).getMaxIntrinsicWidth() : 0;
  return leadOf(f) + text || KIND_ICON;
}

/** `text` cut with "…" to fit `max` pixels (caches only cut strings; Paragraph handles stay safely managed by TextEngine). */
function fitLabel(text: string, color: string, max: number) {
  const key = `${color}|${Math.round(max)}|${text}`;
  const known = cuts.get(key);
  if (known !== undefined) {
    cuts.delete(key);
    cuts.set(key, known);
    const p = uiText(known, LABEL_SIZE, color);
    layoutUiPara(p, 10000);
    return p;
  }
  let p = uiText(text, LABEL_SIZE, color);
  layoutUiPara(p, 10000);
  if (p.getMaxIntrinsicWidth() <= max) return remember(key, text, p);
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    p = uiText(text.slice(0, mid).trimEnd() + "…", LABEL_SIZE, color);
    layoutUiPara(p, 10000);
    if (p.getMaxIntrinsicWidth() <= max) lo = mid;
    else hi = mid - 1;
  }
  const cut = text.slice(0, lo).trimEnd() + "…";
  p = uiText(cut, LABEL_SIZE, color);
  layoutUiPara(p, 10000);
  return remember(key, cut, p);
}

/** Labels' cut text, by colour, room and full text (bounded LRU >= 2,048 entries). */
const CUTS_CAP = 4096;
const cuts = new Map<string, string>();
function remember<P extends ReturnType<typeof uiText>>(key: string, cut: string, p: P): P {
  cuts.set(key, cut);
  if (cuts.size > CUTS_CAP) cuts.delete(cuts.keys().next().value!);
  return p;
}

/**
 * The canvas colour and the frame labels' colour, from the theme: read once, and again only when the
 * theme may have changed (the page's classes or styles, or the system's light or dark).
 */
type ThemeColours = { bg: string; label: string; select: string; selectRgb: readonly [number, number, number]; onSelect: string; guide: string };
let themeColours: ThemeColours | undefined;
function theme(): ThemeColours {
  if (themeColours) return themeColours;
  const root = getComputedStyle(document.documentElement);
  const get = (name: string, fallback: string) => root.getPropertyValue(name).trim() || fallback;
  const select = get("--g-select", "#8b9dff");
  const n = parseInt(select.slice(1, 7), 16);
  themeColours = {
    bg: getComputedStyle(document.body).getPropertyValue("--canvas-bg").trim() || "#0c0d0f",
    label: get("--g-frame-label", "#8a8f98"),
    select,
    selectRgb: [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255],
    onSelect: get("--g-on-select", "#0b0f2a"),
    guide: get("--g-guide", "#ff6b57"),
  };
  return themeColours;
}
function watchTheme(): () => void {
  const forget = () => ((themeColours = undefined), schedule());
  const observer = new MutationObserver(forget);
  observer.observe(document.documentElement, { attributes: true });
  observer.observe(document.body, { attributes: true });
  const dark = matchMedia("(prefers-color-scheme: dark)");
  dark.addEventListener("change", forget);
  return () => (observer.disconnect(), dark.removeEventListener("change", forget));
}

/** Incremental FrameCache rasterization time budget per frame (ms). */
const BUDGET_MS = 6;

function draw() {
  queued = false;
  if (!surface) return;
  const t0 = performance.now();
  const { ck } = engine;
  const canvas = surface.getCanvas();
  const dpr = devicePixelRatio || 1;
  const bg = theme().bg;
  canvas.clear(ck.parseColorString(bg));
  const s = currentScene(schedule);
  if (s && !fitted && (s.tree.children.length || pageBox(s.tree.id))) {
    fitted = true;
    zoomToFit(false);
    return draw();
  }
  let more = false;
  if (s) {
    const scale = view.zoom * dpr;
    const at = exactView();
    view.x = Math.round(at.x * scale) / scale;
    view.y = Math.round(at.y * scale) / scale;
    unsnapped = { x: at.x, y: at.y, zoom: view.zoom, snappedX: view.x, snappedY: view.y };
    followers.forEach((place) => place());
    more = paintScene(s, scale, bg, t0);
    // A huge file: boxes for what isn't read yet; the host hears what is in view.
    if (isHuge()) {
      drawGhosts(canvas, s.tree.id, scale, view.x, view.y);
      viewIs(s.tree.id, pageInView(), ck, schedule);
    }
    // Pictures decoded since the last frame become textures, a few milliseconds' worth.
    if (pictureStore?.pump()) more = true;
    const st = store.get();
    canvas.save();
    canvas.scale(dpr, dpr);
    const dragging = overlay.moving || overlay.resizing;
    if (dragging) {
      // During active drag/resize, skip rebuilding BoxSpatial and only update edited frame labels.
      const selSet = st.selection.length > 1 ? new Set(st.selection) : undefined;
      const drawnTops = new Set<string>();
      for (const id of st.selection) {
        const top = findTopForId(s, id);
        if (!top || drawnTops.has(top.id)) continue;
        drawnTops.add(top.id);
        if (hasLabel(top)) {
          const lit = selSet ? selSet.has(top.id) : st.selection[0] === top.id;
          drawLabel(canvas, top, s.boxes.get(top.id), lit || st.hover === top.id);
        }
      }
    } else {
      // Spatially-culled Generating overlays & frame labels (padded for LABEL_LIFT).
      const viewPage: Box = { x: view.x, y: view.y, w: el.width / scale, h: el.height / scale };
      const padLeft = (LABEL_MIN_W + KIND_W + 4) / view.zoom;
      const padTop = (LABEL_LIFT + 6) / view.zoom;
      const labelRect: Box = { x: viewPage.x - padLeft, y: viewPage.y, w: viewPage.w + padLeft, h: viewPage.h + padTop };
      const visibleLabelFrames = getBoxSpatial(s).queryRect(labelRect);
      const nowDraw = performance.now();
      const activelyZooming = nowDraw - zoomedAt < ZOOM_SETTLE_MS;
      const crowdedPanning = nowDraw - pannedAt < PAN_SETTLE_MS && visibleLabelFrames.length > 24;
      if (!activelyZooming && !crowdedPanning) {
        for (const frame of visibleLabelFrames) {
          if (frame.props.placeholder) drawGenerating(canvas, s.boxes.get(frame.id));
        }
        const selSet = st.selection.length > 1 ? new Set(st.selection) : undefined;
        // In a crowded view, a frame narrower on screen than the shortest label ("S…") gets no label
        // unless it is selected or pointed at: thousands of such labels would only pile on each other,
        // and drawing them costs whole seconds a frame.
        const crowded = visibleLabelFrames.length > CROWDED_LABELS;
        const minW = LABEL_MIN_W / view.zoom;
        hiddenLabelsBelow = crowded ? minW : 0;
        for (const frame of visibleLabelFrames) {
          if (hasLabel(frame)) {
            const lit = selSet ? selSet.has(frame.id) : st.selection[0] === frame.id;
            const b = s.boxes.get(frame.id);
            if (crowded && b && b.w < minW && !lit && st.hover !== frame.id) continue;
            drawLabel(canvas, frame, b, lit || st.hover === frame.id);
          }
        }
      }
    }
    if (st.hover && !st.selection.includes(st.hover) && !overlay.moving) outline(canvas, s.boxes.get(st.hover), accent(s, [st.hover]));
    drawSelection(canvas, s, st.selection);
    // Links, their arrows and the handle to make one belong to Prototype: Design and Code don't show them.
    if (st.mode === "prototype") drawLinks(canvas, s, st.selection);
    drawOverlay(canvas, s);
    for (const c of cursors.values()) drawCursor(canvas, c);
    drawHighlight(canvas, s);
    canvas.restore();
  } else followers.forEach((place) => place());
  surface.flush();
  shaders?.flush();
  // The cursor wobbles while shown and the "Generating" sheen moves; tiles may be left to paint, and a
  // selected shader moves. The sheen is slow (a sweep every 2.4 s): when only it moves, 30 frames a
  // second show it as well as 60, at half the work.
  if (more || cursors.size || highlighted || overlay.editing || moving.ids.length) schedule();
  else if (s && hasAnyPlaceholder(s.tree)) scheduleSlow();
  else if (prewarmLeft && prewarmFrames++ < PREWARM_FRAMES) scheduleSlow();
}

/** The next frame in about 33 ms rather than at the next screen refresh (a frame asked for meanwhile still comes at once). */
let slow: ReturnType<typeof setTimeout> | undefined;
function scheduleSlow(): void {
  if (slow !== undefined || queued) return;
  slow = setTimeout(() => {
    slow = undefined;
    schedule();
  }, SLOW_FRAME_MS);
}
const SLOW_FRAME_MS = 33;

// ---- Direct WebGL Compositor & Bounded GPU FrameCache ---------------------------------------------
let shaders: EditorShaders | undefined;
let shadersVersion = 0;
const shaderScale = () => (devicePixelRatio || 1) * 2 ** Math.max(-2, Math.min(2, Math.round(Math.log2(view.zoom))));

const frameCache = new FrameCache();
const AROUND = 256;
const AROUND_PAN = 2048;
const LEAD_FRAMES = 12;
let lastView: { x: number; y: number; scale: number; viewKey: string } | undefined;
let zoomedAt = -Infinity;
let pannedAt = -Infinity;
const ZOOM_SETTLE_MS = 150;
const PAN_SETTLE_MS = 150;
/** How long into a settled frame building tiles around the view may start (they go on in later frames). */
const PREWARM_MS = 4;
/** Tiles around the view were left to build; at most so many frames, a little apart, go on building them. */
let prewarmLeft = false;
let prewarmFrames = 0;
const PREWARM_FRAMES = 120;
let settleTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleSettle(delay: number): void {
  if (settleTimer !== undefined) return;
  settleTimer = setTimeout(() => {
    settleTimer = undefined;
    schedule();
  }, delay);
}
let prevVisibleFrames: TreeNode[] = [];
let prevScaleLow = false;

/** What was last drawn, and with what: `fonts` is the fonts' generation (see FontLibrary.generation). */
let shown: { scene: Scene; bounds: Bounds; pages: number; shaders: number; fonts: number; bg: string; dpr: number } | undefined;
const boundsCache: BoundsCache = new WeakMap();
const behind = new Map<string, { key: string; image: Image | null }>();
let sceneCount = 0;

let pictureStore: PictureStore | undefined;
const pictureNews = new Set<string>();
let waitingFor = { view: "", at: 0 };
const DROP_WAITING_MS = 250;

/** Top-level frames using each local image URL, built lazily per scene when image news arrives. */
const topPictureUsers = new WeakMap<Scene, Map<string, TreeNode[]>>();
function topUsersOf(s: Scene): Map<string, TreeNode[]> {
  let map = topPictureUsers.get(s);
  if (map) return map;
  map = new Map();
  for (const top of s.tree.children) {
    for (const url of frameImageUrls(top)) {
      const list = map.get(url);
      if (list) list.push(top);
      else map.set(url, [top]);
    }
  }
  topPictureUsers.set(s, map);
  return map;
}

const readsBehindTopsCache = new WeakMap<Bounds, Set<string>>();
function getReadsBehindTops(s: Scene, bounds: Bounds): Set<string> {
  let set = readsBehindTopsCache.get(bounds);
  if (set) return set;
  set = new Set();
  const ext = s as SceneWithExtras & { index?: { readonly topOf: ReadonlyMap<string, TreeNode> } };
  if (ext.index?.topOf) {
    for (const id of bounds.readsBehind) {
      const top = ext.index.topOf.get(id);
      if (top) set.add(top.id);
    }
  } else {
    for (const top of s.tree.children) {
      if (hasBackgroundBlur(top) || hasShaders(top)) set.add(top.id);
    }
  }
  readsBehindTopsCache.set(bounds, set);
  return set;
}

function varsEqual(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  if (a === b) return true;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    const k = ka[i]!;
    if (a[k] !== b[k]) return false;
  }
  return true;
}

function sameBox(a: Box | undefined, b: Box | undefined): boolean {
  return a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);
}

const moving = { ids: [] as string[], tops: new Set<string>(), last: 0, owed: 0, clocks: new Map<string, number>() };

/** Retained GPU snapshot of non-edited frames during active dragMove/resize for < 8 ms frames. */
let dragBackdrop: { surface: Surface; w: number; h: number; image: Image | null; key: string; nestedExclude: boolean } | undefined;
let dragSubject:
  | { key: string; image: Image; rect: Box; baseX: number; baseY: number; w: number; h: number; children: readonly TreeNode[]; props: TreeNode["props"] }
  | undefined;
let forceExcludeTopDragKey = "";
let preDrag: { scene: Scene; bounds: Bounds } | undefined;
function dropDragBackdrop(): void {
  dragBackdrop?.image?.delete();
  dragBackdrop?.surface.delete();
  dragBackdrop = undefined;
  dragSubject?.image.delete();
  dragSubject = undefined;
}

function samePropsExceptXY(a: TreeNode["props"], b: TreeNode["props"]): boolean {
  if (a === b) return true;
  const ra = a as unknown as Record<string, unknown>;
  const rb = b as unknown as Record<string, unknown>;
  const ka = Object.keys(ra);
  const kb = Object.keys(rb);
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    const k = ka[i]!;
    if (k === "x" || k === "y") continue;
    if (ra[k] !== rb[k]) return false;
  }
  return true;
}

function sameChildrenRefs(a: readonly TreeNode[], b: readonly TreeNode[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function findNodePath(node: TreeNode, id: string, out: TreeNode[] = []): TreeNode[] | null {
  out.push(node);
  if (node.id === id) return out;
  for (let i = 0; i < node.children.length; i++) {
    const hit = findNodePath(node.children[i]!, id, out);
    if (hit) return hit;
  }
  out.pop();
  return null;
}

function siblingsUnchanged(
  preNode: TreeNode,
  currNode: TreeNode,
  exclude: ReadonlySet<string>,
  preBounds: Bounds,
  currBounds: Bounds,
): boolean {
  if (preNode === currNode) return true;
  if (exclude.has(currNode.id)) return true;
  if (preNode.children.length !== currNode.children.length) return false;
  for (let i = 0; i < currNode.children.length; i++) {
    const pc = preNode.children[i]!;
    const cc = currNode.children[i]!;
    if (pc === cc || exclude.has(cc.id)) continue;
    if (pc.id !== cc.id) return false;
    if (!sameBox(preBounds.own.get(pc.id), currBounds.own.get(cc.id))) return false;
    if (!siblingsUnchanged(pc, cc, exclude, preBounds, currBounds)) return false;
  }
  return true;
}

function findTopForId(s: Scene, id: string): TreeNode | undefined {
  const ext = s as SceneWithExtras;
  const fromIdx = ext.index?.topOf?.get(id);
  if (fromIdx) return fromIdx;
  const hasId = (n: TreeNode): boolean => n.id === id || n.children.some(hasId);
  for (const top of s.tree.children) {
    if (hasId(top)) return top;
  }
  return undefined;
}

function paintScene(s: Scene, scale: number, bg: string, t0: number): boolean {
  const { ck } = engine;
  shaders ??= new EditorShaders(ck, (url) => bridge.shaderSource(url), assets, () => (shadersVersion++, schedule()));
  shaders.scale = shaderScale();
  shaders.pixel = 1 / scale;
  shaders.time = (node) => moving.clocks.get(node.id) ?? 0;
  const dpr = devicePixelRatio || 1;
  const surfaceNow = surface!;
  const makeOffscreen = (w: number, h: number) =>
    surfaceNow.makeSurface({ width: w, height: h, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Premul, colorSpace: ck.ColorSpace.SRGB });
  const isDragging = overlay.moving || overlay.resizing;
  const viewKey = `${view.x},${view.y},${scale},${el.width}x${el.height},${bg}`;

  // Ultra-fast drag/resize hit: skip damage(), withBehind(), getReachSpatial(), and FrameCache work completely.
  if (
    isDragging &&
    dragBackdrop?.image &&
    dragBackdrop.w === el.width &&
    dragBackdrop.h === el.height &&
    shown &&
    shown.bg === bg &&
    shown.dpr === dpr &&
    shown.shaders === shadersVersion &&
    shown.pages === pagesVersion &&
    !pictureNews.size
  ) {
    const sel = store.get().selection;
    const liveEditTops: TreeNode[] = [];
    const liveIds = new Set<string>();
    for (const id of sel) {
      const top = findTopForId(s, id);
      const tid = top ? top.id : id;
      if (!liveIds.has(tid)) {
        liveIds.add(tid);
        if (top) liveEditTops.push(top);
      }
    }
    const excludeKey = [...liveIds].sort().join(",");
    const dragKey = `${viewKey}|${excludeKey}|${shadersVersion}|${pagesVersion}`;
    if (dragBackdrop.key === dragKey) {
      preDrag ??= { scene: shown.scene, bounds: shown.bounds };
      // Invalidate dragBackdrop if vars changed or any non-selected frame changed (e.g., undo / applyIncoming).
      const sIdx = (s as SceneWithExtras).index?.byId;
      let extChanged =
        !varsEqual(preDrag.scene.vars, s.vars) ||
        s.tree.children.length !== preDrag.scene.tree.children.length;
      if (!extChanged) {
        for (let i = 0; i < prevVisibleFrames.length; i++) {
          const oldTop = prevVisibleFrames[i]!;
          if (liveIds.has(oldTop.id)) continue;
          const curTop = sIdx?.get(oldTop.id) ?? s.tree.children.find((t) => t.id === oldTop.id);
          if (curTop !== oldTop) {
            extChanged = true;
            break;
          }
        }
      }
      if (extChanged) {
        dropDragBackdrop();
      } else {
        const bounds = sceneBounds(s, boundsCache, engine.text);
        const selSet = new Set(sel);
        const preIdx = (preDrag.scene as SceneWithExtras).index?.byId;
        let nestedOk = dragBackdrop.nestedExclude;
        if (nestedOk) {
          for (const top of liveEditTops) {
            const preTop = preIdx?.get(top.id) ?? preDrag.scene.tree.children.find((t) => t.id === top.id);
            if (
              !preTop ||
              !sameBox(preDrag.bounds.own.get(top.id), bounds.own.get(top.id)) ||
              !siblingsUnchanged(preTop, top, selSet, preDrag.bounds, bounds)
            ) {
              nestedOk = false;
              break;
            }
          }
        }
        if (!dragBackdrop.nestedExclude || nestedOk) {
        shown = { scene: s, bounds, pages: pagesVersion, shaders: shadersVersion, fonts: shown?.fonts ?? engine.fonts.generation, bg, dpr };
        const surfaceCanvas = surfaceNow.getCanvas();
        surfaceCanvas.drawImage(dragBackdrop.image, 0, 0, null);
        if (liveEditTops.length) {
          const page: Box = { x: view.x, y: view.y, w: el.width / scale, h: el.height / scale };
          let liveCtxDrag: DrawContext | undefined;
          const getLiveCtx = (): DrawContext =>
            (liveCtxDrag ??= {
              ...drawContext(s, bounds, getReachSpatial(preDrag!.scene, preDrag!.bounds)),
              scale,
              lod: true,
              fastDrag: true,
              cull: { rect: page, reach: (id) => bounds.reach.get(id) },
            });
          let readsBehind: Set<string> | undefined;
          const getReadsBehind = () => (readsBehind ??= getReadsBehindTops(s, bounds));
          const dragPaint = acquirePaint(ck);
          surfaceCanvas.save();
          surfaceCanvas.scale(scale, scale);
          surfaceCanvas.translate(-view.x, -view.y);
          if (nestedOk) {
            for (const top of liveEditTops) {
              for (const id of sel) {
                const path = findNodePath(top, id, []);
                if (!path) continue;
                const node = path[path.length - 1]!;
                surfaceCanvas.save();
                for (let ai = 0; ai < path.length - 1; ai++) {
                  const anc = path[ai]!;
                  if (anc.props.clip) {
                    const ab = bounds.own.get(anc.id);
                    if (ab) surfaceCanvas.clipRect(ck.XYWHRect(ab.x, ab.y, ab.w, ab.h), ck.ClipOp.Intersect, false);
                  }
                }
                const nodeReach = bounds.reach.get(node.id);
                const nodeOwn = bounds.own.get(node.id);
                const subjKey = `${dragKey}|${node.id}|${scale}`;
                if (
                  overlay.moving &&
                  !overlay.resizing &&
                  sel.length === 1 &&
                  nodeReach &&
                  nodeOwn &&
                  !hasBrowser(node) &&
                  !hasShaders(node) &&
                  !hasBackgroundBlur(node)
                ) {
                  if (
                    dragSubject &&
                    dragSubject.key === subjKey &&
                    Math.abs(nodeOwn.w - dragSubject.w) < 0.01 &&
                    Math.abs(nodeOwn.h - dragSubject.h) < 0.01 &&
                    sameChildrenRefs(node.children, dragSubject.children) &&
                    samePropsExceptXY(node.props, dragSubject.props)
                  ) {
                    const dx = nodeReach.x - dragSubject.baseX;
                    const dy = nodeReach.y - dragSubject.baseY;
                    surfaceCanvas.drawImageRectOptions(
                      dragSubject.image,
                      ck.XYWHRect(0, 0, dragSubject.image.width(), dragSubject.image.height()),
                      ck.XYWHRect(dragSubject.rect.x + dx, dragSubject.rect.y + dy, dragSubject.rect.w, dragSubject.rect.h),
                      ck.FilterMode.Linear,
                      ck.MipmapMode.None,
                      dragPaint,
                    );
                    surfaceCanvas.restore();
                    continue;
                  }
                  const vars = varsAt(top, id, s.vars);
                  const x0 = Math.floor(nodeReach.x * scale) / scale;
                  const y0 = Math.floor(nodeReach.y * scale) / scale;
                  const x1 = Math.ceil((nodeReach.x + nodeReach.w) * scale) / scale;
                  const y1 = Math.ceil((nodeReach.y + nodeReach.h) * scale) / scale;
                  const sRect: Box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
                  const sw = Math.max(1, Math.round(sRect.w * scale));
                  const sh = Math.max(1, Math.round(sRect.h * scale));
                  const sSurf = sw <= frameCache.maxTextureSize && sh <= frameCache.maxTextureSize ? makeOffscreen(sw, sh) : null;
                  if (sSurf) {
                    const sc = sSurf.getCanvas();
                    sc.clear(ck.TRANSPARENT);
                    sc.scale(scale, scale);
                    sc.translate(-sRect.x, -sRect.y);
                    drawNode({ ...getLiveCtx(), vars, cull: undefined }, sc, node);
                    const sImg = sSurf.makeImageSnapshot();
                    sSurf.delete();
                    dragSubject?.image.delete();
                    dragSubject = {
                      key: subjKey,
                      image: sImg,
                      rect: sRect,
                      baseX: nodeReach.x,
                      baseY: nodeReach.y,
                      w: nodeOwn.w,
                      h: nodeOwn.h,
                      children: node.children,
                      props: node.props,
                    };
                    surfaceCanvas.drawImageRectOptions(
                      sImg,
                      ck.XYWHRect(0, 0, sImg.width(), sImg.height()),
                      ck.XYWHRect(sRect.x, sRect.y, sRect.w, sRect.h),
                      ck.FilterMode.Linear,
                      ck.MipmapMode.None,
                      dragPaint,
                    );
                    surfaceCanvas.restore();
                    continue;
                  }
                }
                const vars = varsAt(top, id, s.vars);
                drawNode({ ...getLiveCtx(), vars }, surfaceCanvas, node);
                surfaceCanvas.restore();
              }
            }
          } else {
            for (const top of liveEditTops) {
              const preTop = preIdx?.get(top.id) ?? preDrag.scene.tree.children.find((t) => t.id === top.id);
              const preOwn = preTop ? preDrag.bounds.own.get(preTop.id) : undefined;
              const currOwn = bounds.own.get(top.id);
              const preReach = preTop ? preDrag.bounds.reach.get(preTop.id) : undefined;
              const currReach = bounds.reach.get(top.id);
              const canBlitTranslated =
                overlay.moving &&
                !overlay.resizing &&
                preTop &&
                sameChildrenRefs(top.children, preTop.children) &&
                top.props.fill === preTop.props.fill &&
                top.props.stroke === preTop.props.stroke &&
                top.props.opacity === preTop.props.opacity &&
                !hasBrowser(top) &&
                !hasShaders(top) &&
                !getReadsBehind().has(top.id) &&
                preOwn &&
                currOwn &&
                Math.abs(currOwn.w - preOwn.w) < 0.01 &&
                Math.abs(currOwn.h - preOwn.h) < 0.01 &&
                preReach &&
                currReach &&
                Math.abs(currReach.w - preReach.w) < 0.01 &&
                Math.abs(currReach.h - preReach.h) < 0.01;
              const cachedMip = canBlitTranslated ? frameCache.getNearestMip(preTop, scale) : undefined;
              if (cachedMip && preReach && currReach) {
                const dx = currReach.x - preReach.x;
                const dy = currReach.y - preReach.y;
                surfaceCanvas.drawImageRectOptions(
                  cachedMip.image,
                  ck.XYWHRect(0, 0, cachedMip.image.width(), cachedMip.image.height()),
                  ck.XYWHRect(cachedMip.rect.x + dx, cachedMip.rect.y + dy, cachedMip.rect.w, cachedMip.rect.h),
                  ck.FilterMode.Linear,
                  ck.MipmapMode.None,
                  dragPaint,
                );
              } else {
                drawNode(getLiveCtx(), surfaceCanvas, top);
              }
            }
          }
          surfaceCanvas.restore();
          releasePaint(ck, dragPaint);
        }
        settled = undefined;
        const tEnd = performance.now();
        spent = {
          paint: Math.max(spent.paint, tEnd - t0),
          compose: Math.max(spent.compose, 0),
          painted: Math.max(spent.painted, 0),
        };
        return false;
      }
      forceExcludeTopDragKey = dragKey;
      dropDragBackdrop();
      }
    }
  }

  // Detect scene / environment changes and perform surgical cache invalidation.
  const fonts = engine.fonts.generation;
  if (!shown || shown.scene !== s || (preDrag && !isDragging) || shown.pages !== pagesVersion || shown.shaders !== shadersVersion || shown.fonts !== fonts || shown.bg !== bg || shown.dpr !== dpr) {
    const bounds = sceneBounds(s, boundsCache, engine.text);
    const prevScene = preDrag && !isDragging ? preDrag.scene : shown?.scene;
    const prevBounds = preDrag && !isDragging ? preDrag.bounds : shown?.bounds;
    if (!isDragging) preDrag = undefined;
    if (!shown || shown.bg !== bg || shown.dpr !== dpr || shown.shaders !== shadersVersion || shown.fonts !== fonts) {
      // Tiles drawn before a font that had failed loaded show its text in the fallback font.
      if (shown && (shown.shaders !== shadersVersion || shown.fonts !== fonts)) frameCache.clear();
      else frameCache.invalidateImages();
      dropDragBackdrop();
      for (const b of behind.values()) b.image?.delete();
      behind.clear();
      settled = undefined;
    } else if (prevScene && prevBounds && prevScene !== s) {
      if (!varsEqual(prevScene.vars, s.vars)) {
        frameCache.clear();
        for (const b of behind.values()) b.image?.delete();
        behind.clear();
      } else {
        const rects = damage(prevScene, prevBounds, s, bounds);
        const dmg = withBehind(rects.filter(Boolean), bounds);
        if (dmg.length) {
          frameCache.invalidateChunks(dmg);
          for (const [id, b] of behind) {
            const own = bounds.own.get(id);
            if (!own || dmg.some((r) => overlaps(r, own))) {
              b.image?.delete();
              behind.delete(id);
            }
          }
        }
        // Invalidate only changed top-level frames (preserving dense-frame tiles outside damage rects).
        const oldById = new Map<string, TreeNode>();
        for (const t of prevScene.tree.children) oldById.set(t.id, t);
        const seen = new Set<string>();
        for (const top of s.tree.children) {
          seen.add(top.id);
          const prev = oldById.get(top.id);
          if (!prev || prev !== top || !sameBox(prevBounds.reach.get(top.id), bounds.reach.get(top.id))) {
            frameCache.invalidateTop(top.id, dmg);
          }
        }
        for (const oldId of oldById.keys()) {
          if (!seen.has(oldId)) frameCache.invalidateTop(oldId);
        }
      }
      if (shown.pages !== pagesVersion) {
        const bIds = browserNodes(s.tree);
        const bRects = bIds.map((id) => bounds.reach.get(id)).filter((b): b is Box => !!b);
        if (bRects.length) frameCache.invalidateChunks(withBehind(bRects, bounds));
        for (const top of s.tree.children) {
          if (hasBrowser(top)) frameCache.invalidateTop(top.id);
        }
      }
      settled = undefined;
    } else if (shown.pages !== pagesVersion) {
      const bIds = browserNodes(s.tree);
      const bRects = bIds.map((id) => bounds.reach.get(id)).filter((b): b is Box => !!b);
      if (bRects.length) frameCache.invalidateChunks(withBehind(bRects, bounds));
      for (const top of s.tree.children) {
        if (hasBrowser(top)) frameCache.invalidateTop(top.id);
      }
      settled = undefined;
    }

    if (shown?.scene !== s) {
      sceneCount++;
      shaders.keepFields((id) => bounds.own.has(id));
    }
    shown = { scene: s, bounds, pages: pagesVersion, shaders: shadersVersion, fonts, bg, dpr };
  }

  const bounds = shown.bounds;
  animate(s, bounds, t0);

  pictureStore ??= new PictureStore(doc, {
    ck,
    surface: () => surface,
    fetch: (url) => bridge.pictureBytes(url),
    changed: (urls) => (urls.forEach((u) => pictureNews.add(u)), schedule()),
  });

  const page: Box = { x: view.x, y: view.y, w: el.width / scale, h: el.height / scale };
  const reachSpatial = getReachSpatial(s, bounds);
  const visibleFrames = reachSpatial.queryRect(page);
  const lowOverview = scale <= 0.05;

  // Only rebuild visible image URL set and reprioritize PictureStore when visible frames changed.
  // At ultra-low overview (scale <= 0.05, sub-16px thumbnails), skip PictureStore fetch/decode churn.
  let visChanged = visibleFrames.length !== prevVisibleFrames.length || lowOverview !== prevScaleLow;
  if (!visChanged) {
    for (let i = 0; i < visibleFrames.length; i++) {
      if (visibleFrames[i] !== prevVisibleFrames[i]) {
        visChanged = true;
        break;
      }
    }
  }
  if (visChanged) {
    prevVisibleFrames = visibleFrames;
    prevScaleLow = lowOverview;
    const visibleImgUrls = new Set<string>();
    if (!lowOverview) {
      for (const top of visibleFrames) {
        if (hasPictures(top)) {
          for (const u of frameImageUrls(top)) visibleImgUrls.add(u);
        }
      }
    }
    lastVisibleImgUrls = visibleImgUrls;
    pictureStore.prioritize(visibleImgUrls);
  }
  const visibleImgUrls = lastVisibleImgUrls;

  if (viewKey !== waitingFor.view && t0 - waitingFor.at > DROP_WAITING_MS) {
    waitingFor = { view: viewKey, at: t0 };
    for (const url of pictureStore.dropWaiting(visibleImgUrls)) pictureNews.add(url);
  }

  if (pictureNews.size) {
    const users = topUsersOf(s);
    const affectedTops = new Set<TreeNode>();
    const rects: Box[] = [];
    for (const url of pictureNews) {
      for (const top of users.get(url) ?? []) {
        affectedTops.add(top);
        const r = bounds.reach.get(top.id);
        if (r) rects.push(r);
      }
    }
    pictureNews.clear();
    if (affectedTops.size) {
      sceneCount++;
      const dmg = withBehind(rects, bounds);
      frameCache.bumpFrameImages(affectedTops);
      for (const top of affectedTops) frameCache.invalidateTop(top.id, dmg);
      if (!lowOverview) frameCache.invalidateChunks(dmg);
      dropDragBackdrop();
      settled = undefined;
    }
  }

  settled = undefined;

  frameCache.beginFrame();
  if (lastView && lastView.scale !== scale) zoomedAt = t0;
  const zooming = t0 - zoomedAt < ZOOM_SETTLE_MS;
  const moved = lastView && lastView.scale === scale ? { x: (view.x - lastView.x) * scale, y: (view.y - lastView.y) * scale } : { x: 0, y: 0 };
  const isPanning = !zooming && (Math.abs(moved.x) > 0.01 || Math.abs(moved.y) > 0.01);
  if (isPanning) pannedAt = t0;
  if (isPanning || zooming) prewarmFrames = 0;
  prewarmLeft = false;
  const recentlyPanning = !zooming && t0 - pannedAt < PAN_SETTLE_MS;
  if (recentlyPanning) scheduleSettle(Math.max(16, PAN_SETTLE_MS - (t0 - pannedAt) + 4));
  lastView = { x: view.x, y: view.y, scale, viewKey };

  const baseContext = drawContext(s, bounds, reachSpatial);
  const context: DrawContext = lowOverview
    ? {
        ...baseContext,
        pictures: (url, wanted) => (wanted < 16 ? pictureStore!.peek(url, wanted) : pictureStore!.get(url, wanted)),
      }
    : baseContext;
  const liveCtx: DrawContext = { ...context, scale, lod: true };
  const readsBehindTops = getReadsBehindTops(s, bounds);
  const isLiveFrame = (top: TreeNode) =>
    moving.tops.has(top.id) || hasBrowser(top) || hasShaders(top) || readsBehindTops.has(top.id);
  const isChunkLiveFrame = (top: TreeNode) =>
    moving.tops.has(top.id) || (!lowOverview && (hasBrowser(top) || hasShaders(top)));
  const bgColor = ck.parseColorString(bg);

  const surfaceCanvas = surfaceNow.getCanvas();
  const blitPaint = acquirePaint(ck);
  let built = 0;
  let more = false;
  let hasLoading = false;
  bare = 0;

  const drawLiveLod = (top: TreeNode, cullRect: Box, targetCanvas: Canvas = surfaceCanvas) => {
    let sawLoad = false;
    drawNode(
      {
        ...liveCtx,
        cull: { rect: cullRect, reach: (id) => bounds.reach.get(id) },
        pictures: context.pictures
          ? (url, wanted) => {
              const r = context.pictures!(url, wanted);
              if (r === "loading") sawLoad = true;
              return r;
            }
          : undefined,
      },
      targetCanvas,
      top,
    );
    if (sawLoad) hasLoading = true;
  };

  const drawLivePictureOrNode = (top: TreeNode, reach: Box, cullRect: Box) => {
    if (!zooming && !moving.tops.has(top.id) && !hasBrowser(top) && !hasShaders(top) && descendantCount(top) <= DENSE_FRAME_DESCENDANTS) {
      const picScale = scale <= 0.25 ? Math.round(scale * 1e6) / 1e6 : 0;
      const picKey = `${shaders!.scale}|${pagesVersion}|${frameCache.imageKeyFor(top)}|${picScale}`;
      const rec = frameCache.getOrRecordPicture(ck, top, reach, picKey, { ...context, scale }, scale <= 0.25);
      if (rec.loading) hasLoading = true;
      surfaceCanvas.drawPicture(rec.picture);
      if (rec.ephemeral) rec.picture.delete();
      return;
    }
    drawLiveLod(top, cullRect);
  };

  // Active drag/resize fast path: retain static backdrop of non-edited frames, draw ONLY edited frame(s) live.
  if (isDragging && el.width > 0 && el.height > 0) {
    const sel = store.get().selection;
    const liveEditTops = new Set<string>();
    for (const id of sel) {
      const top = findTopForId(s, id);
      liveEditTops.add(top ? top.id : id);
    }
    const excludeKey = [...liveEditTops].sort().join(",");
    const dragKey = `${viewKey}|${excludeKey}|${shadersVersion}|${pagesVersion}`;
    const selSet = new Set(sel);
    const useNestedDragExclude =
      dragKey !== forceExcludeTopDragKey &&
      sel.length > 0 &&
      !sel.some((id) => liveEditTops.has(id)) &&
      visibleFrames.some((t) => liveEditTops.has(t.id) && !hasBrowser(t));
    if (!dragBackdrop || dragBackdrop.w !== el.width || dragBackdrop.h !== el.height) {
      dropDragBackdrop();
      const surf = makeOffscreen(el.width, el.height);
      if (surf) dragBackdrop = { surface: surf, w: el.width, h: el.height, image: null, key: "", nestedExclude: false };
    }
    if (dragBackdrop && (!dragBackdrop.image || dragBackdrop.key !== dragKey)) {
      dragBackdrop.image?.delete();
      dragBackdrop.image = null;
      const dc = dragBackdrop.surface.getCanvas();
      dc.clear(bgColor);
      dc.save();
      dc.scale(scale, scale);
      dc.translate(-view.x, -view.y);
      const tier = pickMipScale(scale);
      const chunkKeyDrag = `${bg}|${shadersVersion}|${pagesVersion}`;
      for (const top of visibleFrames) {
        if (liveEditTops.has(top.id)) {
          if (useNestedDragExclude) {
            drawNode({ ...liveCtx, exclude: selSet, cull: { rect: page, reach: (id) => bounds.reach.get(id) } }, dc, top);
          }
          continue;
        }
        const reach = bounds.reach.get(top.id);
        if (!reach) continue;
        const mip = frameCache.getNearestMip(top, tier ?? scale);
        if (mip) {
          dc.drawImageRectOptions(
            mip.image,
            ck.XYWHRect(0, 0, mip.image.width(), mip.image.height()),
            ck.XYWHRect(mip.rect.x, mip.rect.y, mip.rect.w, mip.rect.h),
            ck.FilterMode.Linear,
            ck.MipmapMode.None,
            blitPaint,
          );
          continue;
        }
        const tiles = tier !== undefined ? frameCache.findStandInFrameTile(top, tier, "", true) : [];
        if (tiles.length > 0) {
          for (const tl of tiles) {
            if (!overlaps(tl.rect, page)) continue;
            dc.drawImageRectOptions(
              tl.image,
              ck.XYWHRect(0, 0, tl.image.width(), tl.image.height()),
              ck.XYWHRect(tl.rect.x, tl.rect.y, tl.rect.w, tl.rect.h),
              ck.FilterMode.Linear,
              ck.MipmapMode.None,
              blitPaint,
            );
          }
          continue;
        }
        const chunks = frameCache.findStandInChunks(reach, scale, chunkKeyDrag);
        if (chunks.length > 0) {
          dc.save();
          dc.clipRect(ck.XYWHRect(reach.x - 1, reach.y - 1, reach.w + 2, reach.h + 2), ck.ClipOp.Intersect, false);
          for (const sc of chunks) {
            dc.drawImageRectOptions(
              sc.image,
              ck.XYWHRect(0, 0, sc.image.width(), sc.image.height()),
              ck.XYWHRect(sc.rect.x, sc.rect.y, sc.rect.w, sc.rect.h),
              ck.FilterMode.Linear,
              ck.MipmapMode.None,
              blitPaint,
            );
          }
          dc.restore();
          continue;
        }
        drawLiveLod(top, page, dc);
      }
      dc.restore();
      dragBackdrop.image = dragBackdrop.surface.makeImageSnapshot();
      dragBackdrop.key = dragKey;
      dragBackdrop.nestedExclude = useNestedDragExclude;
    }
    if (dragBackdrop?.image) {
      surfaceCanvas.drawImage(dragBackdrop.image, 0, 0, null);
      surfaceCanvas.save();
      surfaceCanvas.scale(scale, scale);
      surfaceCanvas.translate(-view.x, -view.y);
      if (dragBackdrop.nestedExclude) {
        for (const top of visibleFrames) {
          if (!liveEditTops.has(top.id)) continue;
          for (const id of sel) {
            const path = findNodePath(top, id, []);
            if (!path) continue;
            const node = path[path.length - 1]!;
            surfaceCanvas.save();
            for (let ai = 0; ai < path.length - 1; ai++) {
              const anc = path[ai]!;
              if (anc.props.clip) {
                const ab = bounds.own.get(anc.id);
                if (ab) surfaceCanvas.clipRect(ck.XYWHRect(ab.x, ab.y, ab.w, ab.h), ck.ClipOp.Intersect, false);
              }
            }
            const vars = varsAt(top, id, s.vars);
            drawNode({ ...liveCtx, vars, fastDrag: true, cull: { rect: page, reach: (nid) => bounds.reach.get(nid) } }, surfaceCanvas, node);
            surfaceCanvas.restore();
          }
        }
      } else {
        for (const top of visibleFrames) {
          if (!liveEditTops.has(top.id)) continue;
          const reach = bounds.reach.get(top.id);
          const mip = reach ? frameCache.getNearestMip(top, scale) : undefined;
          if (mip && overlay.moving && !overlay.resizing && !hasBrowser(top) && !hasShaders(top) && !readsBehindTops.has(top.id)) {
            surfaceCanvas.drawImageRectOptions(
              mip.image,
              ck.XYWHRect(0, 0, mip.image.width(), mip.image.height()),
              ck.XYWHRect(mip.rect.x, mip.rect.y, mip.rect.w, mip.rect.h),
              ck.FilterMode.Linear,
              ck.MipmapMode.None,
              blitPaint,
            );
          } else {
            drawNode({ ...liveCtx, fastDrag: true, cull: { rect: page, reach: (nid) => bounds.reach.get(nid) } }, surfaceCanvas, top);
          }
        }
      }
      surfaceCanvas.restore();
      releasePaint(ck, blitPaint);
      const tEnd = performance.now();
      spent = {
        paint: Math.max(spent.paint, tEnd - t0),
        compose: Math.max(spent.compose, 0),
        painted: Math.max(spent.painted, 0),
      };
      return false;
    }
  } else {
    forceExcludeTopDragKey = "";
    if (dragBackdrop) dropDragBackdrop();
  }

  surfaceCanvas.save();
  surfaceCanvas.scale(scale, scale);
  surfaceCanvas.translate(-view.x, -view.y);

  // Overview Chunk Mode: only for large multi-frame boards (> 40 frames); small files stay in Per-Frame Mipmap Mode.
  if (s.tree.children.length > 40 && visibleFrames.length > 40 && scale <= 0.25) {
    const chunkScale = zooming ? pickChunkScale(scale) : Math.round(scale * 1e6) / 1e6;
    const chunkPx = overviewChunkSize(chunkScale);
    const pageSize = chunkPx / chunkScale;
    const i0 = Math.floor(page.x / pageSize);
    const i1 = Math.ceil((page.x + page.w) / pageSize) - 1;
    const j0 = Math.floor(page.y / pageSize);
    const j1 = Math.ceil((page.y + page.h) / pageSize) - 1;
    const ci = (i0 + i1) / 2;
    const cj = (j0 + j1) / 2;
    const coords: { i: number; j: number; dist: number }[] = [];
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        coords.push({ i, j, dist: Math.hypot(i - ci, j - cj) });
      }
    }
    coords.sort((a, b) => a.dist - b.dist);
    const chunkKey = `${bg}|${shadersVersion}|${pagesVersion}`;
    const deadline = t0 + (zooming || recentlyPanning ? 1.5 : chunkScale <= 0.05 ? 28 : BUDGET_MS);
    const maxChunkFrames = zooming || recentlyPanning ? 2 : chunkScale <= 0.05 ? 512 : 64;
    let inViewUnfinished = false;
    let sliceExhausted = false;

    const blitChunkImage = (img: Image, rect: Box, imgScale: number) => {
      const sx = (rect.x - view.x) * scale;
      const sy = (rect.y - view.y) * scale;
      const aligned =
        Math.abs(imgScale - scale) < 1e-4 &&
        Math.abs(sx - Math.round(sx)) < 0.02 &&
        Math.abs(sy - Math.round(sy)) < 0.02;
      surfaceCanvas.drawImageRectOptions(
        img,
        ck.XYWHRect(0, 0, img.width(), img.height()),
        ck.XYWHRect(rect.x, rect.y, rect.w, rect.h),
        aligned ? ck.FilterMode.Nearest : ck.FilterMode.Linear,
        ck.MipmapMode.None,
        blitPaint,
      );
    };

    const overviewZoomStandIns = zooming ? new Set<{ image: Image; rect: Box; scale: number }>() : undefined;
    const overviewZoomExacts: { image: Image; rect: Box; scale: number }[] = [];
    const overviewZoomLives: { rect: Box; frames: TreeNode[] }[] = [];

    for (const { i, j } of coords) {
      const rect: Box = { x: i * pageSize, y: j * pageSize, w: pageSize, h: pageSize };
      const chunkFrames = reachSpatial.queryRect(rect);
      if (!chunkFrames.length) continue;

      const hasLive = chunkFrames.some(isChunkLiveFrame);
      const drawChunkLive = () => {
        if (!hasLive) return;
        if (zooming) {
          overviewZoomLives.push({ rect, frames: chunkFrames });
          return;
        }
        surfaceCanvas.save();
        surfaceCanvas.clipRect(ck.XYWHRect(rect.x, rect.y, rect.w, rect.h), ck.ClipOp.Intersect, false);
        for (const top of chunkFrames) if (isChunkLiveFrame(top)) drawLiveLod(top, rect);
        surfaceCanvas.restore();
      };

      const chunk = frameCache.getChunk(chunkScale, i, j, chunkKey);
      if (chunk) {
        if (chunk.provisional) {
          hasLoading = true;
          more = true;
        }
        if (zooming) overviewZoomExacts.push(chunk);
        else blitChunkImage(chunk.image, chunk.rect, chunk.scale);
        drawChunkLive();
        continue;
      }

      const standIns = frameCache.findStandInChunks(rect, chunkScale, chunkKey);

      // During active zoom or active pan: blit existing stand-ins without synchronously building chunks.
      if ((zooming || recentlyPanning) && standIns.length > 0) {
        more = true;
        inViewUnfinished = true;
        if (zooming) {
          for (const st of standIns) overviewZoomStandIns!.add(st);
        } else {
          surfaceCanvas.save();
          surfaceCanvas.clipRect(ck.XYWHRect(rect.x, rect.y, rect.w, rect.h), ck.ClipOp.Intersect, false);
          for (const st of standIns) blitChunkImage(st.image, st.rect, st.scale);
          surfaceCanvas.restore();
        }
        drawChunkLive();
        continue;
      }

      // During zooming or active pan, never run synchronous stepChunk if stand-ins exist, lowOverview, or pan budget spent.
      const canBuildNow =
        !zooming &&
        !sliceExhausted &&
        (!recentlyPanning
          ? built === 0 || performance.now() < deadline
          : !standIns.length && !lowOverview && built === 0 && performance.now() < t0 + 1.5);
      if (canBuildNow) {
        const hasBgBlur = chunkFrames.some((t) => readsBehindTops.has(t.id));
        const res = frameCache.stepChunk(
          ck,
          makeOffscreen,
          chunkScale,
          i,
          j,
          chunkKey,
          chunkFrames,
          bounds,
          context,
          blitPaint,
          isChunkLiveFrame,
          deadline,
          hasBgBlur ? bgColor : undefined,
          maxChunkFrames,
        );
        built++;
        if (res.done && res.entry) {
          if (res.loading) {
            hasLoading = true;
            more = true;
          }
          blitChunkImage(res.entry.image, res.entry.rect, res.entry.scale);
          drawChunkLive();
          continue;
        }
        // Only hold 1 active partial chunk at a time so pendingChunks never thrashes at MAX_PENDING_CHUNKS.
        sliceExhausted = true;
        more = true;
        inViewUnfinished = true;
        if (standIns.length) {
          surfaceCanvas.save();
          surfaceCanvas.clipRect(ck.XYWHRect(rect.x, rect.y, rect.w, rect.h), ck.ClipOp.Intersect, false);
          for (const st of standIns) blitChunkImage(st.image, st.rect, st.scale);
          surfaceCanvas.restore();
        }
        drawChunkLive();
        continue;
      }

      more = true;
      inViewUnfinished = true;
      if (standIns.length) {
        if (zooming) {
          for (const st of standIns) overviewZoomStandIns!.add(st);
        } else {
          surfaceCanvas.save();
          surfaceCanvas.clipRect(ck.XYWHRect(rect.x, rect.y, rect.w, rect.h), ck.ClipOp.Intersect, false);
          for (const st of standIns) blitChunkImage(st.image, st.rect, st.scale);
          surfaceCanvas.restore();
        }
        drawChunkLive();
      } else {
        bare++;
      }
    }

    if (zooming) {
      for (const st of overviewZoomStandIns!) blitChunkImage(st.image, st.rect, st.scale);
      for (const ex of overviewZoomExacts) blitChunkImage(ex.image, ex.rect, ex.scale);
      for (const lv of overviewZoomLives) {
        surfaceCanvas.save();
        surfaceCanvas.clipRect(ck.XYWHRect(lv.rect.x, lv.rect.y, lv.rect.w, lv.rect.h), ck.ClipOp.Intersect, false);
        for (const top of lv.frames) if (isChunkLiveFrame(top)) drawLiveLod(top, lv.rect);
        surfaceCanvas.restore();
      }
    }

    // Pre-warm immediate AROUND margin chunks on settle, a few milliseconds a frame, without blocking settled.
    const prewarmEnd = t0 + BUDGET_MS;
    if (!inViewUnfinished && !more && !zooming && !recentlyPanning && performance.now() < prewarmEnd) {
      const pad = Math.min(AROUND / scale, pageSize);
      const ai0 = Math.floor((page.x - pad) / pageSize);
      const ai1 = Math.ceil((page.x + page.w + pad) / pageSize) - 1;
      const aj0 = Math.floor((page.y - pad) / pageSize);
      const aj1 = Math.ceil((page.y + page.h + pad) / pageSize) - 1;
      prewarm: for (let j = aj0; j <= aj1; j++) {
        for (let i = ai0; i <= ai1; i++) {
          if (i >= i0 && i <= i1 && j >= j0 && j <= j1) continue;
          if (frameCache.getChunk(chunkScale, i, j, chunkKey)) continue;
          const rect: Box = { x: i * pageSize, y: j * pageSize, w: pageSize, h: pageSize };
          const chunkFrames = reachSpatial.queryRect(rect);
          if (!chunkFrames.length) continue;
          if (performance.now() >= prewarmEnd) {
            prewarmLeft = true;
            break prewarm;
          }
          const hasBgBlur = chunkFrames.some((t) => readsBehindTops.has(t.id));
          const res = frameCache.stepChunk(ck, makeOffscreen, chunkScale, i, j, chunkKey, chunkFrames, bounds, context, blitPaint, isChunkLiveFrame, prewarmEnd, hasBgBlur ? bgColor : undefined, 32);
          built++;
          if (!res.done) {
            prewarmLeft = true;
            break prewarm;
          }
        }
      }
    }
  } else {
    // Per-frame DPR-aware Mipmap + Dense-Frame Spatial Tile mode.
    // Match exact device scale at overview (<= 0.25) whenever not zooming so panned overview reuses 1:1 cached mips.
    const tierScale = scale <= 0.25 && !zooming ? Math.round(scale * 1e6) / 1e6 : pickMipScale(scale);
    const deadline = t0 + (recentlyPanning ? 4 : BUDGET_MS);
    const chunkStandInKey = `${bg}|${shadersVersion}|${pagesVersion}`;
    const zoomChunks = zooming ? new Set<{ image: Image; rect: Box; scale: number }>() : undefined;
    const zoomMips: { image: Image; rect: Box; scale: number }[] = [];
    const zoomLive: { top: TreeNode; reach: Box }[] = [];

    const blitImage = (img: Image, rect: Box, imgScale: number) => {
      const sx = (rect.x - view.x) * scale;
      const sy = (rect.y - view.y) * scale;
      const aligned =
        Math.abs(imgScale - scale) < 1e-4 &&
        Math.abs(sx - Math.round(sx)) < 0.02 &&
        Math.abs(sy - Math.round(sy)) < 0.02;
      surfaceCanvas.drawImageRectOptions(
        img,
        ck.XYWHRect(0, 0, img.width(), img.height()),
        ck.XYWHRect(rect.x, rect.y, rect.w, rect.h),
        aligned ? ck.FilterMode.Nearest : ck.FilterMode.Linear,
        ck.MipmapMode.None,
        blitPaint,
      );
    };

    for (const top of visibleFrames) {
      const reach = bounds.reach.get(top.id);
      if (!reach) continue;

      if (zooming) {
        if (!moving.tops.has(top.id)) {
          const imgKeyZ = frameCache.imageKeyFor(top);
          const mipKeyZ = `${hasShaders(top) ? shaders!.scale : 0}|${hasBrowser(top) ? pagesVersion : 0}|${hasPictures(top) ? imgKeyZ : 0}|${dpr}`;
          const nearest = frameCache.getNearestMip(top, tierScale ?? scale, mipKeyZ);
          if (nearest) {
            more = true;
            zoomMips.push(nearest);
            continue;
          }
          const standInChunksZ = frameCache.findStandInChunks(reach, scale, chunkStandInKey);
          if (standInChunksZ.length > 0) {
            more = true;
            for (const sc of standInChunksZ) zoomChunks!.add(sc);
            continue;
          }
          const standInTilesZ = frameCache.findStandInFrameTile(top, tierScale ?? scale, mipKeyZ, true);
          if (standInTilesZ.length > 0) {
            more = true;
            for (const st of standInTilesZ) zoomMips.push(st);
            continue;
          }
        }
        zoomLive.push({ top, reach });
        continue;
      }

      if (isLiveFrame(top)) {
        drawLivePictureOrNode(top, reach, page);
        continue;
      }

      if (tierScale === undefined) {
        // Zoomed > 2.5x: render crisp vector directly.
        drawLivePictureOrNode(top, reach, page);
        continue;
      }

      const imgKey = frameCache.imageKeyFor(top);
      const picKey = `${hasShaders(top) ? shaders!.scale : 0}|${hasBrowser(top) ? pagesVersion : 0}|${hasPictures(top) ? imgKey : 0}`;
      const mipKey = `${picKey}|${dpr}`;
      const rw = Math.ceil((reach.w + 2) * tierScale);
      const rh = Math.ceil((reach.h + 2) * tierScale);
      const isDense =
        rw > frameCache.maxTextureSize ||
        rh > frameCache.maxTextureSize ||
        (descendantCount(top) > DENSE_FRAME_DESCENDANTS && scale > 0.25);

      if (isDense) {
        const tileScale = tierScale;
        const pageSize = CHUNK_SIZE / tileScale;
        const vx0 = Math.max(page.x, reach.x - 1);
        const vy0 = Math.max(page.y, reach.y - 1);
        const vx1 = Math.min(page.x + page.w, reach.x + reach.w + 1);
        const vy1 = Math.min(page.y + page.h, reach.y + reach.h + 1);
        if (vx1 <= vx0 || vy1 <= vy0) continue;
        const ti0 = Math.floor(vx0 / pageSize);
        const ti1 = Math.ceil(vx1 / pageSize) - 1;
        const tj0 = Math.floor(vy0 / pageSize);
        const tj1 = Math.ceil(vy1 / pageSize) - 1;

        for (let tj = tj0; tj <= tj1; tj++) {
          for (let ti = ti0; ti <= ti1; ti++) {
            let tile = frameCache.getFrameTile(top, tileScale, ti, tj, mipKey);
            if (!tile) {
              const rect: Box = { x: ti * pageSize, y: tj * pageSize, w: pageSize, h: pageSize };
              if (!zooming && !recentlyPanning && built === 0 && performance.now() < deadline) {
                const res = frameCache.buildFrameTile(ck, makeOffscreen, top, bounds, tileScale, ti, tj, mipKey, context);
                built++;
                if (res.loading) {
                  hasLoading = true;
                  more = true;
                  if (res.ephemeral) {
                    blitImage(res.ephemeral, rect, tileScale);
                    res.ephemeral.delete();
                  }
                  continue;
                }
                tile = res.entry;
              }
            }
            if (tile) {
              blitImage(tile.image, tile.rect, tile.scale);
            } else {
              more = true;
              const rect: Box = { x: ti * pageSize, y: tj * pageSize, w: pageSize, h: pageSize };
              const nearest = frameCache.getNearestMip(top, tileScale, mipKey);
              if (nearest) {
                surfaceCanvas.save();
                surfaceCanvas.clipRect(ck.XYWHRect(rect.x, rect.y, rect.w, rect.h), ck.ClipOp.Intersect, false);
                blitImage(nearest.image, nearest.rect, nearest.scale);
                surfaceCanvas.restore();
              } else {
                const standInChunks = frameCache.findStandInChunks(rect, tileScale, chunkStandInKey);
                if (standInChunks.length > 0) {
                  surfaceCanvas.save();
                  surfaceCanvas.clipRect(ck.XYWHRect(rect.x, rect.y, rect.w, rect.h), ck.ClipOp.Intersect, false);
                  for (const sc of standInChunks) blitImage(sc.image, sc.rect, sc.scale);
                  surfaceCanvas.restore();
                } else {
                  surfaceCanvas.save();
                  surfaceCanvas.clipRect(ck.XYWHRect(rect.x, rect.y, rect.w, rect.h), ck.ClipOp.Intersect, false);
                  drawLiveLod(top, rect);
                  surfaceCanvas.restore();
                }
              }
            }
          }
        }
        continue;
      }

      // Normal frame: DPR-aware mipmap GPU Image.
      let mip = frameCache.getMip(top, tierScale, mipKey);
      if (!mip) {
        const nearest = frameCache.getNearestMip(top, tierScale, mipKey);
        const standInChunks = !nearest ? frameCache.findStandInChunks(reach, tierScale, chunkStandInKey) : [];
        // Never run blocking synchronous buildMip during zooming or active pan; build at most 1 mip per settle frame.
        const canBuildMip = !zooming && !recentlyPanning && built === 0;
        if (canBuildMip) {
          const res = frameCache.buildMip(ck, makeOffscreen, top, reach, tierScale, mipKey, picKey, context);
          built++;
          if (res.loading) {
            hasLoading = true;
            more = true;
            if (res.loadingImage && res.loadingRect) {
              blitImage(res.loadingImage, res.loadingRect, tierScale);
              res.loadingImage.delete();
            }
            continue;
          }
          mip = res.entry;
        }
        if (!mip) {
          more = true;
          if (nearest) {
            blitImage(nearest.image, nearest.rect, nearest.scale);
          } else if (standInChunks.length > 0) {
            surfaceCanvas.save();
            surfaceCanvas.clipRect(ck.XYWHRect(reach.x - 1, reach.y - 1, reach.w + 2, reach.h + 2), ck.ClipOp.Intersect, false);
            for (const sc of standInChunks) blitImage(sc.image, sc.rect, sc.scale);
            surfaceCanvas.restore();
          } else {
            drawLiveLod(top, page);
          }
          continue;
        }
      }

      blitImage(mip.image, mip.rect, mip.scale);
    }

    if (zooming) {
      for (const sc of zoomChunks!) blitImage(sc.image, sc.rect, sc.scale);
      for (const zm of zoomMips) blitImage(zm.image, zm.rect, zm.scale);
      const zoomFallbackCtx: DrawContext = {
        ...liveCtx,
        backdrop: undefined,
        shaders: undefined,
        cull: { rect: page, reach: (id) => bounds.reach.get(id) },
      };
      for (const zl of zoomLive) drawNode(zoomFallbackCtx, surfaceCanvas, zl.top);
    }

    // Pre-warm adjacent frames on settle. A frame starts building them only in its first few
    // milliseconds and leaves the rest to the next frames: building them all at once made the frame after
    // a stop take 15-30 ms, a hitch when scrolling went on right then.
    const prewarmEnd = t0 + PREWARM_MS;
    if (!more && !zooming && !recentlyPanning && scale > 0.25 && tierScale !== undefined && performance.now() < prewarmEnd) {
      const pad = Math.min(AROUND_PAN / scale, Math.max(page.w, page.h));
      const aroundBox: Box = { x: page.x - pad, y: page.y - pad, w: page.w + 2 * pad, h: page.h + 2 * pad };
      const aroundFrames = reachSpatial.queryRect(aroundBox);
      const vcx = page.x + page.w / 2;
      const vcy = page.y + page.h / 2;
      aroundFrames.sort((a, b) => {
        const ra = bounds.reach.get(a.id);
        const rb = bounds.reach.get(b.id);
        const da = ra ? Math.hypot(ra.x + ra.w / 2 - vcx, ra.y + ra.h / 2 - vcy) : Infinity;
        const db = rb ? Math.hypot(rb.x + rb.w / 2 - vcx, rb.y + rb.h / 2 - vcy) : Infinity;
        return da - db;
      });
      for (const top of aroundFrames) {
        const reach = bounds.reach.get(top.id);
        if (!reach || overlaps(reach, page) || isLiveFrame(top)) continue;
        if (descendantCount(top) > DENSE_FRAME_DESCENDANTS) continue;
        const rw = Math.ceil((reach.w + 2) * tierScale);
        const rh = Math.ceil((reach.h + 2) * tierScale);
        if (rw > frameCache.maxTextureSize || rh > frameCache.maxTextureSize) continue;
        const imgKey = frameCache.imageKeyFor(top);
        const picKey = `${hasShaders(top) ? shaders!.scale : 0}|${hasBrowser(top) ? pagesVersion : 0}|${hasPictures(top) ? imgKey : 0}`;
        const mipKey = `${picKey}|${dpr}`;
        if (frameCache.getMip(top, tierScale, mipKey)) continue;
        if (performance.now() >= prewarmEnd) {
          prewarmLeft = true;
          break;
        }
        frameCache.buildMip(ck, makeOffscreen, top, reach, tierScale, mipKey, picKey, context);
        built++;
      }
    }
  }

  surfaceCanvas.restore();
  releasePaint(ck, blitPaint);

  const tPainted = performance.now();
  frameCache.evict();

  const visiblePending = visibleImgUrls.size > 0 && pictureStore.hasPendingFor(visibleImgUrls);
  const doneNow = !more && !zooming && !recentlyPanning && !hasLoading && !visiblePending && !pictureNews.size;

  const tComposed = performance.now();
  spent = {
    paint: Math.max(spent.paint, tPainted - t0),
    compose: Math.max(spent.compose, tComposed - tPainted),
    painted: Math.max(spent.painted, built),
  };

  if (doneNow) settled = { key: viewKey, version: frameCache.version };
  return more || zooming || hasLoading || visiblePending;
}

/** How many tiles in view showed the bare canvas in the last frame. */
let bare = 0;
/** The longest a frame spent painting and compositing since last asked (canvasState), in ms. */
let spent = { paint: 0, compose: 0, painted: 0 };
/** The last frame whose view was whole and settled. */
let settled: { key: string; version: number } | undefined;

function drawContext(s: Scene, bounds: Bounds, reachSpatial: SpatialIndex<TreeNode>): DrawContext {
  const { ck } = engine;
  const spatialFn = (parent: TreeNode) => childSpatialIndex(bounds, parent, bounds.reach as BoxLookup);
  const context: DrawContext = {
    ck,
    text: engine.text,
    vars: s.vars,
    boxes: s.boxes,
    assets,
    pictures: pictureStore!.get,
    pages: pageImage,
    scripts: scriptOutput,
    shaders: shaders!,
    spatial: spatialFn,
    surface: (w, h) =>
      surface?.makeSurface({
        width: Math.max(1, Math.min(frameCache.maxTextureSize, w)),
        height: Math.max(1, Math.min(frameCache.maxTextureSize, h)),
        colorType: ck.ColorType.RGBA_8888,
        alphaType: ck.AlphaType.Premul,
        colorSpace: ck.ColorSpace.SRGB,
      }) ?? null,
  };
  // What's behind a node: the page drawn into a picture of its box, up to the node (spatially culled).
  context.backdrop = (node, box) => {
    const under = moving.ids.filter((id) => id !== node.id && overlapsOwn(bounds, id, box)).map((id) => moving.clocks.get(id) ?? 0);
    const key = `${sceneCount}|${box.x},${box.y},${box.w},${box.h}|${shaders!.scale}|${under.join(",")}`;
    const known = behind.get(node.id);
    if (known?.key === key) return known.image;
    known?.image?.delete();
    const image = offscreen(
      ck,
      box,
      shaders!.scale,
      (o) => {
        const stop = { id: node.id, hit: false };
        for (const frame of reachSpatial.queryRect(box)) {
          drawNode({ ...context, scale: shaders!.scale, stop, cull: { rect: box, reach: (id) => bounds.reach.get(id) } }, o, frame);
        }
      },
      context.surface,
    );
    behind.set(node.id, { key, image });
    return image;
  };
  return context;
}

const overlapsOwn = (b: Bounds, id: string, box: Box) => {
  const own = b.own.get(id);
  return !!own && overlaps(own, box);
};

/** The selection's moving shaders: which they are, their clocks, and the frames they damage. */
function animate(s: Scene, bounds: Bounds, now: number): void {
  const ids: string[] = [];
  const tops = new Set<string>();
  const sel = store.get().selection;
  // Nothing selected and nothing moving: no shader moves, and the tree needn't be walked.
  if (!sel.length && !moving.ids.length && !moving.tops.size) return;
  const ext = s as SceneWithExtras;
  const visited = new Set<string>();
  const walkSubtree = (n: TreeNode, topId: string) => {
    if (visited.has(n.id)) return;
    visited.add(n.id);
    if (readsTime(n)) (ids.push(n.id), tops.add(topId));
    for (let i = 0; i < n.children.length; i++) walkSubtree(n.children[i]!, topId);
  };
  if (shaders && sel.length) {
    if (ext.index?.byId && ext.index.topOf) {
      for (const id of sel) {
        const node = ext.index.byId.get(id);
        const top = ext.index.topOf.get(id);
        if (!node || !top || !hasShaders(top)) continue;
        walkSubtree(node, top.id);
      }
    } else {
      const selSet = new Set(sel);
      const walkFallback = (n: TreeNode, topId: string, inside: boolean) => {
        const here = inside || selSet.has(n.id);
        if (here && readsTime(n)) (ids.push(n.id), tops.add(topId));
        for (let i = 0; i < n.children.length; i++) walkFallback(n.children[i]!, topId, here);
      };
      for (const top of s.tree.children) {
        if (hasShaders(top)) walkFallback(top, top.id, false);
      }
    }
  }
  for (const id of moving.tops) if (!tops.has(id)) frameCache.invalidateTop(id);
  const started = !moving.ids.length && ids.length;
  moving.ids = ids;
  moving.tops = tops;
  if (!ids.length) return;
  if (started) moving.last = now;
  moving.owed += now - moving.last;
  moving.last = now;
  const reach = ids.map((id) => bounds.reach.get(id)).filter((b): b is Box => !!b);
  const page = { x: view.x, y: view.y, w: el.width / (view.zoom * (devicePixelRatio || 1)), h: el.height / (view.zoom * (devicePixelRatio || 1)) };
  if (!reach.some((r) => overlaps(r, page))) return;
  for (const id of ids) moving.clocks.set(id, (moving.clocks.get(id) ?? 0) + moving.owed / 1000);
  moving.owed = 0;
  const dmg = withBehind(reach, bounds);
  for (const id of tops) frameCache.invalidateTop(id, dmg);
  frameCache.invalidateChunks(dmg);
}

/** Whether a node has a shader that reads the time. */
function readsTime(n: TreeNode): boolean {
  if (!shaders) return false;
  const urls = [...list(n.props.fill), ...list(n.props.effect)].filter((f): f is { type: "shader"; url: string } => !!f && typeof f === "object" && (f as { type?: string }).type === "shader" && !!(f as { url?: string }).url);
  return urls.some((f) => shaders!.readsTime(f.url));
}
const list = (v: unknown): unknown[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/** A frame an agent is building: a blue-violet tint growing towards the bottom, a slow sheen, a blue outline. */
function drawGenerating(canvas: Canvas, b: Box | undefined) {
  if (!b) return;
  const { ck } = engine;
  const [x, y] = toScreen(b.x, b.y);
  const w = b.w * view.zoom;
  const h = b.h * view.zoom;
  const rect = ck.XYWHRect(x, y, w, h);
  const paint = acquirePaint(ck);
  const tint = ck.Shader.MakeLinearGradient([x, y], [x, y + h], [ck.Color4f(...LIVE_RGB, 0), ck.Color4f(...LIVE_RGB, LIVE_TINT)], null, ck.TileMode.Clamp);
  paint.setShader(tint);
  canvas.drawRect(rect, paint);
  tint.delete();
  // The sheen: a soft light band crossing the frame diagonally every couple of seconds.
  const span = w + h;
  const at = x - h + ((performance.now() / 2400) % 1) * (span + h);
  const sheen = ck.Shader.MakeLinearGradient(
    [at, y],
    [at + h * 0.6, y + h * 0.6],
    [ck.Color4f(1, 1, 1, 0), ck.Color4f(1, 1, 1, 0.12), ck.Color4f(1, 1, 1, 0)],
    [0, 0.5, 1],
    ck.TileMode.Decal,
  );
  canvas.save();
  canvas.clipRect(rect, ck.ClipOp.Intersect, true);
  paint.setShader(sheen);
  canvas.drawRect(rect, paint);
  canvas.restore();
  sheen.delete();
  paint.setShader(null);
  paint.setStyle(ck.PaintStyle.Stroke);
  paint.setStrokeWidth(2);
  paint.setColor(ck.parseColorString(LIVE));
  canvas.drawRect(ck.XYWHRect(Math.round(x) - 1, Math.round(y) - 1, Math.round(w) + 2, Math.round(h) + 2), paint);
  releasePaint(ck, paint);
}

/** A frame's label above its top-left corner: blue while it is selected or pointed at, a component's or copy's in its own colour. */
function drawLabel(canvas: Canvas, f: TreeNode, b: Box | undefined, lit: boolean) {
  if (!b) return;
  const [x, y] = toScreen(b.x, b.y);
  if (f.props.placeholder) {
    drawSparkle(canvas, x + 6, y - LABEL_SIZE / 2 - 9);
    canvas.drawParagraph(labelParagraph(f, b, LIVE), x + SPARKLE_W, y - LABEL_SIZE - 8);
    return;
  }
  const kind = kindOf(f);
  const colour = kind === "main" ? MAIN_COLOUR : kind === "instance" ? COPY_COLOUR : lit ? sel() : label();
  if (kind === "main" || kind === "instance") drawKindIcon(canvas, kind === "main" ? "component" : "diamond", colour, x, y - LABEL_LIFT + LABEL_SIZE / 2);
  if (labelText(f)) canvas.drawParagraph(labelParagraph(f, b, colour), x + leadOf(f), y - LABEL_LIFT);
}

/** A component's icon (four diamonds) or a copy's (one diamond): the shape 12px across, its left edge at x, centred on cy. */
function drawKindIcon(canvas: Canvas, name: string, colour: string, x: number, cy: number) {
  const { ck } = engine;
  const path = iconPath(ck, name);
  if (!path) return;
  // Lucide's shapes leave 2 of their 24 units clear on each side.
  const box = (KIND_ICON * ICON_GRID) / (ICON_GRID - 4);
  const k = box / ICON_GRID;
  const paint = acquirePaint(ck);
  paint.setStyle(ck.PaintStyle.Stroke);
  paint.setStrokeWidth(ICON_LINE);
  paint.setStrokeCap(ck.StrokeCap.Round);
  paint.setStrokeJoin(ck.StrokeJoin.Round);
  paint.setColor(ck.parseColorString(colour));
  canvas.save();
  canvas.translate(x + 2 - 2 * k, cy - box / 2 + 2);
  canvas.scale(k, k);
  canvas.drawPath(path, paint);
  canvas.restore();
  releasePaint(ck, paint);
}

/** The sparkle before "Generating": a four-point star with a small one above it. */
function drawSparkle(canvas: Canvas, cx: number, cy: number) {
  const { ck } = engine;
  const star = (x: number, y: number, r: number) => {
    const k = r * 0.28;
    return [x, y - r, x + k, y - k, x + r, y, x + k, y + k, x, y + r, x - k, y + k, x - r, y, x - k, y - k];
  };
  const paint = acquirePaint(ck);
  paint.setColor(ck.parseColorString(LIVE));
  for (const pts of [star(cx, cy + 1, 5), star(cx + 5, cy - 4, 2.5)]) {
    const path = new ck.PathBuilder().addPolygon(pts, true).detachAndDelete();
    canvas.drawPath(path, paint);
    path.delete();
  }
  releasePaint(ck, paint);
}

function outline(canvas: Canvas, b: Box | undefined, look: { color: string; dashed: boolean } = { color: sel(), dashed: false }) {
  if (!b) return;
  const { ck } = engine;
  const [x, y] = toScreen(b.x, b.y);
  const paint = acquirePaint(ck);
  paint.setColor(ck.parseColorString(look.color));
  paint.setStyle(ck.PaintStyle.Stroke);
  paint.setStrokeWidth(1);
  // A copy's dashes: 4 on, 3 off (capture 39).
  const dash = look.dashed ? ck.PathEffect.MakeDash([4, 3], 0) : null;
  if (dash) paint.setPathEffect(dash);
  canvas.drawRect(ck.XYWHRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(b.w * view.zoom), Math.round(b.h * view.zoom)), paint);
  paint.setPathEffect(null);
  dash?.delete();
  releasePaint(ck, paint);
}

/**
 * The selection: each selected node outlined, and around them all (or the one node) corner handles,
 * the size pill and, for a top-level frame, the badge. A rectangle also gets its corner-radius handles.
 */
function drawSelection(canvas: Canvas, s: Scene, ids: string[]) {
  const b = unionBox(s.boxes, ids);
  if (!b) return;
  const { ck } = engine;
  // While moving, Pen shows the moved nodes bare (capture 35).
  if (overlay.moving) return;
  const look = accent(s, ids);
  if (ids.length > 1) for (const id of ids) outline(canvas, s.boxes.get(id), accent(s, [id]));
  outline(canvas, b, look);
  if (overlay.editing) return;
  const tree = s.tree;
  const id = ids.length === 1 ? ids[0]! : undefined;
  const [x, y] = toScreen(b.x, b.y);
  const w = b.w * view.zoom;
  const h = b.h * view.zoom;
  const fill = acquirePaint(ck);
  const stroke = acquirePaint(ck);
  stroke.setStyle(ck.PaintStyle.Stroke);
  stroke.setStrokeWidth(1);
  stroke.setColor(ck.parseColorString(look.color));
  // Corner handles, and a rectangle's corner-radius handles inside them.
  fill.setColor(ck.WHITE);
  if (!overlay.resizing) {
    for (const [hx, hy] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]] as const) {
      const r = ck.XYWHRect(Math.round(hx - HANDLE / 2) + 0.5, Math.round(hy - HANDLE / 2) + 0.5, HANDLE - 1, HANDLE - 1);
      canvas.drawRect(r, fill);
      canvas.drawRect(r, stroke);
    }
    const node = id ? nodeIn(s, id) : undefined;
    if (node?.type === "rectangle" || node?.type === "frame") {
      for (const [hx, hy] of radiusHandles({ x, y, w, h })) {
        canvas.drawCircle(hx, hy, RADIUS_HANDLE / 2, fill);
        canvas.drawCircle(hx, hy, RADIUS_HANDLE / 2, stroke);
      }
    }
  }

  drawPill(canvas, b, look.color);
  fill.setColor(ck.parseColorString(look.color));
  // A selected top-level frame shows a small badge outside its top-right corner.
  if (id && !overlay.resizing && isTopLevel(tree, id)) {
    const bx = Math.round(x + w + 7);
    const by = Math.round(y + 7);
    canvas.drawRRect(ck.RRectXY(ck.XYWHRect(bx, by, BADGE, BADGE), 4, 4), fill);
    const star = acquirePaint(ck);
    star.setColor(ck.WHITE);
    star.setStyle(ck.PaintStyle.Stroke);
    star.setStrokeWidth(1.5);
    const cx = bx + BADGE / 2;
    const cy = by + BADGE / 2;
    for (const a of [0, 60, 120]) {
      const r = (a * Math.PI) / 180;
      canvas.drawLine(cx - Math.sin(r) * 4, cy - Math.cos(r) * 4, cx + Math.sin(r) * 4, cy + Math.cos(r) * 4, star);
    }
    releasePaint(ck, star);
  }
  releasePaint(ck, fill);
  releasePaint(ck, stroke);
}

// ---- Prototype links -------------------------------------------------------------------------------
const LINK_GAP = 14;
const LINK_DOT = 6;

/** The link handle (screen coordinates), in Prototype mode: just outside the right edge of the one selected node. Dragged onto a frame, it links the node there. */
export function linkHandle(s: Scene, ids: string[]): [number, number] | null {
  const st = store.get();
  if (st.mode !== "prototype" || ids.length !== 1 || overlay.editing || overlay.moving || overlay.resizing || st.tool !== "move") return null;
  const b = s.boxes.get(ids[0]!);
  if (!b) return null;
  const [x, y] = toScreen(b.x, b.y);
  return [x + b.w * view.zoom + LINK_GAP, y + (b.h * view.zoom) / 2];
}

/**
 * The selection's prototype links as arrows to the frames they lead to (from the selected nodes and
 * what is inside them), the link handle, and a link being dragged out of it.
 */
function drawLinks(canvas: Canvas, s: Scene, ids: string[]) {
  const { ck } = engine;
  const stroke = new ck.Paint();
  stroke.setAntiAlias(true);
  stroke.setStyle(ck.PaintStyle.Stroke);
  stroke.setStrokeWidth(1.5);
  stroke.setColor(ck.parseColorString(sel()));
  const fill = new ck.Paint();
  fill.setAntiAlias(true);
  fill.setColor(ck.parseColorString(sel()));
  const screenBox = (b: Box) => {
    const [x, y] = toScreen(b.x, b.y);
    return { x, y, w: b.w * view.zoom, h: b.h * view.zoom };
  };
  /** A curve from (x1, y1) to (x2, y2), leaving and arriving sideways, with an arrowhead at the end. */
  const arrow = (x1: number, y1: number, x2: number, y2: number, out: 1 | -1, into: 1 | -1) => {
    const pull = Math.max(30, Math.abs(x2 - x1) / 2);
    const path = new ck.PathBuilder().moveTo(x1, y1).cubicTo(x1 + out * pull, y1, x2 - into * pull, y2, x2, y2).detachAndDelete();
    canvas.drawPath(path, stroke);
    path.delete();
    canvas.drawCircle(x1, y1, 3, fill);
    const head = new ck.PathBuilder().addPolygon([x2, y2, x2 - into * 8, y2 - 4.5, x2 - into * 8, y2 + 4.5], true).detachAndDelete();
    canvas.drawPath(head, fill);
    head.delete();
  };
  if (!overlay.moving && !overlay.resizing) {
    const roots = ids.map((id) => nodeIn(s, id)).filter((n): n is TreeNode => !!n);
    for (const link of linksFrom(roots)) {
      // Overlays and swaps dashed; going to a frame solid.
      const dash = link.action === "navigate" ? null : ck.PathEffect.MakeDash([5, 4], 0);
      stroke.setPathEffect(dash);
      const from = s.boxes.get(link.from);
      const to = s.boxes.get(link.to);
      if (!from || !to || link.from === link.to) {
        dash?.delete();
        continue;
      }
      const a = screenBox(from);
      const b = screenBox(to);
      // Out of the side facing the frame, into the frame's near side, level where they overlap.
      const right = b.x + b.w / 2 >= a.x + a.w / 2;
      const x1 = right ? a.x + a.w : a.x;
      const y1 = a.y + a.h / 2;
      const x2 = right ? b.x : b.x + b.w;
      const y2 = Math.min(b.y + b.h - 12, Math.max(b.y + 12, y1));
      arrow(x1, y1, x2, y2, right ? 1 : -1, right ? 1 : -1);
      stroke.setPathEffect(null);
      dash?.delete();
    }
  }
  const drag = overlay.link;
  if (drag) {
    const from = s.boxes.get(drag.from);
    const target = drag.target ? s.boxes.get(drag.target) : undefined;
    if (target) {
      const t = screenBox(target);
      stroke.setStrokeWidth(2);
      canvas.drawRect(ck.XYWHRect(t.x, t.y, t.w, t.h), stroke);
      stroke.setStrokeWidth(1.5);
    }
    if (from) {
      const a = screenBox(from);
      const [x2, y2] = toScreen(drag.to.x, drag.to.y);
      const x1 = a.x + a.w + LINK_GAP;
      const y1 = a.y + a.h / 2;
      arrow(x1, y1, x2, y2, 1, x2 >= x1 ? 1 : -1);
    }
  }
  const handle = drag ? null : linkHandle(s, ids);
  if (handle) {
    const [hx, hy] = handle;
    canvas.drawCircle(hx, hy, LINK_DOT, fill);
    const plus = new ck.Paint();
    plus.setAntiAlias(true);
    plus.setColor(ck.WHITE);
    plus.setStyle(ck.PaintStyle.Stroke);
    plus.setStrokeWidth(1.5);
    canvas.drawLine(hx - 3, hy, hx + 3, hy, plus);
    canvas.drawLine(hx, hy - 3, hx, hy + 3, plus);
    plus.delete();
  }
  stroke.delete();
  fill.delete();
}

/** The size pill ("764 × 270"), centred below a box (page coordinates). */
function drawPill(canvas: Canvas, b: Box, color = sel()) {
  const { ck } = engine;
  const [x, y] = toScreen(b.x, b.y);
  const label = uiText(`${Math.round(b.w)} × ${Math.round(b.h)}`, 12, color === sel() ? theme().onSelect : "#ffffff");
  layoutUiPara(label, 10000);
  const pw = Math.ceil(label.getMaxIntrinsicWidth()) + 12;
  const px = Math.round(x + (b.w * view.zoom) / 2 - pw / 2);
  const py = Math.round(y + b.h * view.zoom + PILL_GAP);
  const fill = acquirePaint(ck);
  fill.setColor(ck.parseColorString(color));
  canvas.drawRRect(ck.RRectXY(ck.XYWHRect(px, py, pw, PILL_H), 4, 4), fill);
  canvas.drawParagraph(label, px + 6, py + (PILL_H - label.getHeight()) / 2);
  releasePaint(ck, fill);
}

/** Where a rectangle's corner-radius handles sit (screen coordinates), when it is big enough to show them. */
export function radiusHandles(r: Box): [number, number][] {
  const inset = RADIUS_INSET;
  if (r.w < inset * 4 || r.h < inset * 4) return [];
  return [[r.x + inset, r.y + inset], [r.x + r.w - inset, r.y + inset], [r.x + inset, r.y + r.h - inset], [r.x + r.w - inset, r.y + r.h - inset]];
}

/** The selection box, snapping guides, drop line, dragged outlines and the shape being drawn. */
function drawOverlay(canvas: Canvas, s: Scene) {
  const { ck } = engine;
  const paint = acquirePaint(ck);
  const rect = (b: Box) => {
    const [x, y] = toScreen(b.x, b.y);
    return ck.XYWHRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(b.w * view.zoom), Math.round(b.h * view.zoom));
  };
  if (overlay.marquee) {
    paint.setColor(ck.Color4f(...theme().selectRgb, 0.12));
    canvas.drawRect(rect(overlay.marquee), paint);
    paint.setStyle(ck.PaintStyle.Stroke);
    paint.setColor(ck.parseColorString(sel()));
    canvas.drawRect(rect(overlay.marquee), paint);
    paint.setStyle(ck.PaintStyle.Fill);
  }
  paint.setStyle(ck.PaintStyle.Stroke);
  paint.setStrokeWidth(1);
  paint.setColor(ck.parseColorString(sel()));
  for (const g of overlay.ghosts) canvas.drawRect(rect(g), paint);
  if (overlay.draft) canvas.drawRect(rect(overlay.draft), paint);
  if (overlay.drop) {
    paint.setStrokeWidth(2);
    const [x1, y1] = toScreen(overlay.drop.x1, overlay.drop.y1);
    const [x2, y2] = toScreen(overlay.drop.x2, overlay.drop.y2);
    canvas.drawLine(x1, y1, x2, y2, paint);
  }
  // Snapping guides: red lines with a small cross at each end (capture 35).
  paint.setStrokeWidth(1);
  paint.setColor(ck.parseColorString(theme().guide));
  for (const g of overlay.guides) {
    const [x1, y1] = toScreen(g.x1, g.y1);
    const [x2, y2] = toScreen(g.x2, g.y2);
    const [ax, ay, bx, by] = [Math.round(x1) + 0.5, Math.round(y1) + 0.5, Math.round(x2) + 0.5, Math.round(y2) + 0.5];
    canvas.drawLine(ax, ay, bx, by, paint);
    for (const [cx, cy] of [[ax, ay], [bx, by]]) {
      canvas.drawLine(cx! - 2, cy! - 2, cx! + 2, cy! + 2, paint);
      canvas.drawLine(cx! - 2, cy! + 2, cx! + 2, cy! - 2, paint);
    }
  }
  if (overlay.draft) drawPill(canvas, overlay.draft);
  // A browser page in use: a green outline with a soft glow (as in Pen).
  const live = store.get().browserLive;
  const liveBox = live ? s.boxes.get(live) : undefined;
  if (liveBox) {
    const [x, y] = toScreen(liveBox.x, liveBox.y);
    const r = ck.XYWHRect(x, y, liveBox.w * view.zoom, liveBox.h * view.zoom);
    const rr = ck.RRectXY(r, 16 * view.zoom, 16 * view.zoom);
    paint.setStyle(ck.PaintStyle.Stroke);
    const glow = ck.MaskFilter.MakeBlur(ck.BlurStyle.Outer, 8, true);
    paint.setMaskFilter(glow);
    paint.setStrokeWidth(4);
    paint.setColor(ck.Color4f(0, 199 / 255, 135 / 255, 0.35));
    canvas.drawRRect(rr, paint);
    paint.setMaskFilter(null);
    glow.delete();
    paint.setStrokeWidth(1.5);
    paint.setColor(ck.parseColorString(SCRIPT_GREEN));
    canvas.drawRRect(rr, paint);
  }
  // The path being drawn with the pen: its segments, a line on to the pointer, and its points.
  if (overlay.pen) {
    const pts = overlay.pen.points;
    paint.setStyle(ck.PaintStyle.Stroke);
    paint.setStrokeWidth(1);
    paint.setColor(ck.parseColorString(sel()));
    const at = (q: { x: number; y: number }) => toScreen(q.x, q.y);
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1]!, pts[i]!];
      const b0 = new ck.PathBuilder();
      b0.moveTo(...at(a)).cubicTo(...at(a.out ?? a), ...at(b.in ?? b), ...at(b));
      const seg = b0.detachAndDelete();
      canvas.drawPath(seg, paint);
      seg.delete();
    }
    const last = pts.at(-1);
    if (last && overlay.pen.cursor) {
      // On to the pointer: curving away along the last point's handle, if it has one.
      const b1 = new ck.PathBuilder();
      b1.moveTo(...at(last)).cubicTo(...at(last.out ?? last), ...at(overlay.pen.cursor), ...at(overlay.pen.cursor));
      const next = b1.detachAndDelete();
      canvas.drawPath(next, paint);
      next.delete();
    }
    // The last point's handles: lines out to small diamonds.
    if (last?.in && last.out) {
      for (const h of [last.in, last.out]) {
        canvas.drawLine(...at(last), ...at(h), paint);
        const [hx, hy] = at(h);
        const d = new ck.PathBuilder();
        d.moveTo(hx, hy - 3.5).lineTo(hx + 3.5, hy).lineTo(hx, hy + 3.5).lineTo(hx - 3.5, hy).close();
        const diamond = d.detachAndDelete();
        paint.setStyle(ck.PaintStyle.Fill);
        paint.setColor(ck.parseColorString("#ffffff"));
        canvas.drawPath(diamond, paint);
        paint.setStyle(ck.PaintStyle.Stroke);
        paint.setColor(ck.parseColorString(sel()));
        canvas.drawPath(diamond, paint);
        diamond.delete();
      }
    }
    for (const q of pts) {
      const [x, y] = at(q);
      paint.setStyle(ck.PaintStyle.Fill);
      paint.setColor(ck.parseColorString("#ffffff"));
      canvas.drawCircle(x, y, 3.5, paint);
      paint.setStyle(ck.PaintStyle.Stroke);
      paint.setColor(ck.parseColorString(sel()));
      canvas.drawCircle(x, y, 3.5, paint);
    }
  }
  releasePaint(ck, paint);
  if (overlay.editing) drawTextEditing(canvas, s);
}

function drawCursor(canvas: Canvas, c: Cursor) {
  const { ck } = engine;
  const now = performance.now();
  const alpha = Math.min(1, (now - c.since) / 200);
  const at = cursorAt(c, now);
  // At rest it wobbles by a pixel or two, as Pen's does (each agent's a little out of step).
  const [sx, sy] = toScreen(at.x, at.y);
  const x = sx + Math.sin(now / 650 + c.since) * 1.5;
  const y = sy + Math.sin(now / 830 + 1 + c.since) * 1.5;
  const paint = acquirePaint(ck);
  const [r, g, b] = colorOf(c.color, {});
  paint.setColor(ck.Color4f(r, g, b, alpha));
  const path = new ck.PathBuilder().addPolygon([x, y, x + 4, y + 16, x + 7.5, y + 9.5, x + 14, y + 7], true).detachAndDelete();
  canvas.drawPath(path, paint);
  path.delete();
  const label = uiText(c.name, 11, "#ffffff", 600);
  layoutUiPara(label, 200);
  const w = Math.ceil(label.getMaxIntrinsicWidth()) + 10;
  canvas.drawRRect(ck.RRectXY(ck.XYWHRect(x + 12, y + 14, w, 17), 3, 3), paint);
  canvas.drawParagraph(label, x + 17, y + 15);
  releasePaint(ck, paint);
}

function drawHighlight(canvas: Canvas, s: Scene) {
  const h = highlighted;
  if (!h) return;
  const age = performance.now() - h.since;
  if (age > HIGHLIGHT_MS) {
    highlighted = undefined;
    return;
  }
  const { ck } = engine;
  const alpha = Math.max(0, Math.min(1, age / 200, (HIGHLIGHT_MS - age) / 600));
  const [r, g, b] = colorOf(HIGHLIGHT_COLOUR, {});
  const line = new ck.Paint();
  line.setAntiAlias(true);
  line.setStyle(ck.PaintStyle.Stroke);
  line.setStrokeWidth(2);
  line.setColor(ck.Color4f(r, g, b, alpha));
  const fill = new ck.Paint();
  fill.setAntiAlias(true);
  fill.setColor(ck.Color4f(r, g, b, 0.08 * alpha));
  let first: { x: number; y: number } | undefined;
  for (const id of h.ids) {
    const box = s.boxes.get(id);
    if (!box) continue;
    const [x, y] = toScreen(box.x, box.y);
    const rect = ck.RRectXY(ck.XYWHRect(x - 3, y - 3, box.w * view.zoom + 6, box.h * view.zoom + 6), 4, 4);
    canvas.drawRRect(rect, fill);
    canvas.drawRRect(rect, line);
    first ??= { x: x - 3, y: y - 3 };
  }
  if (first) {
    // Who pointed, and why, on a tab above the first element.
    const label = uiText(h.note ? `${h.who}: ${h.note}` : h.who, 12, "#18181b", 600);
    label.layout(360);
    const w = Math.ceil(Math.min(360, label.getMaxIntrinsicWidth())) + 14;
    const lh = Math.ceil(label.getHeight()) + 8;
    const tab = new ck.Paint();
    tab.setAntiAlias(true);
    tab.setColor(ck.Color4f(r, g, b, alpha));
    canvas.drawRRect(ck.RRectXY(ck.XYWHRect(first.x, first.y - lh - 4, w, lh), 4, 4), tab);
    canvas.drawParagraph(label, first.x + 7, first.y - lh);
    // The paragraph is the text cache's: not ours to delete.
    tab.delete();
  }
  line.delete();
  fill.delete();
}

// ---- Input ----------------------------------------------------------------------------------------
function wheel(e: WheelEvent, offsetX: number, offsetY: number): void {
  e.preventDefault();
  // Over a page in use, the wheel scrolls the page.
  const live = store.get().browserLive;
  const box = live ? currentScene()?.boxes.get(live) : undefined;
  if (live && box && !e.ctrlKey && !e.metaKey) {
    const [px, py] = toPage(offsetX, offsetY);
    if (px >= box.x && px <= box.x + box.w && py >= box.y && py <= box.y + box.h) {
      bridge.browser.input(live, { type: "mouseWheel", x: Math.round(px - box.x), y: Math.round(py - box.y), deltaX: -e.deltaX, deltaY: -e.deltaY });
      return;
    }
  }
  const { wheelZooms, invertZoom } = getSettings();
  // Ctrl/⌘ + wheel always zooms; the plain wheel zooms only when that setting is on.
  if (e.ctrlKey || e.metaKey || wheelZooms) {
    const dy = invertZoom ? -e.deltaY : e.deltaY;
    setZoom(view.zoom * Math.exp(-dy * 0.01), offsetX, offsetY);
  } else {
    panBy((e.shiftKey ? e.deltaY : e.deltaX) / view.zoom, (e.shiftKey ? 0 : e.deltaY) / view.zoom);
    pannedAt = performance.now();
    settled = undefined;
    schedule();
  }
}

/**
 * For things laid over the canvas that move with it (comment pins): a wheel over one pans or zooms the
 * canvas as over the canvas itself. Without it, scrolling stalled for as long as a pin slid under the
 * pointer.
 */
export function wheelOnCanvas(e: WheelEvent): void {
  if (!el) return;
  const r = el.getBoundingClientRect();
  wheel(e, e.clientX - r.left, e.clientY - r.top);
}

export function attach(canvasEl: HTMLCanvasElement): () => void {
  el = canvasEl;
  makeSurface();
  startLivePages(schedule);
  const onResize = () => (makeSurface(), schedule());
  const onWheel = (e: WheelEvent) => wheel(e, e.offsetX, e.offsetY);
  addEventListener("resize", onResize);
  el.addEventListener("wheel", onWheel, { passive: false });
  const unsub = store.subscribe(schedule);
  const unwatchTheme = watchTheme();
  // A whole picture a shader samples has been fetched: shaders are drawn again.
  const unwatchPictures = pictureBytes.onArrive(() => (shadersVersion++, schedule()));
  schedule();
  return () => {
    unsub();
    unwatchTheme();
    unwatchPictures();
    removeEventListener("resize", onResize);
    el.removeEventListener("wheel", onWheel);
  };
}

let lastVisibleImgUrls = new Set<string>();

/** For benchmarks and headless checks (scripts/bench-volume.ts): the view, and how the pictures are coming. */
export function canvasState(reset = false) {
  const took = spent;
  if (reset) spent = { paint: 0, compose: 0, painted: 0 };
  const fc = frameCache.stats;
  const visiblePending = lastVisibleImgUrls.size > 0 && !!pictureStore?.hasPendingFor(lastVisibleImgUrls);
  return {
    spent: took,
    view: { ...view },
    size: el ? { width: el.clientWidth, height: el.clientHeight } : undefined,
    settled: !!settled && !visiblePending && !pictureNews.size,
    tiles: fc.mips + fc.chunks + fc.frameTiles,
    bare,
    pictures: pictureStore?.stats,
  };
}

/** Sets the view directly (headless checks reproduce a capture's view this way). */
export function setView(x: number, y: number, zoom: number): void {
  fitted = true;
  Object.assign(view, { x, y, zoom });
  zoomedAt = -Infinity;
  pannedAt = -Infinity;
  settled = undefined;
  store.set({ zoom });
  schedule();
}
