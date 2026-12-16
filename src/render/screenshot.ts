// Off-screen pictures of a node, for the agent to look at (and for reports).
import type { CanvasKit, Surface } from "canvaskit-wasm";
import type { Assets } from "../doc/assets.js";
import type { TreeNode, Vars } from "../doc/schema.js";
import type { Box, BoxLookup } from "../layout/layout.js";
import type { TextEngine } from "../text/paragraph.js";
import { paintedBounds, type Bounds } from "./damage.js";
import { drawNode, varsAt, type ShaderHost } from "./draw.js";
import { LARGE_FRAME_CHILDREN, childSpatialIndex } from "../renderer/canvas/spatial.js";
import type { SceneIndex } from "../renderer/scene-index.js";

export function findNode(root: TreeNode, id: string): TreeNode | undefined {
  if (root.id === id) return root;
  for (const c of root.children) {
    const hit = findNode(c, id);
    if (hit) return hit;
  }
  return undefined;
}

export interface Picture {
  png: Uint8Array;
  width: number;
  height: number;
  scale: number;
}

export interface ScreenshotOptions {
  index?: SceneIndex;
  bounds?: Bounds;
  /** No white behind (overlays, pieces). */
  transparent?: boolean;
  /** Nodes inside left out (Present's fixed layers). */
  hide?: ReadonlySet<string>;
  shaders?: ShaderHost;
}

interface PageLookup {
  tops: Map<string, TreeNode>;
  all?: Map<string, TreeNode>;
}

const SURFACE_POOL_CAP = 4;
const MAX_POOLED_PIXELS = 2048 * 2048;

const pageLookups = new WeakMap<TreeNode, PageLookup>();
const nodeBoundsCache = new WeakMap<TreeNode, { vars: Vars; box: Box | undefined; bounds: Bounds<Map<string, Box>> }>();
const surfacePools = new WeakMap<CanvasKit, Map<string, Surface>>();

function acquireSurface(ck: CanvasKit, width: number, height: number): Surface {
  const pool = surfacePools.get(ck);
  if (pool && width * height <= MAX_POOLED_PIXELS) {
    const key = `${width}x${height}`;
    const hit = pool.get(key);
    if (hit) {
      pool.delete(key);
      return hit;
    }
  }
  const surface = ck.MakeSurface(width, height);
  if (!surface) throw new Error("Could not create a drawing surface.");
  return surface;
}

