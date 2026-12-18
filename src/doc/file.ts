// The design file: Pen's .pen (JSON, schema version 2.28; see doc/schema.ts). The document is written
// as Pen writes it — `version`, its pages under `children` (each page's nodes under its own
// `children`; a file has at least one page), then `themes`, `imports` and
// `variables` — two-space indented. Every property a node carries is written back as it was read,
// including ones this version doesn't draw, so opening and saving a file loses nothing.
//
// Pictures are files beside the .pen, named by `url` in image fills ("./images/…"), as in Pen. Their
// bytes stay in those files (doc/assets.ts): opening reads none of them, and saving writes only the
// ones added since, which the document carries until then.
//
// Older files (2.x before 2.28) have no pages: their nodes are put on one page, "Page 1" (id "page"),
// as Pen does when it opens them.
// Older files (2.x before 2.21, such as the ones Pen ships) are brought up to 2.21 as they are read:
//   icon_font { iconFontFamily, iconFontName } → icon { icon, library }
//   stroke { align, thickness, join, cap, fill } → stroke, strokeWidth, strokeAlignment, strokeLinejoin,
//     strokeLinecap ("inside" → "inner", "outside" → "outer"; "center" is the default, so it's left out)
//   image fill mode "fill" / "fit" → "cover" / "contain"
// (checked against Pen saving an older file; Pen keeps `line` nodes as they are.)
//
// Only the document is saved; the undo history and the live-editing state start afresh when a file
// is opened.
import * as Y from "yjs";
import { FIRST_PAGE_ID, FIRST_PAGE_NAME, NODE_TYPES, PEN_VERSION, ROOT_ID, type PenDocument, type PenNode, type Themes, type Variables } from "./schema.js";
import { assignIds, childIndex, childIndexSteps, insertBatch, type ChildIndex, metaOf, nodesOf, refAsPen, variablesOf } from "./store.js";
import { assetsOf, imageUrls, isLocalUrl, setPictureReader, type PictureReader } from "./assets.js";

export class FileError extends Error {}

const KNOWN_TOP = new Set(["version", "children", "themes", "imports", "variables"]);
const SKIP_NODE_KEYS = new Set(["type", "parent", "order", "within", "replaces"]);
const NODE_TYPE_SET = new Set<string>(NODE_TYPES);

/** A node and its subtree as Pen writes it. */
export function nodeAsPen(
  doc: Y.Doc,
  id: string,
  index: ChildIndex = childIndex(doc),
  nodes: Y.Map<Y.Map<unknown>> = nodesOf(doc),
): PenNode {
  const rec = nodes.get(id)!;
  const type = rec.get("type") as PenNode["type"];
  if (type === "ref") return refAsPen(doc, id, (c) => nodeAsPen(doc, c, index, nodes), index);
  const out: PenNode = { type, id };
  rec.forEach((v, k) => {
    if (k.charCodeAt(0) !== 47 && !SKIP_NODE_KEYS.has(k)) out[k] = v;
  });
  const kids = index.children(id);
  if (kids.length) {
    const arr = new Array<PenNode>(kids.length);
    for (let i = 0; i < kids.length; i++) arr[i] = nodeAsPen(doc, kids[i]!, index, nodes);
    out.children = arr;
  }
  return out;
}

/**
 * The pages to write, in order. A document always writes at least one page: nodes at the document's
 * own level (there are none in a document read from a file; a document made in code may have some)
 * and a document with no page at all are written as a page of their own, "Page 1", first.
 * `loose` lists the nodes of such a page; the others are records, written as they are.
 */
function pagesAsPen(doc: Y.Doc, index: ChildIndex, nodes: Y.Map<Y.Map<unknown>>): { page: PenNode; loose?: string[] }[] {
  const pages: { page: PenNode; loose?: string[] }[] = [];
  const loose: string[] = [];
  for (const id of index.children(ROOT_ID)) {
    if (nodes.get(id)?.get("type") === "page") pages.push({ page: { type: "page", id } });
    else loose.push(id);
  }
  if (loose.length || !pages.length) {
    const id = nodes.has(FIRST_PAGE_ID) ? newPageId(nodes) : FIRST_PAGE_ID;
    pages.unshift({ page: { type: "page", id, name: FIRST_PAGE_NAME }, loose });
  }
  return pages;
}

