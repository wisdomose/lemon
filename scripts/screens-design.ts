// A large, app-like design for performance work: N phone screens (default 10,000), each an auto-layout
// column with a header, a hero picture, a list of cards built from a shared component, and a button bar.
// Every tenth screen is laid out by hand. About 30 nodes a screen, so 10,000 screens is ~300,000 nodes.
//
// With `pages`, the screens are shared out over that many pages (pen.dev 2.28), each laid out from its
// own top left; the list-item component is on the first page and used on all of them.
//
// The design is the same every time it is made, so it isn't kept in the repository: benchmarks make it
// into .cache/bench the first time (ensureScreensDesign).
import { closeSync, existsSync, mkdirSync, openSync, renameSync, writeSync } from "node:fs";
import { join, resolve } from "node:path";

/** Raise when the design changes, so a design made before is made again. */
export const SCREENS_DESIGN_VERSION = 1;

/** Where benchmarks keep the designs they make. */
export const BENCH_DIR = resolve(import.meta.dirname, "..", ".cache", "bench");

const W = 390;
const H = 844;
const GAP = 120;

export interface ScreensOptions {
  /** How many screens in all (default 10,000). */
  screens?: number;
  /** Pages to share them out over (default 1: no pages, a 2.21 file as before). */
  pages?: number;
  /** Screens a row (default 100 on one page, else about as many as rows on each page). */
  columns?: number;
}

const settle = ({ screens = 10_000, pages = 1, columns }: ScreensOptions) => {
  const perPage = Math.ceil(screens / pages);
  return { screens, pages, perPage, columns: columns ?? (pages > 1 ? Math.ceil(Math.sqrt(perPage)) : 100) };
};

function designParts(options: ScreensOptions) {
  const { screens, pages, perPage, columns } = settle(options);
  const COLS = columns;
  const hue = (i: number) => `#${((i * 2654435761) >>> 8).toString(16).padStart(6, "0").slice(0, 6)}`;

  const listItem = {
    type: "frame",
    id: "list-item",
    name: "List item",
    reusable: true,
    x: -1000,
    y: 0,
    width: 358,
    layout: "horizontal",
    gap: 12,
    padding: 12,
    alignItems: "center",
    cornerRadius: 12,
    fill: "$surface",
    stroke: "$border",
    strokeWidth: 1,
    children: [
      { type: "ellipse", id: "avatar", width: 40, height: 40, fill: "#c7d2fe" },
      {
        type: "frame",
        id: "copy",
        layout: "vertical",
        gap: 2,
        width: "fill_container",
        children: [
          { type: "text", id: "title", content: "Item title", fontFamily: "Inter", fontSize: 15, fontWeight: "600", fill: "$ink" },
          { type: "text", id: "sub", content: "Secondary line of text", fontFamily: "Inter", fontSize: 13, fill: "$muted", textGrowth: "fixed-width", width: "fill_container" },
        ],
      },
      { type: "rectangle", id: "chev", width: 8, height: 14, fill: "$muted", cornerRadius: 2 },
    ],
  };

  /** Every tenth screen is laid out by hand (free layout), as a canvas being edited is. */
  // Where a screen goes: by its index on its page.
  const at = (i: number) => (pages > 1 ? i % perPage : i);
  function freeScreen(i: number) {
    const id = `s${i}`;
    return {
      type: "frame",
      id,
      name: `Screen ${i}`,
      x: (at(i) % COLS) * (W + GAP),
      y: Math.floor(at(i) / COLS) * (H + GAP),
      width: W + 10,
      height: H,
      clip: true,
      fill: "#ffffff",
      children: [
        { type: "text", id: `${id}-t`, x: 16, y: 16, content: `Screen ${i}`, fontFamily: "Inter", fontSize: 24, fontWeight: "700", fill: "$ink" },
        { type: "rectangle", id: `${id}-hero`, x: 16, y: 64, width: 358, height: 180, cornerRadius: 16, fill: hue(i) },
        ...Array.from({ length: 4 }, (_, k) => ({ type: "ref", id: `${id}-li${k}`, ref: "list-item", x: 16, y: 260 + k * 80, descendants: { title: { content: `Row ${k} of screen ${i}` } } })),
        { type: "rectangle", id: `${id}-card`, x: 40, y: 600, width: 200, height: 160, cornerRadius: 12, fill: "#f4f4f5" },
      ],
    };
  }

  function screen(i: number) {
    if (i % 10 === 0) return freeScreen(i);
    const col = at(i) % COLS;
    const row = Math.floor(at(i) / COLS);
    const id = `s${i}`;
    return {
      type: "frame",
      id,
      name: `Screen ${i}`,
      x: col * (W + GAP),
      y: row * (H + GAP),
      width: W,
      height: H,
      clip: true,
      fill: "#ffffff",
      layout: "vertical",
      gap: 16,
      padding: 16,
      children: [
        {
          type: "frame",
          id: `${id}-hdr`,
          name: "Header",
          layout: "horizontal",
          width: "fill_container",
          justifyContent: "space_between",
          alignItems: "center",
          children: [
            { type: "text", id: `${id}-t`, content: `Screen ${i}`, fontFamily: "Inter", fontSize: 24, fontWeight: "700", fill: "$ink" },
            { type: "ellipse", id: `${id}-av`, width: 32, height: 32, fill: hue(i) },
          ],
        },
        {
          type: "rectangle",
          id: `${id}-hero`,
          name: "Hero",
          width: "fill_container",
          height: 180,
          cornerRadius: 16,
          fill: { type: "gradient", gradientType: "linear", rotation: 135, colors: [{ color: hue(i), position: 0 }, { color: hue(i + 7), position: 1 }] },
          effect: { type: "shadow", shadowType: "outer", offset: { x: 0, y: 4 }, blur: 12, color: "#0000001a" },
        },
        {
          type: "text",
          id: `${id}-p`,
          content: "A paragraph describing what this screen does, long enough to wrap over a couple of lines.",
          fontFamily: "Inter",
          fontSize: 14,
          lineHeight: 1.5,
          fill: "$muted",
          textGrowth: "fixed-width",
          width: "fill_container",
        },
        ...Array.from({ length: 5 }, (_, k) => ({
          type: "ref",
          id: `${id}-li${k}`,
          ref: "list-item",
          descendants: { title: { content: `Row ${k} of screen ${i}` } },
        })),
        {
          type: "frame",
          id: `${id}-bar`,
          name: "Buttons",
          layout: "horizontal",
          gap: 8,
          width: "fill_container",
          children: [0, 1].map((k) => ({
            type: "frame",
            id: `${id}-b${k}`,
            layout: "horizontal",
            padding: [10, 16],
            cornerRadius: 8,
            width: "fill_container",
            justifyContent: "center",
            fill: k ? "$ink" : "#f4f4f5",
            children: [{ type: "text", id: `${id}-bt${k}`, content: k ? "Continue" : "Back", fontFamily: "Inter", fontSize: 14, fontWeight: "600", fill: k ? "#ffffff" : "$ink" }],
          })),
        },
      ],
    };
  }

  const variables = {
    surface: { type: "color", value: "#fafafa" },
    border: { type: "color", value: "#e4e4e7" },
    ink: { type: "color", value: "#18181b" },
    muted: { type: "color", value: "#71717a" },
  };
  if (pages <= 1) {
    return { version: "2.21", variables, pages: [{ page: undefined, count: screens + 1, item: (k: number) => (k ? screen(k - 1) : listItem) }] };
  }
  return {
    version: "2.28",
    variables,
    pages: Array.from({ length: pages }, (_, p) => {
      const from = p * perPage;
      const to = Math.min(screens, from + perPage);
      const first = p === 0 ? 1 : 0;
      return {
        page: { type: "page", id: `page-${p + 1}`, name: `Screens ${from}–${to - 1}` },
        count: first + Math.max(0, to - from),
        item: (k: number) => (k < first ? listItem : screen(from + k - first)),
      };
    }),
  };
}

