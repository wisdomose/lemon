// Pictures in the window: choosing one for a fill (the colour picker's Image tab), showing one in the
// picker, and dropping picture files onto the canvas, where each becomes an image the size of the
// picture (no wider than MAX_SIDE), in the frame it was dropped on.
import { pictureUrl, putAsset } from "../doc/assets.js";
import { isCanvasRoot, type ImageFill, type PenNode } from "../doc/schema.js";
import * as docStore from "../doc/store.js";
import type { PictureSource } from "./ui/ColourPicker.js";
import { flowSlot, flows, frameAt } from "./canvas/place.js";
import { assets, currentScene, doc, edit } from "./scene.js";
import { store } from "./store.js";

/** The picture types the canvas takes (what CanvasKit decodes). */
const ACCEPT = ["image/png", "image/jpeg", "image/webp", "image/gif"];
/** A dropped picture's largest side on the canvas. */
const MAX_SIDE = 1200;

/** Stores a picture file in the document (saved beside the .pen as "./images/…"); its url and natural size. */
async function storeFile(file: Blob): Promise<{ url: string; width: number; height: number }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const url = await pictureUrl(bytes);
  const bitmap = await createImageBitmap(file);
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  edit(() => putAsset(doc, url, bytes));
  return { url, ...size };
}

/** Asks for a picture file; its fill once stored. */
function choose(): Promise<ImageFill | undefined> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ACCEPT.join(",");
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(undefined);
      storeFile(file).then(({ url }) => resolve({ type: "image", url, mode: "cover" }), () => resolve(undefined));
    };
    input.addEventListener("cancel", () => resolve(undefined));
    input.click();
  });
}

const urls = new Map<string, string>();
/** A picture's address for <img> (made once per picture); none until its bytes have been fetched. */
function url(picture: string): string | undefined {
  const known = urls.get(picture);
  if (known) return known;
  const bytes = assets(picture);
  if (!bytes) return undefined;
  const made = URL.createObjectURL(new Blob([bytes as BlobPart]));
  urls.set(picture, made);
  return made;
}

export const pictures: PictureSource = { choose, url };

/** Whether a drag carries picture files. */
export const carriesPictures = (e: DragEvent) => [...(e.dataTransfer?.items ?? [])].some((i) => i.kind === "file" && ACCEPT.includes(i.type));

/**
 * The picture files on a paste. A copied picture can come only as a file item (with `files` empty),
 * so the items are read first.
 */
export function pastedPictures(data: DataTransfer | null): File[] {
  if (!data) return [];
  const items = [...data.items].filter((i) => i.kind === "file" && ACCEPT.includes(i.type)).map((i) => i.getAsFile()).filter((f): f is File => !!f);
  return items.length ? items : [...data.files].filter((f) => ACCEPT.includes(f.type));
}

/** A picture's size on the canvas: its own, no larger than MAX_SIDE. */
const fitted = (p: { width: number; height: number }) => {
  const k = Math.min(1, MAX_SIDE / Math.max(p.width, p.height));
  return { width: Math.round(p.width * k), height: Math.round(p.height * k) };
};

/**
 * Places picture files at page point (x, y), side by side, and selects them: their top-left there
 * (dropped), or the row's middle there (`centred`, pasted into the view).
 */
export async function placePictures(files: File[], x: number, y: number, centred = false): Promise<void> {
  const stored = await Promise.all(
    files.filter((f) => ACCEPT.includes(f.type)).map(async (f) => ({ name: f.name.replace(/\.[^.]+$/, "") || "Image", ...(await storeFile(f)) })),
  );
  const s = currentScene();
  if (!s || !stored.length) return;
  const container = frameAt(s, x, y);
  if (centred) {
    const sizes = stored.map(fitted);
    x -= (sizes.reduce((w, p) => w + p.width, 0) + 20 * (sizes.length - 1)) / 2;
    y -= Math.max(...sizes.map((p) => p.height)) / 2;
  }
  const ids: string[] = [];
  let left = x;
  edit(() => {
    for (const p of stored) {
      const spec: PenNode = { type: "rectangle", name: p.name, ...fitted(p), fill: { type: "image", url: p.url, mode: "cover" } };
      if (flows(container)) ids.push(docStore.insert(doc, container.id, spec, flowSlot(s, container, x, y).index));
      else {
        const cb = isCanvasRoot(container) ? { x: 0, y: 0 } : s.boxes.get(container.id)!;
        ids.push(docStore.insert(doc, container.id, { ...spec, x: Math.round(left - cb.x), y: Math.round(y - cb.y) }));
        left += (spec.width as number) + 20;
      }
    }
  });
  store.set({ selection: ids });
}
