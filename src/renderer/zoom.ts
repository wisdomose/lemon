// Bringing things into view: one layer, the selection, or a single design (a top-level frame), for when
// "Zoom to fit" leaves everything too small to read (a page with designs far apart).
import { view, zoomToFit } from "./canvas/canvas.js";
import { unionBox } from "./canvas/pick.js";
import { currentScene } from "./scene.js";
import { store } from "./store.js";

/** Fits the view to these nodes. Selecting nothing, it leaves the selection as it is. */
export function zoomToLayers(ids: string[]): void {
  const s = currentScene();
  const box = s && unionBox(s.boxes, ids);
  if (box) zoomToFit(true, box, 32);
}

/** Fits the view to the selection (Shift+2). */
export function zoomToSelection(): void {
  zoomToLayers(store.get().selection);
}

/**
 * Fits the view to one design (Shift+3): the top-level frame(s) holding the selection, or with nothing
 * selected, the top-level frame nearest the middle of the view. Unlike Zoom to fit, at a size you can read.
 */
export function zoomToDesign(): void {
  const s = currentScene();
  if (!s) return;
  const selection = store.get().selection;
  let ids = [...new Set(selection.map((id) => s.index.topOf.get(id)?.id).filter((id): id is string => !!id))];
  if (!ids.length) {
    const cx = view.x + innerWidth / 2 / view.zoom;
    const cy = view.y + innerHeight / 2 / view.zoom;
    const tops = s.tree.children.filter((n) => s.boxes.get(n.id));
    const frames = tops.filter((n) => n.type === "frame");
    let best: string | undefined;
    let bestD = Infinity;
    for (const n of frames.length ? frames : tops) {
      const b = s.boxes.get(n.id)!;
      // Distance from the view's middle to the box (0 inside it), ties going to the nearer centre.
      const dx = Math.max(b.x - cx, 0, cx - (b.x + b.w));
      const dy = Math.max(b.y - cy, 0, cy - (b.y + b.h));
      const d = Math.hypot(dx, dy) * 1e6 + Math.hypot(b.x + b.w / 2 - cx, b.y + b.h / 2 - cy);
      if (d < bestD) [best, bestD] = [n.id, d];
    }
    if (best) ids = [best];
  }
  const box = unionBox(s.boxes, ids);
  if (box) zoomToFit(true, box, 1);
}
