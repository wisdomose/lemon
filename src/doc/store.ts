// The flat store: every node is one Y.Map in the "nodes" map, keyed by id, holding its type, parent
// id, order key among its siblings, and each of its .pen properties as its own key (so two people
// changing different properties of the same node never conflict).
//
// Components (Pen's): any node with `reusable: true` is a component. An instance of it is one record,
// type "ref", whose `ref` is the component's id; its own properties override the component's root, and
// its changes to the component's nodes are kept under the key "/<id path>" (so changes to different
// nodes never conflict). An instance is read as the component's tree (toTree): its nodes get the ids
// "<ref id>/<id path>", where the id path is the node's id in the component ("a"), or the path through
// an instance inside the component ("b/c"), as in Pen. Those ids work everywhere a record id does:
// changing one records a change on the ref, and deleting one hides it there (`enabled: false`).
//
// What an instance puts in place of the component's nodes are records of their own, children of the
// ref record:
//   - filling a node (a slot): records with `within` = the node's id path ("" for the component's
//     root), shown as that node's children instead of the component's — Pen's `children` on a ref,
//     and `children` in a `descendants` entry;
//   - replacing a node: a record with `replaces` = its id path — Pen's `descendants` entry with `type`.
// Their own children are ordinary records. Detach an instance (detach) to turn it into ordinary nodes.
import * as Y from "yjs";
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import {
  DEFAULTS,
  FIRST_PAGE_ID,
  FIRST_PAGE_NAME,
  NODE_TYPES,
  ROOT_ID,
  canHaveChildren,
  type Descendants,
  type NodeProps,
  type NodeType,
  type PenNode,
  type Theme,
  type Themes,
  type VariableType,
  type VariableValue,
  type TreeNode,
  type VariableDef,
  type Variables,
  type Vars,
} from "./schema.js";
import { valueIn, varsFor } from "./values.js";

/** Record keys that aren't .pen properties. */
const META = new Set(["type", "parent", "order", "within", "replaces"]);
/** A ref record's key for its changes to the component's node at `path`. */
const OVERRIDE = "/";
const isOverrideKey = (k: string) => k.startsWith(OVERRIDE);
/** Keys an update can't set: what a node is and where it sits. */
const FIXED = new Set(["type", "parent", "order", "within", "replaces", "children", "descendants", "id"]);

/** A ref's changes to its component's nodes: properties by id path. */
export type Overrides = Record<string, Partial<NodeProps>>;

/** Whether `id` names a node inside an instance ("<ref id>/<id path>") rather than a record. */
export const isPart = (id: string) => id.includes("/");
/** The record an id lives in: the ref, for a node inside an instance. */
export const recordIdOf = (id: string) => (isPart(id) ? id.slice(0, id.indexOf("/")) : id);
/** A part's id path inside its instance's component. */
const pathOf = (id: string) => id.slice(id.indexOf("/") + 1);

let _propsOut: Record<string, unknown> = {};
let _overridesOut: Overrides | undefined;
const collectRecordProp = (v: unknown, k: string) => {
  if (k.charCodeAt(0) !== 47 && !META.has(k)) _propsOut[k] = v;
};
const collectRecordOverride = (v: unknown, k: string) => {
  if (k.charCodeAt(0) === 47) (_overridesOut ??= {})[k.slice(OVERRIDE.length)] = v as Partial<NodeProps>;
};
const collectRecordPropOrOverride = (v: unknown, k: string) => {
  if (k.charCodeAt(0) === 47) {
    (_overridesOut ??= {})[k.slice(OVERRIDE.length)] = v as Partial<NodeProps>;
  } else if (k !== "ref" && !META.has(k)) {
    _propsOut[k] = v;
  }
};

/** A record's own properties (not its place, nor a ref's changes to its component's nodes). */
function recordProps(rec: Y.Map<unknown>): NodeProps {
  const props: Record<string, unknown> = {};
  _propsOut = props;
  rec.forEach(collectRecordProp);
  if (props.ref !== undefined && rec.get("type") === "ref") delete props.ref;
  return props as NodeProps;
}

/** A ref record's changes to its component's nodes, by id path. */
function recordOverrides(rec: Y.Map<unknown>): Overrides {
  _overridesOut = undefined;
  rec.forEach(collectRecordOverride);
  const out = _overridesOut ?? {};
  _overridesOut = undefined;
  return out;
}

/** Reads both own props and overrides of a ref record in a single Y.Map pass. */
function recordPropsAndOverrides(rec: Y.Map<unknown>): { props: NodeProps; overrides: Overrides | undefined } {
  const props: Record<string, unknown> = {};
  _propsOut = props;
  _overridesOut = undefined;
  rec.forEach(collectRecordPropOrOverride);
  const overrides = _overridesOut;
  _overridesOut = undefined;
  return { props: props as NodeProps, overrides };
}

const compRootPropsCache = new WeakMap<NodeProps, NodeProps>();
/** What an instance doesn't take from its component's root: its place and its being a component. */
function componentRootProps(props: NodeProps): NodeProps {
  let cached = compRootPropsCache.get(props);
  if (!cached) {
    const { reusable: _r, x: _x, y: _y, ...rest } = props;
    void _r, void _x, void _y;
    cached = rest;
    compRootPropsCache.set(props, cached);
  }
  return cached;
}

export function nodesOf(doc: Y.Doc): Y.Map<Y.Map<unknown>> {
  return doc.getMap("nodes");
}
/** The document's variables: name → definition. */
export function variablesOf(doc: Y.Doc): Y.Map<VariableDef> {
  return doc.getMap("variables");
}
/** The rest of the file's top level: "themes", "imports" and anything else a file carries. */
export function metaOf(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap("meta");
}

/**
 * A record's type as the tree reads it. A `variants` node lays out and draws as the frame it is (its
 * axes in `reusable` tell it apart: isVariantAxes); the file keeps its own type.
 */
export const treeType = (t: NodeType): NodeType => (t === "variants" ? "frame" : t);

/** Whether `reusable` declares a `variants` node's axes ({ size: ["sm", "lg"] }) rather than one variant's values. */
export const isVariantAxes = (r: unknown): r is Record<string, string[]> =>
  !!r && typeof r === "object" && !Array.isArray(r) && Object.values(r).some(Array.isArray);

// ---- Pages -------------------------------------------------------------------------------------
// The document's children are its pages (Pen 2.28): records of type "page" whose parent is ROOT_ID.
// Each is a canvas of its own; a node is "top level" when its parent is a page. Ids are unique
// across the whole document, so a component on one page is used on any other.
//
// Which page a window shows isn't part of the file, nor undone: it is kept in the "view" map, which
// the window and its editor share (one window per document) and the file never writes.

/** What the window shows of the document: "page", the current page's id. Not saved, not undone. */
export function viewOf(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap("view");
}

/** The document's pages, in order. */
export function pageIds(doc: Y.Doc): string[] {
  const nodes = nodesOf(doc);
  return childIds(doc, ROOT_ID).filter((id) => nodes.get(id)?.get("type") === "page");
}

/** Whether `id` is a page. */
export const isPage = (doc: Y.Doc, id: string | undefined): boolean => !!id && nodesOf(doc).get(id)?.get("type") === "page";

/** Whether `id` is where top-level nodes sit: a page, or the document itself. */
export const isTopParent = (doc: Y.Doc, id: string | undefined): boolean => id === ROOT_ID || isPage(doc, id);

/**
 * The page the window shows: the one it chose, while that page exists, else the first. ROOT_ID when
 * the document has no page yet (a new, empty document: its first node makes "Page 1").
 */
export function currentPage(doc: Y.Doc): string {
  const chosen = viewOf(doc).get("page");
  if (typeof chosen === "string" && isPage(doc, chosen)) return chosen;
  return pageIds(doc)[0] ?? ROOT_ID;
}

/** Whether a transaction only changed which page is shown: nothing to save, repair or follow. */
export function onlyView(doc: Y.Doc, tr: Y.Transaction): boolean {
  const view = viewOf(doc) as unknown;
  if (!tr.changed.size) return false;
  for (const type of tr.changed.keys()) if ((type as unknown) !== view) return false;
  return true;
}

/** Shows page `id` in the window. */
export function setCurrentPage(doc: Y.Doc, id: string): void {
  if (!isPage(doc, id)) throw new DocError(`No page with id "${id}".`);
  if (viewOf(doc).get("page") !== id) viewOf(doc).set("page", id);
}

/** The page a node is on (a page is on itself); undefined for the document or a node that isn't there. */
export function pageOf(doc: Y.Doc, id: string): string | undefined {
  const nodes = nodesOf(doc);
  for (let p: string | undefined = recordIdOf(id), n = 0; p && p !== ROOT_ID && n < 10_000; n++) {
    const rec = nodes.get(p);
    if (!rec) return undefined;
    if (rec.get("type") === "page") return p;
    p = rec.get("parent") as string | undefined;
  }
  return undefined;
}

/** The current page, made ("Page 1", as in Pen) if the document has none yet. */
export function ensurePage(doc: Y.Doc): string {
  const page = currentPage(doc);
  if (page !== ROOT_ID) return page;
  const id = nodesOf(doc).has(FIRST_PAGE_ID) ? newId(doc) : FIRST_PAGE_ID;
  return makeRecord(doc, { type: "page", id, name: FIRST_PAGE_NAME }, ROOT_ID, generateKeyBetween(null, null), undefined, true);
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(5));
  let id = "";
  for (let i = 0; i < bytes.length; i++) id += ALPHABET[bytes[i]! % ALPHABET.length];
  return id;
}

