// Rules for people and agents editing the same document at once (measured in test/live-editing.test.ts):
//   - Both changes are kept when they touch different properties.
//   - The person wins on the same property. Two cases:
//       a. Edits at the same moment: Yjs breaks ties by client id, so people's copies take ids from the
//          upper half of the range and an agent's working copies from the lower half.
//       b. Edits the agent hasn't seen: an agent step doesn't overwrite properties a person changed
//          since that agent last reported back (PersonEdits; the script API skips those changes and
//          tells the agent), because its script was written before those edits existed.
//   - Undo (Ctrl+Z) undoes only the person's own changes and never overwrites newer agent work; an
//     agent step can be undone as one unit.
//   - An agent step lands statement by statement as its script is written; if it fails, all of it is
//     removed again (trackStep), leaving people's edits made meanwhile.
//   - A person's delete wins over an agent adding inside the deleted frame: leftovers are removed.
import * as Y from "yjs";
import { generateKeyBetween } from "fractional-indexing";
import { ROOT_ID, canHaveChildren, type NodeType } from "./schema.js";
import { childIds, childIndex, ensurePage, isPart, nodesOf, recordIdOf, type ChildIndex } from "./store.js";

const HALF = 2 ** 31;
/** A client id for a person's copy of the document (wins ties). */
export const personClientId = () => HALF + Math.floor(Math.random() * HALF);
/** A client id for an agent's working copy (loses ties to people). */
export const agentClientId = () => 1 + Math.floor(Math.random() * (HALF - 1));

/** The origin of changes a person makes in a window (in that window's copy). */
export const PERSON_EDIT = "person-edit";

/** The origin of the initial document load into a window copy (skips per-record incremental scans). */
export const LOAD_ORIGIN = "doc-load";

/** The origin of a person's changes when the main process applies them (one per window). */
export class PersonChange {
  constructor(readonly windowId: number) {}
}

/** The origin of one agent step's changes. */
export class AgentChange {
  constructor(
    readonly agent: string,
    readonly step: number,
  ) {}
}

/** A person's undo history: only their own changes; quick successive edits (a drag) merge into one step. */
export function personUndo(doc: Y.Doc): Y.UndoManager {
  return new Y.UndoManager([nodesOf(doc), doc.getMap("variables"), doc.getMap("meta")], { trackedOrigins: new Set([PERSON_EDIT]), captureTimeout: 500 });
}

const scope = (doc: Y.Doc) => [nodesOf(doc), doc.getMap("variables"), doc.getMap("meta")];
/** Agents' undo histories, by document, so a failed step can be taken out of them. */
const histories = new WeakMap<Y.Doc, Set<Y.UndoManager>>();

/** Agents' undo history: each agent step is one entry, however many changes it lands in. */
export function agentUndo(doc: Y.Doc): Y.UndoManager {
  const um = new Y.UndoManager(scope(doc), { trackedOrigins: new Set([AgentChange]), captureTimeout: Infinity });
  let last: unknown;
  doc.on("beforeTransaction", (tr: Y.Transaction) => {
    if (!(tr.origin instanceof AgentChange) || tr.origin === last) return;
    um.stopCapturing();
    last = tr.origin;
  });
  um.on("stack-item-added", (e: { stackItem: { meta: Map<string, unknown> }; origin: unknown; type: string }) => {
    if (e.type === "undo") e.stackItem.meta.set("origin", e.origin);
  });
  if (!histories.has(doc)) histories.set(doc, new Set());
  histories.get(doc)!.add(um);
  return um;
}

/** Follows one agent step's changes so they can all be removed if the step fails. */
export function trackStep(doc: Y.Doc, origin: unknown): { revert(): void; dispose(): void } {
  const um = new Y.UndoManager(scope(doc), { trackedOrigins: new Set([origin]), captureTimeout: Infinity });
  return {
    revert() {
      while (um.undoStack.length) um.undo();
      um.clear();
      for (const h of histories.get(doc) ?? []) h.undoStack = h.undoStack.filter((i) => i.meta.get("origin") !== origin);
    },
    dispose: () => um.destroy(),
  };
}

/** Node properties, by node id. */
export type Touched = Map<string, Set<string>>;