function newPageId(nodes: Y.Map<Y.Map<unknown>> | Set<string>): string {
  for (let n = 2; ; n++) if (!nodes.has(`page${n}`)) return `page${n}`;
}

/** Which of two "2.x" versions is newer. */
function newer(a: string, b: string): string {
  const parts = (v: string) => v.split(".").map((n) => parseInt(n, 10) || 0);
  const [pa, pb] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0) ? a : b;
  return a;
}

/** The document as a .pen file. */
export function toPen(doc: Y.Doc): PenDocument {
  const meta = metaOf(doc);
  const read = meta.get("version");
  const index = childIndex(doc);
  const nodes = nodesOf(doc);
  const children = pagesAsPen(doc, index, nodes).map((p) =>
    p.loose ? { ...p.page, ...(p.loose.length ? { children: p.loose.map((id) => nodeAsPen(doc, id, index, nodes)) } : {}) } : nodeAsPen(doc, p.page.id!, index, nodes),
  );
  const out: PenDocument = { version: typeof read === "string" ? newer(read, PEN_VERSION) : PEN_VERSION, children };
  const themes = meta.get("themes") as Themes | undefined;
  if (themes && Object.keys(themes).length) out.themes = themes;
  const imports = meta.get("imports") as Record<string, string> | undefined;
  if (imports && Object.keys(imports).length) out.imports = imports;
  for (const [k, v] of meta) if (!KNOWN_TOP.has(k)) (out as unknown as Record<string, unknown>)[k] = v;
  const varsMap = variablesOf(doc);
  if (varsMap.size) out.variables = Object.fromEntries(varsMap.entries()) as Variables;
  return out;
}

/** The file's text: JSON, two-space indented, as Pen writes it. */
export function fileText(doc: Y.Doc): string {
  return JSON.stringify(toPen(doc), null, 2) + "\n";
}

const yieldTick = () => new Promise<void>((r) => setImmediate(r));

/** A child index that finds no children: for writing a node's own properties alone. */
const NO_CHILDREN: ChildIndex = { children: () => [], all: () => [], placed: () => ({ fills: new Map(), replacements: new Map() }) };

/** Where the file's text may pause: between a page's top-level nodes. */
const PAUSE = Symbol("pause");

/**
 * The file's text in pieces, in order: joined, they are `fileText(doc)` byte for byte. Each page is
 * written as JSON.stringify writes it at depth 2, its top-level nodes a piece each. A big document's
 * text can be longer than a string can be (some 500 MB): written piece by piece, it needs no such
 * string. A pause follows each node: a writer may yield there, and must not go on if the document
 * changed meanwhile (the pieces still to come would read it as it is now).
 */
function* fileParts(doc: Y.Doc): Generator<string | typeof PAUSE> {
  // Built with pauses: on a huge board, reading every record at once would stall for seconds.
  const steps = childIndexSteps(doc);
  let step = steps.next();
  while (!step.done) {
    yield PAUSE;
    step = steps.next();
  }
  const index = step.value;
  const nodes = nodesOf(doc);
  const pages = pagesAsPen(doc, index, nodes);
  let total = 0;
  for (const p of pages) total += p.loose ? p.loose.length : index.children(p.page.id!).length;
  if (total <= 64) {
    yield fileText(doc);
    return;
  }
  yield headText(doc);
  for (let pi = 0; pi < pages.length; pi++) {
    const p = pages[pi]!;
    if (pi) yield ",\n";
    const kids = p.loose ?? index.children(p.page.id!);
    // The page's own properties: its nodes are written one by one below.
    const head: PenNode = p.loose ? { ...p.page } : nodeAsPen(doc, p.page.id!, NO_CHILDREN, nodes);
    if (!kids.length) {
      yield "    " + JSON.stringify(head, null, 2).replaceAll("\n", "\n    ");
      continue;
    }
    const [before, after] = pageShell(head);
    yield before;
    for (let i = 0; i < kids.length; i++) {
      if (i) yield ",\n";
      yield nodeText(doc, kids[i]!, index, nodes);
      yield PAUSE;
    }
    yield after;
  }
  yield tailText(doc);
}

