// The window's connection to the document and the drawing engine, set up once before the UI renders.
import * as Y from "yjs";
import wasmUrl from "canvaskit-wasm/bin/canvaskit.wasm?url";
import geist400 from "./ui-fonts/Geist-Regular.ttf?url";
import geist600 from "./ui-fonts/Geist-SemiBold.ttf?url";
import { createEngine, type Engine } from "../engine.js";
import { currentPage, getVars } from "../doc/store.js";
import { IncrementalTree, changedRecords } from "../doc/incremental.js";
import { startHuge } from "./huge.js";
import { LOAD_ORIGIN, PERSON_EDIT, personClientId, personUndo, reconcileSelection } from "../doc/live.js";
import { layoutIncremental, type Boxes, type LayoutReuse } from "../layout/layout.js";
import { sameBox, sceneBounds, type Bounds, type BoundsCache } from "../render/damage.js";
import { DEFAULT_FONT, FontsNeeded } from "../text/fonts.js";
import type { TreeNode, Vars } from "../doc/schema.js";
import { bridge } from "./bridge.js";
import { overlay } from "./canvas/overlay.js";
import { sceneSpatialIndex, type SpatialIndex } from "./canvas/spatial.js";
import { IncrementalSceneIndex, type SceneIndex } from "./scene-index.js";
import { graftScript, onScriptOutput } from "./scripts.js";
import { store } from "./store.js";
import { PictureBytes } from "./picture-store.js";

export { bridge };
export const doc = new Y.Doc();
// A person's copy: wins same-moment ties with an agent (see doc/live.ts).
doc.clientID = personClientId();
export let engine: Engine;
/** The person's own undo history (Ctrl+Z); agents' changes are never in it. */
export const history = personUndo(doc);
/**
 * Whole pictures for the few places that draw from their bytes (shader inputs, slide and export
 * pictures, the colour picker): given if they are here, fetched if not (panels hear when one comes).
 * The canvas has its own, sized to what shows (picture-store.ts).
 */
export const pictureBytes = new PictureBytes(doc, (url) => bridge.pictureBytes(url));
export const assets = pictureBytes.now;
export let assetsVersion = 0;
pictureBytes.onArrive(() => {
  assetsVersion++;
  store.set((s) => ({ docVersion: s.docVersion + 1 }));
});

/**
 * The UI font family on the canvas (frame names, size pills, cursor labels): Geist, as in the window.
 * Its own name, so a design that uses Geist from Google Fonts gets that one.
 */
export const CANVAS_UI_FONT = "Lemon UI";

/** Changes the document from this window (one undo step, sent to the host). */
export function edit(fn: () => void): void {
  doc.transact(fn, PERSON_EDIT);
}

/** Every font family the window can use (Google Fonts and the icon fonts), for the font picker. */
export let fontFamilies: string[] = [];

/** The longest the window waits, once it has the document, for the host's measurements of its text. */
const MEASURED_WAIT_MS = 4000;

