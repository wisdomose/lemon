// Export PDF (the Slides panel, File › Export Selection to › PDF, the command palette): frames drawn
// one per page, sharp enough to print (twice their size), with their text unseen over the picture so
// it can be selected and searched; saved where the person chooses.
import { toast } from "sonner";
import { drawNode, varsAt } from "../render/draw.js";
import { pdfOf, type PdfPage } from "../render/pdf.js";
import { findNode, picture } from "../render/screenshot.js";
import { recordText, type PlacedText } from "../render/vector.js";
import { wholePictures } from "./export.js";
import { presentShaders, readShaders } from "./present-shaders.js";
import { slides } from "./present.js";
import { bridge, currentScene, engine } from "./scene.js";
import { store } from "./store.js";

/** Pixels per point in the pictures: twice the frame's size, sharp in print and when zoomed. */
const SHARPNESS = 2;

/** A PNG as a JPEG (which a PDF holds as it is): white where it is see-through. */
export async function jpegOf(png: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(new Blob([png as BlobPart], { type: "image/png" }));
  const canvas = new OffscreenCanvas(width, height);
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, width, height);
  g.drawImage(bitmap, 0, 0);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
  return new Uint8Array(await blob.arrayBuffer());
}

/** The PDF of nodes `ids`, one page each in that order; null when none can be drawn. */
export async function pdfOfNodes(ids: readonly string[], title: string): Promise<Uint8Array | null> {
  const s = currentScene();
  if (!s) return null;
  const assets = await wholePictures(s.tree, ids);
  await readShaders(ids.map((id) => findNode(s.tree, id)).filter((n): n is NonNullable<typeof n> => !!n));
  const pages: PdfPage[] = [];
  for (const id of ids) {
    const node = findNode(s.tree, id);
    const box = s.boxes.get(id);
    if (!node || !box || box.w <= 0 || box.h <= 0) continue;
    // With the themes its frames set, as on the canvas.
    // Shaders as they start (a page can't move).
    const shaders = presentShaders(SHARPNESS);
    const vars = varsAt(s.tree, id, s.vars);
    const pic = picture(engine.ck, [node], box, { boxes: s.boxes, vars, text: engine.text, assets }, SHARPNESS, { shaders });
    shaders.flush();
    // The text where the picture has it; a page whose text can't be placed is still a page.
    let text: PlacedText[] = [];
    try {
      text = recordText(engine.ck, engine.text, box, (ck, canvas) => drawNode({ ck, text: engine.text, vars, boxes: s.boxes, assets }, canvas, node));
    } catch {
      text = [];
    }
    pages.push({ width: box.w, height: box.h, jpeg: await jpegOf(pic.png, pic.width, pic.height), pixelWidth: pic.width, pixelHeight: pic.height, text });
  }
  return pages.length ? pdfOf(pages, title) : null;
}

/** The file's name without its extension: the PDF's title and name. */
function fileTitle(): string {
  return store.get().file.name.replace(/\.[^.]+$/, "") || "Slides";
}

const safe = (name: string) => name.replace(/[\\/:*?"<>|]/g, "-");

/** Saves `ids` as a PDF named `name`; says what happened. */
async function save(ids: readonly string[], name: string, what: string): Promise<void> {
  const id = toast.loading(`Making the PDF of ${what}…`);
  try {
    const bytes = await pdfOfNodes(ids, name);
    if (!bytes) return void toast.error("Nothing to put in the PDF.", { id });
    toast.dismiss(id);
    if (await bridge.saveExport(bytes, safe(name), "pdf")) toast.success(`Exported ${what} as PDF.`);
  } catch (e) {
    toast.error(`Couldn't make the PDF: ${e instanceof Error ? e.message : String(e)}`, { id });
  }
}

/** Every slide (the page's top-level frames, in the Slides panel's order), one page each. */
export async function exportSlidesPdf(only?: readonly string[]): Promise<void> {
  const s = currentScene();
  const all = s ? slides(s.tree).map((f) => f.id) : [];
  const ids = only ? all.filter((id) => only.includes(id)) : all;
  if (!ids.length) return void toast(only ? "Select a slide to export first." : "Draw a frame first: each top-level frame is a slide.");
  await save(ids, fileTitle(), ids.length === 1 ? "1 slide" : `${ids.length} slides`);
}

/** The selected layers, one page each, named after the first. */
export async function exportSelectionPdf(): Promise<void> {
  const s = currentScene();
  const ids = store.get().selection;
  if (!s || !ids.length) return void toast("Select something to export first.");
  const first = findNode(s.tree, ids[0]!);
  await save(ids, String(first?.props.name ?? first?.type ?? "Export"), ids.length === 1 ? "the selection" : `${ids.length} layers`);
}
