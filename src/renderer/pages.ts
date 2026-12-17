// The window's pages: which one the canvas shows, and where the view was on each.
import * as docStore from "../doc/store.js";
import * as pages from "../doc/pages.js";
import { doc, edit, hasPage, laidOut, loadPage } from "./scene.js";
import { store } from "./store.js";
import { schedule, setView, view, zoomToFit } from "./canvas/canvas.js";
import { toast } from "sonner";
import { pageBox } from "./huge.js";

/** Where the view was on each page this window has shown (not saved, as in Pen). */
const views = new Map<string, { x: number; y: number; zoom: number }>();

/** Shows page `id`: the view goes back to where it was on it, or fits what is on it. */
export function showPage(id: string): void {
  const from = docStore.currentPage(doc);
  if (from === id || !docStore.isPage(doc, id)) return;
  // A big document's page comes from the host the first time it is shown.
  if (!hasPage(id)) return void whenHere(id, () => showPage(id));
  views.set(from, { ...view });
  // Through edit, so the editor (and its agents) follow; which page is shown isn't undone.
  edit(() => docStore.setCurrentPage(doc, id));
  store.set({ selection: [], hover: null });
  const back = views.get(id);
  if (back) setView(back.x, back.y, back.zoom);
  else void laidOut().then(() => (docStore.currentPage(doc) === id ? zoomToFit(false) : undefined));
  schedule();
}

/** Adds a page after the others and shows it. */
export function newPage(): void {
  let id = "";
  edit(() => (id = pages.addPage(doc)));
  showPage(id);
}

export function renamePage(id: string, name: string): void {
  const current = docStore.propsOf(doc, id).name;
  const next = name.trim();
  if (!next || next === current) return;
  edit(() => docStore.update(doc, id, { name: next }));
}

/** Runs `then` once page `id` is all here (now, if it is). */
function whenHere(id: string, then: () => void): void {
  if (hasPage(id)) return then();
  loadPage(id).then(then, (e) => console.error(`page ${id} didn't load`, e));
}

export function duplicatePage(id: string): void {
  // A huge file's page is here only in part (doc/on-demand.ts): a copy would lose the rest.
  if (pageBox(id)) return void toast("This page is too big to duplicate", { description: "The file is open a part at a time: only what is in view is here." });
  // Everything on it is copied: it must all be here.
  if (!hasPage(id)) return whenHere(id, () => duplicatePage(id));
  let copy = "";
  edit(() => (copy = pages.duplicatePage(doc, id)));
  showPage(copy);
}

export function deletePage(id: string): void {
  // Undo brings back what was deleted here: all of it must be here.
  if (!hasPage(id)) return whenHere(id, () => deletePage(id));
  const before = docStore.currentPage(doc);
  edit(() => pages.deletePage(doc, id));
  if (docStore.currentPage(doc) !== before) {
    views.delete(id);
    store.set({ selection: [], hover: null });
    void laidOut().then(() => zoomToFit(false));
  }
}

export function movePage(id: string, index: number): void {
  edit(() => pages.movePage(doc, id, index));
}