/** Records which node properties people change, so an agent step can leave them alone (rule b). */
export class PersonEdits {
  private touched: Touched = new Map();
  private stop: () => void;
  constructor(doc: Y.Doc) {
    const nodes = nodesOf(doc);
    const onTx = (tr: Y.Transaction) => {
      if (!(tr.origin instanceof PersonChange)) return;
      for (const [type, keys] of tr.changed) {
        if (type.parent !== nodes || !(type._item?.parentSub)) continue;
        const id = type._item.parentSub;
        let set = this.touched.get(id);
        if (!set) this.touched.set(id, (set = new Set()));
        for (const k of keys) if (k) set.add(k);
      }
    };
    doc.on("afterTransaction", onTx);
    this.stop = () => doc.off("afterTransaction", onTx);
  }
  /** The properties changed since the last call, and start afresh. */
  take(): Touched {
    const t = this.touched;
    this.touched = new Map();
    return t;
  }
  /** The properties changed so far (without starting afresh). */
  peek(): Touched {
    return this.touched;
  }
  dispose(): void {
    this.stop();
  }
}

/** The origin of the document's own repairs (see repairTree). */
export const REPAIR = "repair";

/**
 * Makes the tree whole again after concurrent edits: removes nodes whose parent was deleted (an agent
 * added inside a frame a person deleted) and breaks parent loops (two concurrent moves into each other)
 * by moving one node of the loop to the page. Returns whether anything changed.
 */
export function repairTree(doc: Y.Doc): boolean {
  const nodes = nodesOf(doc);
  let changed = false;
  doc.transact(() => {
    for (;;) {
      const reachable = new Set<string>([ROOT_ID]);
      const queue = [ROOT_ID];
      const index = childIndex(doc);
      while (queue.length) for (const c of index.all(queue.pop()!)) if (!reachable.has(c)) (reachable.add(c), queue.push(c));
      const stray = [...nodes.keys()].filter((id) => !reachable.has(id));
      if (!stray.length) return;
      changed = true;
      // A stray node whose ancestors end at a missing parent is left over from a delete.
      const leftovers = stray.filter((id) => {
        const seen = new Set<string>();
        for (let p: string | undefined = id; p && p !== ROOT_ID; p = nodes.get(p)?.get("parent") as string | undefined) {
          if (seen.has(p)) return false; // a loop, not a leftover
          seen.add(p);
          if (!nodes.has(p)) return true;
        }
        return false;
      });
      if (leftovers.length) {
        leftovers.forEach((id) => nodes.delete(id));
        continue;
      }
      // Only loops remain: put one node of a loop on the current page, after its last node.
      const id = stray.sort()[0]!;
      const page = ensurePage(doc);
      const last = childIds(doc, page).at(-1);
      const rec = nodes.get(id)!;
      rec.set("parent", page);
      rec.set("order", generateKeyBetween(last ? (nodes.get(last)!.get("order") as string) : null, null));
    }
  }, REPAIR);
  return changed;
}

/**
 * Whether a transaction may have left the tree broken, so repairTree is worth its walk: it deleted
 * nodes, moved one (changed its parent), or added one under a parent that isn't there.
 */
export function touchesTree(doc: Y.Doc, tr: Y.Transaction): boolean {
  const nodes = nodesOf(doc);
  for (const key of tr.changed.get(nodes as unknown as Y.AbstractType<Y.YEvent<any>>) ?? []) {
    if (key === null) continue;
    const rec = nodes.get(key);
    if (!rec) return true;
    const parent = rec.get("parent");
    if (typeof parent === "string" && parent !== ROOT_ID && !nodes.has(parent)) return true;
  }
  for (const [type, keys] of tr.changed) if (type.parent === nodes && keys.has("parent")) return true;
  return false;
}

interface CachedStructure {
  dirty: boolean;
  index: ChildIndex;
}
const structureCache = new WeakMap<Y.Doc, CachedStructure>();

function getStructure(doc: Y.Doc): ChildIndex {
  let entry = structureCache.get(doc);
  if (!entry) {
    entry = { dirty: true, index: childIndex(doc) };
    entry.dirty = false;
    structureCache.set(doc, entry);
    const nodes = nodesOf(doc);
    doc.on("afterTransaction", (tr: Y.Transaction) => {
      if (entry!.dirty) return;
      if (tr.origin === LOAD_ORIGIN) {
        entry!.dirty = true;
        return;
      }
      const rootKeys = tr.changed.get(nodes as unknown as Y.AbstractType<Y.YEvent<any>>);
      if (rootKeys && rootKeys.size > 0) {
        entry!.dirty = true;
        return;
      }
      for (const [type, keys] of tr.changed) {
        if (type.parent === nodes && (keys.has("parent") || keys.has("within") || keys.has("replaces") || keys.has("ref"))) {
          entry!.dirty = true;
          return;
        }
      }
    });
    return entry.index;
  }
  if (entry.dirty) {
    entry.index = childIndex(doc);
    entry.dirty = false;
  }
  return entry.index;
}