/** A new id like Pen's: five letters and digits, unused in `doc`. */
export function newId(doc?: Y.Doc): string {
  for (;;) {
    const id = randomId();
    if (!doc || !nodesOf(doc).has(id)) return id;
  }
}

function newIdWithSet(usedIds: Set<string>): string {
  for (;;) {
    const id = randomId();
    if (!usedIds.has(id)) return id;
  }
}

export class DocError extends Error {}

const byOrder = (a: { id: string; order: string }, b: { id: string; order: string }) =>
  a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : 1;

/** Ordinary children of `parentId` (not what a ref puts in its component), sorted by order key. */
export function childIds(doc: Y.Doc, parentId: string): string[] {
  const out: { id: string; order: string }[] = [];
  for (const [id, rec] of nodesOf(doc)) {
    if (rec.get("parent") === parentId && !isPlaced(rec)) out.push({ id, order: rec.get("order") as string });
  }
  return out.sort(byOrder).map((o) => o.id);
}

/** Whether a record is something a ref puts in its component (a fill or a replacement). */
const isPlaced = (rec: Y.Map<unknown>) => rec.has("within") || rec.has("replaces");

/** A ref record's fills and replacements: records by the id path they fill or replace. */
function placedIn(doc: Y.Doc, refId: string): { fills: Map<string, string[]>; replacements: Map<string, string> } {
  const fills = new Map<string, { id: string; order: string }[]>();
  const replacements = new Map<string, string>();
  for (const [id, rec] of nodesOf(doc)) {
    if (rec.get("parent") !== refId) continue;
    const within = rec.get("within");
    if (typeof within === "string") {
      let list = fills.get(within);
      if (!list) fills.set(within, (list = []));
      list.push({ id, order: rec.get("order") as string });
    }
    const replaces = rec.get("replaces");
    if (typeof replaces === "string") replacements.set(replaces, id);
  }
  return { fills: new Map([...fills].map(([k, v]) => [k, v.sort(byOrder).map((o) => o.id)])), replacements };
}

/** Every record a node's subtree is made of: its ordinary children and a ref's fills and replacements. */
export function allChildIds(doc: Y.Doc, parentId: string): string[] {
  const out: string[] = [];
  for (const [id, rec] of nodesOf(doc)) if (rec.get("parent") === parentId) out.push(id);
  return out;
}

/** childIds, allChildIds and placedIn for every parent, read in one pass over the document. */
export interface ChildIndex {
  children(parentId: string): string[];
  all(parentId: string): string[];
  placed(refId: string): { fills: Map<string, string[]>; replacements: Map<string, string> };
}

/**
 * The document's children by parent, for walks over a subtree: each of childIds, allChildIds and
 * placedIn reads every record, so calling them once per node is quadratic (minutes on a board of
 * 25k nodes). Valid until the tree changes.
 */
const EMPTY_IDS: string[] = [];
const EMPTY_FILLS = new Map<string, string[]>();
const EMPTY_REPLACEMENTS = new Map<string, string>();

