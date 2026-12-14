// The design canvas: draws the document with CanvasKit, plus the editor's overlays (frame names,
// hover and selection outlines, size pill, agent cursor), and handles panning, zooming and selecting.
import type { Canvas, Image, SkPicture, Surface } from "canvaskit-wasm";
import { drawNode, offscreen, type DrawContext } from "../../render/draw.js";
import { damage, overlaps, sceneBounds, withBehind, type Bounds, type BoundsCache } from "../../render/damage.js";
import { TILE, Tiles, ViewComposite, tileRect, type Tile } from "./tiles.js";
import { EditorShaders } from "./shaders.js";
import { ICON_GRID, ICON_LINE, iconPath } from "../../render/icons.js";
import type { TreeNode } from "../../doc/schema.js";
import type { Box } from "../../layout/layout.js";
import { CANVAS_UI_FONT, assets, bridge, currentScene, doc, engine, pictureBytes, type Scene } from "../scene.js";
import { PictureStore } from "../picture-store.js";
import { imageFills, isLocalUrl } from "../../doc/assets.js";
import { pageImage, pagesVersion, startLivePages } from "./live-pages.js";
import { scriptOutput } from "../scripts.js";
import { store } from "../store.js";
import { overlay } from "./overlay.js";
import { index, unionBox } from "./pick.js";
import { COPY_COLOUR, MAIN_COLOUR, kindOf } from "../components.js";
import { findNode } from "../../render/screenshot.js";
import { drawTextEditing } from "./text-edit.js";
import { colorOf } from "../../doc/values.js";
import { getSettings } from "../settings.js";
import { linksFrom } from "../prototype.js";

// Overlay look, measured from the reference captures.
const SELECT = "#3d99ff";
/** A selected script's outline and size pill (measured from Pen). */
const SCRIPT_GREEN = "#00C787";
/** Frame names use the theme's muted text colour. */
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
const GUIDE = "#f24822";
const MARQUEE_RGB = [61 / 255, 153 / 255, 255 / 255] as const;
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

function makeSurface() {
  const dpr = devicePixelRatio || 1;
  el.width = Math.round(el.clientWidth * dpr);
  el.height = Math.round(el.clientHeight * dpr);
  surface?.delete();
  // Tiles live on the old surface's GPU context.
  tiles.clear();
  tileSurface?.delete();
  tileSurface = null;
  dropComposite();
  pictures = new WeakMap();
  // Pictures are textures on the old surface's GPU context too.
  pictureStore?.reset();
  for (const b of behind.values()) b.image?.delete();
  behind.clear();
  shown = undefined;
  // WebGL when the machine has a GPU; CanvasKit's software surface otherwise.
  try {
    surface = engine.ck.MakeWebGLCanvasSurface(el);
  } catch {
    surface = null;
  }
  surface ??= engine.ck.MakeSWCanvasSurface(el);
}

export const toScreen = (px: number, py: number) => [(px - view.x) * view.zoom, (py - view.y) * view.zoom] as const;
export const toPage = (sx: number, sy: number) => [view.x + sx / view.zoom, view.y + sy / view.zoom] as const;

export function setZoom(zoom: number, sx = el.clientWidth / 2, sy = el.clientHeight / 2): void {
  zoom = Math.min(32, Math.max(0.02, zoom));
  const [px, py] = toPage(sx, sy); // keep this point under the cursor
  view.zoom = zoom;
  view.x = px - sx / zoom;
  view.y = py - sy / zoom;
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
    store.set({ zoom: view.zoom });
    schedule();
    animation = k < 1 ? requestAnimationFrame(tick) : undefined;
  };
  animation = requestAnimationFrame(tick);
}

/** How much of the canvas's left side the floating panels cover (left panel + tool rail). */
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

