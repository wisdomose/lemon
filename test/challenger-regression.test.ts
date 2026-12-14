// Gate 2 Challenger regression tests covering boundary, lifecycle, and differential bugs.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { assetLookup } from "../src/doc/assets.js";
import { FileError, fileText, fileTextAsync, readFile } from "../src/doc/file.js";
import { IncrementalTree, changedRecords } from "../src/doc/incremental.js";
import { LOAD_ORIGIN, PERSON_EDIT } from "../src/doc/live.js";
import { ROOT_ID, type TreeNode } from "../src/doc/schema.js";
import * as store from "../src/doc/store.js";
import { ChunkedBoxMap, layout, layoutIncremental } from "../src/layout/layout.js";
import { Scripts } from "../src/main/scripts.js";
import { paintedBounds, sceneBounds, type BoundsCache } from "../src/render/damage.js";
import { drawNode } from "../src/render/draw.js";
import { findNode, screenshot } from "../src/render/screenshot.js";
import { parents as legacyParents } from "../src/renderer/canvas/pick.js";
import { IncrementalSceneIndex } from "../src/renderer/scene-index.js";
import { put, setup } from "./helpers.js";

function tracked(doc: Y.Doc) {
  const tree = new IncrementalTree(doc);
  doc.on("afterTransaction", (tr: Y.Transaction) => tree.mark(changedRecords(doc, tr)));
  return tree;
}

