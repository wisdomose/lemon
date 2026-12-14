// File › Export Selection to… and the Properties panel's Export: the selection drawn as PNG, JPEG or
// WebP (at its own size, or the panel's scale), saved where the person chooses. Several selected nodes go into one picture of everything they cover.
import type { CanvasKit, Image as CKImage, Surface } from "canvaskit-wasm";
import { drawNode } from "../render/draw.js";
import { paintedBounds, type Bounds } from "../render/damage.js";
import { bridge, currentScene, engine, pictureBytes, type Scene } from "./scene.js";
import { imageFills, isLocalUrl, type Assets } from "../doc/assets.js";
import type { TreeNode, Vars } from "../doc/schema.js";
import type { Box } from "../layout/layout.js";
import { store } from "./store.js";
import { unionBox } from "./canvas/pick.js";
import { LARGE_FRAME_CHILDREN, childSpatialIndex } from "./canvas/spatial.js";
import { toast } from "sonner";

export type ExportFormat = "png" | "jpeg" | "webp";

const MAX_SURFACE_DIM = 4096;
const MAX_EXPORT_DIM = 16384;
const MAX_EXPORT_PIXELS = 268_435_456;
const TILE_CAP = 2048;
const SURFACE_POOL_CAP = 4;
const MAX_POOLED_PIXELS = 2048 * 2048;

const surfacePools = new WeakMap<CanvasKit, Map<string, Surface>>();
const nestedBoundsCache = new WeakMap<TreeNode, { vars: Vars; box: Box | undefined; bounds: Bounds<Map<string, Box>> }>();

function acquireCpuSurface(ck: CanvasKit, width: number, height: number): Surface | null {
  const pool = surfacePools.get(ck);
  if (pool && width * height <= MAX_POOLED_PIXELS) {
    const key = `${width}x${height}`;
    const hit = pool.get(key);
    if (hit) {
      pool.delete(key);
      return hit;
    }
  }
  return ck.MakeSurface(width, height);
}

function releaseCpuSurface(ck: CanvasKit, width: number, height: number, surface: Surface): void {
  if (width * height > MAX_POOLED_PIXELS) {
    surface.delete();
    return;
  }
  let pool = surfacePools.get(ck);
  if (!pool) surfacePools.set(ck, (pool = new Map()));
  const key = `${width}x${height}`;
  const existing = pool.get(key);
  if (existing && existing !== surface) {
    existing.delete();
    pool.delete(key);
  }
  pool.set(key, surface);
  while (pool.size > SURFACE_POOL_CAP) {
    const [oldKey, oldSurf] = pool.entries().next().value!;
    pool.delete(oldKey);
    oldSurf.delete();
  }
}

function collectImageUrls(nodes: readonly TreeNode[], out: string[]): void {
  const stack = [...nodes];
  while (stack.length) {
    const n = stack.pop()!;
    for (const f of imageFills(n.props.fill)) if (isLocalUrl(f.url)) out.push(f.url);
    for (const f of imageFills(n.props.stroke)) if (isLocalUrl(f.url)) out.push(f.url);
    const ch = n.children;
    for (let i = 0; i < ch.length; i++) stack.push(ch[i]!);
  }
}

function boundsForExportNode(s: Scene, node: TreeNode, nodeVars: Vars): Bounds {
  if (s.index.topOf.get(node.id) === node) return s.bounds;
  const box = s.boxes.get(node.id);
  let cached = nestedBoundsCache.get(node);
  if (!cached || cached.vars !== nodeVars || cached.box !== box) {
    cached = { vars: nodeVars, box, bounds: paintedBounds(node, s.boxes, nodeVars, engine.text) };
    nestedBoundsCache.set(node, cached);
  }
  return cached.bounds;
}

const MIME: Record<ExportFormat, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