/** The start of the file's text, to its pages' list (as fileText writes it). */
export function headText(doc: Y.Doc): string {
  const read = metaOf(doc).get("version");
  const version = typeof read === "string" ? newer(read, PEN_VERSION) : PEN_VERSION;
  return `{\n  "version": ${JSON.stringify(version)},\n  "children": [\n`;
}

/** The end of the file's text, from the end of its pages' list (as fileText writes it). */
export function tailText(doc: Y.Doc): string {
  const meta = metaOf(doc);
  const tail: Record<string, unknown> = {};
  const themes = meta.get("themes") as Themes | undefined;
  if (themes && Object.keys(themes).length) tail.themes = themes;
  const imports = meta.get("imports") as Record<string, string> | undefined;
  if (imports && Object.keys(imports).length) tail.imports = imports;
  for (const [k, v] of meta) if (!KNOWN_TOP.has(k)) tail[k] = v;
  const varsMap = variablesOf(doc);
  if (varsMap.size) tail.variables = Object.fromEntries(varsMap.entries()) as Variables;
  const tailJson = JSON.stringify(tail, null, 2);
  return `\n  ]${tailJson.length > 2 ? `,\n${tailJson.slice(2, -2)}\n}\n` : "\n}\n"}`;
}

/** A page's text around its nodes (`head`: the page's own properties), as fileText writes it: what goes before its first node, and after its last. */
export function pageShell(head: PenNode): [string, string] {
  const KIDS = "\u0000children";
  const marker = `        ${JSON.stringify(KIDS)}`;
  const shell = "    " + JSON.stringify({ ...head, children: [KIDS] }, null, 2).replaceAll("\n", "\n    ");
  const at = shell.indexOf(marker);
  return [shell.slice(0, at), shell.slice(at + marker.length)];
}

/** A page's own properties, without its nodes. */
export function pageHead(doc: Y.Doc, id: string, nodes: Y.Map<Y.Map<unknown>> = nodesOf(doc)): PenNode {
  return nodeAsPen(doc, id, NO_CHILDREN, nodes);
}

/** A page's top-level node's text, as fileText writes it. */
export function nodeText(doc: Y.Doc, id: string, index: ChildIndex, nodes: Y.Map<Y.Map<unknown>> = nodesOf(doc)): string {
  return "        " + JSON.stringify(nodeAsPen(doc, id, index, nodes), null, 2).replaceAll("\n", "\n        ");
}

/** The file's text in pieces (see fileParts), for writing a file of any size at once. */
export function* fileTextParts(doc: Y.Doc): Generator<string> {
  for (const part of fileParts(doc)) if (part !== PAUSE) yield part;
}

/** Where the file's text goes, piece by piece; `restart` drops what was written (the document changed). */
export interface TextSink {
  write(text: string): void | Promise<void>;
  restart(): void | Promise<void>;
}

/**
 * Writes the file's text to `sink` without blocking for long: it yields every couple of milliseconds,
 * so saving a huge board doesn't stall the main process. If the document changes meanwhile, what was
 * written is dropped and writing starts again (a few times, then once without yielding).
 */
