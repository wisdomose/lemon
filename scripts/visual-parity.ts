// Automated visual parity harness (SPEC.md §5.5.2).
// Captures pre-change reference PNGs or compares post-change renders against a baseline directory.
//
// Usage:
//   ./node_modules/.bin/tsx scripts/visual-parity.ts --dir <design-dir> --mode capture --baseline <baseline-dir> [--quick]
//   ./node_modules/.bin/tsx scripts/visual-parity.ts --dir <design-dir> --mode compare --baseline <baseline-dir> --out <out-dir> [--quick]
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import * as Y from "yjs";
import { createEngine, type Engine } from "../src/engine.js";
import { GoogleFonts } from "../src/text/google-fonts.js";
import { assetLookup } from "../src/doc/assets.js";
import { readFile } from "../src/doc/file.js";
import { picturesBeside } from "../src/doc/picture-files.js";
import type { TreeNode, Vars } from "../src/doc/schema.js";
import { getVars, toTree } from "../src/doc/store.js";
import { facesUsed, layout, type Box } from "../src/layout/layout.js";
import { screenshot } from "../src/render/screenshot.js";

const SMALL_MEDIUM_FILES = [
  "admin-feedback-flags.pen",
  "room-setup.pen",
  "install-and-phone-setup.pen",
  "hit-the-mole.pen",
  "enhanced-decks.pen",
  "live-chat.pen",
  "enhanced-decks-admin.pen",
  "hit-the-mole-grass.pen",
  "hit-the-mole-type.pen",
];

const QUICK_FILES = [
  "admin-feedback-flags.pen",
  "room-setup.pen",
  "hit-the-mole.pen",
  "live-chat.pen",
];

const WINDOW_FILES = [
  "user-deck-management.pen",
  "enhanced-decks.pen",
  "hit-the-mole.pen",
  "live-chat.pen",
  "install-and-phone-setup.pen",
];

const QUICK_WINDOW_FILES = ["user-deck-management.pen", "hit-the-mole.pen"];

interface ManifestItem {
  kind: "export" | "viewport";
  file: string;
  key: string;
  relPath: string;
  id?: string;
  viewName?: "overview" | "zoom100";
  settled?: boolean;
  bare?: number;
  width: number;
  height: number;
  uniform: boolean;
}

interface DiffMetric {
  relPath: string;
  kind: "export" | "viewport";
  width: number;
  height: number;
  meanAbsDiff: number;
  pctPixelsDiffOver2: number;
  pctPixelsDiffOver4: number;
  baselineUniform: boolean;
  currentUniform: boolean;
  pass: boolean;
  reason?: string;
}

const EXPORT_MAX_MEAN_DIFF = 0.5;
const EXPORT_MAX_PCT_OVER_2 = 0.1;
const VIEWPORT_MAX_MEAN_DIFF = 1.5;
const VIEWPORT_MAX_PCT_OVER_4 = 0.5;

const { values } = parseArgs({
  options: {
    dir: { type: "string" },
    mode: { type: "string" },
    baseline: { type: "string" },
    out: { type: "string" },
    quick: { type: "boolean", default: false },
  },
});

if (!values.dir) throw new Error("--dir <design-dir> is required");
if (!values.baseline) throw new Error("--baseline <baseline-dir> is required");

const mode = (values.mode ?? (values.out ? "compare" : "capture")) as "capture" | "compare";
if (mode !== "capture" && mode !== "compare") throw new Error(`Invalid --mode "${mode}" (expected capture or compare)`);
if (mode === "compare" && !values.out) throw new Error("--out <out-dir> is required for --mode compare");

const designDir = resolve(values.dir);
const baselineDir = resolve(values.baseline);
const targetDir = resolve(mode === "capture" ? baselineDir : values.out!);
const here = resolve(import.meta.dirname, "..");

mkdirSync(join(targetDir, "exports"), { recursive: true });
mkdirSync(join(targetDir, "window"), { recursive: true });

interface NodeFeatures {
  nonFrame: boolean;
  image: boolean;
  bgBlur: boolean;
  blur: boolean;
  shadow: boolean;
  gradient: boolean;
  path: boolean;
  ref: boolean;
  text: boolean;
}

