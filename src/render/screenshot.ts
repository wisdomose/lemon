// Off-screen pictures of a node, for the agent to look at (and for reports).
import type { CanvasKit } from "canvaskit-wasm";
import type { Assets } from "../doc/assets.js";
import type { TreeNode, Vars } from "../doc/schema.js";
import type { Boxes } from "../layout/layout.js";
import type { TextEngine } from "../text/paragraph.js";
import { drawNode, type ShaderHost } from "./draw.js";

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

/**
 * Renders node `id` to PNG. The longest side is scaled down to `maxSide` (vision models read about
 * 1,500px well); `scale` reports the factor so coordinates can be mapped back.
 */
export function screenshot(
  ck: CanvasKit,
  page: TreeNode,
  boxes: Boxes,
  vars: Vars,
  text: TextEngine,
  assets: Assets,
  id: string,
  maxSide = 1568,
  /** `transparent`: no white behind (overlays, pieces); `hide`: nodes inside left out (Present's fixed layers). */
  options: { transparent?: boolean; hide?: ReadonlySet<string> } = {},
): Picture {
  const node = findNode(page, id);
  const box = boxes.get(id);
  if (!node || !box) throw new Error(`No node with id "${id}" to screenshot.`);
  return picture(ck, [node], box, { boxes, vars, text, assets }, Math.min(2, maxSide / Math.max(box.w, box.h, 1)), options);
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
  doc: { boxes: Boxes; vars: Vars; text: TextEngine; assets: Assets },
  scale: number,
  options: { transparent?: boolean; hide?: ReadonlySet<string>; shaders?: ShaderHost } = {},
): Picture {
  scale = Math.min(scale, MOST_PIXELS / Math.max(region.w, region.h, 1));
  const width = Math.max(1, Math.round(region.w * scale));
  const height = Math.max(1, Math.round(region.h * scale));
  const surface = ck.MakeSurface(width, height);
  if (!surface) throw new Error("Could not create a drawing surface.");
  try {
    const canvas = surface.getCanvas();
    canvas.clear(options.transparent ? ck.TRANSPARENT : ck.WHITE);
    canvas.scale(scale, scale);
    canvas.translate(-region.x, -region.y);
    const { boxes, vars, text, assets } = doc;
    for (const node of nodes) drawNode({ ck, text, vars, boxes, assets, scale, ...(options.shaders ? { shaders: options.shaders } : {}) }, canvas, options.hide?.size ? without(node, options.hide) : node);
    const image = surface.makeImageSnapshot();
    const png = image.encodeToBytes();
    image.delete();
    if (!png) throw new Error("Could not encode the picture.");
    return { png, width, height, scale };
  } finally {
    surface.delete();
  }
}

/** A copy of a subtree with some nodes (not the root) left out. */
export function without(node: TreeNode, hide: ReadonlySet<string>): TreeNode {
  return { ...node, children: node.children.filter((c) => !hide.has(c.id)).map((c) => without(c, hide)) };
}
