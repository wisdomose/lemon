// Reproducible benchmark suite for SPEC.md §5.5.1.
// Runs both Node-level pipeline benchmarks and real Electron headless CDP benchmarks (1600x1000).
//
// Usage:
//   ./node_modules/.bin/tsx scripts/bench-design.ts --dir <design-dir> [--baseline <json-file>] [--json [<out-file>]] [--quick]
//
// Any design: --files a.pen,b.pen benchmarks those files of --dir (the edit suite on the first).
//
// The 10,000-screen design (scripts/screens-design.ts), made in .cache/bench on the first run:
//   npm run bench:10k                       (on Linux without a display: xvfb-run -a npm run bench:10k)
//   npm run bench:10k-pages                 10 pages of 10,000 screens each (the first page shown)
//   tsx scripts/bench-design.ts --screens 2000 [--pages 4]   (any number of screens and pages)
import { spawn } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import * as Y from "yjs";
import { createEngine, type Engine } from "../src/engine.js";
import { GoogleFonts } from "../src/text/google-fonts.js";
import { assetLookup } from "../src/doc/assets.js";
import { fileTextParts, fillMeta, parsePen, readPictures } from "../src/doc/file.js";
import { WINDOW_COPY_RECORDS, WindowCopy, windowShare } from "../src/doc/window-copy.js";
import { PersonChange } from "../src/doc/live.js";
import { IncrementalTree, changedRecords } from "../src/doc/incremental.js";
import { picturesBeside } from "../src/doc/picture-files.js";
import type { TreeNode, Vars } from "../src/doc/schema.js";
import { getVars, insertBatch, insertBatchSteps, pageIds, setCurrentPage } from "../src/doc/store.js";
import * as layoutMod from "../src/layout/layout.js";
import type { FontFace } from "../src/text/fonts.js";
import { sceneBounds, type BoundsCache } from "../src/render/damage.js";
import { screenshot } from "../src/render/screenshot.js";
import { BENCH_DIR, ensureScreensDesign } from "./screens-design.js";

interface FrameStats {
  frames: number;
  avgMs: number;
  p50: number;
  p95: number;
  p99: number;
  maxMs: number;
  fps: number;
  framesWithBareTiles: number;
  capped?: boolean;
}

interface NodeBench {
  file: string;
  sizeMB: number;
  topChildren: number;
  open: {
    readFileMs: number;
    encodeStateMs: number;
    applyStateMs: number;
    treeBuildMs: number;
    fontsEnsureMs: number;
    layoutMs: number;
    boundsMs: number;
    openTotalMs: number;
    encodedMB: number;
    /** A big file with pages: the window gets its share (readFileMs) before the whole document is made (this long after). */
    wholeDocMs?: number;
    windowRecords?: number;
  };
  /** A big file with pages: showing another page for the first time. */
  pageSwitch?: {
    loadMs: number;
    applyMs: number;
    treeMs: number;
    layoutMs: number;
    totalMs: number;
  };
  export: {
    singleFrameId: string;
    singlePngMs: number;
    singlePngBytes: number;
    stratifiedCount: number;
    stratifiedMs: number;
    stratifiedPerFrameMs: number;
    allCount: number;
    allMs: number;
    allPerFrameMs: number;
  };
  save: {
    fileTextMs: number;
  };
}

interface EditStepStats {
  steps: number;
  avgMs: number;
  p50: number;
  p95: number;
  p99: number;
  maxMs: number;
  fps: number;
  capped?: boolean;
}

interface ElectronBench {
  file: string;
  windowReadyMs: number;
  firstViewSettledMs: number;
  settledInTime: boolean;
  firstViewBare: number;
  panOverview: FrameStats;
  pan100Cold: FrameStats;
  pan100Warm: FrameStats;
  zoomContinuous: FrameStats;
  interactiveEdit?: {
    targetId: string;
    clickSelectMs: number;
    dragMove: EditStepStats;
    resize: EditStepStats;
    propertyUpdateMs: number;
    undoMs: number;
    exportPngMs: number;
  };
}

interface BenchReport {
  generatedAt: string;
  designDir: string;
  quick: boolean;
  cachedFontFaces: number;
  node: Record<string, NodeBench>;
  electron: Record<string, ElectronBench>;
}

const { values } = parseArgs({
  options: {
    dir: { type: "string" },
    baseline: { type: "string" },
    json: { type: "string" },
    quick: { type: "boolean", default: false },
    // Comma-separated .pen names in --dir: benchmarks only these (node and window), runs the edit suite
    // on the first, and exports a stratified sample instead of every frame.
    files: { type: "string" },
    // The generated N-screen design instead of --dir/--files (made in .cache/bench if not there yet).
    screens: { type: "string" },
    pages: { type: "string" },
  },
  strict: false,
});

// Handle bare `--json` (without a filename) as well as `--json <path>`
const rawArgv = process.argv.slice(2);
const bareJsonFlag = rawArgv.includes("--json") && (typeof values.json !== "string" || values.json.startsWith("--"));

const screensFile = typeof values.screens === "string" ? ensureScreensDesign({ screens: Number(values.screens), pages: Number(values.pages ?? 1) }) : undefined;
if (screensFile) {
  values.dir = BENCH_DIR;
  values.files = basename(screensFile);
}
if (!values.dir || typeof values.dir !== "string") throw new Error("--dir <design-dir> or --screens <n> is required");