function inspectFeatures(node: TreeNode, out: NodeFeatures = {
  nonFrame: node.type !== "frame",
  image: false,
  bgBlur: false,
  blur: false,
  shadow: false,
  gradient: false,
  path: false,
  ref: false,
  text: false,
}): NodeFeatures {
  if (node.type === "path") out.path = true;
  if (node.type === "text") out.text = true;
  if (node.instance) out.ref = true;
  const fills = Array.isArray(node.props.fill) ? node.props.fill : node.props.fill ? [node.props.fill] : [];
  for (const f of fills) {
    if (f && typeof f === "object") {
      if (f.type === "image") out.image = true;
      if (f.type === "gradient") out.gradient = true;
    }
  }
  const effs = Array.isArray(node.props.effect) ? node.props.effect : node.props.effect ? [node.props.effect] : [];
  for (const e of effs) {
    if (e && typeof e === "object") {
      if (e.type === "background_blur") out.bgBlur = true;
      if (e.type === "blur") out.blur = true;
      if (e.type === "shadow") out.shadow = true;
    }
  }
  for (const c of node.children) inspectFeatures(c, out);
  return out;
}

/** Deterministic stratified sample of diverse top-level children from user-deck-management.pen. */
function stratifiedSample(children: TreeNode[], targetCount: number): TreeNode[] {
  if (children.length <= targetCount) return children;
  const buckets: Record<keyof NodeFeatures, number[]> = {
    nonFrame: [],
    image: [],
    bgBlur: [],
    blur: [],
    shadow: [],
    gradient: [],
    path: [],
    ref: [],
    text: [],
  };
  for (let i = 0; i < children.length; i++) {
    const feat = inspectFeatures(children[i]!);
    for (const k of Object.keys(buckets) as (keyof NodeFeatures)[]) {
      if (feat[k]) buckets[k].push(i);
    }
  }
  const picked = new Set<number>();
  const perBucket = Math.max(3, Math.floor(targetCount / 12));
  for (const list of Object.values(buckets)) {
    if (!list.length) continue;
    for (let k = 0; k < perBucket && picked.size < targetCount; k++) {
      const idx = list[Math.floor((k * list.length) / Math.min(perBucket, list.length))]!;
      picked.add(idx);
    }
  }
  // Fill remainder evenly across the full range [0 .. children.length - 1]
  for (let k = 0; picked.size < targetCount && k < children.length; k++) {
    const idx = Math.floor((k * children.length) / targetCount);
    picked.add(idx);
  }
  let cursor = 0;
  while (picked.size < targetCount && cursor < children.length) {
    picked.add(cursor++);
  }
  return [...picked].sort((a, b) => a - b).map((i) => children[i]!);
}

function decodeRgba(engine: Engine, png: Uint8Array): { width: number; height: number; pixels: Uint8Array; uniform: boolean } {
  const { ck } = engine;
  const img = ck.MakeImageFromEncoded(png);
  if (!img) throw new Error("Failed to decode PNG with CanvasKit");
  try {
    const width = img.width();
    const height = img.height();
    const pixels = img.readPixels(0, 0, {
      width,
      height,
      colorType: ck.ColorType.RGBA_8888,
      alphaType: ck.AlphaType.Unpremul,
      colorSpace: ck.ColorSpace.SRGB,
    }) as Uint8Array | null;
    if (!pixels) throw new Error("Failed to read pixels from image");
    let uniform = true;
    const r0 = pixels[0]!, g0 = pixels[1]!, b0 = pixels[2]!, a0 = pixels[3]!;
    for (let i = 4; i < pixels.length; i += 4) {
      if (pixels[i] !== r0 || pixels[i + 1] !== g0 || pixels[i + 2] !== b0 || pixels[i + 3] !== a0) {
        uniform = false;
        break;
      }
    }
    return { width, height, pixels: new Uint8Array(pixels), uniform };
  } finally {
    img.delete();
  }
}