describe("Challenger regressions: SceneIndex, screenshot bounds cache, Skia LRU eviction", () => {
  it("keeps IncrementalSceneIndex.byId / parentOf / topOf intact when reparenting a node from a later top-frame into an earlier top-frame", () => {
    const doc = new Y.Doc();
    const inc = tracked(doc);
    const f1 = store.insert(doc, ROOT_ID, { type: "frame", name: "Earlier", x: 0, y: 0, width: 200, height: 200, layout: "none" });
    const f2 = store.insert(doc, ROOT_ID, { type: "frame", name: "Later", x: 300, y: 0, width: 200, height: 200, layout: "none" });
    const mover = store.insert(doc, f2, { type: "rectangle", name: "Mover", x: 10, y: 10, width: 40, height: 40, fill: "#ff0000" });

    const t1 = inc.build();
    const idx = new IncrementalSceneIndex().update(t1);
    expect(idx.topOf.get(mover)?.id).toBe(f2);

    // Move `mover` from later top-frame `f2` into earlier top-frame `f1`
    doc.transact(() => store.move(doc, mover, f1), PERSON_EDIT);
    const t2 = inc.build();
    idx.update(t2);

    const legacyUp = legacyParents(t2);
    expect(idx.byId.get(mover)).toBe(findNode(t2, mover));
    expect(idx.parentOf.get(mover)?.id).toBe(legacyUp.get(mover)?.id);
    expect(idx.topOf.get(mover)?.id).toBe(f1);
  });

  it("screenshot() invalidates cached nested bounds when a reused nested TreeNode shifts coordinates", async () => {
    const { engine } = await setup();
    const { ck } = engine;
    const doc = new Y.Doc();
    const inc = tracked(doc);
    const top = put(doc, {
      type: "frame",
      id: "top",
      x: 0,
      y: 0,
      width: 300,
      height: 300,
      layout: "none",
      fill: "#ffffff",
      children: [
        {
          type: "frame",
          id: "nested",
          x: 20,
          y: 20,
          width: 100,
          height: 100,
          layout: "none",
          fill: "#eeeeee",
          children: [{ type: "rectangle", id: "leaf", x: 10, y: 10, width: 80, height: 80, fill: "#ef4444" }],
        },
      ],
    });

    const vars = store.getVars(doc);
    const reuse = new WeakMap<TreeNode, unknown>();
    const t1 = inc.build();
    const r1 = layoutIncremental(t1, vars, engine.text, reuse);
    const idx1 = new IncrementalSceneIndex().update(t1);
    const shot1 = screenshot(ck, t1, r1.boxes, vars, engine.text, assetLookup(doc), "nested", 200, { index: idx1 });

    // Move top frame; `nested` TreeNode is reused by identity at new page coordinates (520, 520)
    doc.transact(() => store.update(doc, top, { x: 500, y: 500 }), PERSON_EDIT);
    const t2 = inc.build();
    const r2 = layoutIncremental(t2, vars, engine.text, reuse);
    const idx2 = new IncrementalSceneIndex().update(t2);
    expect(idx2.byId.get("nested")).toBe(idx1.byId.get("nested"));

    const shot2 = screenshot(ck, t2, r2.boxes, vars, engine.text, assetLookup(doc), "nested", 200, { index: idx2 });
    expect(Buffer.compare(shot2.png, shot1.png)).toBe(0);
  });

  it("drawNode() does not use-after-free parent Path when >32,768 child shapes evict transformedPaths LRU", async () => {
    const { engine } = await setup();
    const { ck } = engine;
    const children: TreeNode[] = [];
    const boxes = new Map<string, { x: number; y: number; w: number; h: number }>();
    boxes.set("parentEllipse", { x: 0, y: 0, w: 500, h: 500 });
    for (let i = 0; i < 33_000; i++) {
      const id = `e${i}`;
      children.push({ id, type: "ellipse", props: { fill: "#ff0000" }, children: [] });
      boxes.set(id, { x: (i % 50) * 10, y: Math.floor(i / 50) * 10, w: 5 + (i % 3), h: 5 + (i % 5) });
    }
    const parentEllipse: TreeNode = {
      id: "parentEllipse",
      type: "ellipse",
      props: { fill: "#00ff00", stroke: "#0000ff", strokeWidth: 2 },
      children,
    };
    const surf = ck.MakeSurface(64, 64)!;
    try {
      expect(() => {
        drawNode({ ck, text: engine.text, vars: {}, boxes, assets: () => undefined }, surf.getCanvas(), parentEllipse);
        surf.flush();
      }).not.toThrow();
    } finally {
      surf.delete();
    }
  });

  it("TextEngine paragraph LRU eviction (>16,384 entries) does not use-after-free a retained Paragraph", async () => {
    const { engine } = await setup();
    await engine.fonts.ensure([{ family: "Inter", weight: 400, italic: false }]);
    const first = engine.text.paragraph({ content: "Retained label 0", fontSize: 12, fontFamily: "Inter", fill: "#ffffff" }, {});
    for (let i = 1; i < 16_500; i++) {
      engine.text.paragraph({ content: `Unique label ${i}`, fontSize: 12, fontFamily: "Inter", fill: "#ffffff" }, {});
    }
    const surf = engine.ck.MakeSurface(64, 64)!;
    try {
      expect(() => {
        first.layout(200);
        surf.getCanvas().drawParagraph(first, 0, 0);
      }).not.toThrow();
    } finally {
      surf.delete();
    }
  });
});

