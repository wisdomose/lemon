// Present: the page's visible top-level frames shown one at a time, full screen, as slides (Pen's
// "Slides and presentations"). Ctrl+Enter, the top bar's Present or the Slides panel's starts it at
// the selected slide (or the one holding the selection); arrows, Space and Enter move between slides;
// Escape returns to the canvas with the last frame shown selected.
//
// It is also the prototype player (prototype.ts): pressing a node with a link goes where the link
// says, with its transition, and "back" returns along the frames shown.
import type { Interaction, OverlayPosition, Transition, TreeNode, VariableValue } from "../doc/schema.js";
import type { Box } from "../layout/layout.js";
import { zoomToFit } from "./canvas/canvas.js";
import { bridge, currentScene, doc, engine, type Scene } from "./scene.js";
import { store } from "./store.js";
import { overlayFrames, holds as allowed, setTo } from "../doc/prototype.js";
import * as docStore from "../doc/store.js";
import { varsFor } from "../doc/values.js";
import { layout } from "../layout/layout.js";
import { sceneBounds, type Bounds } from "../render/damage.js";
import { buildTreeNodeSpatialIndex } from "./canvas/spatial.js";
import { findNode } from "../render/screenshot.js";

export interface Presenting {
  /** The top-level frame shown. */
  slide: string;
  fit: boolean;
  /** The frames shown before, oldest first ("back" and R go along it). */
  history: string[];
  /** How the last move animates (none: at once). */
  transition?: { kind: Transition; duration: number; back: boolean };
  /** Frames open over the screen, bottom first. */
  overlays: Overlay[];
  /** Variables "set" links changed, by name: what the prototype shows with (the file keeps its own). */
  vars?: Record<string, VariableValue>;
}

export interface Overlay {
  /** Tells overlays apart (one frame can be open twice). */
  key: number;
  frame: string;
  position: OverlayPosition;
  dim: boolean;
  closeOutside: boolean;
  /** The node pressed to open it, in the screen's pixels ("below" opens under it). */
  anchor?: Box;
  transition?: { kind: Transition; duration: number };
  /** Opened by the pointer over this node: it closes when the pointer leaves. */
  hover?: string;
}

let overlayKeys = 0;

/** The slides: top-level frames not hidden, in layer order (the Slides panel's order); frames only used as overlays are left out. */
export function slides(tree: TreeNode): TreeNode[] {
  const overlays = overlayFrames(tree);
  return tree.children.filter((n) => n.type === "frame" && n.props.enabled !== false && !overlays.has(n.id));
}

/** Starts presenting: at `from`, else the frame that is or holds the selection, else the first slide. */
export function startPresenting(from?: string): void {
  const s = currentScene();
  if (!s) return;
  const picked = from ?? store.get().selection.at(-1);
  // The chosen frame even when it isn't a slide (an overlay's frame), else the first slide.
  const frames = s.tree.children.filter((f) => f.type === "frame" && f.props.enabled !== false);
  const slide = (picked && frames.find((f) => f.id === picked || holds(f, picked))) || slides(s.tree)[0];
  if (!slide) return;
  store.set({ presenting: { slide: slide.id, fit: true, history: [], overlays: [] }, cardMenu: null, urlEdit: null, browserLive: null });
}

/** Moves by `step` slides in the Slides order, stopping at either end. */
export function stepSlide(step: number): void {
  const p = store.get().presenting;
  const s = currentScene();
  if (!p || !s) return;
  const all = slides(s.tree);
  const i = all.findIndex((f) => f.id === p.slide);
  const next = all[Math.min(all.length - 1, Math.max(0, (i < 0 ? 0 : i) + step))];
  if (next && next.id !== p.slide) store.set({ presenting: { ...p, slide: next.id, history: [...p.history, p.slide], transition: undefined, overlays: [] } });
}

/**
 * Does what a link says: go to its frame (closing overlays), open or close an overlay, go back (the top
 * overlay first), or open its address. Swaps are the frame's own business (Presentation.tsx).
 */