export async function boot(): Promise<void> {
  // The document is asked for first: it travels, and is applied, while CanvasKit and the fonts start.
  const state = bridge.docState();
  const started = (async () => {
    const catalogue = await bridge.fontCatalogue();
    fontFamilies = Object.keys(catalogue).sort((a, b) => a.localeCompare(b));
    engine = await createEngine({ styles: (f) => catalogue[f], load: (face) => bridge.loadFont(face) }, () => wasmUrl);
    // A face that had failed to load (its text drawn in the fallback font) has: lay out and draw again.
    engine.fonts.onChange(() => {
      relayout = true;
      store.set((st) => ({ docVersion: st.docVersion + 1 }));
    });
    const [regular, semibold] = await Promise.all([geist400, geist600].map((u) => fetch(u).then((r) => r.arrayBuffer())));
    engine.fonts.addLocal({ family: CANVAS_UI_FONT, weight: 400, italic: false }, regular!);
    engine.fonts.addLocal({ family: CANVAS_UI_FONT, weight: 600, italic: false }, semibold!);
    await engine.fonts.ensure([{ family: DEFAULT_FONT, weight: 400, italic: false }]);
  })();
  started.catch(() => undefined); // awaited below; not unhandled meanwhile

  // A script's new output is laid out and drawn again, as a change to the document is.
  onScriptOutput((id) => {
    tree.mark([id]);
    changedSoon();
  });
  // What each change touched, so the next scene rebuilds and lays out only that (doc/incremental.ts).
  doc.on("afterTransaction", (tr: Y.Transaction) => {
    const changed = changedRecords(doc, tr);
    if (changed === "all") {
      reuse = new WeakMap();
      cachedVars = undefined;
    } else if (!changed.size) return;
    tree.mark(changed);
  });
  const loaded = await state;
  // Asked for before the document is applied: the host has been measuring its text meanwhile.
  // Not waited for long: whatever the host hasn't measured by then, this window measures itself.
  const measured = bridge.measuredText
    ? Promise.race([bridge.measuredText().catch(() => undefined), new Promise<undefined>((r) => setTimeout(r, MEASURED_WAIT_MS))])
    : undefined;
  // A huge file's window knows before it first draws (it fits the whole page, not what is read of it).
  await startHuge(bridge);
  Y.applyUpdate(doc, loaded, LOAD_ORIGIN);
  pagesHere.add(currentPage(doc));
  await started;
  const m = await measured;
  if (m?.keys.length) engine.text.addMeasured(m);
  store.set({ file: await bridge.fileInfo() });
  bridge.onFileInfo((file) => store.set({ file }));
  // The host sends changes as they come (at most one merged update a frame); they are applied together
  // once per frame, so a burst of them is one change here: one layout, one redraw, one re-render.
  bridge.onDocUpdate((u) => {
    incoming.push(u);
    if (incoming.length === 1) requestAnimationFrame(applyIncoming);
  });
  doc.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin === PERSON_EDIT || origin === history) bridge.pushDocUpdate(update);
    changedSoon();
  });
}

/** The origin of a page's nodes arriving from the host. */
const PAGE_ARRIVED = "page-arrived";
/** Pages whose every node this window has (a big document comes a page at a time: doc/window-copy.ts). */
const pagesHere = new Set<string>();

/** Whether this window has every node of page `id`. */
export const hasPage = (id: string): boolean => pagesHere.has(id) || !bridge.loadPage;

/** Brings page `id`'s nodes to this window, if they aren't here yet. */
export async function loadPage(id: string): Promise<void> {
  if (hasPage(id)) return;
  const update = await bridge.loadPage!(id);
  // What the host sent before its answer goes first.
  applyIncoming();
  // Not as a load (which rebuilds and lays out everything): the page shown stays as it is.
  if (update) Y.applyUpdate(doc, update, PAGE_ARRIVED);
  pagesHere.add(id);
}

/** Updates from the host waiting for the next frame. */
let incoming: Uint8Array[] = [];
function applyIncoming(): void {
  const updates = incoming;
  incoming = [];
  if (updates.length) Y.applyUpdate(doc, updates.length === 1 ? updates[0]! : Y.mergeUpdates(updates));
}

/** The document changed: panels hear of it once a frame (deferred during drag/resize/marquee until pointerup). */
let announced = false;
export function flushDocChanges(): void {
  if (!announced) return;
  announced = false;
  const s = store.get();
  const sel = s.selection;
  let selChanged = false;
  const nextSel: string[] = [];
  for (let i = 0; i < sel.length; i++) {
    const id = sel[i]!;
    if (reconcileSelection(doc, id)) nextSel.push(id);
    else selChanged = true;
  }
  const nextHover = reconcileSelection(doc, s.hover);
  store.set({
    docVersion: s.docVersion + 1,
    ...(selChanged ? { selection: nextSel } : {}),
    ...(nextHover !== s.hover ? { hover: nextHover } : {}),
  });
}

function changedSoon(): void {
  if (announced) return;
  announced = true;
  if (overlay.moving || overlay.resizing || overlay.marquee) return;
  queueMicrotask(flushChanged);
}
const flushChanged = () => flushDocChanges();

// ---- The laid-out document, recomputed after changes ----------------------------------------------
export interface Scene {
  tree: TreeNode;
  boxes: Boxes;
  vars: Vars;
  bounds: Bounds;
  index: SceneIndex;
  spatial: SpatialIndex<TreeNode>;
}
let scene: Scene | undefined;
/** The tree, rebuilt where it changed; each top-level frame's layout, kept while it is unchanged. */
const tree = new IncrementalTree(doc, graftScript);
const sceneIndexer = new IncrementalSceneIndex();
let reuse: LayoutReuse = new WeakMap();
const boundsCache: BoundsCache = new WeakMap();
let cachedVars: Vars | undefined;
let baseSpatial: { spatial: SpatialIndex<TreeNode>; tops: readonly TreeNode[]; boxes: Boxes } | undefined;
/** Fonts arrived: lay out again, though the tree is the same. */
let relayout = false;
/** The last layout waited for fonts: the scene is still the one before (another page's, say). */
let behind = false;
let loadingFonts = false;
const waiting = new Set<() => void>();

