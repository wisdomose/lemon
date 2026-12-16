// Benchmarks a huge file read a part at a time (doc/on-demand.ts), in Node: how fast it is indexed,
// how much memory holding its nodes takes (per byte of the file held: main/huge-file.ts's
// MAIN_PER_BYTE), how fast views are read, and how fast it saves.
//
//   npx tsx --expose-gc scripts/bench-huge.ts --file <pen> [--budget 60] [--save]
//   npx tsx --expose-gc scripts/bench-huge.ts --screens 600000 --pages 10
import { rmSync, statSync } from "node:fs";
import { parseArgs } from "node:util";
import * as Y from "yjs";
import { OnDemand } from "../src/doc/on-demand.js";
import { FileSource, indexFile, writeHuge } from "../src/main/huge-file.js";
import { ensureScreensDesign } from "./screens-design.js";

const { values } = parseArgs({
  options: {
    file: { type: "string" },
    screens: { type: "string", default: "600000" },
    pages: { type: "string", default: "10" },
    budget: { type: "string", default: "60" },
    save: { type: "boolean", default: false },
  },
});
const file =
  values.file ??
  ensureScreensDesign({
    screens: Number(values.screens),
    pages: Number(values.pages),
  });
const gc = (globalThis as { gc?: () => void }).gc ?? (() => undefined);
const mb = (b: number) => +(b / 2 ** 20).toFixed(1);
const heap = () => (gc(), gc(), process.memoryUsage().heapUsed);

const t0 = performance.now();
const { index } = await indexFile(file);
const indexMs = performance.now() - t0;
const size = statSync(file).size;
let indexBytes = 0;
for (const p of index.pages) indexBytes += p.nodes.bytes;
const source = await FileSource.open(file);
const od = new OnDemand(new Y.Doc(), index, source, {
  budget: Number(values.budget) * 2 ** 20,
});
await od.open();
const page =
  index.pageIds?.[0] ??
  (await import("../src/doc/store.js")).pageIds(od.doc)[0]!;
const before = heap();
// Views across the page, each about a laptop screen at 10%, until the budget is full.
const views: number[] = [];
const box = od.pageBounds(page)!;
const W = 1400 / 0.1;
const H = 900 / 0.1;
for (
  let y = box.y;
  y < box.y + box.h && od.stats().bytes < od.budget * 0.95;
  y += H
) {
  for (
    let x = box.x;
    x < box.x + box.w && od.stats().bytes < od.budget * 0.95;
    x += W
  ) {
    const at = performance.now();
    await od.show(page, { x, y, w: W, h: H });
    views.push(performance.now() - at);
  }
}
const held = od.stats();
const perByte = (heap() - before) / held.bytes;
views.sort((a, b) => a - b);
const out: Record<string, unknown> = {
  file: {
    gb: +(size / 2 ** 30).toFixed(2),
    pages: index.pages.length,
    nodes: index.pages.reduce((n, p) => n + p.nodes.length, 0),
  },
  index: {
    s: +(indexMs / 1000).toFixed(1),
    mbPerS: Math.round(size / 2 ** 20 / (indexMs / 1000)),
    mb: mb(indexBytes),
  },
  held: {
    mb: mb(held.bytes),
    nodes: held.nodes,
    heapPerByte: +perByte.toFixed(1),
  },
  view: {
    n: views.length,
    medianMs: Math.round(views[views.length >> 1] ?? 0),
    maxMs: Math.round(views[views.length - 1] ?? 0),
  },
};
if (values.save) {
  const temp = `${file}.bench-saving`;
  const at = performance.now();
  await writeHuge(od, temp);
  od.abandon();
  out.save = {
    s: +((performance.now() - at) / 1000).toFixed(1),
    mbPerS: Math.round(size / 2 ** 20 / ((performance.now() - at) / 1000)),
  };
  rmSync(temp);
}
await source.close();
console.log(JSON.stringify(out));