export function childIndex(doc: Y.Doc): ChildIndex {
  const steps = childIndexSteps(doc);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** Records childIndexSteps reads between pauses. */
const INDEX_STEP = 20_000;

/**
 * childIndex, built a few thousand records at a time: it pauses (yields) between them, so a writer can
 * let other work run meanwhile on a huge board (reading three million records takes seconds). If the
 * document changes during a pause, the index is not to be used (nor building it continued).
 */
export function* childIndexSteps(doc: Y.Doc): Generator<void, ChildIndex> {
  const ordinary = new Map<string, { id: string; order: string }[]>();
  const all = new Map<string, string[]>();
  const fills = new Map<string, Map<string, { id: string; order: string }[]>>();
  const replacements = new Map<string, Map<string, string>>();
  const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => {
    const list = m.get(k);
    if (list) list.push(v);
    else m.set(k, [v]);
  };
  let read = 0;
  for (const [id, rec] of nodesOf(doc)) {
    if (++read % INDEX_STEP === 0) yield;
    const parent = rec.get("parent");
    if (typeof parent !== "string") continue;
    const order = rec.get("order") as string;
    push(all, parent, id);
    const within = rec.get("within");
    const replaces = rec.get("replaces");
    if (typeof within === "string") {
      let m = fills.get(parent);
      if (!m) fills.set(parent, (m = new Map()));
      push(m, within, { id, order });
    } else if (typeof replaces === "string") {
      let m = replacements.get(parent);
      if (!m) replacements.set(parent, (m = new Map()));
      m.set(replaces, id);
    } else {
      push(ordinary, parent, { id, order });
    }
  }
  const sorted = new Map<string, string[]>();
  const sortedFills = new Map<string, Map<string, string[]>>();
  return {
    children(parentId) {
      let out = sorted.get(parentId);
      if (!out) {
        const raw = ordinary.get(parentId);
        if (!raw) return EMPTY_IDS;
        raw.sort(byOrder);
        out = raw.map((o) => o.id);
        sorted.set(parentId, out);
      }
      return out;
    },
    all: (parentId) => all.get(parentId) ?? EMPTY_IDS,
    placed(refId) {
      let fm = sortedFills.get(refId);
      if (!fm) {
        const rawFills = fills.get(refId);
        if (rawFills) {
          fm = new Map();
          for (const [k, v] of rawFills) {
            v.sort(byOrder);
            fm.set(k, v.map((o) => o.id));
          }
          sortedFills.set(refId, fm);
        } else {
          fm = EMPTY_FILLS;
        }
      }
      return {
        fills: fm,
        replacements: replacements.get(refId) ?? EMPTY_REPLACEMENTS,
      };
    },
  };
}

function orderKeyAmong(doc: Y.Doc, siblings: string[], index: number | undefined): string {
  const at = index === undefined || index > siblings.length ? siblings.length : Math.max(0, index);
  const nodes = nodesOf(doc);
  const before = at > 0 ? (nodes.get(siblings[at - 1]!)!.get("order") as string) : null;
  const after = at < siblings.length ? (nodes.get(siblings[at]!)!.get("order") as string) : null;
  return generateKeyBetween(before, after);
}

export function exists(doc: Y.Doc, id: string): boolean {
  if (id === ROOT_ID) return true;
  if (!isPart(id)) return nodesOf(doc).has(id);
  return !!partOf(doc, id);
}

/** A node as it reads: a ref or a node inside one, read through its component. */
function readNode(doc: Y.Doc, id: string): TreeNode | undefined {
  if (id === ROOT_ID || !nodesOf(doc).has(recordIdOf(id))) return undefined;
  return isPart(id) ? partOf(doc, id) : toTree(doc, id);
}

/** A node inside an instance, read through the instance's component. */
function partOf(doc: Y.Doc, id: string): TreeNode | undefined {
  const root = recordIdOf(id);
  if (!nodesOf(doc).has(root)) return undefined;
  const find = (n: TreeNode): TreeNode | undefined => (n.id === id ? n : n.children.map(find).find(Boolean));
  return find(toTree(doc, root));
}

/** What a node is drawn as: a ref is its component's type. */
export function typeOf(doc: Y.Doc, id: string): NodeType | undefined {
  const rec = nodesOf(doc).get(id);
  if (rec && rec.get("type") !== "ref") return rec.get("type") as NodeType;
  return readNode(doc, id)?.type;
}

/** Whether `id` is an instance (a ref), including one inside another instance. */
export function isInstance(doc: Y.Doc, id: string): boolean {
  return isPart(id) ? !!partOf(doc, id)?.instance : nodesOf(doc).get(id)?.get("type") === "ref";
}

/** The component an instance shows. */
export function mainOf(doc: Y.Doc, id: string): string | undefined {
  return isPart(id) ? partOf(doc, id)?.instance : (nodesOf(doc).get(id)?.get("ref") as string | undefined);
}

const PART = "is inside an instance of a component: change the component, or detach the instance first";

function requireNode(doc: Y.Doc, id: string): Y.Map<unknown> {
  const rec = nodesOf(doc).get(id);
  if (!rec) throw new DocError(`No node with id "${id}".`);
  return rec;
}

/**
 * Where new children of `parentId` go: an ordinary frame or group, the page, or a slot inside an
 * instance (the ref record, filling the node at `within`).
 */
type Container = { parent: string; within?: string };
function containerFor(doc: Y.Doc, parentId: string, type?: NodeType): Container {
  // Pages go in the document, and only there. Anything else put in the document goes on the current page.
  if (type === "page") {
    if (parentId !== ROOT_ID) throw new DocError("A page can only be added to the document.");
    return { parent: ROOT_ID };
  }
  if (parentId === ROOT_ID) return { parent: ensurePage(doc) };
  const rec = nodesOf(doc).get(parentId);
  const node = isPart(parentId) || rec?.get("type") === "ref" ? readNode(doc, parentId) : undefined;
  if (node) {
    // Inside an instance: a node the instance fills (a slot, or one it already fills) takes children.
    const refId = recordIdOf(parentId);
    const path = isPart(parentId) ? pathOf(parentId) : "";
    if (!canHaveChildren(node.type)) throw new DocError(`"${parentId}" is a ${node.type}; only frames and groups can have children.`);
    const slot = node.props.slot;
    const filled = placedIn(doc, refId).fills.has(path);
    if (!filled && !(Array.isArray(slot) || node.children.length === 0)) {
      throw new DocError(`"${parentId}" ${PART}. To put new content there, replace it (replace) or make it a slot in the component.`);
    }
    return { parent: refId, within: path };
  }
  if (!rec) throw new DocError(`No node with id "${parentId}".`);
  const t = rec.get("type") as NodeType;
  if (!canHaveChildren(t)) throw new DocError(`"${parentId}" is a ${t}; only frames and groups can have children.`);
  return { parent: parentId };
}

/** The records already in a container, in order. */
function siblingsIn(doc: Y.Doc, c: Container): string[] {
  if (c.within === undefined) return childIds(doc, c.parent);
  return placedIn(doc, c.parent).fills.get(c.within) ?? [];
}

function setProps(rec: Y.Map<unknown>, props: Partial<NodeProps>): void {
  for (const [k, v] of Object.entries(props)) {
    if (FIXED.has(k) || isOverrideKey(k)) continue;
    if (v === null || v === undefined) rec.delete(k);
    else rec.set(k, v);
  }
}

/** Sets a ref's changes to its component's nodes (merged with what it has; null removes a change). */
function setOverrides(rec: Y.Map<unknown>, overrides: Overrides): void {
  for (const [path, props] of Object.entries(overrides)) {
    if (!path || !props || typeof props !== "object") continue;
    const key = OVERRIDE + path;
    const next: Record<string, unknown> = { ...((rec.get(key) as object | undefined) ?? {}) };
    for (const [k, v] of Object.entries(props)) {
      if (FIXED.has(k) || k === "reusable") continue;
      if (v === null || v === undefined) delete next[k];
      else next[k] = v;
    }
    if (Object.keys(next).length) rec.set(key, next);
    else rec.delete(key);
  }
}

/** The components whose instances appear inside `mains`' trees, and so on down, with `mains`. */
function mainsReached(doc: Y.Doc, mains: Iterable<string>): Set<string> {
  const out = new Set<string>();
  const queue = [...mains];
  while (queue.length) {
    const m = queue.pop()!;
    if (out.has(m)) continue;
    out.add(m);
    for (const i of instancesWithin(doc, m)) queue.push(nodesOf(doc).get(i)!.get("ref") as string);
  }
  return out;
}

/** Ref records in the subtree at `id` (itself included). */
function instancesWithin(doc: Y.Doc, id: string): string[] {
  const nodes = nodesOf(doc);
  const index = childIndex(doc);
  const out: string[] = [];
  const walk = (n: string) => {
    if (nodes.get(n)?.get("type") === "ref") out.push(n);
    for (const c of index.all(n)) walk(c);
  };
  walk(id);
  return out;
}

/** Refuses to place instances of `mains` inside `parentId` when that would put a component inside itself. */
function refuseLoop(doc: Y.Doc, mains: Iterable<string>, parentId: string): void {
  const reached = mainsReached(doc, mains);
  for (let p: string | undefined = recordIdOf(parentId); p && p !== ROOT_ID; p = nodesOf(doc).get(p)?.get("parent") as string | undefined) {
    if (reached.has(p)) throw new DocError("A component can't contain an instance of itself.");
  }
}

/** Whether a record is a component: `reusable: true`, or a `variants` node (its axes in `reusable`). */
const isComponentRecord = (rec: Y.Map<unknown>) => rec.get("reusable") === true || (rec.get("type") === "variants" && isObjectValue(rec.get("reusable")));
const isObjectValue = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * A ref to one variant inside a `variants` node is a ref to the `variants` node that picks it (as in
 * Pen): `{ ref: variantId }` becomes `{ ref: variantsId, variant: its axis values }`.
 */
function refToVariant(doc: Y.Doc, spec: PenNode): PenNode {
  if (spec.type !== "ref" || typeof spec.ref !== "string") return spec;
  const rec = nodesOf(doc).get(spec.ref);
  const parent = rec?.get("parent") as string | undefined;
  const reusable = rec?.get("reusable");
  if (!rec || !isObjectValue(reusable) || nodesOf(doc).get(parent ?? "")?.get("type") !== "variants") return spec;
  return { ...spec, ref: parent!, variant: { ...(reusable as Record<string, string>), ...(spec.variant ?? {}) } };
}

/** Checks a node about to be made: a known type, children only where allowed, a ref's component. */
function checkSpec(doc: Y.Doc, spec: PenNode, parentId: string): void {
  if (!spec || typeof spec !== "object") throw new DocError("A node must be an object.");
  if (!NODE_TYPES.includes(spec.type)) {
    throw new DocError(`Unknown node type "${String(spec.type)}". Use one of: ${NODE_TYPES.join(", ")}.`);
  }
  if (spec.type === "page" && parentId !== ROOT_ID) throw new DocError("A page can only be added to the document.");
  if (spec.children?.length && !canHaveChildren(spec.type) && spec.type !== "ref") {
    throw new DocError(`A ${spec.type} can't have children; only frames and groups can. Wrap them in a frame.`);
  }
  if (spec.type === "ref") {
    const main = typeof spec.ref === "string" ? nodesOf(doc).get(spec.ref) : undefined;
    if (!main) throw new DocError(`A ref needs \`ref\`: the id of a component${spec.ref ? ` ("${spec.ref}" doesn't exist)` : ""}.`);
    if (!isComponentRecord(main)) throw new DocError(`"${spec.ref}" isn't a component; set \`reusable: true\` on it first.`);
    refuseLoop(doc, [spec.ref!], parentId);
  }
}

/** Splits a ref's `descendants` into property changes, fills (`children`) and replacements (`type`). */
function splitDescendants(d: Descendants | undefined): { overrides: Overrides; fills: [string, PenNode[]][]; replacements: [string, PenNode][] } {
  const overrides: Overrides = {};
  const fills: [string, PenNode[]][] = [];
  const replacements: [string, PenNode][] = [];
  for (const [path, entry] of Object.entries(d ?? {})) {
    if (!entry || typeof entry !== "object") continue;
    if (typeof entry.type === "string") {
      replacements.push([path, entry as PenNode]);
      continue;
    }
    const { children, ...props } = entry;
    if (Object.keys(props).length) overrides[path] = props as Partial<NodeProps>;
    if (Array.isArray(children)) fills.push([path, children as PenNode[]]);
  }
  return { overrides, fills, replacements };
}

const SEQ_KEYS: string[] = [];
{
  let last: string | null = null;
  for (let i = 0; i < 256; i++) SEQ_KEYS.push((last = generateKeyBetween(last, null)));
}

function addChildrenBatch(
  doc: Y.Doc,
  parentId: string,
  list: PenNode[],
  where: string | undefined,
  keepId: boolean,
  nodes: Y.Map<Y.Map<unknown>>,
  usedIds: Set<string> | undefined,
): void {
  const len = list.length;
  if (!len) return;
  const childPlace = where === undefined ? undefined : { within: where };
  if (len === 1) {
    const c = list[0];
    if (c && typeof c === "object") makeRecord(doc, c, parentId, "a0", childPlace, keepId, nodes, usedIds);
    return;
  }
  if (len <= SEQ_KEYS.length) {
    let keyIdx = 0;
    for (let i = 0; i < len; i++) {
      const c = list[i];
      if (!c || typeof c !== "object") continue;
      makeRecord(doc, c, parentId, SEQ_KEYS[keyIdx++]!, childPlace, keepId, nodes, usedIds);
    }
    return;
  }
  let last: string | null = null;
  for (let i = 0; i < len; i++) {
    const c = list[i];
    if (!c || typeof c !== "object") continue;
    last = generateKeyBetween(last, null);
    makeRecord(doc, c, parentId, last, childPlace, keepId, nodes, usedIds);
  }
}

/** Makes the record for one node (and its subtree) without checks: for reading files and copying. */
function makeRecord(
  doc: Y.Doc,
  spec: PenNode,
  parent: string,
  order: string,
  place?: { within?: string; replaces?: string },
  keepId = false,
  nodes: Y.Map<Y.Map<unknown>> = nodesOf(doc),
  usedIds?: Set<string>,
): string {
  const specId = spec.id;
  let id: string;
  if (keepId && typeof specId === "string" && specId && !specId.includes("/") && !(usedIds ? usedIds.has(specId) : nodes.has(specId))) {
    id = specId;
  } else {
    id = usedIds ? newIdWithSet(usedIds) : newId(doc);
  }
  usedIds?.add(id);

  const rec = new Y.Map<unknown>();
  const type = spec.type;
  rec.set("type", type);
  rec.set("parent", parent);
  rec.set("order", order);
  if (place?.within !== undefined) rec.set("within", place.within);
  if (place?.replaces !== undefined) rec.set("replaces", place.replaces);
  if (type === "ref" && typeof spec.ref === "string") rec.set("ref", spec.ref);

  for (const k in spec) {
    if (FIXED.has(k) || k.charCodeAt(0) === 47) continue;
    const v = spec[k];
    if (v !== null && v !== undefined) rec.set(k, v);
  }

  let fills: [string, PenNode[]][] | undefined;
  let replacements: [string, PenNode][] | undefined;
  const desc = spec.descendants;
  if (type === "ref" && desc && typeof desc === "object") {
    for (const path in desc) {
      const entry = desc[path];
      if (!entry || typeof entry !== "object") continue;
      if (typeof entry.type === "string") {
        (replacements ??= []).push([path, entry as PenNode]);
        continue;
      }
      let next: Record<string, unknown> | undefined;
      for (const k in entry) {
        if (k === "children" || FIXED.has(k) || k === "reusable") continue;
        const v = (entry as Record<string, unknown>)[k];
        if (v !== null && v !== undefined) (next ??= {})[k] = v;
      }
      // An empty path names no node inside the component: its properties are ignored, as setOverrides does.
      if (next && path) rec.set(OVERRIDE + path, next);
      if (Array.isArray(entry.children)) (fills ??= []).push([path, entry.children as PenNode[]]);
    }
  }

  nodes.set(id, rec);

  const children = spec.children;
  if (type === "ref") {
    if (Array.isArray(children)) addChildrenBatch(doc, id, children, "", keepId, nodes, usedIds);
    if (fills) for (let i = 0; i < fills.length; i++) addChildrenBatch(doc, id, fills[i]![1], fills[i]![0], keepId, nodes, usedIds);
    if (replacements) {
      for (let i = 0; i < replacements.length; i++) {
        makeRecord(doc, replacements[i]![1], id, "a0", { replaces: replacements[i]![0] }, keepId, nodes, usedIds);
      }
    }
  } else if (Array.isArray(children)) {
    addChildrenBatch(doc, id, children, undefined, keepId, nodes, usedIds);
  }
  return id;
}

/**
 * Inserts `spec` (with nested children; a ref with `descendants`) under `parentId` at `index`
 * (default: last). New nodes get new ids, as in Pen. Returns the new node's id.
 */
export function insert(doc: Y.Doc, parentId: string, spec: PenNode, index?: number): string {
  spec = refToVariant(doc, spec);
  const c = containerFor(doc, parentId, spec?.type);
  checkSpec(doc, spec, c.parent);
  const check = (s: PenNode) => {
    for (const child of s.children ?? []) checkSpec(doc, child, c.parent), check(child);
  };
  check(spec);
  const order = orderKeyAmong(doc, siblingsIn(doc, c), index);
  return makeRecord(doc, { ...DEFAULTS[spec.type], ...spec }, c.parent, order, c.within === undefined ? undefined : { within: c.within });
}

/** Reads a whole node tree as given (file contents), keeping its ids where they're free. */
export function insertAsIs(doc: Y.Doc, parentId: string, spec: PenNode, order: string): string {
  // As insert: only pages go in the document itself; anything else goes on the current page.
  const parent = parentId === ROOT_ID && spec.type !== "page" ? ensurePage(doc) : parentId;
  return makeRecord(doc, spec, parent, order, undefined, true);
}

/** Batch-inserts top-level file children into `doc` in a single pass using a local ID set. */
export function insertBatch(doc: Y.Doc, children: PenNode[]): void {
  const nodes = nodesOf(doc);
  const usedIds = new Set<string>(nodes.keys());
  const keys = generateNKeysBetween(null, null, children.length);
  for (let i = 0; i < children.length; i++) {
    makeRecord(doc, children[i]!, ROOT_ID, keys[i]!, undefined, true, nodes, usedIds);
  }
}

/**
 * Gives every node of a file's tree (`children`, read from a file) the id it will have as a record:
 * its own where it is free, else a new one (as insertBatch would; in place). Then any number of
 * documents filled from the tree (insertBatchSteps) have the same records. Returns how many nodes.
 */
export function assignIds(children: PenNode[]): number {
  const used = new Set<string>();
  let count = 0;
  const visit = (spec: PenNode) => {
    count++;
    const id = spec.id;
    if (typeof id === "string" && id && !id.includes("/") && !used.has(id)) used.add(id);
    else {
      const fresh = newIdWithSet(used);
      used.add(fresh);
      spec.id = fresh;
    }
    const list = (l: unknown) => {
      if (Array.isArray(l)) for (const c of l) if (c && typeof c === "object") visit(c as PenNode);
    };
    // In makeRecord's order: an instance's children, its slots' fills, then its replacements.
    if (spec.type === "ref") {
      list(spec.children);
      const desc = spec.descendants;
      if (desc && typeof desc === "object") {
        for (const path in desc) {
          const entry = desc[path];
          if (entry && typeof entry === "object" && typeof entry.type !== "string") list(entry.children);
        }
        for (const path in desc) {
          const entry = desc[path];
          if (entry && typeof entry === "object" && typeof entry.type === "string") visit(entry as PenNode);
        }
      }
    } else list(spec.children);
  };
  for (const c of children) visit(c);
  return count;
}

/** The order keys addChildrenBatch gives a list's nodes (by index; none for what isn't a node). */
function childKeys(list: readonly unknown[]): (string | undefined)[] {
  const out = new Array<string | undefined>(list.length);
  let k = 0;
  let last: string | null = null;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c || typeof c !== "object") continue;
    last = k < SEQ_KEYS.length ? SEQ_KEYS[k]! : generateKeyBetween(last, null);
    out[i] = last;
    k++;
  }
  return out;
}

/** Which of a file's nodes go in a document filled from it: all of one, some of it (the node, and its children as they say), or none. */
export type Keep = (spec: PenNode) => "all" | "some" | "none";

/**
 * insertBatch a little at a time, as a generator: it pauses (yields) about every `every` records, for
 * the caller to end the transaction and let other work run. With `keep`, only some of the nodes go in
 * (a window's share of a big file), with the same order keys as when all do. The tree's ids must
 * already be assigned (assignIds).
 */
export function* insertBatchSteps(doc: Y.Doc, children: PenNode[], keep?: Keep, every = 10_000): Generator<void> {
  const nodes = nodesOf(doc);
  const usedIds = new Set<string>(nodes.keys());
  // (usedIds grows a record at a time; a Y.Map's size counts them all.)
  let next = usedIds.size + every;
  const put = function* (spec: PenNode, parent: string, order: string, how: "all" | "some"): Generator<void> {
    // An instance is never split up (its children are fills of its component's slots).
    if (spec.type === "ref" || (how === "all" && !Array.isArray(spec.children))) {
      makeRecord(doc, spec, parent, order, undefined, true, nodes, usedIds);
      return;
    }
    // Its own record first, then its children one by one (so a page of thousands can pause between them).
    const id = makeRecord(doc, { ...spec, children: undefined } as PenNode, parent, order, undefined, true, nodes, usedIds);
    if (!Array.isArray(spec.children)) return;
    const kids = spec.children as PenNode[];
    const keys = childKeys(kids);
    for (let i = 0; i < kids.length; i++) {
      const key = keys[i];
      if (key === undefined) continue;
      const c = kids[i]!;
      const childHow = how === "all" ? "all" : keep!(c);
      if (childHow === "none") continue;
      if (childHow === "all") makeRecord(doc, c, id, key, undefined, true, nodes, usedIds);
      else yield* put(c, id, key, "some");
      if (usedIds.size >= next) {
        next = usedIds.size + every;
        yield;
      }
    }
  };
  const keys = generateNKeysBetween(null, null, children.length);
  for (let i = 0; i < children.length; i++) {
    const c = children[i]!;
    const how = keep ? keep(c) : "all";
    if (how === "none") continue;
    yield* put(c, ROOT_ID, keys[i]!, how);
  }
}

export function update(doc: Y.Doc, id: string, props: Partial<NodeProps>): void {
  if (id === ROOT_ID) throw new DocError("The document itself has no properties.");
  for (const k of ["type", "parent", "children", "id", "descendants"]) {
    if (k in props) throw new DocError(`update changes properties only, not \`${k}\`; use move() to change the parent and replace() to swap a node.`);
  }
  if (isPart(id)) {
    if (!partOf(doc, id)) throw new DocError(`No node with id "${id}".`);
    setOverrides(nodesOf(doc).get(recordIdOf(id))!, { [pathOf(id)]: props });
    return;
  }
  const rec = requireNode(doc, id);
  if ("ref" in props && rec.get("type") === "ref") throw new DocError("A ref's `ref` can't change; insert a new instance instead.");
  // A component stops being one: its instances become ordinary nodes first.
  if ("reusable" in props && !props.reusable && rec.get("reusable")) detachInstancesOf(doc, [id]);
  setProps(rec, props);
}

/** Deletes a node; a node inside an instance is hidden there instead (Pen's `enabled: false`). */
export function remove(doc: Y.Doc, id: string): void {
  if (id === ROOT_ID) throw new DocError("The document itself can't be deleted.");
  if (isPart(id)) return update(doc, id, { enabled: false });
  requireNode(doc, id);
  // Instances of components deleted here (outside what is deleted) become ordinary nodes first.
  const mains: string[] = [];
  const index = childIndex(doc);
  const walk = (n: string) => {
    if (nodesOf(doc).get(n)?.get("reusable")) mains.push(n);
    index.all(n).forEach(walk);
  };
  walk(id);
  if (mains.length) detachInstancesOf(doc, mains, id);
  const wasPage = nodesOf(doc).get(id)?.get("type") === "page";
  removeRecords(doc, id);
  // A document always has a page: deleting the last one leaves an empty "Page 1" (as in Pen).
  if (wasPage && !pageIds(doc).length) ensurePage(doc);
}

function removeRecords(doc: Y.Doc, id: string, index: ChildIndex = childIndex(doc)): void {
  for (const child of index.all(id)) removeRecords(doc, child, index);
  nodesOf(doc).delete(id);
}

/**
 * Puts a new node in place of `id` (Pen's Replace): inside an instance, the instance shows it instead
 * of the component's node; elsewhere, the old node is deleted and the new one takes its place.
 */
export function replace(doc: Y.Doc, id: string, spec: PenNode): string {
  if (id === ROOT_ID) throw new DocError("The document itself can't be replaced.");
  if (isPart(id)) {
    if (!partOf(doc, id)) throw new DocError(`No node with id "${id}".`);
    const refId = recordIdOf(id);
    const path = pathOf(id);
    checkSpec(doc, spec, refId);
    const old = placedIn(doc, refId).replacements.get(path);
    if (old) removeRecords(doc, old);
    return makeRecord(doc, { ...DEFAULTS[spec.type], ...spec }, refId, "a0", { replaces: path });
  }
  const rec = requireNode(doc, id);
  const parent = rec.get("parent") as string;
  const place = { within: rec.get("within") as string | undefined, replaces: rec.get("replaces") as string | undefined };
  checkSpec(doc, spec, parent);
  const order = rec.get("order") as string;
  remove(doc, id);
  return makeRecord(doc, { ...DEFAULTS[spec.type], ...spec }, parent, order, place);
}

export function move(doc: Y.Doc, id: string, parentId: string, index?: number): void {
  if (isPart(id)) throw new DocError(`"${id}" ${PART}.`);
  const rec = requireNode(doc, id);
  if (rec.has("replaces")) throw new DocError(`"${id}" stands in for a node of an instance; it can't move.`);
  const c = containerFor(doc, parentId, rec.get("type") as NodeType);
  for (let p: string | undefined = c.parent; p && p !== ROOT_ID; p = nodesOf(doc).get(p)?.get("parent") as string) {
    if (p === id) throw new DocError("A node can't be moved inside itself.");
  }
  const copies = instancesWithin(doc, id).map((i) => nodesOf(doc).get(i)!.get("ref") as string);
  if (copies.length) refuseLoop(doc, copies, c.parent);
  rec.set("order", orderKeyAmong(doc, siblingsIn(doc, c).filter((s) => s !== id), index));
  rec.set("parent", c.parent);
  if (c.within === undefined) rec.delete("within");
  else rec.set("within", c.within);
}

/** A node's properties as it reads (a ref's and its nodes' through the component). */
export function propsOf(doc: Y.Doc, id: string): NodeProps {
  const rec = nodesOf(doc).get(id);
  if (rec && rec.get("type") !== "ref") return recordProps(rec);
  const node = readNode(doc, id);
  if (!node) throw new DocError(`No node with id "${id}".`);
  return node.props;
}

/** The node a node sits in, as the tree reads (a fill's parent is the node it fills). */
export function parentOf(doc: Y.Doc, id: string): string | undefined {
  const rec = nodesOf(doc).get(id);
  if (rec && !isPlaced(rec)) return rec.get("parent") as string | undefined;
  const root = rec ? (rec.get("parent") as string) : recordIdOf(id);
  if (!nodesOf(doc).has(root)) return undefined;
  const up = (n: TreeNode): string | undefined => {
    for (const c of n.children) {
      if (c.id === id) return n.id;
      const found = up(c);
      if (found) return found;
    }
    return undefined;
  };
  // A replacement stands where the replaced node was: its parent is that node's parent.
  return up(toTree(doc, recordIdOf(root)));
}

/**
 * Turns an instance into ordinary nodes that look the same: the component's nodes with the instance's
 * changes, fills and replacements applied, under new ids (the ref keeps its own). Instances inside the
 * component stay instances. An instance of a component that is itself an instance stays an instance of
 * what that one shows.
 */
export function detach(doc: Y.Doc, id: string): void {
  if (isPart(id)) throw new DocError(`"${id}" ${PART}.`);
  const nodes = nodesOf(doc);
  const rec = requireNode(doc, id);
  if (rec.get("type") !== "ref") throw new DocError(`"${id}" isn't an instance of a component.`);
  const own = recordProps(rec);
  const changes = recordOverrides(rec);
  const mainId = rec.get("ref") as string;
  const main = nodes.get(mainId);
  const placed = placedIn(doc, id);
  for (const k of [...rec.keys()]) if (isOverrideKey(k) || k === "ref") rec.delete(k);
  if (!main) {
    rec.set("type", "frame");
    for (const list of placed.fills.values()) list.forEach((c) => removeRecords(doc, c));
    for (const r of placed.replacements.values()) removeRecords(doc, r);
    return;
  }
  /** Changes to the nodes under `prefix`, re-keyed to be relative to it. */
  const under = (prefix: string): Overrides =>
    Object.fromEntries(Object.entries(changes).filter(([k]) => k.startsWith(prefix + "/")).map(([k, v]) => [k.slice(prefix.length + 1), v]));
  const merge = (a: Overrides, b: Overrides): Overrides => {
    const out: Overrides = { ...a };
    for (const [k, v] of Object.entries(b)) out[k] = { ...out[k], ...v };
    return out;
  };
  /** A record of this ref's that moves to stand in the detached tree. */
  const settle = (r: string, parent: string, order?: string) => {
    const x = nodes.get(r)!;
    x.set("parent", parent);
    x.delete("within");
    x.delete("replaces");
    if (order) x.set("order", order);
  };
  const mainOwn = componentRootProps(recordProps(main));
  if (main.get("type") === "ref") {
    // The component is an instance itself: this becomes an instance of what that one shows.
    rec.set("ref", main.get("ref"));
    setProps(rec, { ...mainOwn, ...own });
    setOverrides(rec, merge(recordOverrides(main), changes));
    const mine = new Set([...placed.fills.keys(), ...placed.replacements.keys()]);
    const theirs = placedIn(doc, mainId);
    for (const [path, list] of theirs.fills) if (!mine.has(path)) list.forEach((c) => copyRecord(doc, c, id));
    for (const [path, r] of theirs.replacements) if (!mine.has(path)) copyRecord(doc, r, id);
    return;
  }
  rec.set("type", main.get("type"));
  setProps(rec, { ...mainOwn, ...own });
  /** Copies the component's children of `from` (id path `path`) under `parent`, or this ref's fill of it. */
  const fillOrCopy = (from: string, path: string, parent: string) => {
    const fill = placed.fills.get(path);
    if (fill) return fill.forEach((r) => settle(r, parent));
    for (const c of childIds(doc, from)) {
      const replacement = placed.replacements.get(c);
      if (replacement) {
        settle(replacement, parent, nodes.get(c)!.get("order") as string);
        continue;
      }
      const src = nodes.get(c)!;
      const next = new Y.Map<unknown>();
      next.set("type", src.get("type"));
      next.set("parent", parent);
      next.set("order", src.get("order"));
      const { reusable: _r, ...props } = recordProps(src);
      void _r;
      setProps(next, { ...props, ...changes[c] });
      const nid = newId(doc);
      if (src.get("type") === "ref") {
        next.set("ref", src.get("ref"));
        nodes.set(nid, next);
        setOverrides(next, merge(recordOverrides(src), under(c)));
        // The nested instance's own fills and replacements come along; this ref's for it move in.
        for (const r of allChildIds(doc, c)) copyRecord(doc, r, nid);
        for (const [path2, list] of placed.fills) if (path2.startsWith(c + "/")) list.forEach((r) => (settle(r, nid), nodes.get(r)!.set("within", path2.slice(c.length + 1))));
        for (const [path2, r] of placed.replacements) if (path2.startsWith(c + "/")) (settle(r, nid), nodes.get(r)!.set("replaces", path2.slice(c.length + 1)));
        continue;
      }
      nodes.set(nid, next);
      fillOrCopy(c, c, nid);
    }
  };
  fillOrCopy(mainId, "", id);
}

/** Copies a record and its subtree under `parent` with new ids, keeping its place (fill or replacement). */
function copyRecord(doc: Y.Doc, from: string, parent: string): string {
  const nodes = nodesOf(doc);
  const src = nodes.get(from)!;
  const next = new Y.Map<unknown>();
  for (const [k, v] of src) next.set(k, v);
  next.set("parent", parent);
  const nid = newId(doc);
  nodes.set(nid, next);
  for (const c of allChildIds(doc, from)) copyRecord(doc, c, nid);
  return nid;
}

/** Detaches every instance of `mains` (except those inside `except`, which is going away). */
function detachInstancesOf(doc: Y.Doc, mains: string[], except?: string): void {
  const set = new Set(mains);
  const inside = (id: string) => {
    for (let p: string | undefined = id; p && p !== ROOT_ID; p = nodesOf(doc).get(p)?.get("parent") as string | undefined) if (p === except) return true;
    return false;
  };
  for (const [id, rec] of nodesOf(doc)) {
    if (rec.get("type") === "ref" && set.has(rec.get("ref") as string) && !inside(id)) detach(doc, id);
  }
}

/** The whole document (or one subtree) as a tree, with every instance read through its component. */
/** Pre-indexed document adjacency for `toTree`, e.g. from `IncrementalTree`. */
export interface TreeIndex {
  children(parentId: string): readonly string[];
  fills(refId: string): Map<string, readonly string[]> | undefined;
  replacements(refId: string): Map<string, string> | undefined;
}

/**
 * Earlier nodes to reuse (see doc/incremental.ts): a record's node from the last tree is given back
 * as it was, children and all, unless it is in `rebuild`; every record node built is put in `made`.
 * `graft` gives a script node its children.
 */
export interface TreeReuse {
  prev: Map<string, TreeNode>;
  rebuild: Set<string>;
  made: Map<string, TreeNode>;
  graft?: (node: TreeNode) => void;
  index?: TreeIndex;
}

/**
 * A node and everything in it as a tree; by default the current page (the canvas). Read with ROOT_ID,
 * the document: its children are the pages.
 */
export function toTree(doc: Y.Doc, rootId: string = currentPage(doc), reuse?: TreeReuse): TreeNode {
  if (isPart(rootId)) {
    const part = partOf(doc, rootId);
    if (!part) throw new DocError(`No node with id "${rootId}".`);
    return part;
  }
  const nodes = nodesOf(doc);
  let index = reuse?.index;
  if (!index) {
    const byParent = new Map<string, { id: string; order: string }[]>();
    const fillsRaw = new Map<string, Map<string, { id: string; order: string }[]>>();
    const replacementsOf = new Map<string, Map<string, string>>();
    nodes.forEach((rec, id) => {
      const p = rec.get("parent") as string;
      const within = rec.get("within");
      const replaces = rec.get("replaces");
      if (typeof within === "string") {
        let m = fillsRaw.get(p);
        if (!m) fillsRaw.set(p, (m = new Map()));
        let list = m.get(within);
        if (!list) m.set(within, (list = []));
        list.push({ id, order: rec.get("order") as string });
      } else if (typeof replaces === "string") {
        let m = replacementsOf.get(p);
        if (!m) replacementsOf.set(p, (m = new Map()));
        m.set(replaces, id);
      } else {
        let list = byParent.get(p);
        if (!list) byParent.set(p, (list = []));
        list.push({ id, order: rec.get("order") as string });
      }
    });
    const childrenMap = new Map<string, string[]>();
    for (const [p, list] of byParent) {
      if (list.length > 1) list.sort(byOrder);
      const ids = new Array<string>(list.length);
      for (let i = 0; i < list.length; i++) ids[i] = list[i]!.id;
      childrenMap.set(p, ids);
    }
    const fillsMap = new Map<string, Map<string, string[]>>();
    for (const [refId, m] of fillsRaw) {
      const fm = new Map<string, string[]>();
      for (const [path, list] of m) {
        if (list.length > 1) list.sort(byOrder);
        const ids = new Array<string>(list.length);
        for (let i = 0; i < list.length; i++) ids[i] = list[i]!.id;
        fm.set(path, ids);
      }
      fillsMap.set(refId, fm);
    }
    index = {
      children: (id) => childrenMap.get(id) ?? EMPTY_IDS,
      fills: (refId) => fillsMap.get(refId),
      replacements: (refId) => replacementsOf.get(refId),
    };
  }

  // Components as read, once each; a component being read can't be read again inside itself.
  const mains = new Map<string, TreeNode>();
  const reading = new Set<string>();
  const mainTree = (of: string): TreeNode | undefined => {
    const cached = mains.get(of);
    if (cached) return cached;
    if (reading.has(of) || !nodes.has(of)) return undefined;
    reading.add(of);
    const t = build(of);
    reading.delete(of);
    mains.set(of, t);
    return t;
  };
  const hasPrev = reuse ? reuse.prev.size > 0 : false;
  const build = (id: string): TreeNode => {
    if (!reuse) return buildNew(id);
    if (!hasPrev) {
      const node = buildNew(id);
      reuse.made.set(id, node);
      return node;
    }
    const kept = reuse.rebuild.has(id) ? undefined : reuse.prev.get(id);
    const node = kept ?? buildNew(id);
    if (reuse.made !== reuse.prev || node !== kept) reuse.made.set(id, node);
    return node;
  };
  const buildKids = (ids: readonly string[]): TreeNode[] => {
    const len = ids.length;
    if (!len) return EMPTY_CHILDREN;
    const out = new Array<TreeNode>(len);
    for (let i = 0; i < len; i++) out[i] = build(ids[i]!);
    return out;
  };
  const buildNew = (id: string): TreeNode => {
    if (id === ROOT_ID) return { id, type: "frame", props: { layout: "none" }, children: buildKids(index!.children(id)) };
    const rec = nodes.get(id)!;
    const type = treeType(rec.get("type") as NodeType);
    if (type !== "ref") {
      const props = recordProps(rec);
      const node: TreeNode = { id, type, props, children: buildKids(index!.children(id)) };
      if (type === "script") reuse?.graft?.(node);
      return node;
    }
    const { props, overrides } = recordPropsAndOverrides(rec);
    const of = rec.get("ref") as string;
    const main = mainTree(of);
    // An instance whose component is gone (or would contain itself) shows as an empty frame of its own properties.
    if (!main) return { id, type: "frame", props, children: EMPTY_CHILDREN, instance: of };
    return readInstance(pickVariant(main, props.variant), id, props, overrides, of, index!.fills(id), index!.replacements(id), build);
  };
  if (rootId !== ROOT_ID) requireNode(doc, rootId);
  return build(rootId);
}

export const EMPTY_CHILDREN = Object.freeze([]) as unknown as TreeNode[];

/**
 * What an instance of `main` shows: `main` itself, or for a `variants` node the variant `variant`
 * picks (as in Pen): each axis it leaves out takes its first value; the first variant, in order,
 * whose own axis values all match (an axis a variant leaves out matches anything), else the first.
 */
export function pickVariant(main: TreeNode, variant: Record<string, string> | undefined): TreeNode {
  const axes = main.props.reusable;
  if (!isVariantAxes(axes) || !main.children.length) return main;
  const wanted: Record<string, string> = {};
  if (axes && typeof axes === "object") for (const [axis, values] of Object.entries(axes)) wanted[axis] = variant?.[axis] ?? (Array.isArray(values) ? values[0]! : String(values));
  const matches = (n: TreeNode) => {
    const own = n.props.reusable;
    if (own === true) return true;
    if (!own || typeof own !== "object") return false;
    return Object.entries(own).every(([axis, v]) => wanted[axis] === undefined || wanted[axis] === v);
  };
  return main.children.find(matches) ?? main.children[0]!;
}

function clonePlainChildren(src: readonly TreeNode[], idPrefix: string): TreeNode[] {
  const len = src.length;
  if (len === 0) return EMPTY_CHILDREN;
  const out = new Array<TreeNode>(len);
  for (let i = 0; i < len; i++) {
    const n = src[i]!;
    const kids = n.children.length === 0 ? EMPTY_CHILDREN : clonePlainChildren(n.children, idPrefix);
    out[i] = n.instance
      ? { id: idPrefix + n.id, type: n.type, props: n.props, children: kids, instance: n.instance }
      : { id: idPrefix + n.id, type: n.type, props: n.props, children: kids };
  }
  return out;
}

function copyInstanceChildren(
  src: readonly TreeNode[],
  idPrefix: string,
  isChained: boolean,
  chainedPrefix: string,
  changes: Overrides | undefined,
  hasFills: boolean,
  fills: Map<string, readonly string[]> | undefined,
  hasReplacements: boolean,
  replacements: Map<string, string> | undefined,
  build: (id: string) => TreeNode,
): TreeNode[] {
  const len = src.length;
  if (len === 0) return EMPTY_CHILDREN;
  const out = new Array<TreeNode>(len);
  for (let i = 0; i < len; i++) {
    const n = src[i]!;
    const path = isChained && n.id.startsWith(chainedPrefix) ? n.id.slice(chainedPrefix.length) : n.id;
    if (hasReplacements) {
      const replacement = replacements!.get(path);
      if (replacement) {
        out[i] = build(replacement);
        continue;
      }
    }
    const change = changes ? changes[path] : undefined;
    const fill = hasFills ? fills!.get(path) : undefined;
    let kids: TreeNode[];
    if (fill) {
      const flen = fill.length;
      if (flen === 0) {
        kids = EMPTY_CHILDREN;
      } else {
        kids = new Array<TreeNode>(flen);
        for (let j = 0; j < flen; j++) kids[j] = build(fill[j]!);
      }
    } else {
      kids = n.children.length === 0
        ? EMPTY_CHILDREN
        : copyInstanceChildren(n.children, idPrefix, isChained, chainedPrefix, changes, hasFills, fills, hasReplacements, replacements, build);
    }
    const props = change ? { ...n.props, ...change } : n.props;
    const nodeId = idPrefix + path;
    out[i] = n.instance
      ? { id: nodeId, type: n.type, props, children: kids, instance: n.instance }
      : { id: nodeId, type: n.type, props, children: kids };
  }
  return out;
}

/** An instance as it reads: `main`'s tree under the ref's ids, with its own properties, changes, fills and replacements. */
export function expandInstance(
  main: TreeNode,
  id: string,
  own: NodeProps,
  changes: Overrides | undefined,
  of: string,
  fills: Map<string, readonly string[]> | undefined,
  replacements: Map<string, string> | undefined,
  build: (id: string) => TreeNode,
): TreeNode {
  return readInstance(main, id, own, changes, of, fills, replacements, build);
}

function readInstance(
  main: TreeNode,
  id: string,
  own: NodeProps,
  changes: Overrides | undefined,
  of: string,
  fills: Map<string, readonly string[]> | undefined,
  replacements: Map<string, string> | undefined,
  build: (id: string) => TreeNode,
): TreeNode {
  const isChained = Boolean(main.instance);
  const hasFills = Boolean(fills && fills.size > 0);
  const hasReplacements = Boolean(replacements && replacements.size > 0);
  const idPrefix = id + "/";
  const rootFill = hasFills ? fills!.get("") : undefined;
  let rootKids: TreeNode[];
  if (rootFill) {
    const flen = rootFill.length;
    if (flen === 0) {
      rootKids = EMPTY_CHILDREN;
    } else {
      rootKids = new Array<TreeNode>(flen);
      for (let i = 0; i < flen; i++) rootKids[i] = build(rootFill[i]!);
    }
  } else if (main.children.length === 0) {
    rootKids = EMPTY_CHILDREN;
  } else if (!isChained && !changes && !hasFills && !hasReplacements) {
    rootKids = clonePlainChildren(main.children, idPrefix);
  } else {
    rootKids = copyInstanceChildren(
      main.children,
      idPrefix,
      isChained,
      isChained ? main.id + "/" : "",
      changes,
      hasFills,
      fills,
      hasReplacements,
      replacements,
      build,
    );
  }
  return { id, type: main.type, props: { ...componentRootProps(main.props), ...own }, children: rootKids, instance: of };
}

/** The ref's own record of an instance as Pen writes it: `ref`, properties, `descendants` and `children`. */
export function refAsPen(doc: Y.Doc, id: string, nodeAsPen: (id: string) => PenNode, index?: ChildIndex): PenNode {
  const rec = requireNode(doc, id);
  const out: PenNode = { type: "ref", id, ref: rec.get("ref") as string };
  let descendants: Descendants | undefined;
  rec.forEach((v, k) => {
    if (k.charCodeAt(0) === 47) {
      descendants ??= {};
      descendants[k.slice(1)] = { ...(v as Partial<PenNode>) };
    } else if (k !== "ref" && !META.has(k)) {
      out[k] = v;
    }
  });
  const placed = index ? index.placed(id) : placedIn(doc, id);
  for (const [path, list] of placed.fills) {
    const kids = list.map(nodeAsPen);
    if (path === "") out.children = kids;
    else {
      descendants ??= {};
      descendants[path] = { ...descendants[path], children: kids };
    }
  }
  for (const [path, r] of placed.replacements) {
    descendants ??= {};
    descendants[path] = nodeAsPen(r);
  }
  if (descendants) out.descendants = descendants;
  return out;
}

/** The document's variables, as defined. */
export function getVariables(doc: Y.Doc): Variables {
  return Object.fromEntries(variablesOf(doc).entries());
}
/** What a prototype is shown in (Present and shared files): a phone, a tablet, a laptop, a browser window, or nothing (Lemon's own). */
export type Device = "none" | "phone" | "tablet" | "laptop" | "browser";
export const DEVICES: Device[] = ["none", "phone", "tablet", "laptop", "browser"];
export function getDevice(doc: Y.Doc): Device {
  const d = metaOf(doc).get("device");
  return DEVICES.includes(d as Device) ? (d as Device) : "none";
}
export function setDevice(doc: Y.Doc, device: Device): void {
  if (device === "none") metaOf(doc).delete("device");
  else metaOf(doc).set("device", device);
}

/** The theme axes and their values (the first is the default). */
export function getThemes(doc: Y.Doc): Themes {
  return (metaOf(doc).get("themes") as Themes | undefined) ?? {};
}

const varsCache = new WeakMap<Y.Doc, { dirty: boolean; vars: Vars }>();

/** The variables resolved for the default theme (layout and drawing switch theme where a node sets one). */
export function getVars(doc: Y.Doc): Vars {
  let entry = varsCache.get(doc);
  if (!entry) {
    entry = { dirty: false, vars: varsFor(getVariables(doc), getThemes(doc)) };
    varsCache.set(doc, entry);
    const variables = variablesOf(doc);
    const meta = metaOf(doc);
    doc.on("afterTransaction", (tr: Y.Transaction) => {
      if (entry!.dirty) return;
      if (tr.origin === "doc-load") {
        entry!.dirty = true;
        return;
      }
      if (tr.changed.has(variables as unknown as Y.AbstractType<Y.YEvent<any>>)) {
        entry!.dirty = true;
        return;
      }
      const metaKeys = tr.changed.get(meta as unknown as Y.AbstractType<Y.YEvent<any>>);
      if (metaKeys && metaKeys.has("themes")) {
        entry!.dirty = true;
        return;
      }
      for (const [type] of tr.changed) {
        if (type.parent === variables) {
          entry!.dirty = true;
          return;
        }
      }
    });
    return entry.vars;
  }
  if (entry.dirty) {
    entry.vars = varsFor(getVariables(doc), getThemes(doc));
    entry.dirty = false;
  }
  return entry.vars;
}

const VAR_TYPES = new Set(["color", "number", "string", "boolean"]);

/**
 * Defines variables (Pen's SetVariables): merged into the document's, or in place of them all with
 * `replace`. Theme axes and values a themed variable uses are added to the document's themes.
 * A definition of null removes that variable.
 */
export function setVariables(doc: Y.Doc, defs: Record<string, VariableDef | null>, replaceAll = false): void {
  const map = variablesOf(doc);
  for (const [name, def] of Object.entries(defs)) {
    if (!name || name.startsWith("$") || name.includes(":")) throw new DocError(`Bad variable name "${name}": no "$" at the start and no ":".`);
    if (def === null) continue;
    if (!def || typeof def !== "object" || !VAR_TYPES.has(def.type) || def.value === undefined) {
      throw new DocError(`Variable "${name}" needs { type: "color" | "number" | "string" | "boolean", value }.`);
    }
  }
  if (replaceAll) map.clear();
  const themes = { ...getThemes(doc) };
  let themesChanged = false;
  for (const [name, def] of Object.entries(defs)) {
    if (def === null) {
      map.delete(name);
      continue;
    }
    map.set(name, def);
    if (Array.isArray(def.value)) {
      for (const entry of def.value) {
        for (const [axis, value] of Object.entries(entry?.theme ?? {})) {
          const values = themes[axis] ?? [];
          if (!values.includes(value)) {
            themes[axis] = [...values, value];
            themesChanged = true;
          }
        }
      }
    }
  }
  if (themesChanged) metaOf(doc).set("themes", themes);
}

/**
 * Runs `fn` against a private copy of `doc`. If it succeeds, its changes are applied to `doc` as one
 * update tagged with `origin` (one undo step, one message to other windows); if it throws, `doc` is
 * untouched. Changes made to `doc` meanwhile (a person editing) merge as usual; `copyClientId` decides
 * which side wins a tie on the same property.
 */
export function stage<T>(doc: Y.Doc, fn: (copy: Y.Doc) => T, copyClientId?: number): { value: T; commit: (origin: unknown) => void } {
  const copy = new Y.Doc();
  // The copy's client id decides ties with concurrent edits (see doc/live.ts).
  if (copyClientId !== undefined) copy.clientID = copyClientId;
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
  const value = copy.transact(() => fn(copy));
  return {
    value,
    commit(origin) {
      const update = Y.encodeStateAsUpdate(copy, Y.encodeStateVector(doc));
      Y.applyUpdate(doc, update, origin);
      copy.destroy();
    },
  };
}

// ---- Editing variables and themes (the Variables panel) -------------------------------------------
// Pen's panel: a variable per row, a theme value per column. Renaming a variable rewrites every "$name"
// that uses it; deleting one leaves what used it with its value; renaming or removing a theme value
// carries over to the variables' values and to the frames that chose it.

const NAME_RULE = /^[^$:][^:]*$/;

function checkName(doc: Y.Doc, name: string, except?: string): void {
  if (!name.trim() || !NAME_RULE.test(name)) throw new DocError(`Bad variable name "${name}": no "$" at the start and no ":".`);
  if (name !== except && variablesOf(doc).has(name)) throw new DocError(`There is already a variable named "${name}".`);
}

/** A copy of `v` with each "$name" string replaced by what `to` gives for it (undefined: kept); `v` itself when nothing changed. */
function mapRefs(v: unknown, to: (name: string) => unknown): unknown {
  if (typeof v === "string") {
    if (!v.startsWith("$")) return v;
    const next = to(v.slice(1));
    return next === undefined ? v : next;
  }
  if (Array.isArray(v)) {
    let changed = false;
    const out = v.map((x) => {
      const y = mapRefs(x, to);
      if (y !== x) changed = true;
      return y;
    });
    return changed ? out : v;
  }
  if (v && typeof v === "object" && !(v instanceof Y.AbstractType)) {
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      const y = mapRefs(x, to);
      if (y !== x) changed = true;
      out[k] = y;
    }
    return changed ? out : v;
  }
  return v;
}

