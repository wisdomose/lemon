// Opening and drawing very large designs (thousands of screens): text measured ahead by the host, and
// text too small to read drawn as bars.
import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { IncrementalTree } from "../src/doc/incremental.js";
import { ROOT_ID, type PenNode, type TreeNode } from "../src/doc/schema.js";
import * as store from "../src/doc/store.js";
import { facesUsed, layoutIncremental, type Box } from "../src/layout/layout.js";
import { drawNode, GREEK_PX } from "../src/render/draw.js";
import { MEASURE_AHEAD_MIN_TEXTS, measureAhead } from "../src/text/measure-ahead.js";
import { TextEngine } from "../src/text/paragraph.js";
import { setup } from "./helpers.js";

const FALLBACK_TEXTS = ["Wave 👋 hello", "你好世界"];

/** `screens` phone screens, each a column of texts (some wrapping, some in a row) and a ref'd card. */
function bigDoc(screens: number): Y.Doc {
  const doc = new Y.Doc();
  const card: PenNode = {
    type: "frame",
    id: "card",
    reusable: true,
    layout: "vertical",
    width: 300,
    children: [
      { type: "text", id: "title", content: "Card title", fontSize: 16, fontWeight: "600" },
      { type: "text", id: "body", content: "Card body that wraps over more than one line of text.", textGrowth: "fixed-width", width: "fill_container" },
    ],
  } as PenNode;
  const children: PenNode[] = [card];
  for (let i = 0; i < screens; i++) {
    children.push({
      type: "frame",
      id: `s${i}`,
      name: `Screen ${i}`,
      x: (i % 20) * 500,
      y: Math.floor(i / 20) * 900,
      width: 390,
      height: 844,
      layout: "vertical",
      gap: 8,
      padding: 16,
      children: [
        { type: "text", id: `s${i}-h`, content: `Screen ${i}`, fontSize: 24, fontWeight: "700" },
        { type: "text", id: `s${i}-p`, content: `Paragraph ${i}, long enough that it wraps over a couple of lines at this width.`, textGrowth: "fixed-width", width: "fill_container", lineHeight: 1.5 },
        { type: "frame", id: `s${i}-row`, layout: "horizontal", gap: 8, children: [0, 1, 2].map((k) => ({ type: "text", id: `s${i}-r${k}`, content: `Item ${k}.${i}` })) },
        { type: "ref", id: `s${i}-c`, ref: "card", descendants: { title: { content: `Card of ${i}` } } },
        { type: "text", id: `s${i}-f`, content: FALLBACK_TEXTS[i % FALLBACK_TEXTS.length]! },
      ],
    } as PenNode);
  }
  doc.transact(() => store.insertBatch(doc, children));
  return doc;
}

function allBoxes(tree: TreeNode, boxes: { get(id: string): Box | undefined }) {
  const out: Record<string, Box | undefined> = {};
  const walk = (n: TreeNode) => {
    out[n.id] = boxes.get(n.id);
    n.children.forEach(walk);
  };
  walk(tree);
  return out;
}

