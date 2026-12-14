// Acceptance & regression tests for the M1–M4 optimization pipeline (SPEC.md §5 & §6).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { assetLookup } from "../src/doc/assets.js";
import { fileText, fileTextAsync, readFile } from "../src/doc/file.js";
import { IncrementalTree, changedRecords } from "../src/doc/incremental.js";
import { LOAD_ORIGIN, reconcileSelection } from "../src/doc/live.js";
import { ROOT_ID, type TreeNode } from "../src/doc/schema.js";
import * as store from "../src/doc/store.js";
import { ChunkedBoxMap, facesUsed, layout, layoutIncremental } from "../src/layout/layout.js";
import { paintedBounds, sceneBounds, type BoundsCache } from "../src/render/damage.js";
import { varsAt as legacyVarsAt } from "../src/render/draw.js";
import { findNode, screenshot } from "../src/render/screenshot.js";
import {
  FRAME_CACHE_BUDGET,
  FrameCache,
  hasBackgroundBlur,
  pickMipScale,
} from "../src/renderer/canvas/frame-cache.js";
import {
  boxPick,
  clickPick,
  doubleClickPick,
  parents as legacyParents,
  selectAll,
  selectChildren,
  selectParents,
} from "../src/renderer/canvas/pick.js";
import {
  LARGE_FRAME_CHILDREN,
  buildSpatialIndex,
  buildTreeNodeSpatialIndex,
  childSpatialIndex,
  sceneSpatialIndex,
} from "../src/renderer/canvas/spatial.js";
import { IncrementalSceneIndex } from "../src/renderer/scene-index.js";
import { put, setup } from "./helpers.js";

function tracked(doc: Y.Doc) {
  const tree = new IncrementalTree(doc);
  doc.on("afterTransaction", (tr: Y.Transaction) => tree.mark(changedRecords(doc, tr)));
  return tree;
}

describe("M1: document incremental tree, reconcileSelection, LOAD_ORIGIN, and async serialization", () => {
  it("handles bulk LOAD_ORIGIN updates and 1-node edits identically to fresh toTree while reusing untouched frames", () => {
    const src = new Y.Doc();
    const f1 = store.insert(src, ROOT_ID, { type: "frame", name: "Frame1", x: 0, y: 0, width: 200, height: 200 });
    store.insert(src, f1, { type: "rectangle", width: 50, height: 50, fill: "#111111" });
    const f2 = store.insert(src, ROOT_ID, { type: "frame", name: "Frame2", x: 300, y: 0, width: 200, height: 200 });
    const rect2 = store.insert(src, f2, { type: "rectangle", width: 60, height: 40, fill: "#222222" });

    const doc = new Y.Doc();
    const inc = tracked(doc);
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(src), LOAD_ORIGIN);
    expect(LOAD_ORIGIN).toBe("doc-load");

    const t1 = inc.build();
    expect(t1).toEqual(store.toTree(doc));

    doc.transact(() => store.update(doc, rect2, { fill: "#ff0000" }));
    const t2 = inc.build();
    expect(t2).toEqual(store.toTree(doc));
    expect(t2.children[0]).toBe(t1.children[0]); // untouched Frame1 reused by reference
    expect(t2.children[1]).not.toBe(t1.children[1]); // Frame2 rebuilt
  });

  it("reconcileSelection resolves nested/chained ref parts and cleared/disabled parts", () => {
    const doc = new Y.Doc();
    const chip = put(doc, {
      type: "frame",
      id: "chip",
      reusable: true,
      children: [{ type: "text", id: "label", content: "Tag" }],
    });
    const card = put(doc, {
      type: "frame",
      id: "card",
      reusable: true,
      children: [{ type: "ref", id: "inner", ref: chip }],
    });
    const page = put(doc, {
      type: "frame",
      id: "page",
      children: [{ type: "ref", id: "c1", ref: card }],
    });

    const deepPart = "c1/inner/label";
    expect(reconcileSelection(doc, page)).toBe(page);
    expect(reconcileSelection(doc, deepPart)).toBe(deepPart);
    expect(reconcileSelection(doc, "c1/inner/missing")).toBeNull();
    expect(reconcileSelection(doc, null)).toBeNull();

    // Removing a part inside an instance sets enabled=false (part still exists in tree, matching store.exists)
    store.remove(doc, deepPart);
    expect(reconcileSelection(doc, deepPart)).toBe(store.exists(doc, deepPart) ? deepPart : null);

    // Deleting the component's child or the outer ref clears selection on the part
    store.remove(doc, "label");
    expect(reconcileSelection(doc, deepPart)).toBeNull();
    expect(reconcileSelection(doc, "c1/inner")).toBe("c1/inner");
    store.remove(doc, "c1");
    expect(reconcileSelection(doc, "c1/inner")).toBeNull();

    // Deleting an ordinary node clears selection
    const orphan = store.insert(doc, page, { type: "rectangle", width: 10, height: 10 });
    expect(reconcileSelection(doc, orphan)).toBe(orphan);
    store.remove(doc, orphan);
    expect(reconcileSelection(doc, orphan)).toBeNull();
  });

  it("fileTextAsync matches fileText byte-for-byte", async () => {
    const doc = new Y.Doc();
    readFile(readFileSync(join(import.meta.dirname, "fixtures", "sample.pen"), "utf8"), doc);
    const syncText = fileText(doc);
    const asyncText = await fileTextAsync(doc);
    expect(asyncText).toBe(syncText);
  });
});