/** Rewrites the variable references in every node's properties (an instance's changes too) and in other variables. */
function rewriteRefs(doc: Y.Doc, to: (name: string) => unknown): void {
  nodesOf(doc).forEach((rec) => {
    for (const [k, v] of [...rec.entries()]) {
      if (FIXED.has(k)) continue;
      const next = mapRefs(v, to);
      if (next !== v) rec.set(k, next);
    }
  });
  const map = variablesOf(doc);
  for (const [name, def] of [...map.entries()]) {
    const next = mapRefs(def.value, to);
    if (next !== def.value) map.set(name, { ...def, value: next as VariableDef["value"] });
  }
}

/** Adds a variable of `type` with a starting value; its name (made unique) is returned. */
export function addVariable(doc: Y.Doc, type: VariableType, name: string = type): string {
  const STARTS: Record<VariableType, VariableValue> = { color: "#000000", number: 0, string: "", boolean: false };
  let unique = name;
  for (let i = 2; variablesOf(doc).has(unique); i++) unique = `${name}-${i}`;
  checkName(doc, unique);
  variablesOf(doc).set(unique, { type, value: STARTS[type] });
  return unique;
}

/** Renames a variable, and every "$from" that uses it. */
export function renameVariable(doc: Y.Doc, from: string, to: string): void {
  const map = variablesOf(doc);
  const def = map.get(from);
  if (!def) throw new DocError(`No variable named "${from}".`);
  if (from === to) return;
  checkName(doc, to);
  map.delete(from);
  map.set(to, def);
  rewriteRefs(doc, (name) => (name === from ? `$${to}` : undefined));
}