export async function writeFileText(doc: Y.Doc, sink: TextSink): Promise<void> {
  let dirty = false;
  const comments = doc.getMap("comments") as unknown;
  const assets = doc.getMap("assets") as unknown;
  const onTx = (tr: Y.Transaction) => {
    if (dirty) return;
    for (const [type] of tr.changed) {
      if ((type as unknown) === comments || (type as unknown) === assets) continue;
      let t: Y.AbstractType<unknown> | null = type as Y.AbstractType<unknown>;
      while (t && t.parent) t = t.parent as Y.AbstractType<unknown>;
      if ((t as unknown) === comments || (t as unknown) === assets) continue;
      dirty = true;
      return;
    }
  };
  doc.on("afterTransaction", onTx);
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      dirty = false;
      let complete = true;
      let sliceStart = performance.now();
      for (const part of fileParts(doc)) {
        // Writing may wait too (a file being written): the document may change then as well.
        if (part !== PAUSE) await sink.write(part);
        else if (performance.now() - sliceStart >= 2) {
          await yieldTick();
          sliceStart = performance.now();
        }
        if (dirty) {
          complete = false;
          break;
        }
      }
      if (complete && !dirty) return;
      await sink.restart();
    }
    for (const part of fileTextParts(doc)) await sink.write(part);
  } finally {
    doc.off("afterTransaction", onTx);
  }
}

/** Non-blocking equivalent of `fileText(doc)` (byte for byte), for documents whose text fits in a string. */
export async function fileTextAsync(doc: Y.Doc): Promise<string> {
  let parts: string[] = [];
  await writeFileText(doc, { write: (t) => void parts.push(t), restart: () => void (parts = []) });
  return parts.join("");
}

/** The pictures to write beside the file: each one the document carries (added since the last save) and uses. */
export function picturesOf(doc: Y.Doc): { url: string; bytes: Uint8Array }[] {
  const store = assetsOf(doc);
  if (!store.size) return [];
  const used = imageUrls(doc);
  return [...store].flatMap(([url, bytes]) => (used.has(url) ? [{ url, bytes }] : []));
}

// ---- Bringing older files up to 2.21 ----------------------------------------------------------------
const STROKE_ALIGN: Record<string, string> = { inside: "inner", center: "center", outside: "outer" };
const IMAGE_MODE: Record<string, string> = { fill: "cover", fit: "contain" };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** One fill or fill list with old picture modes renamed. */
function migrateFills(v: unknown): unknown {
  const one = (f: unknown) => (isObject(f) && f.type === "image" && typeof f.mode === "string" && IMAGE_MODE[f.mode] ? { ...f, mode: IMAGE_MODE[f.mode] } : f);
  return Array.isArray(v) ? v.map(one) : one(v);
}

/** A node's (or a change's) properties in 2.21's names. */
function migrateProps(n: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(n)) {
    if (k === "iconFontName") out.icon = v;
    else if (k === "iconFontFamily") out.library = v;
    else if (k === "stroke" && isObject(v) && typeof v.type !== "string") {
      // The old stroke: one object with its paint under `fill`.
      if (v.fill !== undefined) out.stroke = migrateFills(v.fill);
      if (v.thickness !== undefined) out.strokeWidth = v.thickness;
      if (typeof v.align === "string" && v.align !== "center") out.strokeAlignment = STROKE_ALIGN[v.align] ?? v.align;
      if (v.join !== undefined) out.strokeLinejoin = v.join;
      if (v.cap !== undefined) out.strokeLinecap = v.cap;
    } else if (k === "fill" || k === "stroke") out[k] = migrateFills(v);
    else out[k] = v;
  }
  return out;
}

/** Checks one fill or fill list for local image urls and old picture modes without cloning unless needed. */
function scanFills(v: unknown, urls: Set<string>): boolean {
  if (!v || typeof v !== "object") return false;
  if (Array.isArray(v)) {
    let needs = false;
    for (let i = 0; i < v.length; i++) {
      const f = v[i];
      if (isObject(f) && f.type === "image") {
        if (isLocalUrl(f.url)) urls.add(f.url);
        if (typeof f.mode === "string" && IMAGE_MODE[f.mode]) needs = true;
      }
    }
    return needs;
  }
  const f = v as Record<string, unknown>;
  if (f.type === "image") {
    if (isLocalUrl(f.url)) urls.add(f.url);
    if (typeof f.mode === "string" && IMAGE_MODE[f.mode]) return true;
  }
  return false;
}