describe("M2: layoutIncremental, ChunkedBoxMap, TextEngine.layoutParagraph, and zero-copy sceneBounds", () => {
  it("matches layout() and paintedBounds() floats across flex, text, groups, and component instances", async () => {
    const { engine } = await setup();
    const doc = new Y.Doc();
    store.setVariables(doc, {
      surface: { type: "color", value: [{ value: "#ffffff", theme: { mode: "light" } }, { value: "#18181b", theme: { mode: "dark" } }] },
      gap: { type: "number", value: 12 },
    });
    const btn = put(doc, {
      type: "frame",
      id: "btn",
      reusable: true,
      layout: "horizontal",
      padding: [8, 16],
      gap: "$gap",
      fill: "$surface",
      children: [{ type: "text", id: "lbl", content: "Action", fontFamily: "Inter", fontSize: 14, fontWeight: "600" }],
    });
    put(doc, {
      type: "frame",
      id: "page",
      x: 50,
      y: 40,
      width: 420,
      layout: "vertical",
      gap: 16,
      padding: 20,
      theme: { mode: "dark" },
      children: [
        { type: "text", id: "heading", content: "A multi-word heading that wraps cleanly in fixed width.", textGrowth: "fixed-width", width: "fill_container", fontFamily: "Inter", fontSize: 18 },
        { type: "ref", id: "b1", ref: btn },
        { type: "ref", id: "b2", ref: btn, descendants: { lbl: { content: "Secondary Button" } } },
        { type: "group", id: "grp", x: 10, y: 10, children: [{ type: "rectangle", id: "gr1", x: -12, y: 4, width: 30, height: 20 }] },
      ],
    });

    const tree = store.toTree(doc);
    const vars = store.getVars(doc);
    await engine.fonts.ensure(facesUsed(tree, vars));

    const legacyBoxes = layout(tree, vars, engine.text);
    const incResult = layoutIncremental(tree, vars, engine.text);
    expect(incResult.boxes).toBeInstanceOf(ChunkedBoxMap);

    for (const [id, box] of legacyBoxes) {
      const got = incResult.boxes.get(id);
      expect(incResult.boxes.has(id)).toBe(true);
      expect(got).toBeDefined();
      expect(got!.x).toBeCloseTo(box.x, 5);
      expect(got!.y).toBeCloseTo(box.y, 5);
      expect(got!.w).toBeCloseTo(box.w, 5);
      expect(got!.h).toBeCloseTo(box.h, 5);
    }

    const legacyBounds = paintedBounds(tree, legacyBoxes, vars, engine.text);
    const incBounds = sceneBounds({ tree, vars, boxes: incResult.boxes }, new WeakMap(), engine.text);
    for (const [id, box] of legacyBounds.own) {
      expect(incBounds.own.get(id)).toEqual(box);
      expect(incBounds.reach.get(id)).toEqual(legacyBounds.reach.get(id));
    }
  });

  it("reuses layoutIncremental boxes on fill-only edit, shifts boxes on x/y move, and updates on resize", async () => {
    const { engine } = await setup();
    const doc = new Y.Doc();
    const inc = tracked(doc);
    const f1 = put(doc, {
      type: "frame",
      id: "f1",
      x: 0,
      y: 0,
      width: 400,
      height: 300,
      layout: "none",
      children: [
        { type: "frame", id: "inner", x: 20, y: 30, width: 120, height: 80, layout: "none", children: [{ type: "rectangle", id: "kid", x: 10, y: 10, width: 20, height: 20 }] },
      ],
    });
    const f2 = put(doc, { type: "frame", id: "f2", x: 600, y: 0, width: 200, height: 200, fill: "#cccccc" });

    const vars = store.getVars(doc);
    const reuse = new WeakMap<TreeNode, unknown>();
    const r1 = layoutIncremental(inc.build(), vars, engine.text, reuse);
    const f1Map1 = r1.byTop.get(inc.build().children[0]!);
    const f2Map1 = r1.byTop.get(inc.build().children[1]!);

    // 1. Fill-only edit on f2 reuses f2's exact Map<string, Box>
    doc.transact(() => store.update(doc, f2, { fill: "#ff0000" }));
    const tFill = inc.build();
    const rFill = layoutIncremental(tFill, vars, engine.text, reuse);
    expect(rFill.byTop.get(tFill.children[1]!)).toBe(f2Map1);
    expect(rFill.byTop.get(tFill.children[0]!)).toBe(f1Map1);

    // 2. x/y move on free child shifts inner + kid cleanly and matches fresh layout()
    doc.transact(() => store.update(doc, "inner", { x: 75, y: 90 }));
    const tMove = inc.build();
    const rMove = layoutIncremental(tMove, vars, engine.text, reuse);
    expect(rMove.boxes.get("inner")).toEqual({ x: 75, y: 90, w: 120, h: 80 });
    expect(rMove.boxes.get("kid")).toEqual({ x: 85, y: 100, w: 20, h: 20 });
    expect(rMove.boxes.get("inner")).toEqual(layout(tMove, vars, engine.text).get("inner"));
    expect(rMove.boxes.get("kid")).toEqual(layout(tMove, vars, engine.text).get("kid"));

    // 3. Resize on inner matches fresh layout() and keeps untouched f2 map
    doc.transact(() => store.update(doc, "inner", { width: 240, height: 150 }));
    const tResize = inc.build();
    const rResize = layoutIncremental(tResize, vars, engine.text, reuse);
    expect(rResize.boxes.get("inner")).toEqual(layout(tResize, vars, engine.text).get("inner"));
    expect(rResize.byTop.get(tResize.children[1]!)).toBe(f2Map1);
    void f1;
  });

  it("TextEngine.layoutParagraph caches last layout width and updates when width changes", async () => {
    const { engine } = await setup();
    const para = engine.text.paragraph(
      { content: "Hello world repeated enough times to wrap across multiple lines.", fontSize: 16, fontFamily: "Inter" },
      {},
    );
    engine.text.layoutParagraph(para, 120);
    const hNarrow = para.getHeight();
    // Repeated layout at same width preserves exact height
    engine.text.layoutParagraph(para, 120);
    expect(para.getHeight()).toBe(hNarrow);
    // Wider layout reduces wrapped height
    engine.text.layoutParagraph(para, 600);
    expect(para.getHeight()).toBeLessThan(hNarrow);
  });
});