export function follow(link: Interaction, from: { anchor?: Box; hover?: string } = {}): void {
  const p = store.get().presenting;
  const s = currentScene();
  if (!p || !s) return;
  const moving = link.transition && link.transition !== "instant" ? { kind: link.transition, duration: Math.max(0, link.duration ?? 300) } : undefined;
  const top = p.overlays.at(-1);
  if (link.action === "set") {
    const name = link.variable;
    const now = name !== undefined ? presentScene()?.vars[name] : undefined;
    const next = name !== undefined ? setTo(link, now) : undefined;
    if (name !== undefined && next !== undefined && next !== now) store.set({ presenting: { ...p, vars: { ...p.vars, [name]: next } } });
  } else if (link.action === "url") {
    if (link.url) void bridge.browser.sidebar("open-external", link.url);
  } else if (link.action === "close" || (link.action === "back" && top)) {
    if (top) store.set({ presenting: { ...p, overlays: p.overlays.slice(0, -1) } });
  } else if (link.action === "back") {
    const to = p.history.at(-1);
    if (to) store.set({ presenting: { ...p, slide: to, history: p.history.slice(0, -1), transition: moving && { ...moving, back: true }, overlays: [] } });
  } else if (link.action === "overlay") {
    if (!link.destination || !isScreen(s.tree, link.destination) || top?.frame === link.destination) return;
    const overlay: Overlay = {
      key: ++overlayKeys,
      frame: link.destination,
      position: link.position ?? "center",
      dim: from.hover ? false : link.dim !== false,
      closeOutside: link.closeOutside !== false,
      anchor: from.anchor,
      transition: moving,
      hover: from.hover,
    };
    store.set({ presenting: { ...p, overlays: [...p.overlays, overlay] } });
  } else if (link.action === "navigate" && link.destination && isScreen(s.tree, link.destination)) {
    if (link.destination === p.slide) return void (p.overlays.length && store.set({ presenting: { ...p, overlays: [] } }));
    store.set({ presenting: { ...p, slide: link.destination, history: [...p.history, p.slide], transition: moving && { ...moving, back: false }, overlays: [] } });
  }
}

/** Closes an overlay (one the pointer opened, once it leaves). */
export function closeOverlay(key: number): void {
  const p = store.get().presenting;
  if (p?.overlays.some((o) => o.key === key)) store.set({ presenting: { ...p, overlays: p.overlays.filter((o) => o.key !== key) } });
}

/** Back to the first frame shown (R). */
export function restart(): void {
  const p = store.get().presenting;
  const first = p?.history[0];
  if (p) store.set({ presenting: { ...p, slide: first ?? p.slide, history: [], transition: undefined, overlays: [], vars: {} } });
}

/** Back to the canvas, with the last frame shown selected and in view. */
export function stopPresenting(): void {
  const p = store.get().presenting;
  if (!p) return;
  store.set({ presenting: null, selection: [p.slide] });
  const box = currentScene()?.boxes.get(p.slide);
  if (box) zoomToFit(true, box);
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
}

/** A node Present browser can show: a browser with an address. */
export function presentableBrowser(id: string | undefined): boolean {
  const s = currentScene();
  const node = s && id ? findNode(s.tree, id) : undefined;
  return node?.type === "browser" && !!node.props.url;
}

/** Present browser: the selected browser node's page over the whole screen, usable (as in Pen). */
export function presentBrowser(id = store.get().selection[0]): void {
  if (!id || !presentableBrowser(id)) return;
  store.set({ presentingBrowser: { id, fit: true }, presenting: null, browserLive: null });
}

/** Back to the canvas from Present browser, with the browser selected and in view. */
export function stopPresentingBrowser(): void {
  const p = store.get().presentingBrowser;
  if (!p) return;
  store.set({ presentingBrowser: null, selection: [p.id] });
  const box = currentScene()?.boxes.get(p.id);
  if (box) zoomToFit(true, box);
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
}

/** The document as presented: laid out again with the variables "set" links changed (else as it is). */
let presented: { from: Scene; key: string; scene: Scene } | undefined;
export function presentScene(): Scene | undefined {
  const s = currentScene();
  const changed = store.get().presenting?.vars;
  if (!s || !changed || !Object.keys(changed).length) return s;
  const key = JSON.stringify(changed);
  if (presented?.from === s && presented.key === key) return presented.scene;
  const variables = { ...docStore.getVariables(doc) };
  for (const [name, value] of Object.entries(changed)) variables[name] = { type: variables[name]?.type ?? (typeof value === "boolean" ? "boolean" : typeof value === "number" ? "number" : "string"), value };
  const vars = varsFor(variables, docStore.getThemes(doc));
  const boxes = layout(s.tree, vars, engine.text);
  // The same tree as the canvas's (its index holds), laid out with other variables: its own spatial
  // index, and what it paints worked out when first asked.
  let bounds: Bounds | undefined;
  const scene: Scene = {
    tree: s.tree,
    vars,
    boxes,
    index: s.index,
    spatial: buildTreeNodeSpatialIndex(s.tree.children, boxes),
    get bounds() {
      return (bounds ??= sceneBounds({ tree: s.tree, boxes, vars }, new WeakMap(), engine.text));
    },
  };
  presented = { from: s, key, scene };
  return scene;
}

/** A key for the variables as presented (pictures drawn with others are drawn again). */
export function presentedKey(): string {
  const changed = store.get().presenting?.vars;
  return changed && Object.keys(changed).length ? JSON.stringify(changed) : "";
}

/** Whether a link may run now, with the variables as presented. */
export function mayRun(link: Interaction): boolean {
  const s = presentScene();
  return !s || allowed(link, s.vars);
}

/** A frame Present can show: any top-level frame (a hidden one too, when a link leads there). */
export const isScreen = (tree: TreeNode, id: string) => tree.children.some((f) => f.id === id && f.type === "frame");

function holds(node: TreeNode, id: string): boolean {
  return node.children.some((c) => c.id === id || holds(c, id));
}
