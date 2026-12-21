// A PDF's pages are pictures, with their text unseen over them where the picture has it: it can be
// selected, copied and searched, accents and symbols included, turned text too.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { assetLookup } from "../src/doc/assets.js";
import { getVars, toTree } from "../src/doc/store.js";
import { facesUsed, layout } from "../src/layout/layout.js";
import { drawNode } from "../src/render/draw.js";
import { pdfOf } from "../src/render/pdf.js";
import { recordText } from "../src/render/vector.js";
import { put, setup } from "./helpers.js";
import { pdfText } from "./pdf-text.js";

const slide = {
  id: "slide", type: "frame", x: 100, y: 50, width: 400, height: 300, fill: "#ffffff", layout: "none",
  children: [
    { id: "title", type: "text", x: 20, y: 20, content: "Héllo wörld — “quoted” 50%", fontSize: 24, fontFamily: "Inter" },
    { id: "body", type: "text", x: 20, y: 100, width: 200, textGrowth: "fixed-width", content: "Two lines of text that wrap here", fontSize: 16, fontFamily: "Inter" },
    { id: "turned", type: "text", x: 300, y: 200, rotation: 90, content: "Up", fontSize: 20, fontFamily: "Inter" },
  ],
} as Parameters<typeof put>[1];

async function pdfOfSlide() {
  const { engine } = await setup();
  const doc = new Y.Doc();
  put(doc, slide);
  const page = toTree(doc);
  const vars = getVars(doc);
  await engine.fonts.ensure(facesUsed(page, vars));
  const boxes = layout(page, vars, engine.text);
  const b = boxes.get("slide")!;
  const text = recordText(engine.ck, engine.text, b, (kit, canvas) => {
    for (const n of page.children) drawNode({ ck: kit, text: engine.text, vars, boxes, assets: assetLookup(doc) }, canvas, n);
  });
  // Any picture will do: the text is what is looked at.
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  return { pdf: pdfOf([{ width: b.w, height: b.h, jpeg, pixelWidth: 1, pixelHeight: 1, text }, { width: 10, height: 10, jpeg, pixelWidth: 1, pixelHeight: 1 }]), text };
}

/** Poppler's pdftotext, where it is installed: a real reader's view. */
function pdftotext(pdf: Uint8Array, ...args: string[]): string | null {
  const file = join(mkdtempSync(join(tmpdir(), "lemon-pdf-")), "t.pdf");
  writeFileSync(file, pdf);
  try {
    return execFileSync("pdftotext", ["-enc", "UTF-8", ...args, file, "-"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

describe("PDF text", () => {
  it("lays each line of text over the page, every character told", async () => {
    const { pdf, text } = await pdfOfSlide();
    // Each character where the picture has it: the title starts at its place, on its baseline.
    const title = text.find((t) => t.units[0]!.text === "H")!;
    expect(title.m[4] + title.units[0]!.x).toBeCloseTo(20, 0);
    expect(title.m[5] + title.y).toBeGreaterThan(20);
    expect(title.m[5] + title.y).toBeLessThan(50);
    expect(pdfText(pdf)).toEqual([["Héllo wörld — “quoted” 50%", "Two lines of text that wrap", "here", "Up"], []]);
    const s = Buffer.from(pdf).toString("latin1");
    // Unseen (render mode 3), in fonts that draw nothing; a page with no text has no fonts.
    expect(s).toContain("BT 3 Tr");
    expect(s).toContain("/Subtype /Type3");
    expect(s.match(/\/Font <</g)).toHaveLength(1);
  });

  it("reads as text in a real PDF reader, each word where it is", async (ctx) => {
    const { pdf, text } = await pdfOfSlide();
    const plain = pdftotext(pdf);
    if (plain === null) return ctx.skip();
    const flat = plain.replace(/\s+/g, " ");
    expect(flat).toContain("Héllo wörld — “quoted” 50%");
    expect(flat).toContain("Two lines of text that wrap here");
    expect(plain).toContain("Up");
    const bbox = pdftotext(pdf, "-bbox");
    if (bbox === null) return;
    const words = [...bbox.matchAll(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</g)].map((m) => ({
      word: m[5],
      x: Number(m[1]),
      y: Number(m[2]),
      right: Number(m[3]),
      bottom: Number(m[4]),
    }));
    const hello = words.find((w) => w.word === "Héllo")!;
    expect(hello.x).toBeCloseTo(20, 0);
    // Each character where the picture has it, not only each line's first: "wörld" and "50%" too.
    const title = text.find((t) => t.units[0]!.text === "H")!;
    const at = (c: string) => title.m[4] + title.units.find((u) => u.text === c)!.x;
    expect(words.find((w) => w.word === "wörld")!.x).toBeCloseTo(at("w"), 0);
    expect(words.find((w) => w.word === "50%")!.x).toBeCloseTo(at("5"), 0);
    // Its box about the line's (20 to 49 on the page).
    expect(hello.y).toBeGreaterThan(12);
    expect(hello.bottom).toBeLessThan(56);
    // The turned text reads upwards from (300, 200): along it is up the page, across it x 300 to 330.
    const up = words.find((w) => w.word === "Up")!;
    expect(up.bottom).toBeCloseTo(200, 0);
    expect(up.y).toBeGreaterThan(168);
    expect(up.x).toBeGreaterThan(285);
    expect(up.right).toBeLessThan(335);
  });
});