// ---- Hit testing ----------------------------------------------------------------------------------
/** The top-level frame whose name label is at page (x, y): clicking a label selects its frame. */
export function labelAt(x: number, y: number): string | null {
  const s = currentScene();
  if (!s) return null;
  for (const f of [...s.tree.children].reverse()) {
    const b = s.boxes.get(f.id);
    if (b && labelHit(f, b, x, y)) return f.id;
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
/** Every node of a scene by id (built once per scene). */
const indexes = new WeakMap<Scene, Map<string, TreeNode>>();
function nodeIn(s: Scene, id: string): TreeNode | undefined {
  let byId = indexes.get(s);
  if (!byId) indexes.set(s, (byId = index(s.tree)));
  return byId.get(id);
}

/** The outline colour for nodes: magenta for a main component, violet (dashed for the copy itself) inside a copy. */
function accent(s: Scene, ids: string[]): { color: string; dashed: boolean } {
  // Scripts are outlined in their own green (as in Pen).
  if (ids.length && ids.every((id) => nodeIn(s, id)?.type === "script")) return { color: SCRIPT_GREEN, dashed: false };
  const kinds = new Set(ids.map((id) => kindOf(nodeIn(s, id))));
  if (kinds.size !== 1) return { color: SELECT, dashed: false };
  const [k] = kinds;
  if (k === "main") return { color: MAIN_COLOUR, dashed: false };
  if (k === "instance" || k === "part") return { color: COPY_COLOUR, dashed: k === "instance" };
  return { color: SELECT, dashed: false };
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

/** A frame's label as drawn: one line, cut with "…" to the frame's width on screen (as in Pen). */
function labelParagraph(f: TreeNode, b: Box, color: string) {
  const room = b.w * view.zoom - leadOf(f);
  return fitLabel(labelText(f), color, Math.max(LABEL_MIN_W, room));
}

function labelWidth(f: TreeNode, b: Box) {
  const text = labelText(f) ? labelParagraph(f, b, label()).getMaxIntrinsicWidth() : 0;
  return leadOf(f) + text || KIND_ICON;
}

/** `text` cut with "…" to fit `max` pixels (paragraphs are cached by the text engine; never deleted here). */
function fitLabel(text: string, color: string, max: number) {
  // Where a label is cut is kept, so a frame drawn again lays out one paragraph, not a binary search's worth.
  const key = `${color}|${Math.round(max)}|${text}`;
  const known = cuts.get(key);
  if (known !== undefined) {
    const p = uiText(known, LABEL_SIZE, color);
    p.layout(10000);
    return p;
  }
  let p = uiText(text, LABEL_SIZE, color);
  p.layout(10000);
  if (p.getMaxIntrinsicWidth() <= max) return remember(key, text, p);
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    p = uiText(text.slice(0, mid).trimEnd() + "…", LABEL_SIZE, color);
    p.layout(10000);
    if (p.getMaxIntrinsicWidth() <= max) lo = mid;
    else hi = mid - 1;
  }
  const cut = text.slice(0, lo).trimEnd() + "…";
  p = uiText(cut, LABEL_SIZE, color);
  p.layout(10000);
  return remember(key, cut, p);
}

/** Labels' cut text, by colour, room and full text (the oldest let go past a few hundred). */
const cuts = new Map<string, string>();
function remember<P>(key: string, cut: string, p: P): P {
  cuts.set(key, cut);
  if (cuts.size > 500) cuts.delete(cuts.keys().next().value!);
  return p;
}

/**
 * The canvas colour and the frame labels' colour, from the theme: read once, and again only when the
 * theme may have changed (the page's classes or styles, or the system's light or dark).
 */
let themeColours: { bg: string; label: string } | undefined;
function theme(): { bg: string; label: string } {
  themeColours ??= {
    bg: getComputedStyle(document.body).getPropertyValue("--canvas-bg").trim() || "#18181b",
    label: getComputedStyle(document.documentElement).getPropertyValue("--muted-foreground").trim() || "#a1a1aa",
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

/** How long a frame spends painting tiles before it shows what it has and asks for another. */
const BUDGET_MS = 8;
/**
 * And the most tiles it paints. The time above is what painting costs here; the GPU's share comes due
 * when the frame is put together, and an empty stretch of page (quick to paint here, hundreds of tiles
 * in the time) would cost a fifth of a second there.
 */
const MOST_TILES = 32;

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
  if (s && !fitted && s.tree.children.length) {
    fitted = true;
    zoomToFit(false);
    return draw();
  }
  let more = false;
  if (s) {
    const scale = view.zoom * dpr;
    // The view moves in whole device pixels, so tiles are drawn as painted, never resampled.
    view.x = Math.round(view.x * scale) / scale;
    view.y = Math.round(view.y * scale) / scale;
    followers.forEach((place) => place());
    more = paintTiles(s, scale, bg, t0);
    // Pictures decoded since the last frame become textures, a few milliseconds' worth.
    if (pictureStore?.pump()) more = true;
    const st = store.get();
    canvas.save();
    canvas.scale(dpr, dpr);
    for (const frame of s.tree.children) {
      if (frame.props.placeholder) drawGenerating(canvas, s.boxes.get(frame.id));
    }
    for (const frame of s.tree.children) {
      if (hasLabel(frame)) drawLabel(canvas, frame, s.boxes.get(frame.id), st.selection.includes(frame.id) || st.hover === frame.id);
    }
    if (st.hover && !st.selection.includes(st.hover) && !overlay.moving) outline(canvas, s.boxes.get(st.hover), accent(s, [st.hover]));
    drawSelection(canvas, s, st.selection);
    drawLinks(canvas, s, st.selection);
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
  else if (s?.tree.children.some((f) => f.props.placeholder)) scheduleSlow();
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

// ---- The document, in tiles (tiles.ts) ------------------------------------------------------------
/** Shader fills and effects; bumped when one has more to show (its file read, a picture decoded). */
let shaders: EditorShaders | undefined;
let shadersVersion = 0;
/** Shaders sample pictures at the zoom rounded to a power of two (re-drawn when that changes), times the screen's density. */
const shaderScale = () => (devicePixelRatio || 1) * 2 ** Math.max(-2, Math.min(2, Math.round(Math.log2(view.zoom))));

const tiles = new Tiles<Image>((i) => i.delete(), 2048);
/**
 * How far around the view tiles are painted ahead (device pixels; Pen keeps 512 around its view too),
 * and how many frames ahead of a moving view the margin is painted first.
 */
const AROUND = 512;
const LEAD_FRAMES = 12;
/** Where the view was in the last frame (device pixels, and its scale), to tell which way it is going. */
let lastView: { ox: number; oy: number; scale: number } | undefined;
/** When the zoom last changed: for this long after, it is still taken to be changing. */
let zoomedAt = -Infinity;
const ZOOM_SETTLE_MS = 150;
/** The surface tiles are painted on (on the canvas's GPU), and the scene the tiles show. */
let tileSurface: Surface | null = null;
let shown: { scene: Scene; bounds: Bounds; pages: number; shaders: number; bg: string; dpr: number } | undefined;
const boundsCache: BoundsCache = new WeakMap();
/** Each top-level frame recorded once, replayed into every tile it reaches. */
let pictures = new WeakMap<TreeNode, { key: string; picture: SkPicture }>();
/** What is behind each node with a "pencil:background" shader, kept while nothing behind it changes. */
const behind = new Map<string, { key: string; image: Image | null }>();
let sceneCount = 0;

/**
 * The document's pictures as the canvas draws them: fetched and decoded when first drawn, at the size
 * they show (picture-store.ts). What it tells of (a picture come, or bettered, or given up on) is
 * painted again in the next frame.
 */
let pictureStore: PictureStore | undefined;
const pictureNews = new Set<string>();
/** The view when pictures still waiting were last dropped, and when. */
let waitingFor = { view: "", at: 0 };
/** How often, at most, a moving view drops the pictures it no longer waits for. */
const DROP_WAITING_MS = 250;

/** The nodes that show each picture, by its url (built once per scene, when a picture has news). */
const pictureUsers = new WeakMap<Scene, Map<string, string[]>>();
function usersOf(s: Scene): Map<string, string[]> {
  let users = pictureUsers.get(s);
  if (users) return users;
  pictureUsers.set(s, (users = new Map()));
  const walk = (n: TreeNode) => {
    for (const f of [...imageFills(n.props.fill), ...imageFills(n.props.stroke)]) {
      if (!isLocalUrl(f.url)) continue;
      const list = users!.get(f.url);
      if (list) list.push(n.id);
      else users!.set(f.url, [n.id]);
    }
    n.children.forEach(walk);
  };
  walk(s.tree);
  return users;
}

const pictureTops = new WeakMap<TreeNode, boolean>();
/** Whether anything in the frame shows a picture. */
function hasPictures(n: TreeNode): boolean {
  let known = pictureTops.get(n);
  if (known === undefined) pictureTops.set(n, (known = imageFills(n.props.fill).length > 0 || imageFills(n.props.stroke).length > 0 || n.children.some(hasPictures)));
  return known;
}

/**
 * Shaders that move (Pen's way): only those of the selection and what is inside it, each on its own
 * clock; the rest are drawn still, at their clock's time. A clock moves on only once the last step is
 * on screen (its tiles painted); until then the time owed adds up and is given at once.
 */
const moving = { ids: [] as string[], tops: new Set<string>(), last: 0, owed: 0, clocks: new Map<string, number>() };

function paintTiles(s: Scene, scale: number, bg: string, t0: number): boolean {
  const { ck } = engine;
  shaders ??= new EditorShaders(ck, (url) => bridge.shaderSource(url), assets, () => (shadersVersion++, schedule()));
  shaders.scale = shaderScale();
  shaders.pixel = 1 / scale;
  shaders.time = (node) => moving.clocks.get(node.id) ?? 0;
  const dpr = devicePixelRatio || 1;
  // What changed since the tiles were painted.
  if (!shown || shown.scene !== s || shown.pages !== pagesVersion || shown.shaders !== shadersVersion || shown.bg !== bg || shown.dpr !== dpr) {
    const bounds = sceneBounds(s, boundsCache, engine.text);
    if (!shown || shown.bg !== bg || shown.dpr !== dpr || shown.shaders !== shadersVersion) {
      tiles.invalidate("all", t0);
      if (shown && shown.shaders !== shadersVersion) pictures = new WeakMap();
    } else {
      const rects = shown.scene === s ? [] : damage(shown.scene, shown.bounds, s, bounds);
      // A live page changed: its browser nodes.
      if (shown.pages !== pagesVersion) for (const id of browserNodes(s.tree)) rects.push(bounds.reach.get(id)!);
      tiles.invalidate(withBehind(rects.filter(Boolean), bounds), t0);
    }
    if (shown?.scene !== s) {
      sceneCount++;
      shaders.keepFields((id) => bounds.own.has(id));
    }
    shown = { scene: s, bounds, pages: pagesVersion, shaders: shadersVersion, bg, dpr };
  }
  const bounds = shown.bounds;
  animate(s, bounds, t0);
  const surfaceNow = surface!;
  const ox = Math.round(view.x * scale);
  const oy = Math.round(view.y * scale);
  const viewKey = `${ox},${oy},${scale},${el.width}x${el.height},${bg}`;
  pictureStore ??= new PictureStore(doc, {
    ck,
    surface: () => surface,
    fetch: (url) => bridge.pictureBytes(url),
    changed: (urls) => (urls.forEach((u) => pictureNews.add(u)), schedule()),
  });
  // The view moved on: pictures it was waiting for and hasn't begun to load are asked for again by
  // whatever is in view now, ahead of them.
  if (viewKey !== waitingFor.view && t0 - waitingFor.at > DROP_WAITING_MS) {
    waitingFor = { view: viewKey, at: t0 };
    for (const url of pictureStore.dropWaiting()) pictureNews.add(url);
  }
  // Pictures that came (or came bigger): what shows them is painted again.
  if (pictureNews.size) {
    const users = usersOf(s);
    const rects: Box[] = [];
    for (const url of pictureNews) for (const id of users.get(url) ?? []) rects.push(bounds.reach.get(id)!);
    pictureNews.clear();
    if (rects.length) {
      // What is kept of the page behind a shader may show them too.
      sceneCount++;
      tiles.invalidate(withBehind(rects.filter(Boolean), bounds), t0);
    }
  }
  // Nothing changed since the last frame that had every tile in view painted and shown: show that
  // frame's picture of the view again, without going through the tiles (only something on top moves).
  if (settled && settled.key === viewKey && settled.version === tiles.version && composite?.image) {
    surfaceNow.getCanvas().drawImage(composite.image, 0, 0, null);
    return false;
  }
  settled = undefined;
  tileSurface ??= surfaceNow.makeSurface({ width: TILE, height: TILE, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Premul, colorSpace: ck.ColorSpace.SRGB });
  if (!tileSurface) return false;
  tiles.begin();
  const page = { x: view.x, y: view.y, w: el.width / scale, h: el.height / scale };
  // While the zoom is changing, tiles are painted at the nearest whole step of it (a power of two) and
  // shown scaled; at the zoom it comes to rest on, at that zoom exactly.
  if (lastView && lastView.scale !== scale) zoomedAt = t0;
  const zooming = t0 - zoomedAt < ZOOM_SETTLE_MS;
  const paintScale = zooming ? 2 ** Math.round(Math.log2(scale)) : scale;
  const inView = tiles.inView(page, scale, !zooming || paintScale === scale);
  const toShow = paintScale === scale ? inView : tiles.inView(page, paintScale);
  const context = drawContext(s, bounds);
  // Drawn straight into a tile, at its scale: pictures no bigger than they show, nothing under half a pixel.
  const live: DrawContext = { ...context, scale: paintScale, lod: true };
  const background = ck.parseColorString(bg);
  // The margin around the view, painted once the view itself is: what comes into view next is there
  // already. First the part the view is heading for.
  const pad = AROUND / paintScale;
  const inside = new Set(toShow);
  const around = tiles.inView({ x: page.x - pad, y: page.y - pad, w: page.w + 2 * pad, h: page.h + 2 * pad }, paintScale).filter((t) => !inside.has(t));
  const moved = lastView && lastView.scale === scale ? { x: ox - lastView.ox, y: oy - lastView.oy } : { x: 0, y: 0 };
  lastView = { ox, oy, scale };
  const lead = (d: number) => Math.max(-AROUND, Math.min(AROUND, d * LEAD_FRAMES));
  const k = paintScale / scale;
  const ahead = { i: ((ox + el.width / 2 + lead(moved.x)) * k) / TILE - 0.5, j: ((oy + el.height / 2 + lead(moved.y)) * k) / TILE - 0.5 };
  let painted = 0;
  for (const t of [...tiles.toPaint(toShow), ...tiles.toPaint(around, ahead)]) {
    if (painted && (painted >= MOST_TILES || performance.now() - t0 > BUDGET_MS)) break;
    tiles.painted(t, paintTile(s, bounds, context, live, t.i, t.j, paintScale, background));
    painted++;
  }
  const tPainted = performance.now();
  const holding = tiles.commit(inView, performance.now());
  // The view put together from its tiles once (another zoom's tiles, scaled, where this zoom's aren't
  // painted yet), and drawn as one picture in every frame until a tile in it or the view itself changes.
  const view$ = viewPicture(surfaceNow, viewKey, inView, scale, ox, oy, background);
  if (view$) surfaceNow.getCanvas().drawImage(view$, 0, 0, null);
  const tComposed = performance.now();
  spent = { paint: Math.max(spent.paint, tPainted - t0), compose: Math.max(spent.compose, tComposed - tPainted), painted: Math.max(spent.painted, painted) };
  tiles.evict();
  const more = holding || zooming || inView.some((t) => t.dirty) || toShow.some((t) => t.dirty) || around.some((t) => t.dirty);
  // Tiles in view with nothing to show at their middle: neither their own picture nor one from another zoom.
  bare = 0;
  for (const t of inView) {
    if (t.image !== undefined) continue;
    const r = tileRect(t.i, t.j, scale);
    if (!tiles.coveredAt(r.x + r.w / 2, r.y + r.h / 2, scale)) bare++;
  }
  if (!more && view$ && inView.every((t) => t.image !== undefined)) settled = { key: viewKey, version: tiles.version };
  return more;
}

/** How many tiles in view showed the bare canvas in the last frame: not painted at this zoom, and none from another zoom to stand in. */
let bare = 0;
/** The longest a frame spent painting tiles and putting the view together since last asked (canvasState), in ms. */
let spent = { paint: 0, compose: 0, painted: 0 };

/** The last frame whose view was whole (every tile in it painted and shown): its view and tiles' version. */
let settled: { key: string; version: number } | undefined;

/** The whole view as one picture (on the canvas's GPU), and what it was made from. */
let composite: { surface: Surface; w: number; h: number; image: Image | null } | undefined;
const composed = new ViewComposite<Image>();

function dropComposite(): void {
  composite?.image?.delete();
  composite?.surface.delete();
  composite = undefined;
  composed.reset();
}

function viewPicture(on: Surface, key: string, inView: Tile<Image>[], scale: number, ox: number, oy: number, background: Float32Array): Image | null {
  const { ck } = engine;
  if (!composite || composite.w !== el.width || composite.h !== el.height) {
    dropComposite();
    const made = on.makeSurface({ width: el.width, height: el.height, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Premul, colorSpace: ck.ColorSpace.SRGB });
    if (!made) return null;
    composite = { surface: made, w: el.width, h: el.height, image: null };
  }
  if (composite.image && !composed.changed(key, inView)) return composite.image;
  if (!composite.image) composed.changed(key, inView);
  // Let go of the last picture first: drawing on a surface while a picture of it lives copies the surface.
  composite.image?.delete();
  composite.image = null;
  const canvas = composite.surface.getCanvas();
  canvas.clear(background);
  const paint = new ck.Paint();
  for (const t of inView) {
    if (t.image) continue;
    const r = tileRect(t.i, t.j, scale);
    const dst = ck.XYWHRect(t.i * TILE - ox, t.j * TILE - oy, TILE, TILE);
    canvas.save();
    canvas.clipRect(dst, ck.ClipOp.Intersect, false);
    for (const { level, tile } of tiles.standIns(r, scale)) {
      const k = scale / level.scale;
      canvas.drawImageRectOptions(tile.image!, ck.XYWHRect(0, 0, TILE, TILE), ck.XYWHRect(tile.i * TILE * k - ox, tile.j * TILE * k - oy, TILE * k, TILE * k), ck.FilterMode.Linear, ck.MipmapMode.None, paint);
    }
    canvas.restore();
  }
  for (const t of inView) if (t.image) canvas.drawImage(t.image, t.i * TILE - ox, t.j * TILE - oy, paint);
  paint.delete();
  composite.image = composite.surface.makeImageSnapshot();
  return composite.image;
}

/** One tile: the canvas colour, then every top-level frame reaching it. */
function paintTile(s: Scene, bounds: Bounds, context: DrawContext, live: DrawContext, i: number, j: number, scale: number, background: Float32Array): Image {
  const r = tileRect(i, j, scale);
  const c = tileSurface!.getCanvas();
  c.save();
  c.clear(background);
  c.scale(scale, scale);
  c.translate(-r.x, -r.y);
  for (const top of s.tree.children) {
    const reach = bounds.reach.get(top.id);
    if (!reach || !overlaps(reach, r)) continue;
    // A frame with a moving shader is drawn afresh (only what reaches the tile), and so is one with
    // pictures: a recording would ask for every picture in the frame, at no size in particular, and
    // be made again as each came. The rest are replayed.
    if (moving.tops.has(top.id) || hasPictures(top)) drawNode({ ...live, cull: { rect: r, reach: (id) => bounds.reach.get(id) } }, c, top);
    else c.drawPicture(pictureOf(top, context, bounds));
  }
  c.restore();
  return tileSurface!.makeImageSnapshot();
}

function pictureOf(top: TreeNode, context: DrawContext, bounds: Bounds): SkPicture {
  const { ck } = engine;
  const key = `${hasShaders(top) ? shaders!.scale : 0}|${hasBrowser(top) ? pagesVersion : 0}`;
  const known = pictures.get(top);
  if (known?.key === key) return known.picture;
  known?.picture.delete();
  const recorder = new ck.PictureRecorder();
  const reach = bounds.reach.get(top.id) ?? { x: -1e7, y: -1e7, w: 2e7, h: 2e7 };
  // With a bounds tree: a tile replays only what reaches it, not the whole frame.
  const c = recorder.beginRecording(ck.XYWHRect(reach.x - 1, reach.y - 1, reach.w + 2, reach.h + 2), true);
  drawNode(context, c, top);
  const picture = recorder.finishRecordingAsPicture();
  recorder.delete();
  pictures.set(top, { key, picture });
  return picture;
}

function drawContext(s: Scene, bounds: Bounds): DrawContext {
  const { ck } = engine;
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
    surface: (w, h) => surface?.makeSurface({ width: w, height: h, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Premul, colorSpace: ck.ColorSpace.SRGB }) ?? null,
  };
  // What's behind a node: the page drawn into a picture of its box, up to the node. Kept until the
  // scene changes (or, under a moving shader, its clock does).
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
        for (const frame of s.tree.children) drawNode({ ...context, scale: shaders!.scale, stop, cull: { rect: box, reach: (id) => bounds.reach.get(id) } }, o, frame);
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

/** The selection's moving shaders: which they are, their clocks, and the tiles they damage. */
function animate(s: Scene, bounds: Bounds, now: number): void {
  const ids: string[] = [];
  const tops = new Set<string>();
  const sel = new Set(store.get().selection);
  // Nothing selected and nothing moving: no shader moves, and the tree needn't be walked.
  if (!sel.size && !moving.ids.length && !moving.tops.size) return;
  const walk = (n: TreeNode, top: string, inside: boolean) => {
    const here = inside || sel.has(n.id);
    if (here && readsTime(n)) (ids.push(n.id), tops.add(top));
    n.children.forEach((c) => walk(c, top, here));
  };
  for (const top of s.tree.children) walk(top, top.id, false);
  // A frame whose shaders stopped moving is recorded again, still, at their clocks' time.
  for (const id of moving.tops) if (!tops.has(id)) pictures.delete(s.tree.children.find((t) => t.id === id)!);
  const started = !moving.ids.length && ids.length;
  moving.ids = ids;
  moving.tops = tops;
  if (!ids.length) return;
  if (started) moving.last = now;
  moving.owed += now - moving.last;
  moving.last = now;
  const reach = ids.map((id) => bounds.reach.get(id)).filter((b): b is Box => !!b);
  // Back-pressure: time moves on only once the last step is painted everywhere it shows.
  const page = { x: view.x, y: view.y, w: el.width / (view.zoom * (devicePixelRatio || 1)), h: el.height / (view.zoom * (devicePixelRatio || 1)) };
  if (!reach.some((r) => overlaps(r, page))) return;
  if (tiles.pendingUnder(reach, view.zoom * (devicePixelRatio || 1))) return;
  for (const id of ids) moving.clocks.set(id, (moving.clocks.get(id) ?? 0) + moving.owed / 1000);
  moving.owed = 0;
  tiles.invalidate(withBehind(reach, bounds), now);
}

/** Whether a node has a shader that reads the time. */
function readsTime(n: TreeNode): boolean {
  if (!shaders) return false;
  const urls = [...list(n.props.fill), ...list(n.props.effect)].filter((f): f is { type: "shader"; url: string } => !!f && typeof f === "object" && (f as { type?: string }).type === "shader" && !!(f as { url?: string }).url);
  return urls.some((f) => shaders!.readsTime(f.url));
}
const list = (v: unknown): unknown[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

const shaderTops = new WeakMap<TreeNode, boolean>();
/** Whether anything in the frame has a shader fill or effect. */
function hasShaders(n: TreeNode): boolean {
  let known = shaderTops.get(n);
  if (known === undefined) {
    const has = (v: unknown) => list(v).some((f) => !!f && typeof f === "object" && (f as { type?: string }).type === "shader");
    known = has(n.props.fill) || has(n.props.effect) || n.children.some(hasShaders);
    shaderTops.set(n, known);
  }
  return known;
}
const browserTops = new WeakMap<TreeNode, boolean>();
function hasBrowser(n: TreeNode): boolean {
  let known = browserTops.get(n);
  if (known === undefined) browserTops.set(n, (known = n.type === "browser" || n.children.some(hasBrowser)));
  return known;
}
function browserNodes(n: TreeNode, out: string[] = []): string[] {
  if (n.type === "browser") out.push(n.id);
  if (hasBrowser(n)) n.children.forEach((c) => browserNodes(c, out));
  return out;
}

/** A frame an agent is building: a blue-violet tint growing towards the bottom, a slow sheen, a blue outline. */
function drawGenerating(canvas: Canvas, b: Box | undefined) {
  if (!b) return;
  const { ck } = engine;
  const [x, y] = toScreen(b.x, b.y);
  const w = b.w * view.zoom;
  const h = b.h * view.zoom;
  const rect = ck.XYWHRect(x, y, w, h);
  const paint = new ck.Paint();
  paint.setAntiAlias(true);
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
  paint.delete();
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
  const colour = kind === "main" ? MAIN_COLOUR : kind === "instance" ? COPY_COLOUR : lit ? SELECT : label();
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
  const paint = new ck.Paint();
  paint.setAntiAlias(true);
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
  paint.delete();
}

/** The sparkle before "Generating": a four-point star with a small one above it. */
function drawSparkle(canvas: Canvas, cx: number, cy: number) {
  const { ck } = engine;
  const star = (x: number, y: number, r: number) => {
    const k = r * 0.28;
    return [x, y - r, x + k, y - k, x + r, y, x + k, y + k, x, y + r, x - k, y + k, x - r, y, x - k, y - k];
  };
  const paint = new ck.Paint();
  paint.setAntiAlias(true);
  paint.setColor(ck.parseColorString(LIVE));
  for (const pts of [star(cx, cy + 1, 5), star(cx + 5, cy - 4, 2.5)]) {
    const path = new ck.PathBuilder().addPolygon(pts, true).detachAndDelete();
    canvas.drawPath(path, paint);
    path.delete();
  }
  paint.delete();
}

function outline(canvas: Canvas, b: Box | undefined, look: { color: string; dashed: boolean } = { color: SELECT, dashed: false }) {
  if (!b) return;
  const { ck } = engine;
  const [x, y] = toScreen(b.x, b.y);
  const paint = new ck.Paint();
  paint.setColor(ck.parseColorString(look.color));
  paint.setStyle(ck.PaintStyle.Stroke);
  paint.setStrokeWidth(1);
  // A copy's dashes: 4 on, 3 off (capture 39).
  const dash = look.dashed ? ck.PathEffect.MakeDash([4, 3], 0) : null;
  if (dash) paint.setPathEffect(dash);
  canvas.drawRect(ck.XYWHRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(b.w * view.zoom), Math.round(b.h * view.zoom)), paint);
  dash?.delete();
  paint.delete();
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
  const fill = new ck.Paint();
  fill.setAntiAlias(true);
  const stroke = new ck.Paint();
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
    const node = id ? findNode(tree, id) : undefined;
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
  if (id && !overlay.resizing && tree.children.some((f) => f.id === id)) {
    const bx = Math.round(x + w + 7);
    const by = Math.round(y + 7);
    canvas.drawRRect(ck.RRectXY(ck.XYWHRect(bx, by, BADGE, BADGE), 4, 4), fill);
    const star = new ck.Paint();
    star.setColor(ck.WHITE);
    star.setStyle(ck.PaintStyle.Stroke);
    star.setStrokeWidth(1.5);
    star.setAntiAlias(true);
    const cx = bx + BADGE / 2;
    const cy = by + BADGE / 2;
    for (const a of [0, 60, 120]) {
      const r = (a * Math.PI) / 180;
      canvas.drawLine(cx - Math.sin(r) * 4, cy - Math.cos(r) * 4, cx + Math.sin(r) * 4, cy + Math.cos(r) * 4, star);
    }
    star.delete();
  }
  fill.delete();
  stroke.delete();
}

// ---- Prototype links -------------------------------------------------------------------------------
const LINK_GAP = 14;
const LINK_DOT = 6;

/** The link handle (screen coordinates): just outside the right edge of the one selected node. Dragged onto a frame, it links the node there. */
export function linkHandle(s: Scene, ids: string[]): [number, number] | null {
  if (ids.length !== 1 || overlay.editing || overlay.moving || overlay.resizing || store.get().tool !== "move") return null;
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
  stroke.setColor(ck.parseColorString(SELECT));
  const fill = new ck.Paint();
  fill.setAntiAlias(true);
  fill.setColor(ck.parseColorString(SELECT));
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
function drawPill(canvas: Canvas, b: Box, color = SELECT) {
  const { ck } = engine;
  const [x, y] = toScreen(b.x, b.y);
  const label = uiText(`${Math.round(b.w)} × ${Math.round(b.h)}`, 12, "#ffffff");
  label.layout(10000);
  const pw = Math.ceil(label.getMaxIntrinsicWidth()) + 12;
  const px = Math.round(x + (b.w * view.zoom) / 2 - pw / 2);
  const py = Math.round(y + b.h * view.zoom + PILL_GAP);
  const fill = new ck.Paint();
  fill.setAntiAlias(true);
  fill.setColor(ck.parseColorString(color));
  canvas.drawRRect(ck.RRectXY(ck.XYWHRect(px, py, pw, PILL_H), 4, 4), fill);
  canvas.drawParagraph(label, px + 6, py + (PILL_H - label.getHeight()) / 2);
  fill.delete();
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
  const paint = new ck.Paint();
  paint.setAntiAlias(true);
  const rect = (b: Box) => {
    const [x, y] = toScreen(b.x, b.y);
    return ck.XYWHRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(b.w * view.zoom), Math.round(b.h * view.zoom));
  };
  if (overlay.marquee) {
    paint.setColor(ck.Color4f(...MARQUEE_RGB, 0.12));
    canvas.drawRect(rect(overlay.marquee), paint);
    paint.setStyle(ck.PaintStyle.Stroke);
    paint.setColor(ck.parseColorString(SELECT));
    canvas.drawRect(rect(overlay.marquee), paint);
    paint.setStyle(ck.PaintStyle.Fill);
  }
  paint.setStyle(ck.PaintStyle.Stroke);
  paint.setStrokeWidth(1);
  paint.setColor(ck.parseColorString(SELECT));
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
  paint.setColor(ck.parseColorString(GUIDE));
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
    paint.setColor(ck.parseColorString(SELECT));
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
        paint.setColor(ck.parseColorString(SELECT));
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
      paint.setColor(ck.parseColorString(SELECT));
      canvas.drawCircle(x, y, 3.5, paint);
    }
  }
  paint.delete();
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
  const paint = new ck.Paint();
  paint.setAntiAlias(true);
  const [r, g, b] = colorOf(c.color, {});
  paint.setColor(ck.Color4f(r, g, b, alpha));
  const path = new ck.PathBuilder().addPolygon([x, y, x + 4, y + 16, x + 7.5, y + 9.5, x + 14, y + 7], true).detachAndDelete();
  canvas.drawPath(path, paint);
  path.delete();
  const label = uiText(c.name, 11, "#ffffff", 600);
  label.layout(200);
  const w = Math.ceil(label.getMaxIntrinsicWidth()) + 10;
  canvas.drawRRect(ck.RRectXY(ck.XYWHRect(x + 12, y + 14, w, 17), 3, 3), paint);
  canvas.drawParagraph(label, x + 17, y + 15);
  paint.delete();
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
export function attach(canvasEl: HTMLCanvasElement): () => void {
  el = canvasEl;
  makeSurface();
  startLivePages(schedule);
  const onResize = () => (makeSurface(), schedule());
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    // Over a page in use, the wheel scrolls the page.
    const live = store.get().browserLive;
    const box = live ? currentScene()?.boxes.get(live) : undefined;
    if (live && box && !e.ctrlKey && !e.metaKey) {
      const [px, py] = toPage(e.offsetX, e.offsetY);
      if (px >= box.x && px <= box.x + box.w && py >= box.y && py <= box.y + box.h) {
        bridge.browser.input(live, { type: "mouseWheel", x: Math.round(px - box.x), y: Math.round(py - box.y), deltaX: -e.deltaX, deltaY: -e.deltaY });
        return;
      }
    }
    const { wheelZooms, invertZoom } = getSettings();
    // Ctrl/⌘ + wheel always zooms; the plain wheel zooms only when that setting is on.
    if (e.ctrlKey || e.metaKey || wheelZooms) {
      const dy = invertZoom ? -e.deltaY : e.deltaY;
      setZoom(view.zoom * Math.exp(-dy * 0.01), e.offsetX, e.offsetY);
    }
    else {
      view.x += (e.shiftKey ? e.deltaY : e.deltaX) / view.zoom;
      view.y += (e.shiftKey ? 0 : e.deltaY) / view.zoom;
      schedule();
    }
  };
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

/** For benchmarks and headless checks (scripts/bench-volume.ts): the view, and how the pictures are coming. */
export function canvasState(reset = false) {
  const took = spent;
  if (reset) spent = { paint: 0, compose: 0, painted: 0 };
  return { spent: took, view: { ...view }, size: el ? { width: el.clientWidth, height: el.clientHeight } : undefined, settled: !!settled && !pictureStore?.busy && !pictureNews.size, tiles: tiles.size, bare, pictures: pictureStore?.stats };
}

/** Sets the view directly (headless checks reproduce a capture's view this way). */
export function setView(x: number, y: number, zoom: number): void {
  fitted = true;
  Object.assign(view, { x, y, zoom });
  store.set({ zoom });
  schedule();
}