function resolveSpatial(root: TreeNode, boxes: Boxes): SpatialIndex<TreeNode> {
  const nextTops = root.children;
  if (baseSpatial && baseSpatial.tops.length === nextTops.length) {
    const prevTops = baseSpatial.tops;
    const prevBoxes = baseSpatial.boxes;
    let replace: Map<TreeNode, TreeNode> | undefined;
    let canReuse = true;
    for (let i = 0; i < nextTops.length; i++) {
      const nextTop = nextTops[i]!;
      const prevTop = prevTops[i]!;
      if (nextTop === prevTop) continue;
      if (nextTop.id !== prevTop.id || !sameBox(boxes.get(nextTop.id), prevBoxes.get(prevTop.id))) {
        canReuse = false;
        break;
      }
      (replace ??= new Map()).set(prevTop, nextTop);
      if (replace.size > 16) {
        canReuse = false;
        break;
      }
    }
    if (canReuse) {
      if (!replace) return baseSpatial.spatial;
      const base = baseSpatial.spatial;
      const map = replace;
      return {
        size: base.size,
        queryRect(rect) {
          const hits = base.queryRect(rect);
          for (let i = 0; i < hits.length; i++) {
            const r = map.get(hits[i]!);
            if (r) hits[i] = r;
          }
          return hits;
        },
        queryPoint(x, y) {
          const hits = base.queryPoint(x, y);
          for (let i = 0; i < hits.length; i++) {
            const r = map.get(hits[i]!);
            if (r) hits[i] = r;
          }
          return hits;
        },
      };
    }
  }
  const spatial = sceneSpatialIndex(boxes, nextTops, boxes);
  baseSpatial = { spatial, tops: nextTops, boxes };
  return spatial;
}

/** The current scene, or the previous one while fonts for the new one load (`onReady` fires after). */
export function currentScene(onReady?: () => void): Scene | undefined {
  if (scene && !tree.stale && !relayout) {
    // Still the scene from before, while fonts load for the new one: hear when they have.
    if (behind && onReady) waiting.add(onReady);
    return scene;
  }
  const root = tree.build();
  const vars = (cachedVars ??= getVars(doc));
  try {
    const res = layoutIncremental(root, vars, engine.text, reuse);
    const index = sceneIndexer.update(root);
    const wrappedBoxes = res.boxes as unknown as Boxes;
    const spatial = resolveSpatial(root, wrappedBoxes);
    let cachedBounds: Bounds | undefined;
    scene = {
      tree: root,
      vars,
      boxes: wrappedBoxes,
      get bounds() {
        return (cachedBounds ??= sceneBounds({ tree: root, boxes: res.boxes, vars }, boundsCache, engine.text));
      },
      index,
      spatial,
    };
    relayout = false;
    behind = false;
  } catch (e) {
    if (!(e instanceof FontsNeeded)) throw e;
    behind = true;
    if (onReady) waiting.add(onReady);
    if (!loadingFonts) {
      loadingFonts = true;
      engine.fonts.ensure(e.faces).finally(() => {
        loadingFonts = false;
        relayout = true;
        waiting.forEach((f) => f());
        waiting.clear();
        // Panels that show the document re-read it now that it can be laid out.
        store.set((st) => ({ docVersion: st.docVersion + 1 }));
      });
    }
  }
  return scene;
}

/** Resolves once the document can be laid out (its fonts are loaded). */
export async function laidOut(): Promise<Scene> {
  for (;;) {
    // While fonts load, currentScene returns the previous scene (if any) and calls `ready` once they
    // have loaded; only a fresh layout ends the wait.
    let ready!: () => void;
    const fontsLoaded = new Promise<void>((r) => (ready = r));
    const s = currentScene(ready);
    if (s && !tree.stale && !relayout && !behind) return s;
    await fontsLoaded;
  }
}