function comparePngs(engine: Engine, relPath: string, kind: "export" | "viewport", baseBytes: Uint8Array, currBytes: Uint8Array): DiffMetric {
  const a = decodeRgba(engine, baseBytes);
  const b = decodeRgba(engine, currBytes);
  if (a.width !== b.width || a.height !== b.height) {
    return {
      relPath,
      kind,
      width: b.width,
      height: b.height,
      meanAbsDiff: 255,
      pctPixelsDiffOver2: 100,
      pctPixelsDiffOver4: 100,
      baselineUniform: a.uniform,
      currentUniform: b.uniform,
      pass: false,
      reason: `dimension mismatch: baseline ${a.width}x${a.height} vs current ${b.width}x${b.height}`,
    };
  }
  const nPixels = a.width * a.height;
  let sumAbs = 0;
  let over2 = 0;
  let over4 = 0;
  for (let i = 0; i < a.pixels.length; i += 4) {
    const dr = Math.abs(a.pixels[i]! - b.pixels[i]!);
    const dg = Math.abs(a.pixels[i + 1]! - b.pixels[i + 1]!);
    const db = Math.abs(a.pixels[i + 2]! - b.pixels[i + 2]!);
    const da = Math.abs(a.pixels[i + 3]! - b.pixels[i + 3]!);
    sumAbs += (dr + dg + db) / 3;
    const maxC = Math.max(dr, dg, db, da);
    if (maxC > 2) over2++;
    if (maxC > 4) over4++;
  }
  const meanAbsDiff = +(sumAbs / nPixels).toFixed(4);
  const pctPixelsDiffOver2 = +((over2 * 100) / nPixels).toFixed(4);
  const pctPixelsDiffOver4 = +((over4 * 100) / nPixels).toFixed(4);

  let pass = true;
  let reason: string | undefined;
  if (!a.uniform && b.uniform) {
    pass = false;
    reason = "blank/uniform render where baseline was non-uniform";
  } else if (kind === "export") {
    if (meanAbsDiff > EXPORT_MAX_MEAN_DIFF || pctPixelsDiffOver2 > EXPORT_MAX_PCT_OVER_2) {
      pass = false;
      reason = `export threshold exceeded (meanAbsDiff=${meanAbsDiff} <= ${EXPORT_MAX_MEAN_DIFF}, pctOver2=${pctPixelsDiffOver2}% <= ${EXPORT_MAX_PCT_OVER_2}%)`;
    }
  } else {
    if (meanAbsDiff > VIEWPORT_MAX_MEAN_DIFF || pctPixelsDiffOver4 > VIEWPORT_MAX_PCT_OVER_4) {
      pass = false;
      reason = `viewport threshold exceeded (meanAbsDiff=${meanAbsDiff} <= ${VIEWPORT_MAX_MEAN_DIFF}, pctOver4=${pctPixelsDiffOver4}% <= ${VIEWPORT_MAX_PCT_OVER_4}%)`;
    }
  }
  return {
    relPath,
    kind,
    width: b.width,
    height: b.height,
    meanAbsDiff,
    pctPixelsDiffOver2,
    pctPixelsDiffOver4,
    baselineUniform: a.uniform,
    currentUniform: b.uniform,
    pass,
    ...(reason ? { reason } : {}),
  };
}