/** A copy of a variable (its theme values too) under a new name, which is returned. */
export function duplicateVariable(doc: Y.Doc, name: string): string {
  const def = variablesOf(doc).get(name);
  if (!def) throw new DocError(`No variable named "${name}".`);
  let copy = `${name}-copy`;
  for (let i = 2; variablesOf(doc).has(copy); i++) copy = `${name}-copy-${i}`;
  variablesOf(doc).set(copy, structuredClone(def));
  return copy;
}

/** Deletes a variable: what used it keeps the value it had (in the default theme). */
export function deleteVariable(doc: Y.Doc, name: string): void {
  const map = variablesOf(doc);
  const def = map.get(name);
  if (!def) return;
  const value = varsFor(getVariables(doc), getThemes(doc))[name] ?? valueIn(def, getThemes(doc));
  map.delete(name);
  rewriteRefs(doc, (n) => (n === name ? value : undefined));
}

/** A variable's value in column `column` of theme axis `axis` (no axis: its one value). */
export function variableCell(doc: Y.Doc, name: string, axis?: string, column?: string): VariableValue | undefined {
  const def = variablesOf(doc).get(name);
  if (!def) return undefined;
  return valueIn(def, getThemes(doc), axis && column ? { [axis]: column } : {});
}

/** A value entry that belongs to just one column of `axis`. */
const onlyOn = (entry: { theme?: Record<string, string> }, axis: string) => !!entry.theme && Object.keys(entry.theme).length === 1 && axis in entry.theme;