const designDir = resolve(values.dir);
const here = resolve(import.meta.dirname, "..");
const quick = Boolean(values.quick);
const only = typeof values.files === "string" ? values.files.split(",").filter(Boolean) : undefined;
const ms = (t0: number) => +(performance.now() - t0).toFixed(2);
const sleep = (n: number) => new Promise((r) => setTimeout(r, n));

function summarizeGaps(gaps: number[], bareFrames: number, capped = false): FrameStats {
  const valid = gaps.length ? gaps : [0];
  const sorted = [...valid].sort((a, b) => a - b);
  const q = (p: number) => +sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!.toFixed(2);
  const sum = valid.reduce((a, b) => a + b, 0);
  const avgMs = +(sum / valid.length).toFixed(2);
  const fps = avgMs > 0 ? +(1000 / avgMs).toFixed(1) : 0;
  return {
    frames: valid.length,
    avgMs,
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    maxMs: +sorted.at(-1)!.toFixed(2),
    fps,
    framesWithBareTiles: bareFrames,
    ...(capped ? { capped: true } : {}),
  };
}

function summarizeSteps(times: number[], capped = false): EditStepStats {
  const valid = times.length ? times : [0];
  const sorted = [...valid].sort((a, b) => a - b);
  const q = (p: number) => +sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!.toFixed(2);
  const avgMs = +(valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(2);
  const fps = avgMs > 0 ? +(1000 / avgMs).toFixed(1) : 0;
  return {
    steps: valid.length,
    avgMs,
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    maxMs: +sorted.at(-1)!.toFixed(2),
    fps,
    ...(capped ? { capped: true } : {}),
  };
}

function stratifiedNodes(children: TreeNode[], count: number): TreeNode[] {
  if (children.length <= count) return children;
  const out: TreeNode[] = [];
  const step = children.length / count;
  for (let i = 0; i < count; i++) out.push(children[Math.floor(i * step)]!);
  return out;
}

function findPopulatedFrame(tree: TreeNode, boxes: layoutMod.Boxes): { id: string; box: layoutMod.Box } | undefined {
  let best: { id: string; count: number; box: layoutMod.Box } | undefined;
  for (const c of tree.children) {
    const b = boxes.get(c.id);
    if (!b || b.w < 200 || b.h < 150) continue;
    if (!best || c.children.length > best.count) best = { id: c.id, count: c.children.length, box: b };
  }
  if (best) return { id: best.id, box: best.box };
  const first = tree.children[0];
  const fb = first ? boxes.get(first.id) : undefined;
  return first && fb ? { id: first.id, box: fb } : undefined;
}

/** Finds an uncovered, movable, resizable direct child inside a free-layout top-level frame. */
function findEditableTarget(
  tree: TreeNode,
  boxes: layoutMod.Boxes,
): { topId: string; childId: string; childBox: layoutMod.Box; textId?: string; textBox?: layoutMod.Box } | undefined {
  for (const top of tree.children) {
    if (top.type !== "frame" || (top.props.layout && top.props.layout !== "none")) continue;
    const tb = boxes.get(top.id);
    if (!tb || tb.w < 400 || tb.h < 300) continue;
    for (let i = top.children.length - 1; i >= 0; i--) {
      const child = top.children[i]!;
      if (child.instance || child.props.enabled === false) continue;
      const cb = boxes.get(child.id);
      if (!cb || cb.w < 60 || cb.h < 60 || cb.w > 600 || cb.h > 500) continue;
      // Ensure no sibling drawn after it covers its center or its SE corner handle
      const cx = cb.x + cb.w / 2;
      const cy = cb.y + cb.h / 2;
      const sex = cb.x + cb.w;
      const sey = cb.y + cb.h;
      let covered = false;
      for (let j = i + 1; j < top.children.length; j++) {
        const sib = top.children[j]!;
        if (sib.props.enabled === false) continue;
        const sb = boxes.get(sib.id);
        if (!sb) continue;
        const hitsCenter = cx >= sb.x && cx <= sb.x + sb.w && cy >= sb.y && cy <= sb.y + sb.h;
        const hitsSE = sex >= sb.x - 6 && sex <= sb.x + sb.w + 6 && sey >= sb.y - 6 && sey <= sb.y + sb.h + 6;
        if (hitsCenter || hitsSE) {
          covered = true;
          break;
        }
      }
      if (!covered) {
        return { topId: top.id, childId: child.id, childBox: cb };
      }
    }
  }
  return undefined;
}

function runLayoutCompat(
  tree: TreeNode,
  vars: Vars,
  engine: Engine,
  reuse: WeakMap<TreeNode, unknown>,
): layoutMod.Boxes {
  const mod = layoutMod as unknown as {
    layoutIncremental?: (r: TreeNode, v: Vars, t: Engine["text"], reuse: unknown) => { boxes: layoutMod.Boxes };
    layout: (r: TreeNode, v: Vars, t: Engine["text"], reuse?: layoutMod.LayoutReuse) => Map<string, layoutMod.Box>;
  };
  if (typeof mod.layoutIncremental === "function") {
    return mod.layoutIncremental(tree, vars, engine.text, reuse).boxes;
  }
  return mod.layout(tree, vars, engine.text, reuse as layoutMod.LayoutReuse);
}

async function benchNodeFile(engine: Engine, filePath: string): Promise<{
  bench: NodeBench;
  focusBox: layoutMod.Box | undefined;
  editTarget: ReturnType<typeof findEditableTarget>;
}> {
  const fileName = basename(filePath);
  // As the app reads it (main/editor.ts): bytes (a huge board's file is longer than a string can be).
  const raw = readFileSync(filePath);
  const sizeMB = +(raw.byteLength / 2 ** 20).toFixed(2);
  const reader = picturesBeside(() => filePath);

  const mainDoc = new Y.Doc();
  const tRead = performance.now();
  const parts = parsePen(raw);
  // A big file with pages: the window's share is made first, from the file, and the whole document after.
  const paged = parts.records >= WINDOW_COPY_RECORDS && parts.children.filter((c) => c.type === "page").length > 1;
  let copy: WindowCopy | undefined;
  let encoded: Uint8Array;
  let encodeStateMs: number;
  let readFileMs: number;
  let wholeDocMs: number | undefined;
  if (paged) {
    const { page, keep } = windowShare(parts.children);
    copy = WindowCopy.ahead(new PersonChange(0), page, (d) => {
      for (const _ of insertBatchSteps(d, parts.children, keep)) void _;
      fillMeta(d, parts);
    });
    readFileMs = ms(tRead);
    const tEnc = performance.now();
    encoded = copy.state();
    encodeStateMs = ms(tEnc);
    const tWhole = performance.now();
    mainDoc.transact(() => {
      insertBatch(mainDoc, parts.children);
      fillMeta(mainDoc, parts);
    });
    readPictures(mainDoc, parts, reader);
    copy.attach(mainDoc);
    wholeDocMs = ms(tWhole);
  } else {
    mainDoc.transact(() => {
      insertBatch(mainDoc, parts.children);
      fillMeta(mainDoc, parts);
    });
    readPictures(mainDoc, parts, reader);
    readFileMs = ms(tRead);
    const tEnc = performance.now();
    encoded = Y.encodeStateAsUpdate(mainDoc);
    encodeStateMs = ms(tEnc);
  }

  const winDoc = new Y.Doc();
  const incTree = new IncrementalTree(winDoc);
  winDoc.on("afterTransaction", (tr: Y.Transaction) => incTree.mark(changedRecords(winDoc, tr)));
  const tApply = performance.now();
  Y.applyUpdate(winDoc, encoded, "doc-load");
  const applyStateMs = ms(tApply);

  const tTree = performance.now();
  const tree = incTree.build();
  const vars = getVars(winDoc);
  const treeBuildMs = ms(tTree);

  const tFonts = performance.now();
  await engine.fonts.ensure(layoutMod.facesUsed(tree, vars));
  const fontsEnsureMs = ms(tFonts);

  const reuse = new WeakMap<TreeNode, unknown>();
  const tLayout = performance.now();
  const boxes = runLayoutCompat(tree, vars, engine, reuse);
  const layoutMs = ms(tLayout);

  const boundsCache: BoundsCache = new WeakMap();
  const tBounds = performance.now();
  sceneBounds({ tree, vars, boxes }, boundsCache, engine.text);
  const boundsMs = ms(tBounds);

  const openTotalMs = +(readFileMs + encodeStateMs + applyStateMs + treeBuildMs + fontsEnsureMs + layoutMs + boundsMs).toFixed(2);

  // Another page, shown for the first time: its records come from the copy, the tree and layout follow.
  let pageSwitch: NodeBench["pageSwitch"];
  const otherPage = paged ? pageIds(winDoc)[1] : undefined;
  if (copy && otherPage) {
    const t0 = performance.now();
    const update = copy.loadPage(otherPage);
    const loadMs = ms(t0);
    const tA = performance.now();
    if (update) Y.applyUpdate(winDoc, update, "page-arrived");
    winDoc.transact(() => setCurrentPage(winDoc, otherPage));
    const applyMs = ms(tA);
    const tT = performance.now();
    const pageTree = incTree.build();
    const treeMs = ms(tT);
    await engine.fonts.ensure(layoutMod.facesUsed(pageTree, vars));
    const tL = performance.now();
    runLayoutCompat(pageTree, vars, engine, reuse);
    const pageLayoutMs = ms(tL);
    pageSwitch = { loadMs, applyMs, treeMs, layoutMs: pageLayoutMs, totalMs: ms(t0) };
    // Back to the first page for the rest.
    winDoc.transact(() => setCurrentPage(winDoc, pageIds(winDoc)[0]!));
    incTree.build();
  }

  // Export benchmarks
  const assets = assetLookup(mainDoc);
  const pop = findPopulatedFrame(tree, boxes);
  const singleId = pop?.id ?? tree.children[0]!.id;
  const tSingle = performance.now();
  const singlePic = screenshot(engine.ck, tree, boxes, vars, engine.text, assets, singleId, 1568);
  const singlePngMs = ms(tSingle);

  const strat = stratifiedNodes(tree.children, Math.min(60, tree.children.length));
  const tStrat = performance.now();
  for (const n of strat) screenshot(engine.ck, tree, boxes, vars, engine.text, assets, n.id, 520);
  const stratifiedMs = ms(tStrat);

  let allMs = stratifiedMs;
  let allCount = strat.length;
  if (!only && !(quick && fileName === "user-deck-management.pen")) {
    if (tree.children.length === strat.length) {
      allMs = stratifiedMs;
      allCount = strat.length;
    } else {
      const tAll = performance.now();
      for (const n of tree.children) screenshot(engine.ck, tree, boxes, vars, engine.text, assets, n.id, 520);
      allMs = ms(tAll);
      allCount = tree.children.length;
    }
  }

  const tSave = performance.now();
  // Piece by piece, as the app writes it (the whole text of a huge board is longer than a string can be).
  let saved = 0;
  for (const piece of fileTextParts(mainDoc)) saved += piece.length;
  void saved;
  const fileTextMs = ms(tSave);

  return {
    bench: {
      file: fileName,
      sizeMB,
      topChildren: tree.children.length,
      open: {
        readFileMs,
        encodeStateMs,
        applyStateMs,
        treeBuildMs,
        fontsEnsureMs,
        layoutMs,
        boundsMs,
        openTotalMs,
        encodedMB: +(encoded.byteLength / 2 ** 20).toFixed(2),
        ...(wholeDocMs !== undefined ? { wholeDocMs, windowRecords: copy!.stats().records } : {}),
      },
      ...(pageSwitch ? { pageSwitch } : {}),
      export: {
        singleFrameId: singleId,
        singlePngMs,
        singlePngBytes: singlePic.png.byteLength,
        stratifiedCount: strat.length,
        stratifiedMs,
        stratifiedPerFrameMs: +(stratifiedMs / Math.max(1, strat.length)).toFixed(2),
        allCount,
        allMs,
        allPerFrameMs: +(allMs / Math.max(1, allCount)).toFixed(2),
      },
      save: {
        fileTextMs,
      },
    },
    focusBox: pop?.box,
    editTarget: findEditableTarget(tree, boxes),
  };
}

async function benchElectronFile(
  filePath: string,
  focusBox: layoutMod.Box | undefined,
  editTarget: ReturnType<typeof findEditableTarget>,
  runEditSuite: boolean,
  port: number,
  verbose = true,
): Promise<ElectronBench> {
  if (!existsSync(join(here, "out", "main", "index.js"))) {
    throw new Error("App is not built (out/main/index.js missing). Run pnpm build first.");
  }
  const work = mkdtempSync(join(tmpdir(), "lemon-bench-design-"));
  const profile = join(work, "profile");
  mkdirSync(join(profile, "fonts"), { recursive: true });
  if (existsSync(join(here, ".cache", "fonts"))) cpSync(join(here, ".cache", "fonts"), join(profile, "fonts"), { recursive: true });

  // Copy .pen to temp work dir so Editor.flush() auto-save never mutates the benchmark corpus on disk.
  const benchPen = join(work, basename(filePath));
  copyFileSync(filePath, benchPen);
  const srcImages = join(dirname(filePath), "images");
  if (existsSync(srcImages)) symlinkSync(srcImages, join(work, "images"), "dir");

  const electron = join(here, "node_modules", "electron", "dist", process.platform === "win32" ? "electron.exe" : "electron");
  const display = process.env.DISPLAY ?? ":99";
  const started = performance.now();
  const app = spawn(
    electron,
    [
      here,
      `--user-data-dir=${profile}`,
      `--remote-debugging-port=${port}`,
      "--no-sandbox",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
    ],
    { env: { ...process.env, DISPLAY: display, LEMON_OPEN: benchPen, LEMON_BENCH: "1" }, stdio: ["ignore", "pipe", "pipe"] },
  );
  let appLog = "";
  app.stdout.on("data", (d: Buffer) => (appLog += d));
  app.stderr.on("data", (d: Buffer) => (appLog += d));

  try {
    let target: { webSocketDebuggerUrl: string } | undefined;
    for (let i = 0; i < 200 && !target; i++) {
      await sleep(200);
      const list = (await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).catch(() => [])) as {
        url: string;
        type: string;
        webSocketDebuggerUrl: string;
      }[];
      target = list.find((t) => t.type === "page" && t.url.includes("index.html"));
    }
    if (!target) throw new Error(`Electron did not open ${basename(filePath)}:\n${appLog.slice(-1500)}`);

    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
    let nextId = 0;
    const waiting = new Map<number, (v: { result?: Record<string, unknown>; error?: unknown }) => void>();
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number };
      if (m.id !== undefined) waiting.get(m.id)?.(m as never);
    };
    const cdp = (method: string, params: Record<string, unknown> = {}) =>
      new Promise<{ result?: Record<string, unknown>; error?: unknown }>((r) => {
        const id = ++nextId;
        waiting.set(id, r);
        ws.send(JSON.stringify({ id, method, params }));
      });
    const evaluate = async <T>(expression: string): Promise<T> => {
      const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      return (r.result?.result as { value?: T } | undefined)?.value as T;
    };

    for (let i = 0; i < 300; i++) {
      const ok = await evaluate<boolean>("Boolean(document.body?.dataset?.ready && window.__lemon?.canvasState()?.size?.width > 0)");
      if (ok) break;
      await sleep(100);
    }
    const windowReadyMs = ms(started);
    if (verbose) console.log(`  [electron:${basename(filePath)}] windowReady=${windowReadyMs}ms`);

    const waitSettled = (limitMs: number) =>
      evaluate<{ settled: boolean; bare: number; ms: number }>(
        `new Promise((done) => {
          const limit = ${limitMs};
          const t0 = performance.now();
          let calm = 0;
          const timer = setTimeout(() => {
            const s = window.__lemon.canvasState();
            done({ settled: Boolean(s.settled), bare: s.bare ?? 0, ms: Math.round(performance.now() - t0) });
          }, limit + 1000);
          const tick = () => {
            const s = window.__lemon.canvasState();
            calm = s.settled && s.bare === 0 ? calm + 1 : 0;
            if (calm >= 4 || performance.now() - t0 > limit) {
              clearTimeout(timer);
              done({ settled: Boolean(s.settled), bare: s.bare ?? 0, ms: Math.round(performance.now() - t0) });
            } else {
              requestAnimationFrame(tick);
            }
          };
          requestAnimationFrame(tick);
        })`,
      );

    const firstSettle = await waitSettled(20_000);
    if (verbose) console.log(`  [electron:${basename(filePath)}] settled=${firstSettle.ms}ms (ok=${firstSettle.settled}, bare=${firstSettle.bare})`);

    // Helper: pan via real CDP mouseWheel events while measuring rAF frame gaps in the page.
    const runWheelPan = async (seconds: number, dx: number, dy: number, wallCapMs = 12_000): Promise<FrameStats> => {
      await evaluate(`(() => {
        window.__panRec = { gaps: [], bare: 0, last: performance.now(), stop: false };
        const tick = (now) => {
          window.__panRec.gaps.push(now - window.__panRec.last);
          window.__panRec.last = now;
          if ((window.__lemon.canvasState().bare ?? 0) > 0) window.__panRec.bare++;
          if (!window.__panRec.stop) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      })()`);

      const t0 = performance.now();
      const targetEnd = t0 + seconds * 1000;
      let dispatches = 0;
      let capped = false;
      while (performance.now() < targetEnd) {
        await cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x: 900, y: 500, deltaX: dx, deltaY: dy });
        dispatches++;
        // Wait at least one rAF (or 16ms) so we don't flood infinitely when blocked, and cap wall time
        await evaluate("new Promise((r) => requestAnimationFrame(() => r(true)))");
        if (performance.now() - t0 > wallCapMs && dispatches >= 3) {
          capped = true;
          break;
        }
      }
      const res = await evaluate<{ gaps: number[]; bare: number }>(`(() => {
        window.__panRec.stop = true;
        return { gaps: window.__panRec.gaps.slice(1), bare: window.__panRec.bare };
      })()`);
      return summarizeGaps(res.gaps, res.bare, capped);
    };

    // 1. Overview pan
    await evaluate("window.__lemon.zoomToFit(false)");
    await waitSettled(8_000);
    const panOverview = await runWheelPan(3, 60, 20, 12_000);
    if (verbose) console.log(`  [electron:${basename(filePath)}] panOverview=${panOverview.avgMs}ms (${panOverview.fps}fps)`);

    // 2. 100% zoom cold + warm pan on populated frame
    const vx = (focusBox?.x ?? 0) - 460;
    const vy = (focusBox?.y ?? 0) - 80;
    await evaluate(`window.__lemon.setView(${vx}, ${vy}, 1.0)`);
    const pan100Cold = await runWheelPan(3, 90, 0, 12_000);

    await evaluate(`window.__lemon.setView(${vx}, ${vy}, 1.0)`);
    await waitSettled(8_000);
    const pan100Warm = await runWheelPan(3, 90, 0, 12_000);
    if (verbose) console.log(`  [electron:${basename(filePath)}] pan100Cold=${pan100Cold.avgMs}ms, pan100Warm=${pan100Warm.avgMs}ms`);

    // 3. Continuous zoom 0.05 -> 1.0 -> 0.05 over 2s
    const cx = (focusBox?.x ?? 0) + (focusBox?.w ?? 400) / 2;
    const cy = (focusBox?.y ?? 0) + (focusBox?.h ?? 400) / 2;
    const zoomRes = await evaluate<{ gaps: number[]; bare: number; capped: boolean }>(
      `new Promise((done) => {
        const size = window.__lemon.canvasState().size || { width: 1600, height: 1000 };
        const t0 = performance.now();
        let last = t0;
        const gaps = [];
        let bare = 0;
        const tick = (now) => {
          gaps.push(now - last);
          last = now;
          if ((window.__lemon.canvasState().bare ?? 0) > 0) bare++;
          const elapsed = now - t0;
          const p = Math.min(1, elapsed / 2000);
          // 0.05 -> 1.0 -> 0.05 log-linearly
          const tri = p < 0.5 ? p * 2 : (1 - p) * 2;
          const z = Math.exp(Math.log(0.05) + (Math.log(1.0) - Math.log(0.05)) * tri);
          window.__lemon.setView(${cx} - size.width / 2 / z, ${cy} - size.height / 2 / z, z);
          if (p < 1 && !(elapsed > 10000 && gaps.length >= 4)) {
            requestAnimationFrame(tick);
          } else {
            done({ gaps: gaps.slice(1), bare, capped: p < 1 });
          }
        };
        requestAnimationFrame(tick);
      })`,
    );
    const zoomContinuous = summarizeGaps(zoomRes.gaps, zoomRes.bare, zoomRes.capped);
    if (verbose) console.log(`  [electron:${basename(filePath)}] zoomContinuous=${zoomContinuous.avgMs}ms (${zoomContinuous.fps}fps)`);

    // 4. Interactive editing (CDP Input.dispatchMouseEvent)
    let interactiveEdit: ElectronBench["interactiveEdit"];
    if (runEditSuite && editTarget) {
      const cb = editTarget.childBox;
      const evx = cb.x - 560;
      const evy = cb.y - 260;
      await evaluate(`window.__lemon.setView(${evx}, ${evy}, 1.0)`);
      await waitSettled(8_000);

      const screenX = Math.round(cb.x - evx + cb.w / 2);
      const screenY = Math.round(cb.y - evy + cb.h / 2);
      const handleX = Math.round(cb.x - evx + cb.w);
      const handleY = Math.round(cb.y - evy + cb.h);

      const waitRaf = () => evaluate<number>("new Promise((r) => requestAnimationFrame((t) => r(t)))");

      // Click-select
      const tSel = performance.now();
      await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: screenX, y: screenY, button: "left", clickCount: 1 });
      await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: screenX, y: screenY, button: "left", clickCount: 1 });
      await waitRaf();
      const clickSelectMs = ms(tSel);

      // Drag-move (60 steps, capped at 12s after >= 5 steps)
      const dragTimes: number[] = [];
      let dragCapped = false;
      const tDragStart = performance.now();
      await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: screenX, y: screenY, button: "left", clickCount: 1 });
      await waitRaf();
      let curX = screenX;
      let curY = screenY;
      for (let i = 1; i <= 60; i++) {
        curX += 2;
        curY += 1;
        const ts = performance.now();
        await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: curX, y: curY, button: "left" });
        await waitRaf();
        dragTimes.push(ms(ts));
        if (performance.now() - tDragStart > 12_000 && i >= 5) {
          dragCapped = true;
          break;
        }
      }
      await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: curX, y: curY, button: "left", clickCount: 1 });
      await waitRaf();

      const movedDx = curX - screenX;
      const movedDy = curY - screenY;

      // Resize from SE handle (30 steps, capped at 10s after >= 4 steps)
      const resizeTimes: number[] = [];
      let resizeCapped = false;
      const tResStart = performance.now();
      let rx = handleX + movedDx;
      let ry = handleY + movedDy;
      await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: rx, y: ry, button: "left", clickCount: 1 });
      await waitRaf();
      for (let i = 1; i <= 30; i++) {
        rx += 2;
        ry += 2;
        const ts = performance.now();
        await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: rx, y: ry, button: "left" });
        await waitRaf();
        resizeTimes.push(ms(ts));
        if (performance.now() - tResStart > 10_000 && i >= 4) {
          resizeCapped = true;
          break;
        }
      }
      await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: rx, y: ry, button: "left", clickCount: 1 });
      await waitRaf();

      // Property update via PropertiesPanel X field (or keyboard nudge if input unavailable)
      const tProp = performance.now();
      const inputUpdated = await evaluate<boolean>(`(() => {
        const inputs = [...document.querySelectorAll("input")];
        const numInput = inputs.find((inp) => inp.type === "text" && /^-?\\d+(\\.\\d+)?$/.test(inp.value.trim()));
        if (!numInput) return false;
        numInput.focus();
        numInput.select();
        return true;
      })()`);
      if (inputUpdated) {
        await cdp("Input.insertText", { text: "950" });
        await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
      } else {
        await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
        await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
      }
      // Blur focused input before waiting for rAF so onBlur commits and global shortcuts (Ctrl+Z, Ctrl+Shift+C) run on App.tsx
      await evaluate("(document.activeElement instanceof HTMLElement) && document.activeElement.blur()");
      await waitRaf();
      const propertyUpdateMs = ms(tProp);
      // Wait an extra rAF before Ctrl+Z so React/store updates from propUpdate cannot race with undo
      await waitRaf();

      // Undo (Ctrl+Z)
      const tUndo = performance.now();
      await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "z", code: "KeyZ", modifiers: 2, windowsVirtualKeyCode: 90 });
      await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "z", code: "KeyZ", modifiers: 2, windowsVirtualKeyCode: 90 });
      await waitRaf();
      const undoMs = ms(tUndo);
      // Ensure scene/selection from undo is settled before exporting PNG
      await waitSettled(2_000);

      // Real Electron export (Ctrl+Shift+C -> copyAsPng -> renderSelection("png", "copy", 2))
      const dismissExistingToasts = async () => {
        await evaluate(`(() => {
          document.querySelectorAll('[data-sonner-toast] [data-close-button]').forEach((b) => b instanceof HTMLElement && b.click());
        })()`);
        for (let i = 0; i < 10; i++) {
          const left = await evaluate<number>("document.querySelectorAll('[data-sonner-toast]').length");
          if (left === 0) break;
          await sleep(40);
        }
        await evaluate(`(() => {
          document.querySelectorAll('[data-sonner-toast]').forEach((t) => {
            if (t instanceof HTMLElement) {
              t.dataset.benchIgnored = "1";
              t.style.display = "none";
            }
          });
        })()`);
      };
      await dismissExistingToasts();
      const tExp = performance.now();
      await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "C", code: "KeyC", modifiers: 2 | 8, windowsVirtualKeyCode: 67 });
      await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "C", code: "KeyC", modifiers: 2 | 8, windowsVirtualKeyCode: 67 });
      for (let i = 0; i < 150; i++) {
        const done = await evaluate<boolean>("document.querySelectorAll('[data-sonner-toast]:not([data-bench-ignored=\"1\"])').length > 0");
        if (done) break;
        await sleep(50);
      }
      const exportPngMs = ms(tExp);
      await dismissExistingToasts();

      interactiveEdit = {
        targetId: editTarget.childId,
        clickSelectMs,
        dragMove: summarizeSteps(dragTimes, dragCapped),
        resize: summarizeSteps(resizeTimes, resizeCapped),
        propertyUpdateMs,
        undoMs,
        exportPngMs,
      };
    }

    ws.close();
    return {
      file: basename(filePath),
      windowReadyMs,
      firstViewSettledMs: firstSettle.ms,
      settledInTime: firstSettle.settled,
      firstViewBare: firstSettle.bare,
      panOverview,
      pan100Cold,
      pan100Warm,
      zoomContinuous,
      ...(interactiveEdit ? { interactiveEdit } : {}),
    };
  } finally {
    const closed = new Promise<void>((r) => app.once("close", () => r()));
    app.kill();
    await Promise.race([closed, sleep(1500)]);
    if (app.exitCode === null && app.signalCode === null) {
      app.kill("SIGKILL");
      await Promise.race([closed, sleep(500)]);
    }
    try {
      rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* ignore lingering Chromium lock files in tmp */
    }
  }
}