function findPopulatedFrame(tree: TreeNode, boxes: Map<string, Box>): { id: string; box: Box } | undefined {
  let best: { id: string; count: number; box: Box } | undefined;
  for (const c of tree.children) {
    const b = boxes.get(c.id);
    if (!b || b.w < 200 || b.h < 150) continue;
    if (!best || c.children.length > best.count) best = { id: c.id, count: c.children.length, box: b };
  }
  return best ? { id: best.id, box: best.box } : tree.children[0] && boxes.get(tree.children[0].id) ? { id: tree.children[0].id, box: boxes.get(tree.children[0].id)! } : undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function captureWindowScreenshots(
  penFile: string,
  focusBox: Box | undefined,
  outPrefix: string,
  port: number,
): Promise<{ viewName: "overview" | "zoom100"; relPath: string; png: Buffer; settled: boolean; bare: number }[]> {
  if (!existsSync(join(here, "out", "main", "index.js"))) {
    throw new Error("App is not built (out/main/index.js missing). Run pnpm build first.");
  }
  const work = mkdtempSync(join(tmpdir(), "lemon-parity-"));
  const profile = join(work, "profile");
  mkdirSync(join(profile, "fonts"), { recursive: true });
  if (existsSync(join(here, ".cache", "fonts"))) cpSync(join(here, ".cache", "fonts"), join(profile, "fonts"), { recursive: true });

  const electron = join(here, "node_modules", "electron", "dist", process.platform === "win32" ? "electron.exe" : "electron");
  const display = process.env.DISPLAY ?? ":99";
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
    { env: { ...process.env, DISPLAY: display, LEMON_OPEN: penFile, LEMON_BENCH: "1" }, stdio: ["ignore", "pipe", "pipe"] },
  );
  let appLog = "";
  app.stdout.on("data", (d: Buffer) => (appLog += d));
  app.stderr.on("data", (d: Buffer) => (appLog += d));

  try {
    let target: { webSocketDebuggerUrl: string } | undefined;
    for (let i = 0; i < 150 && !target; i++) {
      await sleep(200);
      const list = (await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).catch(() => [])) as {
        url: string;
        type: string;
        webSocketDebuggerUrl: string;
      }[];
      target = list.find((t) => t.type === "page" && t.url.includes("index.html"));
    }
    if (!target) throw new Error(`Electron did not open ${basename(penFile)}:\n${appLog.slice(-1500)}`);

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

    for (let i = 0; i < 200; i++) {
      const ok = await evaluate<boolean>("Boolean(document.body?.dataset?.ready && window.__lemon?.canvasState()?.size?.width > 0)");
      if (ok) break;
      await sleep(200);
    }

    const waitView = async (maxWaitMs: number) =>
      evaluate<{ settled: boolean; bare: number }>(
        `new Promise((done) => {
          const limit = ${maxWaitMs};
          const t0 = performance.now();
          let calm = 0;
          const timer = setTimeout(() => {
            const s = window.__lemon.canvasState();
            done({ settled: Boolean(s.settled), bare: s.bare ?? 0 });
          }, limit + 1000);
          const tick = () => {
            const s = window.__lemon.canvasState();
            calm = s.settled && s.bare === 0 ? calm + 1 : 0;
            if (calm >= 4 || performance.now() - t0 > limit) {
              clearTimeout(timer);
              done({ settled: Boolean(s.settled), bare: s.bare ?? 0 });
            } else {
              requestAnimationFrame(tick);
            }
          };
          requestAnimationFrame(tick);
        })`,
      );

    const dismissToasts = async () => {
      await evaluate(`(() => {
        if (!document.getElementById("__parity_hide_toasts")) {
          const st = document.createElement("style");
          st.id = "__parity_hide_toasts";
          st.textContent = "[data-sonner-toaster], [data-sonner-toast] { display: none !important; opacity: 0 !important; visibility: hidden !important; pointer-events: none !important; }";
          document.head.appendChild(st);
        }
        document.querySelectorAll("[data-sonner-toast] [data-close-button]").forEach((b) => b instanceof HTMLElement && b.click());
        document.querySelectorAll("[data-sonner-toast]").forEach((t) => {
          if (t instanceof HTMLElement) t.style.display = "none";
        });
      })()`);
    };

    const results: { viewName: "overview" | "zoom100"; relPath: string; png: Buffer; settled: boolean; bare: number }[] = [];

    await dismissToasts();

    // 1. Overview zoom
    await evaluate("window.__lemon.zoomToFit(false)");
    const sOver = await waitView(35_000);
    await dismissToasts();
    await sleep(150);
    const shotOver = await cdp("Page.captureScreenshot", { format: "png" });
    const pngOver = Buffer.from(String(shotOver.result?.data ?? ""), "base64");
    results.push({
      viewName: "overview",
      relPath: `${outPrefix}-overview.png`,
      png: pngOver,
      settled: sOver.settled,
      bare: sOver.bare,
    });

    // 2. 100% zoom on populated frame
    if (focusBox) {
      const vx = focusBox.x - 460;
      const vy = focusBox.y - 80;
      await evaluate(`window.__lemon.setView(${vx}, ${vy}, 1.0)`);
      const s100 = await waitView(25_000);
      await dismissToasts();
      await sleep(150);
      const shot100 = await cdp("Page.captureScreenshot", { format: "png" });
      const png100 = Buffer.from(String(shot100.result?.data ?? ""), "base64");
      results.push({
        viewName: "zoom100",
        relPath: `${outPrefix}-zoom100.png`,
        png: png100,
        settled: s100.settled,
        bare: s100.bare,
      });
    }

    ws.close();
    return results;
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

async function main() {
  const engine = await createEngine(await GoogleFonts.open(join(here, ".cache", "fonts")));
  const manifest: ManifestItem[] = [];
  const diffs: DiffMetric[] = [];
  const exportFiles = values.quick ? QUICK_FILES : SMALL_MEDIUM_FILES;
  const windowFiles = values.quick ? QUICK_WINDOW_FILES : WINDOW_FILES;
  const focusBoxes = new Map<string, Box>();

  const recordPng = (kind: "export" | "viewport", file: string, key: string, relPath: string, png: Uint8Array, extra: Partial<ManifestItem> = {}) => {
    const outPath = join(targetDir, relPath);
    writeFileSync(outPath, png);
    const decoded = decodeRgba(engine, png);
    manifest.push({
      kind,
      file,
      key,
      relPath,
      width: decoded.width,
      height: decoded.height,
      uniform: decoded.uniform,
      ...extra,
    });
    if (mode === "compare") {
      const basePath = join(baselineDir, relPath);
      if (!existsSync(basePath)) {
        diffs.push({
          relPath,
          kind,
          width: decoded.width,
          height: decoded.height,
          meanAbsDiff: 255,
          pctPixelsDiffOver2: 100,
          pctPixelsDiffOver4: 100,
          baselineUniform: false,
          currentUniform: decoded.uniform,
          pass: false,
          reason: `missing baseline PNG: ${basePath}`,
        });
      } else {
        diffs.push(comparePngs(engine, relPath, kind, readFileSync(basePath), png));
      }
    }
  };

  // 1. Per-frame/node exports for small/medium files
  for (const fileName of exportFiles) {
    const filePath = join(designDir, fileName);
    if (!existsSync(filePath)) continue;
    const stem = fileName.replace(/\.pen$/, "");
    const outSub = join("exports", stem);
    mkdirSync(join(targetDir, outSub), { recursive: true });
    const doc = new Y.Doc();
    readFile(readFileSync(filePath, "utf8"), doc, picturesBeside(() => filePath));
    const tree = toTree(doc);
    const vars: Vars = getVars(doc);
    await engine.fonts.ensure(facesUsed(tree, vars));
    const boxes = layout(tree, vars, engine.text);
    const assets = assetLookup(doc);
    const pop = findPopulatedFrame(tree, boxes);
    if (pop) focusBoxes.set(fileName, pop.box);

    let count = 0;
    for (let i = 0; i < tree.children.length; i++) {
      const node = tree.children[i]!;
      const pic = screenshot(engine.ck, tree, boxes, vars, engine.text, assets, node.id, 520);
      const relPath = join(outSub, `${String(i).padStart(4, "0")}-${node.id}.png`);
      recordPng("export", fileName, node.id, relPath, pic.png, { id: node.id });
      count++;
    }
    console.log(`[exports] ${fileName}: ${count} top-level children`);
  }

  // 2. Stratified sample (>= 60 diverse top-level children) of user-deck-management.pen
  {
    const fileName = "user-deck-management.pen";
    const filePath = join(designDir, fileName);
    if (existsSync(filePath)) {
      const outSub = join("exports", "user-deck-management");
      mkdirSync(join(targetDir, outSub), { recursive: true });
      const doc = new Y.Doc();
      readFile(readFileSync(filePath, "utf8"), doc, picturesBeside(() => filePath));
      const tree = toTree(doc);
      const vars: Vars = getVars(doc);
      await engine.fonts.ensure(facesUsed(tree, vars));
      const boxes = layout(tree, vars, engine.text);
      const assets = assetLookup(doc);
      const pop = findPopulatedFrame(tree, boxes);
      if (pop) focusBoxes.set(fileName, pop.box);

      const sampleCount = values.quick ? 24 : 72;
      const sample = stratifiedSample(tree.children, sampleCount);
      for (let i = 0; i < sample.length; i++) {
        const node = sample[i]!;
        const pic = screenshot(engine.ck, tree, boxes, vars, engine.text, assets, node.id, 520);
        const relPath = join(outSub, `${String(i).padStart(4, "0")}-${node.id}.png`);
        recordPng("export", fileName, node.id, relPath, pic.png, { id: node.id });
      }
      console.log(`[exports] ${fileName}: ${sample.length} stratified top-level children (of ${tree.children.length})`);
    }
  }

  // 3. Full Electron window screenshots at overview & 100% zoom
  let port = 9350;
  for (const fileName of windowFiles) {
    const filePath = join(designDir, fileName);
    if (!existsSync(filePath)) continue;
    const stem = fileName.replace(/\.pen$/, "");
    let focus = focusBoxes.get(fileName);
    if (!focus) {
      const doc = new Y.Doc();
      readFile(readFileSync(filePath, "utf8"), doc, picturesBeside(() => filePath));
      const tree = toTree(doc);
      const vars = getVars(doc);
      await engine.fonts.ensure(facesUsed(tree, vars));
      const boxes = layout(tree, vars, engine.text);
      focus = findPopulatedFrame(tree, boxes)?.box;
    }
    const shots = await captureWindowScreenshots(filePath, focus, join("window", stem), port++);
    for (const s of shots) {
      recordPng("viewport", fileName, s.viewName, s.relPath, s.png, {
        viewName: s.viewName,
        settled: s.settled,
        bare: s.bare,
      });
      console.log(`[window] ${fileName} ${s.viewName}: ${s.png.length} bytes (settled=${s.settled}, bare=${s.bare})`);
    }
  }

  writeFileSync(join(targetDir, "manifest.json"), JSON.stringify({ mode, generatedAt: new Date().toISOString(), items: manifest }, null, 2));

  if (mode === "compare") {
    // Also verify no baseline PNG is missing from current run
    const baseManifestPath = join(baselineDir, "manifest.json");
    if (existsSync(baseManifestPath)) {
      const baseManifest = JSON.parse(readFileSync(baseManifestPath, "utf8")) as { items: ManifestItem[] };
      const currKeys = new Set(manifest.map((m) => m.relPath));
      for (const bItem of baseManifest.items) {
        if (!currKeys.has(bItem.relPath)) {
          diffs.push({
            relPath: bItem.relPath,
            kind: bItem.kind,
            width: 0,
            height: 0,
            meanAbsDiff: 255,
            pctPixelsDiffOver2: 100,
            pctPixelsDiffOver4: 100,
            baselineUniform: bItem.uniform,
            currentUniform: true,
            pass: false,
            reason: "missing from current render",
          });
        }
      }
    }

    const exportDiffs = diffs.filter((d) => d.kind === "export");
    const viewportDiffs = diffs.filter((d) => d.kind === "viewport");
    const failed = diffs.filter((d) => !d.pass);
    const maxExportMean = Math.max(0, ...exportDiffs.map((d) => d.meanAbsDiff));
    const maxExportOver2 = Math.max(0, ...exportDiffs.map((d) => d.pctPixelsDiffOver2));
    const maxViewMean = Math.max(0, ...viewportDiffs.map((d) => d.meanAbsDiff));
    const maxViewOver4 = Math.max(0, ...viewportDiffs.map((d) => d.pctPixelsDiffOver4));

    const summary = {
      totalCompared: diffs.length,
      exportsCompared: exportDiffs.length,
      viewportsCompared: viewportDiffs.length,
      passed: failed.length === 0,
      failedCount: failed.length,
      maxExportMeanAbsDiff: maxExportMean,
      maxExportPctOver2: maxExportOver2,
      maxViewportMeanAbsDiff: maxViewMean,
      maxViewportPctOver4: maxViewOver4,
      failures: failed.slice(0, 30),
    };
    writeFileSync(join(targetDir, "diff-report.json"), JSON.stringify({ summary, diffs }, null, 2));
    console.log("\n=== VISUAL PARITY SUMMARY ===");
    console.log(JSON.stringify(summary, null, 2));
    if (failed.length > 0) process.exitCode = 1;
  } else {
    console.log(`\nCaptured ${manifest.length} reference PNGs into ${targetDir}`);
  }
}

await main();