/** Single-pass validation, lazy 2.21 migration (zero-clone when clean), and image URL collection. */
/** A node read from a file, checked and brought up to date as parsePen reads it; the pictures it uses go in `urls`. */
export function readNode(raw: unknown, where: string, urls: Set<string>): PenNode {
  return prepareNode(raw, where, urls);
}

function prepareNode(raw: unknown, where: string, urls: Set<string>): PenNode {
  if (!isObject(raw)) throw new FileError(`Node ${where} isn't an object.`);
  const rawType = raw.type;
  const normType = rawType === "icon_font" ? "icon" : rawType;
  if (!NODE_TYPE_SET.has(normType as string)) {
    throw new FileError(`Node ${where}${typeof raw.id === "string" ? ` ("${raw.id}")` : ""} has an unknown type "${String(rawType)}".`);
  }
  if (normType === "ref" && typeof raw.ref !== "string") {
    throw new FileError(`Node ${where} is a ref without \`ref\`.`);
  }

  let needsSelfMigrate = rawType === "icon_font";
  if (raw.iconFontName !== undefined || raw.iconFontFamily !== undefined) needsSelfMigrate = true;
  const fill = raw.fill;
  if (typeof fill === "object" && fill !== null && scanFills(fill, urls)) needsSelfMigrate = true;
  const stroke = raw.stroke;
  if (typeof stroke === "object" && stroke !== null) {
    if (!Array.isArray(stroke) && typeof (stroke as Record<string, unknown>).type !== "string") {
      needsSelfMigrate = true;
      const sf = (stroke as Record<string, unknown>).fill;
      if (typeof sf === "object" && sf !== null) scanFills(sf, urls);
    } else if (scanFills(stroke, urls)) {
      needsSelfMigrate = true;
    }
  }

  const rawChildren = raw.children;
  let nextChildren: PenNode[] | undefined;
  if (Array.isArray(rawChildren)) {
    for (let i = 0; i < rawChildren.length; i++) {
      const child = rawChildren[i];
      const prep = prepareNode(child, `${where}.${i + 1}`, urls);
      if (prep !== child && !nextChildren) nextChildren = rawChildren.slice(0, i) as PenNode[];
      if (nextChildren) nextChildren.push(prep);
    }
  }

  const rawDesc = raw.descendants;
  let nextDesc: Record<string, unknown> | undefined;
  if (isObject(rawDesc)) {
    let idx = 0;
    for (const path in rawDesc) {
      const d = rawDesc[path];
      const prepD = prepareDescendantEntry(d, urls);
      if (prepD !== d && !nextDesc) {
        nextDesc = {};
        let j = 0;
        for (const p2 in rawDesc) {
          if (j++ >= idx) break;
          nextDesc[p2] = rawDesc[p2];
        }
      }
      if (nextDesc) nextDesc[path] = prepD;
      idx++;
    }
  }

  if (!needsSelfMigrate && !nextChildren && !nextDesc) return raw as PenNode;
  const out = needsSelfMigrate ? migrateProps(raw) : { ...raw };
  if (out.type === "icon_font") out.type = "icon";
  if (nextChildren) out.children = nextChildren;
  if (nextDesc) out.descendants = nextDesc;
  return out as PenNode;
}