function compareReports(baseline: BenchReport, current: BenchReport): boolean {
  console.log("\n=== BENCHMARK COMPARISON VS BASELINE ===");
  let allPass = true;
  const rows: string[] = [];

  for (const [name, currNode] of Object.entries(current.node)) {
    const baseNode = baseline.node[name];
    if (!baseNode) continue;
    const openSpeedup = +(baseNode.open.openTotalMs / Math.max(0.01, currNode.open.openTotalMs)).toFixed(2);
    const expSpeedup = +(baseNode.export.allMs / Math.max(0.01, currNode.export.allMs)).toFixed(2);
    rows.push(
      `${name}: open ${baseNode.open.openTotalMs}ms -> ${currNode.open.openTotalMs}ms (${openSpeedup}x), export(${currNode.export.allCount}) ${baseNode.export.allMs}ms -> ${currNode.export.allMs}ms (${expSpeedup}x), save ${baseNode.save.fileTextMs}ms -> ${currNode.save.fileTextMs}ms`,
    );
    if (name === "user-deck-management.pen") {
      if (openSpeedup < 5) {
        allPass = false;
        console.error(`FAIL [user-deck-management.pen open]: speedup ${openSpeedup}x < 5x`);
      }
      if (expSpeedup < 3) {
        allPass = false;
        console.error(`FAIL [user-deck-management.pen export]: speedup ${expSpeedup}x < 3x`);
      }
    }
    if (name === "hit-the-mole.pen" && expSpeedup < 3) {
      allPass = false;
      console.error(`FAIL [hit-the-mole.pen export]: speedup ${expSpeedup}x < 3x`);
    }
  }

  for (const [name, currEl] of Object.entries(current.electron)) {
    const baseEl = baseline.electron[name];
    if (baseEl) {
      const winSpeedup = +(baseEl.windowReadyMs / Math.max(1, currEl.windowReadyMs)).toFixed(2);
      rows.push(
        `[Electron ${name}] ready ${baseEl.windowReadyMs}ms -> ${currEl.windowReadyMs}ms (${winSpeedup}x) | overview ${baseEl.panOverview.avgMs}ms (${baseEl.panOverview.fps}fps) -> ${currEl.panOverview.avgMs}ms (${currEl.panOverview.fps}fps) | pan100Warm ${baseEl.pan100Warm.avgMs}ms -> ${currEl.pan100Warm.avgMs}ms | zoom ${baseEl.zoomContinuous.avgMs}ms -> ${currEl.zoomContinuous.avgMs}ms`,
      );
      if (currEl.interactiveEdit && baseEl.interactiveEdit) {
        rows.push(
          `[Electron ${name} edit] drag ${baseEl.interactiveEdit.dragMove.avgMs}ms -> ${currEl.interactiveEdit.dragMove.avgMs}ms | resize ${baseEl.interactiveEdit.resize.avgMs}ms -> ${currEl.interactiveEdit.resize.avgMs}ms | prop ${baseEl.interactiveEdit.propertyUpdateMs}ms -> ${currEl.interactiveEdit.propertyUpdateMs}ms`,
        );
      }
    }
    if (name === "user-deck-management.pen") {
      const checks: [string, FrameStats][] = [
        ["panOverview", currEl.panOverview],
        ["pan100Cold", currEl.pan100Cold],
        ["pan100Warm", currEl.pan100Warm],
        ["zoomContinuous", currEl.zoomContinuous],
      ];
      for (const [label, st] of checks) {
        if (st.avgMs > 16.67) {
          allPass = false;
          console.error(`FAIL [${name} ${label}]: avgMs=${st.avgMs} > 16.67ms`);
        }
        if (st.p95 > 20) {
          allPass = false;
          console.error(`FAIL [${name} ${label}]: p95=${st.p95} > 20ms`);
        }
      }
      if (!currEl.settledInTime || currEl.firstViewBare > 0) {
        allPass = false;
        console.error(`FAIL [${name} settle]: settledInTime=${currEl.settledInTime}, bare=${currEl.firstViewBare}`);
      }
      if (currEl.interactiveEdit) {
        if (currEl.interactiveEdit.dragMove.avgMs > 16.67) {
          allPass = false;
          console.error(`FAIL [${name} dragMove]: avgMs=${currEl.interactiveEdit.dragMove.avgMs} > 16.67ms`);
        }
        if (currEl.interactiveEdit.resize.avgMs > 16.67) {
          allPass = false;
          console.error(`FAIL [${name} resize]: avgMs=${currEl.interactiveEdit.resize.avgMs} > 16.67ms`);
        }
      }
    }
  }

  for (const r of rows) console.log(" ", r);
  return allPass;
}