/** The whole design as one value (as its file reads). Fine for small designs; big ones: writeScreensDesign. */
export function screensDesign(options: ScreensOptions = {}) {
  const { version, variables, pages } = designParts(options);
  const all = (p: (typeof pages)[number]) => Array.from({ length: p.count }, (_, k) => p.item(k));
  if (!pages[0]!.page) return { version, variables, children: all(pages[0]!) };
  return { version, variables, children: pages.map((p) => ({ ...p.page, children: all(p) })) };
}

/**
 * Writes the design to `path` a screen at a time, never holding more than a few megabytes of it: the
 * same bytes as JSON.stringify(screensDesign(options)), for designs of any size.
 */
export function writeScreensDesign(path: string, options: ScreensOptions = {}, progress?: (done: number, all: number) => void): void {
  const { version, variables, pages } = designParts(options);
  const all = pages.reduce((n, p) => n + p.count, 0);
  const fd = openSync(path, "w");
  let buf = "";
  let done = 0;
  const put = (s: string) => {
    buf += s;
    if (buf.length > 1 << 22) flush();
  };
  const flush = () => {
    writeSync(fd, buf);
    buf = "";
  };
  const list = (p: (typeof pages)[number]) => {
    put("[");
    for (let k = 0; k < p.count; k++) {
      put(k ? `,${JSON.stringify(p.item(k))}` : JSON.stringify(p.item(k)));
      if (++done % 100_000 === 0) progress?.(done, all);
    }
    put("]");
  };
  try {
    put(`${JSON.stringify({ version, variables }).slice(0, -1)},"children":`);
    if (!pages[0]!.page) list(pages[0]!);
    else {
      put("[");
      pages.forEach((p, i) => {
        put(`${i ? "," : ""}${JSON.stringify(p.page).slice(0, -1)},"children":`);
        list(p);
        put("}");
      });
      put("]");
    }
    put("}");
    flush();
  } finally {
    closeSync(fd);
  }
}

/** The design's file name: its screens, pages and columns, and the version (screens-10000-p10.v1.pen). */
export function screensDesignName(options: ScreensOptions = {}): string {
  const { screens, pages, columns } = settle(options);
  const defaults = settle({ screens, pages });
  return `screens-${screens}${pages > 1 ? `-p${pages}` : ""}${columns !== defaults.columns ? `-c${columns}` : ""}.v${SCREENS_DESIGN_VERSION}.pen`;
}

/** The path of the design in `dir`, made first if it isn't there. */
export function ensureScreensDesign(options: ScreensOptions = {}, dir = BENCH_DIR): string {
  const file = join(dir, screensDesignName(options));
  if (existsSync(file)) return file;
  mkdirSync(dir, { recursive: true });
  // Written beside and then renamed: a run stopped halfway leaves no broken design behind.
  const part = `${file}.part`;
  writeScreensDesign(part, options);
  renameSync(part, file);
  return file;
}
