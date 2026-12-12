// File › Export Selection to… and the Properties panel's Export: the selection drawn as PNG, JPEG or
// WebP (at its own size, or the panel's scale), saved where the person chooses. Several selected nodes go into one picture of everything they cover.
import { drawNode, varsAt } from "../render/draw.js";
import { findNode } from "../render/screenshot.js";
import { bridge, currentScene, engine, pictureBytes } from "./scene.js";
import { imageFills, isLocalUrl } from "../doc/assets.js";
import type { TreeNode } from "../doc/schema.js";
import { store } from "./store.js";
import { unionBox } from "./canvas/pick.js";
import { toast } from "sonner";

/**
 * The pictures nodes `ids` show, fetched whole (the canvas holds them only as big as they show), for
 * drawing them at full size.
 */
export async function wholePictures(tree: TreeNode, ids: readonly string[]) {
  const urls: string[] = [];
  const walk = (n: TreeNode) => {
    for (const f of [...imageFills(n.props.fill), ...imageFills(n.props.stroke)]) if (isLocalUrl(f.url)) urls.push(f.url);
    n.children.forEach(walk);
  };
  for (const id of ids) {
    const node = findNode(tree, id);
    if (node) walk(node);
  }
  return pictureBytes.all(urls);
}

export type ExportFormat = "png" | "jpeg" | "webp";

/**
 * The selection drawn at `scale` (1: its own size) in `format`, with a file name from the first selected
 * node; null (after a toast) when it can't be.
 */
export async function renderSelection(format: ExportFormat, what = "export", scale = 1): Promise<{ bytes: Uint8Array; name: string } | null> {
  const s = currentScene();
  const ids = store.get().selection;
  const box = s && unionBox(s.boxes, ids);
  if (!s || !box) return (toast(`Select something to ${what} first.`), null);
  const { ck } = engine;
  const assets = await wholePictures(s.tree, ids);
  const width = Math.max(1, Math.round(box.w * scale));
  const height = Math.max(1, Math.round(box.h * scale));
  const surface = ck.MakeSurface(width, height);
  if (!surface) return (toast("Couldn't draw the selection."), null);
  let bytes: Uint8Array | null = null;
  try {
    const canvas = surface.getCanvas();
    // JPEG has no transparency: a white background, as for a page.
    canvas.clear(format === "jpeg" ? ck.WHITE : ck.TRANSPARENT);
    canvas.scale(scale, scale);
    canvas.translate(-box.x, -box.y);
    for (const id of ids) {
      const node = findNode(s.tree, id);
      // With the themes its frames set (a node inside a dark frame is drawn dark).
      if (node) drawNode({ ck, text: engine.text, vars: varsAt(s.tree, id, s.vars), boxes: s.boxes, assets }, canvas, node);
    }
    const image = surface.makeImageSnapshot();
    if (format === "png") bytes = image.encodeToBytes(ck.ImageFormat.PNG, 100);
    else {
      // This CanvasKit encodes only PNG: the page's own canvas encodes JPEG and WebP.
      const pixels = image.readPixels(0, 0, { width, height, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB });
      if (pixels) {
        const page = new OffscreenCanvas(width, height);
        page.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
        const blob = await page.convertToBlob({ type: format === "jpeg" ? "image/jpeg" : "image/webp", quality: 0.92 });
        bytes = new Uint8Array(await blob.arrayBuffer());
      }
    }
    image.delete();
  } finally {
    surface.delete();
  }
  if (!bytes) return (toast(`Couldn't make a ${format.toUpperCase()} of the selection.`), null);
  const first = findNode(s.tree, ids[0]!);
  const name = String(first?.props.name ?? first?.type ?? "Export").replace(/[\\/:*?"<>|]/g, "-");
  return { bytes, name };
}

/** Saves the selection as a picture at `scale`; a file at another scale than 1x is named "Card@2x". */
export async function exportSelection(format: ExportFormat, scale = 1): Promise<void> {
  const out = await renderSelection(format, "export", scale);
  if (out) await bridge.saveExport(out.bytes, scale === 1 ? out.name : `${out.name}@${scale}x`, format === "jpeg" ? "jpg" : format);
}