async function main() {
  const fontsDir = join(here, ".cache", "fonts");
  const googleFonts = await GoogleFonts.open(fontsDir);
  const engine = await createEngine(googleFonts);

  const allFiles = readdirSync(designDir)
    .filter((f) => f.endsWith(".pen"))
    .sort((a, b) => (a === "user-deck-management.pen" ? -1 : b === "user-deck-management.pen" ? 1 : a.localeCompare(b)));

  const quickSet = new Set(["user-deck-management.pen", "hit-the-mole.pen", "enhanced-decks.pen"]);
  const nodeFiles = only ?? (quick ? allFiles.filter((f) => quickSet.has(f)) : allFiles);

  // Pre-flight font check: ensure every font used across target .pen files is cached in .cache/fonts
  const neededFaces = new Map<string, FontFace>();
  for (const f of nodeFiles) {
    const filePath = join(designDir, f);
    // What the window starts with (a big file with pages: its first page and components).
    const parts = parsePen(readFileSync(filePath));
    const keep = parts.records >= WINDOW_COPY_RECORDS ? windowShare(parts.children).keep : undefined;
    const doc = new Y.Doc();
    doc.transact(() => {
      for (const _ of insertBatchSteps(doc, parts.children, keep)) void _;
      fillMeta(doc, parts);
    });
    const tree = new IncrementalTree(doc).build();
    const vars = getVars(doc);
    for (const face of layoutMod.facesUsed(tree, vars)) {
      const key = `${face.family}|${face.weight}|${face.italic}`;
      if (!neededFaces.has(key)) neededFaces.set(key, face);
    }
  }
  await engine.fonts.ensure([...neededFaces.values()]);
  if (!bareJsonFlag) console.log(`[pre-flight] ensured ${neededFaces.size} font faces in ${fontsDir}`);

  const nodeResults: Record<string, NodeBench> = {};
  const metaByFile = new Map<string, { focusBox: layoutMod.Box | undefined; editTarget: ReturnType<typeof findEditableTarget> }>();

  for (const f of nodeFiles) {
    const res = await benchNodeFile(engine, join(designDir, f));
    nodeResults[f] = res.bench;
    metaByFile.set(f, { focusBox: res.focusBox, editTarget: res.editTarget });
    if (!bareJsonFlag) {
      console.log(
        `[node] ${f}: open=${res.bench.open.openTotalMs}ms (read=${res.bench.open.readFileMs}, layout=${res.bench.open.layoutMs}, bounds=${res.bench.open.boundsMs}), export(${res.bench.export.allCount})=${res.bench.export.allMs}ms, save=${res.bench.save.fileTextMs}ms${res.bench.open.wholeDocMs !== undefined ? `, wholeDoc=${res.bench.open.wholeDocMs}ms` : ""}${res.bench.pageSwitch ? `, pageSwitch=${res.bench.pageSwitch.totalMs}ms (load=${res.bench.pageSwitch.loadMs}, apply=${res.bench.pageSwitch.applyMs}, tree=${res.bench.pageSwitch.treeMs}, layout=${res.bench.pageSwitch.layoutMs})` : ""}`,
      );
    }
  }

  const electronFiles = only
    ? only
    : quick
    ? ["user-deck-management.pen", "hit-the-mole.pen"]
    : ["user-deck-management.pen", "enhanced-decks.pen", "hit-the-mole.pen", "live-chat.pen", "install-and-phone-setup.pen"];

  const electronResults: Record<string, ElectronBench> = {};
  let port = 9340;
  for (const f of electronFiles) {
    const filePath = join(designDir, f);
    if (!existsSync(filePath)) continue;
    const meta = metaByFile.get(f);
    const el = await benchElectronFile(
      filePath,
      meta?.focusBox,
      meta?.editTarget,
      only ? f === only[0] : f === "user-deck-management.pen",
      port++,
      !bareJsonFlag,
    );
    electronResults[f] = el;
    if (!bareJsonFlag) {
      console.log(
        `[electron] ${f}: ready=${el.windowReadyMs}ms, settle=${el.firstViewSettledMs}ms (ok=${el.settledInTime}, bare=${el.firstViewBare}), panOverview=${el.panOverview.avgMs}ms (${el.panOverview.fps}fps), pan100Warm=${el.pan100Warm.avgMs}ms (${el.pan100Warm.fps}fps), zoom=${el.zoomContinuous.avgMs}ms (${el.zoomContinuous.fps}fps)`,
      );
      if (el.interactiveEdit) {
        const ed = el.interactiveEdit;
        console.log(
          `[electron-edit] ${f} (${ed.targetId}): select=${ed.clickSelectMs}ms, drag(${ed.dragMove.steps})=${ed.dragMove.avgMs}ms, resize(${ed.resize.steps})=${ed.resize.avgMs}ms, prop=${ed.propertyUpdateMs}ms, undo=${ed.undoMs}ms, exportPng=${ed.exportPngMs}ms`,
        );
      }
    }
  }

  const report: BenchReport = {
    generatedAt: new Date().toISOString(),
    designDir,
    quick,
    cachedFontFaces: neededFaces.size,
    node: nodeResults,
    electron: electronResults,
  };

  if (typeof values.json === "string" && !values.json.startsWith("--")) {
    const outPath = resolve(values.json);
    mkdirSync(resolve(outPath, ".."), { recursive: true });
    writeFileSync(outPath, JSON.stringify(report, null, 2));
    if (!bareJsonFlag) console.log(`Wrote benchmark JSON to ${outPath}`);
  } else if (bareJsonFlag) {
    console.log(JSON.stringify(report, null, 2));
  }

  if (typeof values.baseline === "string") {
    const baseline = JSON.parse(readFileSync(resolve(values.baseline), "utf8")) as BenchReport;
    const ok = compareReports(baseline, report);
    if (!ok) process.exitCode = 1;
  }
}

await main();
