// What a person (or an agent) does with pages, as in Pen: add, rename, reorder, duplicate, delete, and
// choose which one the window shows. The pages themselves are records under the document (store.ts).
import type * as Y from "yjs";
import { ROOT_ID, type PenNode } from "./schema.js";
import { nodeAsPen } from "./file.js";
import * as store from "./store.js";

/** "Page N", the first such name no page has. */
function freshName(doc: Y.Doc, base = "Page"): string {
  const taken = new Set(store.pageIds(doc).map((id) => store.propsOf(doc, id).name));
  for (let n = store.pageIds(doc).length + 1; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}

/** Adds an empty page after the others (or at `index`). Returns its id; the window stays where it is. */
export function addPage(doc: Y.Doc, name?: string, index?: number): string {
  // A document that has no page yet gets its first one: the new page is its second.
  store.ensurePage(doc);
  return store.insert(doc, ROOT_ID, { type: "page", name: name?.trim() || freshName(doc) }, index);
}

/** Moves a page to `index` among the pages. */
export function movePage(doc: Y.Doc, id: string, index: number): void {
  if (!store.isPage(doc, id)) throw new store.DocError(`No page with id "${id}".`);
  const others = store.childIds(doc, ROOT_ID).filter((p) => p !== id);
  store.move(doc, id, ROOT_ID, Math.max(0, Math.min(index, others.length)));
}

/**
 * A copy of a page with everything on it, right after it. As in Pen, its components become instances
 * of the originals, left where the components were (so there is still one of each). Returns the copy.
 */
export function duplicatePage(doc: Y.Doc, id: string): string {
  if (!store.isPage(doc, id)) throw new store.DocError(`No page with id "${id}".`);
  const asInstances = (n: PenNode): PenNode => {
    if (n.reusable && typeof n.id === "string") {
      const ref: Record<string, unknown> = { type: "ref", ref: n.id };
      for (const k of ["name", "x", "y", "rotation", "layoutPosition"]) if (n[k] !== undefined) ref[k] = n[k];
      return ref as PenNode;
    }
    return n.children ? { ...n, children: n.children.map(asInstances) } : n;
  };
  const page = asInstances(nodeAsPen(doc, id));
  const name = store.propsOf(doc, id).name;
  const at = store.childIds(doc, ROOT_ID).indexOf(id) + 1;
  return store.insert(doc, ROOT_ID, { ...page, name: name ? `${name} copy` : freshName(doc) }, at);
}

/**
 * Deletes a page and everything on it. A window showing it shows the page before it (the next one
 * if it was first), and deleting the last page leaves an empty "Page 1", as in Pen.
 */
export function deletePage(doc: Y.Doc, id: string): void {
  const pages = store.pageIds(doc);
  const at = pages.indexOf(id);
  if (at < 0) throw new store.DocError(`No page with id "${id}".`);
  const showing = store.currentPage(doc) === id;
  store.remove(doc, id);
  if (showing) {
    const next = pages[at - 1] ?? pages[at + 1];
    if (next && store.isPage(doc, next)) store.setCurrentPage(doc, next);
  }
}