describe("text measured ahead (text/measure-ahead.ts)", () => {
  it("gives a window measurements that lay the document out exactly as measuring it itself does", async () => {
    const { engine } = await setup();
    const doc = bigDoc(160);
    const tree = new IncrementalTree(doc).build();
    const vars = store.getVars(doc);
    await engine.fonts.ensure(facesUsed(tree, vars));

    const ahead = await measureAhead(engine, tree, vars);
    expect(ahead.keys.length).toBeGreaterThan(500);
    expect(ahead.sizes.length).toBe(ahead.keys.length * 2);
    // Text needing a fallback font for a character stays with the window.
    for (const k of ahead.keys) for (const t of FALLBACK_TEXTS) expect(k.startsWith(`${t}\0`)).toBe(false);

    const own = new TextEngine(engine.ck, engine.fonts);
    const given = new TextEngine(engine.ck, engine.fonts);
    given.addMeasured(ahead);
    const shape = vi.spyOn(engine.ck.ParagraphBuilder, "MakeFromFontCollection");
    const expected = allBoxes(tree, layoutIncremental(tree, vars, own).boxes);
    const ownShaped = shape.mock.calls.length;
    shape.mockClear();
    const got = allBoxes(tree, layoutIncremental(tree, vars, given).boxes);
    const givenShaped = shape.mock.calls.length;
    shape.mockRestore();
    expect(got).toEqual(expected);
    // Only the text left to the window (the fallback ones) is shaped again.
    expect(givenShaped).toBeLessThan(ownShaped / 10);
  });

  it("measures nothing for a small document, or once told to stop", async () => {
    const { engine } = await setup();
    const small = bigDoc(3);
    const tree = new IncrementalTree(small).build();
    expect((await measureAhead(engine, tree, store.getVars(small))).keys).toEqual([]);

    const big = bigDoc(Math.ceil(MEASURE_AHEAD_MIN_TEXTS / 8) + 10);
    const bigTree = new IncrementalTree(big).build();
    expect((await measureAhead(engine, bigTree, store.getVars(big), () => true)).keys).toEqual([]);
  });

  it("names the text and face of a measurement's key, and takes measurements with their sizes only", async () => {
    const { engine } = await setup();
    await engine.fonts.ensure([{ family: "Inter", weight: 600, italic: true }]);
    const text = new TextEngine(engine.ck, engine.fonts);
    text.measureText({ content: "Hello", fontFamily: "Inter", fontWeight: "600", fontStyle: "italic" }, {}, "auto", 0, 0);
    text.measureText({ content: "Wrapped words", textGrowth: "fixed-width" }, {}, "fixed-width", 80, 1);
    const m = text.measured();
    expect(m.keys).toHaveLength(2);
    expect(TextEngine.measuredFace(m.keys[0]!)).toEqual({ text: "Hello", face: { family: "Inter", weight: 600, italic: true } });
    expect(TextEngine.measuredFace(m.keys[1]!)?.text).toBe("Wrapped words");
    expect(TextEngine.measuredFace("not a key")).toBeUndefined();

    const other = new TextEngine(engine.ck, engine.fonts);
    other.addMeasured(m);
    expect(other.measured()).toEqual(m);
    other.addMeasured({ keys: ["a\0Inter\x003200\x0014\0\x000"], sizes: new Float64Array() }); // no sizes: ignored
    expect(other.measured().keys).toHaveLength(2);
  });
});

describe("text too small to read (greeked)", () => {
  async function drawText(scale: number, lod: boolean) {
    const { engine } = await setup();
    const doc = new Y.Doc();
    const id = store.insert(doc, ROOT_ID, { type: "text", x: 0, y: 0, content: "Some words here", fontSize: 14, fill: "#000000" });
    const tree = store.toTree(doc);
    const vars = store.getVars(doc);
    const boxes = layoutIncremental(tree, vars, engine.text).boxes;
    const surface = engine.ck.MakeSurface(200, 50)!;
    const paragraph = vi.spyOn(engine.text, "paragraph");
    try {
      const canvas = surface.getCanvas();
      canvas.clear(engine.ck.WHITE);
      canvas.scale(scale, scale);
      drawNode({ ck: engine.ck, text: engine.text, vars, boxes, assets: () => undefined, scale, lod }, canvas, tree.children.find((n) => n.id === id)!);
      const img = surface.makeImageSnapshot();
      const px = img.readPixels(0, 0, { width: 200, height: 50, colorType: engine.ck.ColorType.RGBA_8888, alphaType: engine.ck.AlphaType.Unpremul, colorSpace: engine.ck.ColorSpace.SRGB }) as Uint8Array;
      img.delete();
      let inked = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i]! < 250) inked++;
      return { shaped: paragraph.mock.calls.length, inked };
    } finally {
      paragraph.mockRestore();
      surface.delete();
    }
  }

  it("draws a faint bar instead of shaping letters under GREEK_PX tall on the canvas", async () => {
    const tiny = 1 / 14; // 14px text at 1px
    expect(14 * tiny).toBeLessThan(GREEK_PX);
    const greeked = await drawText(tiny, true);
    expect(greeked.shaped).toBe(0);
    expect(greeked.inked).toBeGreaterThan(0);
  });

  it("still draws the letters when exact (exports) or large enough", async () => {
    expect((await drawText(1 / 14, false)).shaped).toBeGreaterThan(0);
    expect((await drawText(1, true)).shaped).toBeGreaterThan(0);
  });
});
