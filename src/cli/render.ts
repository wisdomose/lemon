// Pictures of a file opened headless, for export and the live preview: one node, or the whole canvas
// (every top-level node), drawn the way the canvas draws it, script nodes' output and the browser nodes'
// live pages included. Shader fills and effects run on the editor's GPU, so they draw as their stand-ins.
import type { Image } from "canvaskit-wasm";
import { getVars, toTree } from "../doc/store.js";
import { facesUsed, layout, type Boxes } from "../layout/layout.js";
import { check, type Issue } from "../layout/check.js";
import { assetLookup } from "../doc/assets.js";
import { drawNode } from "../render/draw.js";
import { findNode } from "../render/screenshot.js";
import type { TreeNode } from "../doc/schema.js";
import type { OpenFile } from "./session.js";
import type { Runtime } from "./runtime.js";

export type Format = "png" | "jpeg" | "webp";

export interface RenderOptions {
  /** The node to draw; the whole canvas when left out. */
  node?: string;
  /** Device pixels per canvas unit (default 1). */
  scale?: number;
  /** Fit the longest side into this many pixels (after `scale`). */
  maxSide?: number;
  format?: Format;
  /** JPEG and WEBP quality, 0–100. */
  quality?: number;
  /** Transparent instead of white behind the canvas (PNG and WEBP). */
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

/** The top-level nodes, where they are and how big. */
export async function frames(rt: Runtime, file: OpenFile): Promise<{ id: string; name: string; type: string; x: number; y: number; width: number; height: number }[]> {
  const { page, boxes } = await laidOut(rt, file);
  return page.children.flatMap((n) => {
    const b = boxes.get(n.id);
    if (!b || n.props.enabled === false) return [];
    return [{ id: n.id, name: String(n.props.name ?? n.type), type: n.type, x: b.x, y: b.y, width: b.w, height: b.h }];
  });
}

export async function render(rt: Runtime, file: OpenFile, o: RenderOptions = {}): Promise<Rendered> {
  const { ck, text } = rt.engine;
  const { page, vars, boxes } = await laidOut(rt, file);
  let area: { x: number; y: number; w: number; h: number };
  let drawn: TreeNode[];
  if (o.node) {
    const node = findNode(page, o.node);
    const box = boxes.get(o.node);
    if (!node || !box) throw new Error(`There is no node "${o.node}" in ${file.path}.`);
    area = box;
    drawn = [node];
  } else {
    drawn = page.children.filter((n) => n.props.enabled !== false && boxes.has(n.id));
    if (!drawn.length) throw new Error(`${file.path} has nothing on its canvas.`);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of drawn) {
      const b = boxes.get(n.id)!;
      x0 = Math.min(x0, b.x), y0 = Math.min(y0, b.y), x1 = Math.max(x1, b.x + b.w), y1 = Math.max(y1, b.y + b.h);
    }
    area = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  let scale = o.scale && o.scale > 0 ? o.scale : 1;
  if (o.maxSide) scale = Math.min(scale, o.maxSide / Math.max(area.w, area.h, 1));
  // CanvasKit's surfaces stop somewhere past 16k pixels a side.
  scale = Math.min(scale, 16000 / Math.max(area.w, area.h, 1));
  const width = Math.max(1, Math.round(area.w * scale));
  const height = Math.max(1, Math.round(area.h * scale));

  // What the script nodes show, and the browser nodes' pages that are open.
  file.scripts.sync();
  const shots = await file.pages.pictures().catch(() => new Map<string, Uint8Array>());
  const images = new Map<string, Image>();
  for (const [id, png] of shots) {
    const img = ck.MakeImageFromEncoded(png);
    if (img) images.set(id, img);
  }
  const surface = ck.MakeSurface(width, height);
  if (!surface) throw new Error("Could not make a drawing surface that big; try a smaller --scale.");
  try {
    const canvas = surface.getCanvas();
    const format = o.format ?? "png";
    canvas.clear(o.transparent && format !== "jpeg" ? ck.TRANSPARENT : ck.WHITE);
    canvas.scale(scale, scale);
    canvas.translate(-area.x, -area.y);
    const ctx = { ck, text, vars, boxes, assets: assetLookup(file.doc), scale, scripts: (id: string) => file.scripts.output(id), pages: (id: string) => images.get(id) };
    for (const n of drawn) drawNode(ctx, canvas, n);
    const snap = surface.makeImageSnapshot();
    const fmt = format === "jpeg" ? ck.ImageFormat.JPEG : format === "webp" ? ck.ImageFormat.WEBP : ck.ImageFormat.PNG;
    const bytes = snap.encodeToBytes(fmt, o.quality ?? 90);
    snap.delete();
    if (!bytes) throw new Error(`Could not encode the picture as ${format}.`);
    return { bytes, mime: `image/${format}`, width, height };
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
