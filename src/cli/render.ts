// Pictures of a file opened headless (PNG), for export and the live preview: one node, or the whole canvas
// (every top-level node), drawn the way the canvas draws it, script nodes' output and the browser nodes'
// live pages included, and as SVG or PDF (vectors and real text). Shader fills and effects run here as
// the editor runs them, on the CPU (a vector export holds a node with them as a picture).
import type { Image } from "canvaskit-wasm";
import { getVars, toTree } from "../doc/store.js";
import { facesUsed, layout, type Boxes } from "../layout/layout.js";
import { check, type Issue } from "../layout/check.js";
import { assetLookup } from "../doc/assets.js";
import { drawNode, offscreen, varsAt, type DrawContext } from "../render/draw.js";
import { HeadlessShaders, usesShaders } from "../render/headless-shaders.js";
import { shaderSource } from "../main/shader-library.js";
import { findNode } from "../render/screenshot.js";
import type { TreeNode } from "../doc/schema.js";
import type { OpenFile } from "./session.js";
import type { Runtime } from "./runtime.js";
import { recordSvg } from "../render/vector.js";
import { picturePdf, printPdf } from "./pdf.js";

export interface RenderOptions {
  /** The node to draw; the whole canvas when left out. */
  node?: string;
  /** Device pixels per canvas unit (default 1). */
  scale?: number;
  /** Fit the longest side into this many pixels (after `scale`). */
  maxSide?: number;
  /** Transparent instead of white behind the canvas (PNG). */
  transparent?: boolean;
}

export interface Rendered {
  bytes: Uint8Array;
  mime: string;
  width: number;
  height: number;
}

/** The document laid out, with the fonts it uses loaded. */
async function laidOut(rt: Runtime, file: OpenFile): Promise<{ page: TreeNode; vars: ReturnType<typeof getVars>; boxes: Boxes }> {
  const page = toTree(file.doc);
  const vars = getVars(file.doc);
  await rt.engine.fonts.ensure(facesUsed(page, vars));
  return { page, vars, boxes: layout(page, vars, rt.engine.text) };
}

/** A short fingerprint of a string (FNV-1a), to tell when a frame's picture is out of date. */
function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/**
 * The top-level nodes, where they are and how big, each with `sig`: it changes when its picture would,
 * so the preview draws again only the frames that changed.
 */
export async function frames(rt: Runtime, file: OpenFile): Promise<{ id: string; name: string; type: string; x: number; y: number; width: number; height: number; sig: string }[]> {
  const { page, vars, boxes } = await laidOut(rt, file);
  const shared = JSON.stringify(vars);
  return page.children.flatMap((n) => {
    const b = boxes.get(n.id);
    if (!b || n.props.enabled === false) return [];
    const tree = JSON.stringify(n);
    // Script output and live pages change without the tree changing: those frames follow every edit.
    const live = /"type":"(script|browser)"/.test(tree) ? String(file.version) : "";
    return [{ id: n.id, name: String(n.props.name ?? n.type), type: n.type, x: b.x, y: b.y, width: b.w, height: b.h, sig: fingerprint(`${shared}|${tree}|${b.w}x${b.h}|${live}`) }];
  });
}

/** Where these nodes are on the canvas, with their names (those that are there). */
export async function boxesOf(rt: Runtime, file: OpenFile, ids: string[]): Promise<{ id: string; name: string; x: number; y: number; w: number; h: number }[]> {
  const { page, boxes } = await laidOut(rt, file);
  return ids.flatMap((id) => {
    const b = boxes.get(id);
    const n = findNode(page, id);
    return b && n ? [{ id, name: String(n.props.name ?? n.type), x: b.x, y: b.y, w: b.w, h: b.h }] : [];
  });
}

type Area = { x: number; y: number; w: number; h: number };

type Vars = ReturnType<typeof getVars>;

/**
 * What is drawn (one node, or every top-level node), the part of the page it covers, and the variables
 * it is drawn with: a node inside a frame that sets a theme (dark mode, say) is drawn in that theme.
 */
function drawnOf(file: OpenFile, page: TreeNode, boxes: Boxes, vars: Vars, node?: string): { drawn: TreeNode[]; area: Area; vars: Vars } {
  if (node) {
    const n = findNode(page, node);
    const box = boxes.get(node);
    if (!n || !box) throw new Error(`There is no node "${node}" in ${file.path}.`);
    return { drawn: [n], area: box, vars: varsAt(page, node, vars) };
  }
  const drawn = page.children.filter((n) => n.props.enabled !== false && boxes.has(n.id));
  if (!drawn.length) throw new Error(`${file.path} has nothing on its canvas.`);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of drawn) {
    const b = boxes.get(n.id)!;
    x0 = Math.min(x0, b.x), y0 = Math.min(y0, b.y), x1 = Math.max(x1, b.x + b.w), y1 = Math.max(y1, b.y + b.h);
  }
  return { drawn, area: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, vars };
}