function prepareDescendantEntry(d: unknown, urls: Set<string>): unknown {
  if (!isObject(d)) return d;
  const isNode = typeof d.type === "string";
  let needsMigrate = isNode && d.type === "icon_font";
  if (d.iconFontName !== undefined || d.iconFontFamily !== undefined) needsMigrate = true;
  const fill = d.fill;
  if (typeof fill === "object" && fill !== null && scanFills(fill, urls)) needsMigrate = true;
  const stroke = d.stroke;
  if (typeof stroke === "object" && stroke !== null) {
    if (!Array.isArray(stroke) && typeof (stroke as Record<string, unknown>).type !== "string") {
      needsMigrate = true;
      const sf = (stroke as Record<string, unknown>).fill;
      if (typeof sf === "object" && sf !== null) scanFills(sf, urls);
    } else if (scanFills(stroke, urls)) {
      needsMigrate = true;
    }
  }
  const rawChildren = d.children;
  let nextChildren: PenNode[] | undefined;
  if (Array.isArray(rawChildren)) {
    for (let i = 0; i < rawChildren.length; i++) {
      const child = rawChildren[i];
      const prep = prepareDescendantNode(child, urls);
      if (prep !== child && !nextChildren) nextChildren = rawChildren.slice(0, i) as PenNode[];
      if (nextChildren) nextChildren.push(prep);
    }
  }
  if (!needsMigrate && !nextChildren) return d;
  const out = needsMigrate ? migrateProps(d) : { ...d };
  if (isNode && out.type === "icon_font") out.type = "icon";
  if (nextChildren) out.children = nextChildren;
  return out;
}

function prepareDescendantNode(raw: unknown, urls: Set<string>): PenNode {
  if (!isObject(raw)) return raw as PenNode;
  let needsMigrate = raw.type === "icon_font";
  if (raw.iconFontName !== undefined || raw.iconFontFamily !== undefined) needsMigrate = true;
  const fill = raw.fill;
  if (typeof fill === "object" && fill !== null && scanFills(fill, urls)) needsMigrate = true;
  const stroke = raw.stroke;
  if (typeof stroke === "object" && stroke !== null) {
    if (!Array.isArray(stroke) && typeof (stroke as Record<string, unknown>).type !== "string") {
      needsMigrate = true;
      const sf = (stroke as Record<string, unknown>).fill;
      if (typeof sf === "object" && sf !== null) scanFills(sf, urls);
    } else if (scanFills(stroke, urls)) {
      needsMigrate = true;
    }
  }
  const rawChildren = raw.children;
  let nextChildren: PenNode[] | undefined;
  if (Array.isArray(rawChildren)) {
    for (let i = 0; i < rawChildren.length; i++) {
      const child = rawChildren[i];
      const prep = prepareDescendantNode(child, urls);
      if (prep !== child && !nextChildren) nextChildren = rawChildren.slice(0, i) as PenNode[];
      if (nextChildren) nextChildren.push(prep);
    }
  }
  const rawDesc = raw.descendants;
  let nextDesc: Record<string, unknown> | undefined;
  if (isObject(rawDesc)) {
    let idx = 0;
    for (const path in rawDesc) {
      const d = rawDesc[path];
      const prepD = prepareDescendantEntry(d, urls);
      if (prepD !== d && !nextDesc) {
        nextDesc = {};
        let j = 0;
        for (const p2 in rawDesc) {
          if (j++ >= idx) break;
          nextDesc[p2] = rawDesc[p2];
        }
      }
      if (nextDesc) nextDesc[path] = prepD;
      idx++;
    }
  }
  if (!needsMigrate && !nextChildren && !nextDesc) return raw as PenNode;
  const out = needsMigrate ? migrateProps(raw) : { ...raw };
  if (out.type === "icon_font") out.type = "icon";
  if (nextChildren) out.children = nextChildren;
  if (nextDesc) out.descendants = nextDesc;
  return out as PenNode;
}

/**
 * A file's top level as pages. A file from before pages (2.28) has its nodes at the top: they go on
 * one page, "Page 1", first (as Pen converts them). A page can't sit inside a node.
 */