describe("Challenger boundary & lifecycle checks: ChunkedBoxMap, corrupt .pen, and Scripts", () => {
  it("handles >16 top-frame edits (ChunkedBoxMap consolidation) plus cross-chunk move with exact layout & bounds parity", async () => {
    const { engine } = await setup();
    const doc = new Y.Doc();
    const inc = tracked(doc);
    const frames: string[] = [];
    const rects: string[] = [];
    doc.transact(() => {
      for (let i = 0; i < 22; i++) {
        const f = store.insert(doc, ROOT_ID, { type: "frame", x: i * 150, y: 0, width: 120, height: 120, layout: "none" });
        const r = store.insert(doc, f, { type: "rectangle", x: 10, y: 10, width: 30, height: 30, fill: "#112233" });
        frames.push(f);
        rects.push(r);
      }
    }, PERSON_EDIT);

    const vars = store.getVars(doc);
    const reuse = new WeakMap<TreeNode, unknown>();
    const bCache: BoundsCache = new WeakMap();
    layoutIncremental(inc.build(), vars, engine.text, reuse);

    for (let i = 0; i < 18; i++) {
      doc.transact(() => store.update(doc, rects[i]!, { x: 20 + i, width: 40 + i }), PERSON_EDIT);
      const t = inc.build();
      const res = layoutIncremental(t, vars, engine.text, reuse);
      expect(res.boxes).toBeInstanceOf(ChunkedBoxMap);
      expect(res.boxes.get(rects[i]!)!.x).toBe(frames.indexOf(frames[i]!) * 150 + 20 + i);
    }

    doc.transact(() => {
      store.move(doc, rects[20]!, frames[2]!);
      store.remove(doc, frames[19]!);
    }, PERSON_EDIT);
    const tFinal = inc.build();
    const resFinal = layoutIncremental(tFinal, vars, engine.text, reuse);
    const naiveFinal = layout(tFinal, vars, engine.text);
    for (const [id, nb] of naiveFinal) {
      expect(resFinal.boxes.get(id)).toEqual(nb);
    }
    const ib = sceneBounds({ tree: tFinal, vars, boxes: resFinal.boxes }, bCache, engine.text);
    const nb = paintedBounds(tFinal, naiveFinal, vars, engine.text);
    for (const [id, box] of nb.own) {
      if (id === ROOT_ID) continue;
      expect(ib.own.get(id)).toEqual(box);
    }
  });

  it("rejects malformed/corrupt .pen inputs with FileError and preserves fileTextAsync parity", async () => {
    const bad = ["", "{truncated", "null", "[]", JSON.stringify({ version: "1.0", children: [] }), JSON.stringify({ version: "2.21", children: [{ type: "nope" }] })];
    for (const input of bad) {
      expect(() => readFile(input, new Y.Doc())).toThrow(FileError);
    }
    const doc = new Y.Doc();
    store.insert(doc, ROOT_ID, { type: "frame", name: "F", x: 0, y: 0, width: 100, height: 100 });
    expect(await fileTextAsync(doc)).toBe(fileText(doc));
  });

  it("Scripts incremental tracking reacts to add, property update, nested inputs Y.Map mutation, delete, and LOAD_ORIGIN", () => {
    const dir = mkdtempSync(join(tmpdir(), "lemon-scripts-test-"));
    try {
      const penPath = join(dir, "test.pen");
      writeFileSync(join(dir, "bar.js"), `/** @schema 2.11\n * @input count: number = 1\n */\n[{ type: "rectangle", width: 10, height: 10 }];`);
      const doc = new Y.Doc();
      let runs = 0;
      const sent: { id: string; out: unknown }[] = [];
      const fakeSandbox = {
        run: () => {
          runs++;
          return { ok: true as const, value: [{ type: "rectangle", width: 10, height: 10 }] };
        },
      };
      const fakeTab = { isDestroyed: () => false, send: (_ch: string, id: string, out: unknown) => sent.push({ id, out }) };
      const scripts = new Scripts(doc, fakeSandbox as never, () => penPath, () => fakeTab as never);

      scripts.sync();
      expect(runs).toBe(0);

      let sid = "";
      doc.transact(() => {
        sid = store.insert(doc, ROOT_ID, { type: "script", scriptUri: "./bar.js", width: 200, height: 200 });
      });
      scripts.sync();
      expect(runs).toBe(1);

      doc.transact(() => store.update(doc, sid, { width: 300 }));
      scripts.sync();
      expect(runs).toBe(2);

      doc.transact(() => {
        const inputs = new Y.Map<unknown>();
        inputs.set("count", 5);
        store.nodesOf(doc).get(sid)!.set("inputs", inputs);
      });
      scripts.sync();
      expect(runs).toBe(3);

      doc.transact(() => {
        (store.nodesOf(doc).get(sid)!.get("inputs") as Y.Map<unknown>).set("count", 9);
      });
      scripts.sync();
      expect(runs).toBe(4);

      doc.transact(() => store.remove(doc, sid));
      scripts.sync();
      expect(sent.at(-1)).toEqual({ id: sid, out: null });

      const src = new Y.Doc();
      store.insert(src, ROOT_ID, { type: "script", scriptUri: "./bar.js", width: 100, height: 100 });
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(src), LOAD_ORIGIN);
      scripts.sync();
      expect(runs).toBe(5);
      scripts.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