/** The file's shaders, run here (render/headless-shaders.ts); their files are read beside it. */
function shadersFor(rt: Runtime, file: OpenFile, scale: number): HeadlessShaders {
  const shaders = new HeadlessShaders(rt.engine.ck, (url) => shaderSource(file.path, url), assetLookup(file.doc));
  shaders.scale = scale;
  return shaders;
}

/**
 * How to draw the file on a picture: with its shaders, what is behind a node for those that read it
 * ("pencil:background": `drawn` up to that node), script output and live pages.
 */
function drawing(rt: Runtime, file: OpenFile, vars: ReturnType<typeof getVars>, boxes: Boxes, images: Map<string, Image>, drawn: TreeNode[], shaders: HeadlessShaders, scale: number, white = true): DrawContext {
  const { ck, text } = rt.engine;
  const ctx: DrawContext = {
    ck, text, vars, boxes, assets: assetLookup(file.doc), scale, shaders,
    scripts: (id: string) => file.scripts.output(id),
    pages: (id: string) => images.get(id),
    backdrop: (node, box) =>
      offscreen(ck, box, shaders.scale, (o) => {
        // The page behind everything, as the picture has it.
        if (white) o.clear(ck.WHITE);
        const behind = { ...ctx, stop: { id: node.id, hit: false } };
        for (const n of drawn) drawNode(behind, o, n);
      }),
  };
  return ctx;
}

/** The browser nodes' pages as they look now (for drawing them in). */
async function livePages(rt: Runtime, file: OpenFile): Promise<Map<string, Image>> {
  file.scripts.sync();
  const shots = await file.pages.pictures().catch(() => new Map<string, Uint8Array>());
  const images = new Map<string, Image>();
  for (const [id, png] of shots) {
    const img = rt.engine.ck.MakeImageFromEncoded(png);
    if (img) images.set(id, img);
  }
  return images;
}

export interface SvgExportOptions {
  node?: string;
  transparent?: boolean;
  /** Leave the fonts out (smaller; the viewer must have them). */
  noFonts?: boolean;
}

/** One node, or the whole canvas, as SVG (vectors and real text; see render/vector.ts). */
export async function renderSvg(rt: Runtime, file: OpenFile, o: SvgExportOptions = {}): Promise<{ svg: string; width: number; height: number }> {
  const { page, vars: pageVars, boxes } = await laidOut(rt, file);
  const { drawn, area, vars } = drawnOf(file, page, boxes, pageVars, o.node);
  return { svg: await svgOf(rt, file, drawn, area, vars, boxes, o), width: area.w, height: area.h };
}

async function svgOf(rt: Runtime, file: OpenFile, drawn: TreeNode[], area: Area, vars: ReturnType<typeof getVars>, boxes: Boxes, o: SvgExportOptions): Promise<string> {
  const { ck, text } = rt.engine;
  const images = await livePages(rt, file);
  // Shaders have no SVG: a node drawn with them goes in as a picture of it, at twice its size.
  const shaders = shadersFor(rt, file, 2);
  const raster = drawing(rt, file, vars, boxes, images, drawn, shaders, 2, !o.transparent);
  try {
    return await recordSvg(ck, text, { area, background: !o.transparent, embedFonts: !o.noFonts }, (kit, canvas) => {
      const ctx: DrawContext = {
        ck: kit, text, vars, boxes, assets: assetLookup(file.doc),
        scripts: (id: string) => file.scripts.output(id),
        pages: (id: string) => images.get(id),
        flatten: { wants: usesShaders, picture: (node, box, at) => offscreen(ck, box, 2, (c) => drawNode({ ...raster, vars: at }, c, node)) },
      };
      for (const n of drawn) drawNode(ctx, canvas, n);
    });
  } finally {
    shaders.flush();
    for (const img of images.values()) img.delete();
  }
}

/**
 * A PDF: one page for the node, or a page for each top-level frame of the canvas, each at its own size,
 * in vectors with real text (the SVG printed by Chromium).
 */