async function encodeSurfaceImage(
  ck: CanvasKit,
  image: CKImage,
  width: number,
  height: number,
  format: ExportFormat,
): Promise<Uint8Array | null> {
  if (format === "png") {
    return image.encodeToBytes(ck.ImageFormat.PNG, 100);
  }
  if (typeof OffscreenCanvas !== "undefined") {
    const pixels = image.readPixels(0, 0, {
      width,
      height,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Unpremul,
      colorSpace: ck.ColorSpace.SRGB,
    });
    if (pixels) {
      const page = new OffscreenCanvas(width, height);
      const ctx = page.getContext("2d");
      if (ctx) {
        ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
        const blob = await page.convertToBlob({ type: MIME[format], quality: 0.92 });
        return new Uint8Array(await blob.arrayBuffer());
      }
    }
  }
  return image.encodeToBytes(format === "jpeg" ? ck.ImageFormat.JPEG : ck.ImageFormat.WEBP, 92);
}

function drawNodesToCanvas(
  s: Scene,
  nodes: readonly TreeNode[],
  nodeVarsList: readonly Vars[],
  nodeBoundsList: readonly Bounds[],
  assets: Assets,
  scale: number,
  cullRect: Box,
  canvas: ReturnType<Surface["getCanvas"]>,
): void {
  const { ck } = engine;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    const nodeBounds = nodeBoundsList[i]!;
    drawNode(
      {
        ck,
        text: engine.text,
        vars: nodeVarsList[i]!,
        boxes: s.boxes,
        assets,
        scale,
        cull: { rect: cullRect, reach: (nid) => nodeBounds.reach.get(nid) },
        spatial: (parent) =>
          parent.children.length > LARGE_FRAME_CHILDREN
            ? childSpatialIndex(nodeBounds, parent, nodeBounds.reach)
            : undefined,
      },
      canvas,
      node,
    );
  }
}

async function renderBoxNodes(
  s: Scene,
  nodes: readonly TreeNode[],
  box: Box,
  assets: Assets,
  format: ExportFormat,
  scale: number,
): Promise<Uint8Array | null> {
  const { ck } = engine;
  const width = Math.max(1, Math.round(box.w * scale));
  const height = Math.max(1, Math.round(box.h * scale));
  const nodeVarsList = nodes.map((n) => s.index.varsAt(n.id, s.vars));
  const nodeBoundsList = nodes.map((n, i) => boundsForExportNode(s, n, nodeVarsList[i]!));

  if (width <= MAX_SURFACE_DIM && height <= MAX_SURFACE_DIM) {
    const surface = acquireCpuSurface(ck, width, height);
    if (!surface) return null;
    const canvas = surface.getCanvas();
    const saved = canvas.save();
    try {
      canvas.clear(format === "jpeg" ? ck.WHITE : ck.TRANSPARENT);
      canvas.scale(scale, scale);
      canvas.translate(-box.x, -box.y);
      drawNodesToCanvas(s, nodes, nodeVarsList, nodeBoundsList, assets, scale, box, canvas);
      const image = surface.makeImageSnapshot();
      try {
        return await encodeSurfaceImage(ck, image, width, height, format);
      } finally {
        image.delete();
      }
    } finally {
      canvas.restoreToCount(saved);
      releaseCpuSurface(ck, width, height, surface);
    }
  }

  // Tiled/strip fallback for oversized selections (e.g. Ctrl+A across 1,291 frames).
  if (width > MAX_EXPORT_DIM || height > MAX_EXPORT_DIM || width * height > MAX_EXPORT_PIXELS) {
    return null;
  }
  if (typeof OffscreenCanvas === "undefined") return null;

  const outCanvas = new OffscreenCanvas(width, height);
  const outCtx = outCanvas.getContext("2d");
  if (!outCtx) return null;

  const surfW = Math.min(width, TILE_CAP);
  const surfH = Math.min(height, TILE_CAP);
  const tileSurf = acquireCpuSurface(ck, surfW, surfH);
  if (!tileSurf) return null;

  try {
    const sx = width / box.w;
    const sy = height / box.h;
    const canvas = tileSurf.getCanvas();
    for (let ty = 0; ty < height; ty += surfH) {
      const th = Math.min(surfH, height - ty);
      for (let tx = 0; tx < width; tx += surfW) {
        const tw = Math.min(surfW, width - tx);
        const pageX = box.x + tx / sx;
        const pageY = box.y + ty / sy;
        const tileRect: Box = { x: pageX, y: pageY, w: tw / sx, h: th / sy };

        const saved = canvas.save();
        canvas.clipRect(ck.XYWHRect(0, 0, tw, th), ck.ClipOp.Intersect, false);
        canvas.clear(format === "jpeg" ? ck.WHITE : ck.TRANSPARENT);
        canvas.scale(sx, sy);
        canvas.translate(-pageX, -pageY);
        drawNodesToCanvas(s, nodes, nodeVarsList, nodeBoundsList, assets, scale, tileRect, canvas);
        canvas.restoreToCount(saved);

        const image = tileSurf.makeImageSnapshot();
        const pixels = image.readPixels(0, 0, {
          width: tw,
          height: th,
          colorType: ck.ColorType.RGBA_8888,
          alphaType: ck.AlphaType.Unpremul,
          colorSpace: ck.ColorSpace.SRGB,
        });
        image.delete();
        if (!pixels) return null;
        outCtx.putImageData(new ImageData(new Uint8ClampedArray(pixels), tw, th), tx, ty);
      }
    }
    const blob = await outCanvas.convertToBlob({
      type: MIME[format],
      ...(format === "png" ? {} : { quality: 0.92 }),
    });
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    releaseCpuSurface(ck, surfW, surfH, tileSurf);
  }
}