/**
 * Sets a variable's value in column `column` of axis `axis` (none: its one value, for every theme).
 * When every column of the axis ends up with the same value, the variable goes back to one value.
 */
export function setVariableCell(doc: Y.Doc, name: string, value: VariableValue, axis?: string, column?: string): void {
  const map = variablesOf(doc);
  const def = map.get(name);
  if (!def) throw new DocError(`No variable named "${name}".`);
  const columns = axis ? (getThemes(doc)[axis] ?? []) : [];
  if (!axis || !column || !columns.includes(column)) return void map.set(name, { ...def, value });
  let entries: { value: VariableValue; theme?: Record<string, string> }[] = Array.isArray(def.value)
    ? structuredClone(def.value)
    : columns.map((c) => ({ value: def.value as VariableValue, theme: { [axis]: c } }));
  const at = entries.find((e) => onlyOn(e, axis) && e.theme![axis] === column);
  if (at) at.value = value;
  else entries.push({ value, theme: { [axis]: column } });
  // All the same across this axis, and nothing else themed: one value again.
  const mine = entries.filter((e) => onlyOn(e, axis));
  if (mine.length === entries.length && columns.every((c) => mine.some((e) => e.theme![axis] === c)) && mine.every((e) => e.value === mine[0]!.value)) {
    return void map.set(name, { ...def, value: mine[0]!.value });
  }
  entries = entries.filter((e) => !e.theme || Object.values(e.theme).length > 0);
  map.set(name, { ...def, value: entries });
}