export async function renderPdf(rt: Runtime, file: OpenFile, o: { node?: string; scale?: number } = {}): Promise<{ bytes: Uint8Array; vector: boolean; pages: number }> {
  const { page, vars: pageVars, boxes } = await laidOut(rt, file);
  const { drawn, vars } = drawnOf(file, page, boxes, pageVars, o.node);
  const pages: { svg: string; w: number; h: number }[] = [];
  for (const n of drawn) {
    const b = boxes.get(n.id)!;
    pages.push({ svg: await svgOf(rt, file, [n], b, vars, boxes, {}), w: b.w, h: b.h });
  }
  try {
    return { bytes: await printPdf(pages), vector: true, pages: pages.length };
  } catch {
    // No Chromium to print with: pictures of the pages.
    const { ck } = rt.engine;
    const pictures = [];
    for (const n of drawn) {
      const b = boxes.get(n.id)!;
      const r = await render(rt, file, { node: n.id, scale: o.scale ?? 2 });
      const img = ck.MakeImageFromEncoded(r.bytes);
      if (!img) throw new Error("Could not draw a page of the PDF.");
      const rgba = img.readPixels(0, 0, { width: r.width, height: r.height, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB });
      img.delete();
      if (!rgba) throw new Error("Could not draw a page of the PDF.");
      pictures.push({ w: b.w, h: b.h, pw: r.width, ph: r.height, rgba: new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength) });
    }
    return { bytes: picturePdf(pictures), vector: false, pages: pictures.length };
  }
}

export async function render(rt: Runtime, file: OpenFile, o: RenderOptions = {}): Promise<Rendered> {
  const { ck, text } = rt.engine;
  const { page, vars: pageVars, boxes } = await laidOut(rt, file);
  const { drawn, area, vars } = drawnOf(file, page, boxes, pageVars, o.node);
  let scale = o.scale && o.scale > 0 ? o.scale : 1;
  if (o.maxSide) scale = Math.min(scale, o.maxSide / Math.max(area.w, area.h, 1));
  // CanvasKit's surfaces stop somewhere past 16k pixels a side.
  scale = Math.min(scale, 16000 / Math.max(area.w, area.h, 1));
  const width = Math.max(1, Math.round(area.w * scale));
  const height = Math.max(1, Math.round(area.h * scale));

  // What the script nodes show, and the browser nodes' pages that are open.
  const images = await livePages(rt, file);
  const surface = ck.MakeSurface(width, height);
  if (!surface) throw new Error("Could not make a drawing surface that big; try a smaller --scale.");
  try {
    const canvas = surface.getCanvas();
    canvas.clear(o.transparent ? ck.TRANSPARENT : ck.WHITE);
    canvas.scale(scale, scale);
    canvas.translate(-area.x, -area.y);
    const shaders = shadersFor(rt, file, scale);
    const ctx = drawing(rt, file, vars, boxes, images, drawn, shaders, scale, !o.transparent);
    for (const n of drawn) drawNode(ctx, canvas, n);
    shaders.flush();
    const snap = surface.makeImageSnapshot();
    // PNG only: the CLI turns it into JPEG or WEBP where asked (CanvasKit's build here has no other encoders).
    const bytes = snap.encodeToBytes(ck.ImageFormat.PNG, 100);
    snap.delete();
    if (!bytes) throw new Error("Could not encode the picture.");
    return { bytes, mime: "image/png", width, height };
  } finally {
    surface.delete();
    for (const img of images.values()) img.delete();
  }
}

/** The document as an outline (one line a node) and what the automatic check finds. */
export async function inspect(rt: Runtime, file: OpenFile, depth = Infinity): Promise<{ outline: string; issues: Issue[]; nodes: number }> {
  const { page, vars, boxes } = await laidOut(rt, file);
  const lines: string[] = [];
  let nodes = 0;
  const walk = (n: TreeNode, d: number) => {
    nodes++;
    if (d < depth) {
      const b = boxes.get(n.id);
      const name = n.props.name ? ` "${String(n.props.name)}"` : "";
      const content = n.type === "text" && typeof n.props.content === "string" ? ` ${JSON.stringify(n.props.content.slice(0, 40))}` : "";
      lines.push(`${"  ".repeat(d)}${n.id} ${n.type}${name}${content}${b ? `  ${Math.round(b.w)}×${Math.round(b.h)} at ${Math.round(b.x)},${Math.round(b.y)}` : ""}`);
    }
    for (const c of n.children) walk(c, d + 1);
  };
  for (const top of page.children) walk(top, 0);
  return { outline: lines.join("\n"), issues: check(page, boxes, vars, rt.engine.text), nodes };
}
