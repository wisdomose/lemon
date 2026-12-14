// SVG export records the same drawing as the canvas: shapes, gradients, shadows and clips as SVG, text
// as real text (each character where CanvasKit put it, its font embedded), with ids of its own. The
// picture PDF (for when no Chromium can print) is a well-formed PDF with a page per picture.
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { recordSvg } from "../src/render/vector.js";
import { drawNode } from "../src/render/draw.js";
import { getVars, toTree } from "../src/doc/store.js";
import { facesUsed, layout } from "../src/layout/layout.js";
import { assetLookup } from "../src/doc/assets.js";
import { picturePdf } from "../src/cli/pdf.js";
import { put, setup } from "./helpers.js";

async function svgOf(spec: Parameters<typeof put>[1]) {
  const { engine } = await setup();
  const doc = new Y.Doc();
  put(doc, spec);
  const page = toTree(doc);
  const vars = getVars(doc);
  await engine.fonts.ensure(facesUsed(page, vars));
  const boxes = layout(page, vars, engine.text);
  const b = boxes.get(spec.id!)!;
  return recordSvg(engine.ck, engine.text, { area: { x: b.x, y: b.y, w: b.w, h: b.h } }, (kit, canvas) => {
    for (const n of page.children) drawNode({ ck: kit, text: engine.text, vars, boxes, assets: assetLookup(doc) }, canvas, n);
  });
}

const card = {
  id: "card", type: "frame", x: 0, y: 0, width: 300, height: 160, cornerRadius: 16, clip: true,
  fill: [{ type: "gradient", gradientType: "linear", colors: [{ color: "#ff0000", position: 0 }, { color: "#0000ff", position: 1 }] }],
  stroke: "#000000", strokeWidth: 2,
  effect: [{ type: "shadow", color: "#00000040", blur: 12, offset: { x: 0, y: 4 } }],
  children: [{ id: "label", type: "text", content: "Wildlife · East Africa", fontSize: 14, letterSpacing: 2, fill: "#ffffff", fontFamily: "Inter" }],
} as Parameters<typeof put>[1];

describe("SVG export", () => {
  it("draws shapes, gradients, shadows and clips as SVG", async () => {
    const svg = await svgOf(card);
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="300" height="160" viewBox="0 0 300 160">/);
    expect(svg).toContain("<linearGradient");
    expect(svg).toContain('stop-color="rgb(255,0,0)"');
    expect(svg).toContain("<feGaussianBlur");
    expect(svg).toContain("<clipPath");
    expect(svg).toMatch(/stroke="rgb\(0,0,0\)" stroke-width="2"/);
  });

  it("writes text as text, every character in order, with its font", async () => {
    const svg = await svgOf(card);
    const text = [...svg.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]).join("");
    expect(text).toBe("Wildlife · East Africa");
    expect(svg).toContain(`font-family="'Inter'`);
    expect(svg).toMatch(/@font-face\{font-family:'Inter';font-weight:400;font-style:normal;src:url\(data:font\//);
  });

  it("names its clips and gradients apart from another SVG's", async () => {
    const [a, b] = [await svgOf(card), await svgOf(card)];
    const ids = (s: string) => new Set([...s.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
    const shared = [...ids(a)].filter((id) => ids(b).has(id));
    expect(ids(a).size).toBeGreaterThan(0);
    expect(shared).toEqual([]);
  });
});

describe("picture PDF", () => {
  it("has a page per picture, each its size in points", () => {
    const rgba = new Uint8Array(4 * 2 * 2).fill(255);
    const pdf = Buffer.from(picturePdf([{ w: 200, h: 100, pw: 2, ph: 2, rgba }, { w: 40, h: 40, pw: 2, ph: 2, rgba }])).toString("latin1");
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toContain("/Count 2");
    expect(pdf).toContain("/MediaBox [0 0 150.00 75.00]");
    expect(pdf).toContain("/MediaBox [0 0 30.00 30.00]");
    expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true);
    // The cross-reference table points at each object.
    const xref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(xref, xref + 4)).toBe("xref");
    for (const m of pdf.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)) expect(pdf.slice(Number(m[1])).match(/^\d+ 0 obj/)).not.toBeNull();
  });
});