/** Changes the theme choices frames (and instances' changes) make: `to` gives the new theme, or null for none. */
function rewriteThemeProps(doc: Y.Doc, to: (theme: Record<string, string>) => Record<string, string>): void {
  const fix = (t: unknown) => {
    if (!t || typeof t !== "object") return t;
    const next = to(t as Record<string, string>);
    return Object.keys(next).length ? next : null;
  };
  nodesOf(doc).forEach((rec) => {
    const theme = rec.get("theme");
    if (theme !== undefined) {
      const next = fix(theme);
      if (JSON.stringify(next) !== JSON.stringify(theme)) (next ? rec.set("theme", next) : rec.delete("theme"));
    }
    for (const [k, v] of [...rec.entries()]) {
      if (!isOverrideKey(k) || !v || typeof v !== "object" || !("theme" in v)) continue;
      const o = v as Record<string, unknown>;
      const next = fix(o.theme);
      if (JSON.stringify(next) === JSON.stringify(o.theme)) continue;
      const { theme: _t, ...rest } = o;
      void _t;
      rec.set(k, next ? { ...rest, theme: next } : rest);
    }
  });
}

/** The one value themed entries all give, when they are each for one column of one axis, cover it, and agree. */
function sameEverywhere(entries: { value: VariableValue; theme?: Record<string, string> }[], themes: Themes): VariableValue | undefined {
  const axis = entries[0]?.theme && Object.keys(entries[0].theme).length === 1 ? Object.keys(entries[0].theme)[0]! : undefined;
  if (!axis || !entries.every((e) => onlyOn(e, axis) && e.value === entries[0]!.value)) return undefined;
  return (themes[axis] ?? []).every((c) => entries.some((e) => e.theme![axis] === c)) ? entries[0]!.value : undefined;
}