function onPages(top: PenNode[]): PenNode[] {
  const ids = new Set<string>();
  const walk = (n: PenNode, depth: number, where: string) => {
    if (n.type === "page" && depth > 0) throw new FileError(`Node ${where} is a page inside a node; pages can only be at the top of the file.`);
    if (typeof n.id === "string") ids.add(n.id);
    n.children?.forEach((c, i) => walk(c, depth + 1, `${where}.${i + 1}`));
  };
  top.forEach((n, i) => walk(n, 0, String(i + 1)));
  const loose = top.filter((n) => n.type !== "page");
  if (!loose.length) return top;
  const page: PenNode = { type: "page", id: ids.has(FIRST_PAGE_ID) ? newPageId(ids) : FIRST_PAGE_ID, name: FIRST_PAGE_NAME, children: loose };
  return [page, ...top.filter((n) => n.type === "page")];
}

export interface ReadReport {
  /** Picture files the document refers to that weren't found. */
  missingPictures: string[];
}

/** JSON values this long (in bytes) or longer are taken apart rather than parsed as one string. */
const SPLIT_BYTES = 64 << 20;

/**
 * JSON.parse for a file's bytes, however big. A value under SPLIT_BYTES is decoded and parsed whole;
 * a bigger object or array is read member by member, each the same way. A huge board's file (its
 * pages, each with thousands of screens) can be longer than a string can be (some 500 MB): this way
 * no string holds more than one of its parts. The same result as JSON.parse of the decoded text.
 */
export function parseJsonBytes(b: Uint8Array, splitAt = SPLIT_BYTES): unknown {
  const decoder = new TextDecoder();
  const bad = (i: number): never => {
    throw new SyntaxError(i >= b.length ? "Unexpected end of JSON input" : `Unexpected token in JSON at position ${i}`);
  };
  const isSpace = (c: number | undefined) => c === 32 || c === 10 || c === 13 || c === 9;
  const skip = (i: number) => {
    while (isSpace(b[i])) i++;
    return i;
  };
  /** Where the string starting at `i` (its opening quote) ends: just after its closing quote. */
  const stringEnd = (i: number): number => {
    for (i++; i < b.length; i++) {
      const c = b[i];
      if (c === 92) i++;
      else if (c === 34) return i + 1;
    }
    return bad(i);
  };
  /** Where the value starting at `i` ends. */
  const valueEnd = (i: number): number => {
    const c = b[i];
    if (c === 34) return stringEnd(i);
    if (c === 123 || c === 91) {
      let depth = 0;
      for (; i < b.length; i++) {
        const d = b[i];
        if (d === 34) i = stringEnd(i) - 1;
        else if (d === 123 || d === 91) depth++;
        else if (d === 125 || d === 93) if (--depth === 0) return i + 1;
      }
      return bad(i);
    }
    const from = i;
    while (i < b.length && !isSpace(b[i]) && b[i] !== 44 && b[i] !== 125 && b[i] !== 93) i++;
    return i > from ? i : bad(i);
  };
  const value = (i: number, j: number): unknown => {
    if (j - i < splitAt) return JSON.parse(decoder.decode(b.subarray(i, j)));
    const open = b[i];
    if (open !== 91 && open !== 123) return JSON.parse(decoder.decode(b.subarray(i, j)));
    const close = open === 91 ? 93 : 125;
    const out: unknown[] | Record<string, unknown> = open === 91 ? [] : {};
    let k = skip(i + 1);
    if (b[k] === close) return out;
    for (;;) {
      if (open === 91) {
        const e = valueEnd(k);
        (out as unknown[]).push(value(k, e));
        k = skip(e);
      } else {
        if (b[k] !== 34) bad(k);
        const ke = stringEnd(k);
        const key = JSON.parse(decoder.decode(b.subarray(k, ke))) as string;
        k = skip(ke);
        if (b[k] !== 58) bad(k);
        k = skip(k + 1);
        const e = valueEnd(k);
        const v = value(k, e);
        if (key === "__proto__") Object.defineProperty(out, key, { value: v, enumerable: true, configurable: true, writable: true });
        else (out as Record<string, unknown>)[key] = v;
        k = skip(e);
      }
      if (b[k] === 44) k = skip(k + 1);
      else if (b[k] === close) return out;
      else bad(k);
    }
  };
  // A byte order mark, as JSON.parse of text decoded by TextDecoder would drop it.
  let i = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0;
  i = skip(i);
  let j = b.length;
  while (j > i && isSpace(b[j - 1])) j--;
  if (j - i < splitAt) return JSON.parse(decoder.decode(b.subarray(i, j)));
  if (valueEnd(i) !== j) bad(valueEnd(i));
  return value(i, j);
}