function releaseSurface(ck: CanvasKit, width: number, height: number, surface: Surface): void {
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

function lookupNode(page: TreeNode, id: string, index?: SceneIndex): { node: TreeNode | undefined; isTop: boolean } {
  if (index) {
    const node = index.byId.get(id);
    return { node, isTop: !!node && index.topOf.get(id) === node };
  }
  if (page.id === id) return { node: page, isTop: false };
  let entry = pageLookups.get(page);
  if (!entry) {
    const tops = new Map<string, TreeNode>();
    const ch = page.children;
    for (let i = 0; i < ch.length; i++) tops.set(ch[i]!.id, ch[i]!);
    entry = { tops };
    pageLookups.set(page, entry);
  }
  const topHit = entry.tops.get(id);
  if (topHit) return { node: topHit, isTop: true };
  if (!entry.all) {
    const all = new Map<string, TreeNode>();
    const walk = (n: TreeNode) => {
      all.set(n.id, n);
      const ch = n.children;
      for (let i = 0; i < ch.length; i++) walk(ch[i]!);
    };
    walk(page);
    entry.all = all;
  }
  return { node: entry.all.get(id), isTop: false };
}

function boundsForScreenshot(
  node: TreeNode,
  isTop: boolean,
  boxes: BoxLookup,
  box: Box,
  vars: Vars,
  text: TextEngine,
  sceneBounds?: Bounds,
): Bounds | undefined {
  if (isTop && sceneBounds) return sceneBounds;
  if (node.children.length === 0) return undefined;
  let cached = nodeBoundsCache.get(node);
  if (!cached || cached.vars !== vars || cached.box !== box) {
    cached = { vars, box, bounds: paintedBounds(node, boxes, vars, text) };
    nodeBoundsCache.set(node, cached);
  }
  return cached.bounds;
}

/**
 * Renders node `id` to PNG. The longest side is scaled down to `maxSide` (vision models read about
 * 1,500px well); `scale` reports the factor so coordinates can be mapped back.
 */
export function screenshot(
  ck: CanvasKit,
  page: TreeNode,
  boxes: BoxLookup,
  vars: Vars,
  text: TextEngine,
  assets: Assets,
  id: string,
  maxSide = 1568,
  opts: ScreenshotOptions = {},
): Picture {
  const { node, isTop } = lookupNode(page, id, opts.index);
  const box = boxes.get(id);
  if (!node || !box) throw new Error(`No node with id "${id}" to screenshot.`);
  // The node is drawn on its own, so the themes the frames around it set (dark mode, a brand) come from here.
  vars = isTop ? vars : opts.index ? opts.index.varsAt(id, vars) : varsAt(page, id, vars);
  const scale = Math.min(2, maxSide / Math.max(box.w, box.h, 1));
  const width = Math.max(1, Math.round(box.w * scale));
  const height = Math.max(1, Math.round(box.h * scale));
  const surface = acquireSurface(ck, width, height);
  const canvas = surface.getCanvas();
  const saved = canvas.save();
  try {
    canvas.clear(opts.transparent ? ck.TRANSPARENT : ck.WHITE);
    canvas.scale(scale, scale);
    canvas.translate(-box.x, -box.y);
    const bounds = opts.hide?.size ? undefined : boundsForScreenshot(node, isTop, boxes, box, vars, text, opts.bounds);
    const spatialFn = bounds
      ? (parent: TreeNode) =>
          parent.children.length > LARGE_FRAME_CHILDREN
            ? childSpatialIndex(bounds, parent, bounds.reach)
            : undefined
      : undefined;
    const drawn = opts.hide?.size ? without(node, opts.hide) : node;
    drawNode(
      {
        ck,
        text,
        vars,
        boxes,
        assets,
        scale,
        ...(opts.shaders ? { shaders: opts.shaders } : {}),
        ...(bounds ? { cull: { rect: box, reach: (nid) => bounds.reach.get(nid) }, spatial: spatialFn } : {}),
      },
      canvas,
      drawn,
    );
    const image = surface.makeImageSnapshot();
    const png = image.encodeToBytes();
    image.delete();
    if (!png) throw new Error("Could not encode the picture.");
    return { png, width, height, scale };
  } finally {
    canvas.restoreToCount(saved);
    releaseSurface(ck, width, height, surface);
  }
}

/** The biggest side of a picture, in pixels (beyond it the scale drops, so the surface can still be made). */
const MOST_PIXELS = 8192;

/**
 * Draws `nodes` (and what is inside them) over `region` (page coordinates) to PNG at `scale`: a node's
 * box, or a scroll area's content, which can reach past its frame. Present's pieces use it directly.
 */
export function picture(
  ck: CanvasKit,
  nodes: TreeNode[],
  region: { x: number; y: number; w: number; h: number },
  doc: { boxes: BoxLookup; vars: Vars; text: TextEngine; assets: Assets },
  scale: number,
  options: { transparent?: boolean; hide?: ReadonlySet<string>; shaders?: ShaderHost } = {},
): Picture {
  scale = Math.min(scale, MOST_PIXELS / Math.max(region.w, region.h, 1));
  const width = Math.max(1, Math.round(region.w * scale));
  const height = Math.max(1, Math.round(region.h * scale));
  const surface = acquireSurface(ck, width, height);
  const canvas = surface.getCanvas();
  const saved = canvas.save();
  try {
    canvas.clear(options.transparent ? ck.TRANSPARENT : ck.WHITE);
    canvas.scale(scale, scale);
    canvas.translate(-region.x, -region.y);
    const { boxes, vars, text, assets } = doc;
    for (const node of nodes) {
      drawNode(
        { ck, text, vars, boxes, assets, scale, ...(options.shaders ? { shaders: options.shaders } : {}) },
        canvas,
        options.hide?.size ? without(node, options.hide) : node,
      );
    }
    const image = surface.makeImageSnapshot();
    const png = image.encodeToBytes();
    image.delete();
    if (!png) throw new Error("Could not encode the picture.");
    return { png, width, height, scale };
  } finally {
    canvas.restoreToCount(saved);
    releaseSurface(ck, width, height, surface);
  }
}

/** A copy of a subtree with some nodes (not the root) left out. */
export function without(node: TreeNode, hide: ReadonlySet<string>): TreeNode {
  return { ...node, children: node.children.filter((c) => !hide.has(c.id)).map((c) => without(c, hide)) };
}