describe("M3: SpatialIndex and FrameCache contracts", () => {
  it("SpatialIndex preserves z-order, handles zero-width/zero-height boxes, and matches linear scans", () => {
    const items = [
      { item: "a", box: { x: 0, y: 0, w: 100, h: 100 } },
      { item: "b", box: { x: 50, y: 50, w: 100, h: 100 } },
      { item: "lineV", box: { x: 75, y: 0, w: 0, h: 200 } },
      { item: "lineH", box: { x: 0, y: 75, w: 200, h: 0 } },
      { item: "c", box: { x: 60, y: 60, w: 40, h: 40 } },
    ];
    // Add 80 extra items so STR-tree has multiple levels
    for (let i = 0; i < 80; i++) {
      items.push({ item: `pad${i}`, box: { x: 500 + (i % 10) * 50, y: Math.floor(i / 10) * 50, w: 40, h: 40 } });
    }
    const idx = buildSpatialIndex(items);
    expect(idx.size).toBe(items.length);

    // Point query at (75, 75) hits a, b, lineV, lineH, c in exact insertion order
    expect(idx.queryPoint(75, 75)).toEqual(["a", "b", "lineV", "lineH", "c"]);
    expect(idx.queryPoint(75, 190)).toEqual(["lineV"]);
    expect(idx.queryPoint(9999, 9999)).toEqual([]);

    // Rect query matches linear overlap scan in exact order
    const rect = { x: 70, y: 70, w: 20, h: 20 };
    expect(idx.queryRect(rect)).toEqual(["a", "b", "lineV", "lineH", "c"]);
    expect(idx.queryRect({ x: 510, y: 10, w: 120, h: 70 })).toEqual(["pad0", "pad1", "pad2", "pad10", "pad11", "pad12"]);
  });

  it("FrameCache enforces LRU memory budget without evicting current-frame entries and skips caching loading/bgBlur", async () => {
    const { engine } = await setup();
    const { ck } = engine;
    const cache = new FrameCache();
    expect(FRAME_CACHE_BUDGET).toBe(256 * 1024 * 1024);
    expect(pickMipScale(1.0)).toBe(1);
    expect(pickMipScale(2.0)).toBe(2);

    const makeSurface = (w: number, h: number) => ck.MakeSurface(w, h);
    const makeTop = (id: string, extra: Record<string, unknown> = {}): TreeNode => ({
      id,
      type: "frame",
      props: { x: 0, y: 0, width: 2048, height: 2048, fill: "#3b82f6", ...extra },
      children: [],
    });

    // 1. Background blur detection
    const blurFrame = makeTop("blurF", { effect: { type: "background_blur", radius: 10 } });
    expect(hasBackgroundBlur(blurFrame)).toBe(true);
    expect(hasBackgroundBlur(makeTop("plainF"))).toBe(false);

    // 2. Loading image placeholder is never cached as settled SkPicture/Mip
    const loadingNode: TreeNode = {
      id: "imgFrame",
      type: "frame",
      props: { x: 0, y: 0, width: 100, height: 100 },
      children: [{ id: "pic1", type: "rectangle", props: { x: 0, y: 0, width: 100, height: 100, fill: { type: "image", url: "./a.png" } }, children: [] }],
    };
    const boxes = new Map([
      ["imgFrame", { x: 0, y: 0, w: 100, h: 100 }],
      ["pic1", { x: 0, y: 0, w: 100, h: 100 }],
    ]);
    const recLoading = cache.getOrRecordPicture(ck, loadingNode, { x: 0, y: 0, w: 100, h: 100 }, "k1", {
      ck,
      text: engine.text,
      vars: {},
      boxes,
      assets: () => undefined,
      pictures: () => "loading",
    });
    expect(recLoading.loading).toBe(true);
    expect(recLoading.ephemeral).toBe(true);
    expect(cache.stats.pictures).toBe(0);
    recLoading.picture.delete();

    // bumpFrameImages increments version and clears frame picture/mips
    cache.bumpFrameImages([loadingNode]);
    expect(cache.imageKeyFor(loadingNode)).toBe(1);

    // 3. Eviction respects 256 MB budget and keeps current-frame entries
    // Each 2048x2048 mip is 16 MB; 17 mips = 272 MB > 256 MB budget.
    const topNodes: TreeNode[] = [];
    for (let i = 0; i < 18; i++) {
      cache.beginFrame();
      const top = makeTop(`f${i}`);
      topNodes.push(top);
      const b = new Map([[top.id, { x: 0, y: 0, w: 2048, h: 2048 }]]);
      cache.buildMip(ck, makeSurface, top, { x: 0, y: 0, w: 2048, h: 2048 }, 1, "m1", "p1", {
        ck,
        text: engine.text,
        vars: {},
        boxes: b,
        assets: () => undefined,
      });
    }
    expect(cache.stats.bytes).toBeGreaterThan(FRAME_CACHE_BUDGET);
    // Touch f0 in current frame, then evict: f0 (used === currentFrame) and f17 (currentFrame - 1) remain, older frames evict until <= 256 MB
    cache.getMip(topNodes[0]!, 1, "m1");
    cache.evict();
    expect(cache.stats.bytes).toBeLessThanOrEqual(FRAME_CACHE_BUDGET);
    expect(cache.getMip(topNodes[0]!, 1, "m1")).toBeDefined();
    expect(cache.getMip(topNodes[1]!, 1, "m1")).toBeUndefined();
    cache.clear();
  });
});