type PlacedLayer = { prefix: string; placed: ReturnType<ChildIndex["placed"]> };

function layerMatch(
  layers: PlacedLayer[],
  fullPath: string,
  kind: "fills" | "replacements",
): { layerIdx: number; value: string[] | string } | undefined {
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i]!;
    let rel: string | undefined;
    if (l.prefix === "") rel = fullPath;
    else if (fullPath.startsWith(l.prefix + "/")) rel = fullPath.slice(l.prefix.length + 1);
    if (rel !== undefined) {
      const value = kind === "replacements" ? l.placed.replacements.get(rel) : l.placed.fills.get(rel);
      if (value !== undefined) return { layerIdx: i, value };
    }
  }
  return undefined;
}

function walkRecordIds(
  nodes: Y.Map<Y.Map<unknown>>,
  index: ChildIndex,
  kids: readonly string[],
  targetPath: string,
  prefix: string,
  layers: PlacedLayer[],
  seen: Set<string>,
): boolean {
  for (let i = 0; i < kids.length; i++) {
    const cid = kids[i]!;
    const fullPath = prefix ? `${prefix}/${cid}` : cid;
    const rep = layerMatch(layers, fullPath, "replacements");
    if (rep) {
      if (rep.layerIdx > 0 && walkRecordIds(nodes, index, [rep.value as string], targetPath, "", layers.slice(0, rep.layerIdx), seen)) {
        return true;
      }
      continue;
    }
    if (fullPath === targetPath) return true;
    const fill = layerMatch(layers, fullPath, "fills");
    if (fill) {
      if (fill.layerIdx > 0 && walkRecordIds(nodes, index, fill.value as string[], targetPath, "", layers.slice(0, fill.layerIdx), seen)) {
        return true;
      }
      continue;
    }
    const crec = nodes.get(cid);
    if (!crec) continue;
    const ctype = crec.get("type") as NodeType;
    if (ctype === "ref") {
      if (
        (targetPath.startsWith(fullPath + "/") || layers.length > 0) &&
        partExistsInRef(nodes, index, cid, targetPath, fullPath, layers, seen)
      ) {
        return true;
      }
    } else if (canHaveChildren(ctype)) {
      if (walkRecordIds(nodes, index, index.children(cid), targetPath, prefix, layers, seen)) return true;
    }
  }
  return false;
}

function partExistsInRef(
  nodes: Y.Map<Y.Map<unknown>>,
  index: ChildIndex,
  refId: string,
  targetPath: string,
  prefix: string,
  layers: PlacedLayer[],
  seen: Set<string>,
): boolean {
  const rec = nodes.get(refId);
  if (!rec || rec.get("type") !== "ref") return false;
  const mainId = rec.get("ref");
  if (typeof mainId !== "string" || seen.has(mainId) || !nodes.has(mainId)) return false;

  const placed = index.placed(refId);
  const rootFill = placed.fills.get("");
  if (rootFill) {
    if (layers.length === 0) return false;
    return walkRecordIds(nodes, index, rootFill, targetPath, "", layers, seen);
  }
  const nextLayers: PlacedLayer[] = [...layers, { prefix, placed }];

  const mainRec = nodes.get(mainId)!;
  seen.add(mainId);
  try {
    if (mainRec.get("type") === "ref") {
      return partExistsInRef(nodes, index, mainId, targetPath, prefix, nextLayers, seen);
    }
    return walkRecordIds(nodes, index, index.children(mainId), targetPath, prefix, nextLayers, seen);
  } finally {
    seen.delete(mainId);
  }
}

function partExists(doc: Y.Doc, id: string): boolean {
  const slash = id.indexOf("/");
  const refId = id.slice(0, slash);
  const targetPath = id.slice(slash + 1);
  const nodes = nodesOf(doc);
  const rec = nodes.get(refId);
  if (!rec || rec.get("type") !== "ref") return false;
  return partExistsInRef(nodes, getStructure(doc), refId, targetPath, "", [], new Set());
}

/** The selection after a change: kept if the node still exists, cleared if someone deleted it. */
export function reconcileSelection(doc: Y.Doc, id: string | null): string | null {
  if (!id || id === ROOT_ID) return null;
  if (!isPart(id)) return nodesOf(doc).has(id) ? id : null;
  // Touch recordIdOf only to keep import cleanly used; partExists slices directly.
  void recordIdOf;
  return partExists(doc, id) ? id : null;
}
