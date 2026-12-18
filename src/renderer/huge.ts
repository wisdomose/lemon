// A file too big to read whole (doc/on-demand.ts): the window tells the host which part of the page
// it shows, the host reads the nodes there into the document, and until they come (or when there are
// too many to read: far out), boxes stand for them, drawn from the file's index.
import type { Canvas, CanvasKit, SkPicture } from "canvaskit-wasm";
import type { Bridge } from "./bridge.js";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

let host: Bridge | undefined;
let info: { pages: { id: string; box: Rect | null }[] } | null = null;

/** Asks the host whether the file is a huge one (before the canvas first fits its view). */
export async function startHuge(bridge: Bridge): Promise<void> {
  host = bridge;
  info = bridge.huge ? await bridge.huge().catch(() => null) : null;
}

/** Whether the document is a huge file's part. */
export const isHuge = (): boolean => !!info;

/** What page `id`'s nodes cover, as the file says (a huge file; undefined otherwise, or for a page made since). */
export function pageBox(id: string): Rect | undefined {
  return info?.pages.find((p) => p.id === id)?.box ?? undefined;
}

/** How long the view rests before the host hears of it. */
const VIEW_REST_MS = 120;

let ghosts:
  | { page: string; rects: Float32Array; picture: SkPicture | null }
  | undefined;
let asked: { page: string; rect: Rect; view: Rect } | undefined;
let pending: { page: string; rect: Rect; view: Rect } | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let seq = 0;
let redraw: () => void = () => undefined;
let ck: CanvasKit | undefined;

const within = (a: Rect, b: Rect) =>
  a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;

/**
 * The canvas shows `view` of page `page`: the host hears of it once it rests (a part around it, to
 * read ahead), unless what it was told last still covers it at about this zoom.
 */
export function viewIs(
  page: string,
  view: Rect,
  ckit: CanvasKit,
  onChange: () => void,
): void {
  if (!info || !host?.showPart) return;
  ck = ckit;
  redraw = onChange;
  const last = pending ?? asked;
  if (
    last &&
    last.page === page &&
    within(view, last.rect) &&
    view.w > last.view.w * 0.6
  )
    return;
  pending = {
    page,
    view,
    rect: {
      x: view.x - view.w / 2,
      y: view.y - view.h / 2,
      w: view.w * 2,
      h: view.h * 2,
    },
  };
  clearTimeout(timer);
  timer = setTimeout(tell, VIEW_REST_MS);
}

let reading = 0;

function tell(): void {
  timer = undefined;
  const ask = pending;
  pending = undefined;
  if (!ask || !host?.showPart) return;
  asked = ask;
  const n = ++seq;
  const take = (rects: Float32Array) => n === seq && show(ask.page, rects);
  void host.ghosts?.(ask.page, ask.rect).then(take, () => undefined);
  reading++;
  void host
    .showPart(ask.page, ask.rect, ask.view)
    .then(take, () => undefined)
    .finally(() => reading--);
}

function show(page: string, rects: Float32Array): void {
  ghosts?.picture?.delete();
  ghosts = {
    page,
    rects,
    picture: rects.length && ck ? record(ck, rects) : null,
  };
  redraw();
}

function record(ck: CanvasKit, r: Float32Array): SkPicture {
  let [l, t, rt, b] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < r.length; i += 4) {
    l = Math.min(l, r[i]!);
    t = Math.min(t, r[i + 1]!);
    rt = Math.max(rt, r[i]! + r[i + 2]!);
    b = Math.max(b, r[i + 1]! + r[i + 3]!);
  }
  const rec = new ck.PictureRecorder();
  const c = rec.beginRecording(ck.LTRBRect(l, t, rt, b));
  const paint = new ck.Paint();
  paint.setColor(ck.Color(128, 128, 136, 0.22));
  paint.setAntiAlias(false);
  for (let i = 0; i < r.length; i += 4)
    c.drawRect(ck.XYWHRect(r[i]!, r[i + 1]!, r[i + 2]!, r[i + 3]!), paint);
  paint.delete();
  const pic = rec.finishRecordingAsPicture();
  rec.delete();
  return pic;
}

/** Draws the boxes standing for what of page `page` isn't here yet (the canvas at `scale`, from view.x, view.y). */
export function drawGhosts(
  canvas: Canvas,
  page: string,
  scale: number,
  x: number,
  y: number,
): void {
  if (!ghosts?.picture || ghosts.page !== page) return;
  canvas.save();
  canvas.scale(scale, scale);
  canvas.translate(-x, -y);
  canvas.drawPicture(ghosts.picture);
  canvas.restore();
}

/** For tests and benchmarks: how many boxes stand in, and whether the host is still reading. */
export function hugeState(): { ghosts: number; reading: boolean } {
  return {
    ghosts: (ghosts?.rects.length ?? 0) / 4,
    reading: !!pending || !!timer || reading > 0,
  };
}