describe("M4: IncrementalSceneIndex, spatial pick.ts parity, and culled screenshot()", () => {
  it("IncrementalSceneIndex matches findNode, parents, and varsAt across nested themes & card nodes", () => {
    const doc = new Y.Doc();
    store.setVariables(doc, {
      ink: { type: "color", value: [{ value: "#111111", theme: { mode: "light" } }, { value: "#eeeeee", theme: { mode: "dark" } }] },
    });
    const f1 = put(doc, {
      type: "frame",
      id: "f1",
      theme: { mode: "dark" },
      children: [
        { type: "frame", id: "inner", children: [{ type: "text", id: "t1", content: "Hi" }] },
        { type: "note", id: "n1", content: "Sticky" },
      ],
    });
    const f2 = put(doc, {
      type: "frame",
      id: "f2",
      children: [{ type: "browser", id: "br1", url: "https://example.com" }],
    });

    const inc = tracked(doc);
    const tree1 = inc.build();
    const vars = store.getVars(doc);
    const idx = new IncrementalSceneIndex().update(tree1);
    const legacyUp = legacyParents(tree1);

    for (const id of [f1, "inner", "t1", "n1", f2, "br1"]) {
      expect(idx.byId.get(id)).toBe(findNode(tree1, id));
      expect(idx.parentOf.get(id)?.id).toBe(legacyUp.get(id)?.id);
      expect(idx.varsAt(id, vars)).toEqual(legacyVarsAt(tree1, id, vars));
    }
    expect(idx.topOf.get("t1")?.id).toBe("f1");
    expect(idx.cardNodes.map((c) => c.id).sort()).toEqual(["br1", "n1"]);

    // Updating f2 removes f2's old entries cleanly and preserves f1 lookups
    doc.transact(() => store.remove(doc, "br1"));
    const tree2 = inc.build();
    idx.update(tree2);
    expect(idx.byId.has("br1")).toBe(false);
    expect(idx.cardNodes.map((c) => c.id)).toEqual(["n1"]);
    expect(idx.byId.get("t1")?.id).toBe("t1");
  });

  it("pick.ts spatial lookups match linear traversal even inside >64-child frames", () => {
    const children: TreeNode[] = [];
    const boxes = new Map<string, { x: number; y: number; w: number; h: number }>();
    boxes.set("big", { x: 0, y: 0, w: 2000, h: 2000 });
    for (let i = 0; i < LARGE_FRAME_CHILDREN + 20; i++) {
      const id = `c${i}`;
      const col = i % 10;
      const row = Math.floor(i / 10);
      children.push({ id, type: "rectangle", props: {}, children: [] });
      boxes.set(id, { x: 10 + col * 100, y: 10 + row * 100, w: 80, h: 80 });
    }
    // Overlapping topmost child over c0
    children.push({ id: "topOverlap", type: "text", props: { content: "Top" }, children: [] });
    boxes.set("topOverlap", { x: 20, y: 20, w: 60, h: 40 });

    const big: TreeNode = { id: "big", type: "frame", props: {}, children };
    const tree: TreeNode = { id: ROOT_ID, type: "frame", props: {}, children: [big] };
    const idx = new IncrementalSceneIndex().update(tree);
    const spatial = sceneSpatialIndex(tree, tree.children, boxes);
    const laidSpatial = { tree, boxes, index: idx, spatial };
    const laidPlain = { tree, boxes };

    // Both childSpatialIndex and plain path produce identical clickPick, doubleClickPick, boxPick, keyboard selection
    expect(childSpatialIndex(tree, big, boxes)).toBeDefined();
    expect(clickPick(laidSpatial, 40, 30, [], false, spatial, idx)).toBe("topOverlap");
    expect(clickPick(laidPlain, 40, 30, [])).toBe("topOverlap");
    expect(clickPick(laidSpatial, 150, 50, [], false, spatial, idx)).toBe("c1");
    expect(doubleClickPick(laidSpatial, 40, 30, ["topOverlap"], spatial, idx)).toEqual({ id: "topOverlap", edit: true });
    expect(boxPick(laidSpatial, { x: 5, y: 5, w: 200, h: 100 }, { x: 5, y: 5 }, false, spatial)).toEqual(["c0", "c1", "topOverlap"]);
    expect(selectChildren(laidSpatial, ["big"], idx)).toHaveLength(children.length);
    expect(selectParents(laidSpatial, ["c0"], idx)).toEqual(["big"]);
    expect(selectAll(laidSpatial, ["c0"], idx)).toHaveLength(children.length);
    expect(buildTreeNodeSpatialIndex(tree.children, boxes).size).toBe(1);
  });

  it("screenshot() with ScreenshotOptions { index, bounds } produces identical PNGs to default screenshot()", async () => {
    const { engine } = await setup();
    const doc = new Y.Doc();
    const children = [];
    for (let i = 0; i < 80; i++) {
      children.push({
        type: "rectangle" as const,
        id: `r${i}`,
        x: (i % 10) * 60,
        y: Math.floor(i / 10) * 60,
        width: 48,
        height: 48,
        fill: i % 2 === 0 ? "#2563eb" : "#f59e0b",
        cornerRadius: 6,
      });
    }
    const frame = put(doc, { type: "frame", id: "board", x: 0, y: 0, width: 620, height: 500, layout: "none", fill: "#ffffff", children });
    const tree = store.toTree(doc);
    const vars = store.getVars(doc);
    const inc = layoutIncremental(tree, vars, engine.text);
    const bounds = sceneBounds({ tree, vars, boxes: inc.boxes }, new WeakMap(), engine.text);
    const index = new IncrementalSceneIndex().update(tree);
    const assets = assetLookup(doc);

    const a = screenshot(engine.ck, tree, layout(tree, vars, engine.text), vars, engine.text, assets, frame, 520);
    const b = screenshot(engine.ck, tree, inc.boxes, vars, engine.text, assets, frame, 520, { index, bounds });
    expect(b.width).toBe(a.width);
    expect(b.height).toBe(a.height);
    expect(b.png).toEqual(a.png);
  });
});