/** Rewrites the theme part of each variable's values; a variable left with one plain entry gets that value. */
function rewriteEntries(doc: Y.Doc, fn: (entries: { value: VariableValue; theme?: Record<string, string> }[]) => { value: VariableValue; theme?: Record<string, string> }[]): void {
  const map = variablesOf(doc);
  for (const [name, def] of [...map.entries()]) {
    if (!Array.isArray(def.value)) continue;
    const entries = fn(structuredClone(def.value)).map((e) => (e.theme && !Object.keys(e.theme).length ? { value: e.value } : e));
    const value = entries.length === 1 && !entries[0]!.theme ? entries[0]!.value : entries.length ? (sameEverywhere(entries, getThemes(doc)) ?? entries) : (valueIn(def, getThemes(doc)) ?? "");
    map.set(name, { ...def, value });
  }
}

function setThemes(doc: Y.Doc, themes: Themes): void {
  metaOf(doc).set("themes", themes);
}

/** Adds a theme value (a column) to `axis`; with no axes yet, makes "Theme" with Light and Dark. Returns the axis. */
export function addThemeValue(doc: Y.Doc, axis?: string, value?: string): string {
  const themes = { ...getThemes(doc) };
  if (!axis || !themes[axis]) {
    const name = axis ?? "Theme";
    setThemes(doc, { ...themes, [name]: value ? [value] : ["Light", "Dark"] });
    return name;
  }
  const values = themes[axis]!;
  let next = value ?? `${axis} ${values.length + 1}`;
  for (let i = values.length + 2; values.includes(next); i++) next = `${axis} ${i}`;
  setThemes(doc, { ...themes, [axis]: [...values, next] });
  return axis;
}

/** Adds a theme axis (Pen's "Device" beside "Theme") with two values; its name is returned. */
export function addThemeAxis(doc: Y.Doc, name = "Axis"): string {
  const themes = getThemes(doc);
  let axis = name;
  for (let i = 2; themes[axis]; i++) axis = `${name} ${i}`;
  setThemes(doc, { ...themes, [axis]: ["Default", "Alternate"] });
  return axis;
}

/** Renames a theme value: in the axis, in the variables' values and in the frames that chose it. */
export function renameThemeValue(doc: Y.Doc, axis: string, from: string, to: string): void {
  const themes = getThemes(doc);
  const values = themes[axis];
  if (!values?.includes(from) || from === to) return;
  if (!to.trim()) throw new DocError("A theme value needs a name.");
  if (values.includes(to)) throw new DocError(`"${axis}" already has "${to}".`);
  setThemes(doc, { ...themes, [axis]: values.map((v) => (v === from ? to : v)) });
  const swap = (t: Record<string, string>) => (t[axis] === from ? { ...t, [axis]: to } : t);
  rewriteEntries(doc, (entries) => entries.map((e) => (e.theme ? { ...e, theme: swap(e.theme) } : e)));
  rewriteThemeProps(doc, swap);
}

/** Removes a theme value with its values; frames that chose it go back to the default. The last value takes the axis with it. */
export function removeThemeValue(doc: Y.Doc, axis: string, value: string): void {
  const themes = getThemes(doc);
  const values = themes[axis];
  if (!values?.includes(value)) return;
  if (values.length === 1) return removeThemeAxis(doc, axis);
  // Values that held only for the removed one go; the default moves to the next value if it was the first.
  const keep = values.filter((v) => v !== value);
  const firstGone = values[0] === value;
  setThemes(doc, { ...themes, [axis]: keep });
  rewriteEntries(doc, (entries) => {
    const out = entries.filter((e) => e.theme?.[axis] !== value);
    if (firstGone && !out.some((e) => !e.theme)) {
      const old = entries.find((e) => onlyOn(e, axis) && e.theme![axis] === value);
      if (old && !out.some((e) => onlyOn(e, axis) && e.theme![axis] === keep[0])) out.push({ value: old.value, theme: { [axis]: keep[0]! } });
    }
    return out;
  });
  rewriteThemeProps(doc, (t) => {
    if (t[axis] !== value) return t;
    const { [axis]: _gone, ...rest } = t;
    void _gone;
    return rest;
  });
}

/** Renames a theme axis, where variables and frames use it too. */
export function renameThemeAxis(doc: Y.Doc, from: string, to: string): void {
  const themes = getThemes(doc);
  if (!themes[from] || from === to) return;
  if (!to.trim()) throw new DocError("A theme axis needs a name.");
  if (themes[to]) throw new DocError(`There is already an axis named "${to}".`);
  setThemes(doc, Object.fromEntries(Object.entries(themes).map(([k, v]) => [k === from ? to : k, v])));
  const swap = (t: Record<string, string>) => (from in t ? Object.fromEntries(Object.entries(t).map(([k, v]) => [k === from ? to : k, v])) : t);
  rewriteEntries(doc, (entries) => entries.map((e) => (e.theme ? { ...e, theme: swap(e.theme) } : e)));
  rewriteThemeProps(doc, swap);
}

/** Removes a theme axis: each variable keeps its value in the axis's default, and frames stop choosing on it. */
export function removeThemeAxis(doc: Y.Doc, axis: string): void {
  const themes = getThemes(doc);
  const values = themes[axis];
  if (!values) return;
  const first = values[0];
  rewriteEntries(doc, (entries) => {
    const out: { value: VariableValue; theme?: Record<string, string> }[] = [];
    let fromDefault: VariableValue | undefined;
    for (const e of entries) {
      if (!e.theme || !(axis in e.theme)) out.push(e);
      else if (e.theme[axis] === first) {
        const { [axis]: _gone, ...rest } = e.theme;
        void _gone;
        if (Object.keys(rest).length) out.push({ ...e, theme: rest });
        else fromDefault = e.value;
      }
    }
    // The default's value stands in for the plain one.
    if (fromDefault === undefined) return out;
    return [{ value: fromDefault }, ...out.filter((e) => e.theme)];
  });
  const { [axis]: _gone, ...rest } = themes;
  void _gone;
  setThemes(doc, rest);
  rewriteThemeProps(doc, (t) => {
    if (!(axis in t)) return t;
    const { [axis]: _x, ...others } = t;
    void _x;
    return others;
  });
}