/**
 * Reads a .pen file's text into an empty document. `pictures` finds a picture file by the url the file
 * uses (relative to the file): it becomes the document's reader, and no picture is read here (only
 * looked for, to report the missing ones). A plain function is taken as `read`. Throws FileError for
 * anything that isn't a .pen file.
 */
/** A .pen file read and checked, ready to go into documents (any number: their records are the same). */
export interface PenParts {
  /** The pages (a file without pages has its nodes on one), every node with its record id. */
  children: PenNode[];
  /** The rest of the file's top level. */
  data: Record<string, unknown>;
  version: string;
  /** The pictures it uses that are files beside it. */
  urls: Set<string>;
  /** How many nodes. */
  records: number;
}

/** Reads a .pen file (text, or its bytes: a huge board's file can be longer than a string can be). */
export function parsePen(text: string | Uint8Array): PenParts {
  let data: Record<string, unknown>;
  try {
    data = (typeof text === "string" ? JSON.parse(text) : parseJsonBytes(text)) as Record<string, unknown>;
  } catch (e) {
    throw new FileError(`This isn't a .pen file (it isn't valid JSON: ${(e as Error).message}).`);
  }
  if (!isObject(data) || !Array.isArray(data.children)) throw new FileError("This isn't a .pen file.");
  const version = typeof data.version === "string" ? data.version : PEN_VERSION;
  if (!version.startsWith("2.")) throw new FileError(`This .pen file is version ${version}; only version 2 files can be opened.`);

  const urls = new Set<string>();
  const rawChildren = data.children;
  const read = new Array<PenNode>(rawChildren.length);
  for (let i = 0; i < rawChildren.length; i++) {
    read[i] = prepareNode(rawChildren[i], String(i + 1), urls);
  }
  const children = onPages(read);
  const records = assignIds(children);
  return { children, data, version, urls, records };
}

/** Puts a read file's top level (all but its nodes) in `into`. */
export function fillMeta(into: Y.Doc, parts: PenParts): void {
  const { data, version } = parts;
  const meta = metaOf(into);
  meta.set("version", version);
  for (const [k, v] of Object.entries(data)) if (k !== "children" && k !== "variables" && k !== "version" && v !== undefined) meta.set(k, v);
  const vars = variablesOf(into);
  if (isObject(data.variables)) for (const [k, v] of Object.entries(data.variables)) if (isObject(v)) vars.set(k, v as never);
}

/** After a file went into `into`: where its pictures are read from, and which aren't there. */
export function readPictures(into: Y.Doc, parts: PenParts, pictures?: PictureReader | PictureReader["read"]): ReadReport {
  const reader = typeof pictures === "function" ? { read: pictures } : pictures;
  const report: ReadReport = { missingPictures: [] };
  const { urls } = parts;
  if (reader) {
    setPictureReader(into, reader);
    if (urls.size > 0) {
      if (reader.hasMany) report.missingPictures = reader.hasMany(urls);
      else for (const url of urls) if (!(reader.has ? reader.has(url) : reader.read(url))) report.missingPictures.push(url);
    }
  }
  return report;
}

export function readFile(text: string | Uint8Array, into: Y.Doc, pictures?: PictureReader | PictureReader["read"]): ReadReport {
  const parts = parsePen(text);
  into.transact(() => {
    insertBatch(into, parts.children);
    fillMeta(into, parts);
  });
  return readPictures(into, parts, pictures);
}