/**
 * The selection drawn at `scale` (1: its own size) in `format`, with a file name from the first selected
 * node; null (after a toast) when it can't be.
 */
export async function renderSelection(format: ExportFormat, what = "export", scale = 1): Promise<{ bytes: Uint8Array; name: string } | null> {
  const s = currentScene();
  const ids = store.get().selection;
  const box = s && unionBox(s.boxes, ids);
  if (!s || !box) return (toast(`Select something to ${what} first.`), null);
  const nodes: TreeNode[] = [];
  for (const id of ids) {
    const node = s.index.byId.get(id);
    if (node) nodes.push(node);
  }
  if (!nodes.length) return (toast(`Select something to ${what} first.`), null);

  // The pictures it shows are fetched whole first (the canvas holds them only as big as they show).
  const urls: string[] = [];
  collectImageUrls(nodes, urls);
  const assets = await pictureBytes.all(urls);

  const bytes = await renderBoxNodes(s, nodes, box, assets, format, scale);
  if (!bytes) return (toast(`Couldn't make a ${format.toUpperCase()} of the selection.`), null);
  const first = nodes[0]!;
  const name = String(first.props.name ?? first.type ?? "Export").replace(/[\\/:*?"<>|]/g, "-");
  return { bytes, name };
}

/**
 * Batch-exports multiple nodes/frames sharing `SceneIndex`, `Bounds`, `SpatialIndex`, `TextEngine`,
 * `SkPath` caches, pre-decoded images, and pooled CPU surfaces across all frames.
 */
export async function exportFramesBatch(
  ids: readonly string[],
  format: ExportFormat = "png",
  scale = 1,
): Promise<{ id: string; bytes: Uint8Array; name: string }[]> {
  const s = currentScene();
  if (!s || !ids.length) return [];
  const targets: { id: string; node: TreeNode; box: Box }[] = [];
  const allNodes: TreeNode[] = [];
  for (const id of ids) {
    const node = s.index.byId.get(id);
    const box = s.boxes.get(id);
    if (node && box) {
      targets.push({ id, node, box });
      allNodes.push(node);
    }
  }
  if (!targets.length) return [];

  const urls: string[] = [];
  collectImageUrls(allNodes, urls);
  const assets = await pictureBytes.all(urls);

  const out: { id: string; bytes: Uint8Array; name: string }[] = [];
  for (const { id, node, box } of targets) {
    const bytes = await renderBoxNodes(s, [node], box, assets, format, scale);
    if (bytes) {
      const name = String(node.props.name ?? node.type ?? "Export").replace(/[\\/:*?"<>|]/g, "-");
      out.push({ id, bytes, name });
    }
  }
  return out;
}

/** Saves the selection as a picture at `scale`; a file at another scale than 1x is named "Card@2x". */
export async function exportSelection(format: ExportFormat, scale = 1): Promise<void> {
  const out = await renderSelection(format, "export", scale);
  if (out) await bridge.saveExport(out.bytes, scale === 1 ? out.name : `${out.name}@${scale}x`, format === "jpeg" ? "jpg" : format);
}
