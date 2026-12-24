// A font file that fails to load once (a dropped download, a rate limit) isn't drawn in the fallback
// for good: it is reported, tried again, and what was measured with the fallback is measured again.
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import * as store from "../src/doc/store.js";
import { createEngine } from "../src/engine.js";
import { GoogleFonts } from "../src/text/google-fonts.js";
import { FONT_RETRY_MS, type FontFace } from "../src/text/fonts.js";
import { facesUsed, layout, layoutIncremental, type LayoutReuse } from "../src/layout/layout.js";
import { check } from "../src/layout/check.js";
import { execute } from "../src/agent/execute.js";
import { put, setup } from "./helpers.js";

const GLOOCK: FontFace = { family: "Gloock", weight: 400, italic: false };
const same = (a: FontFace, b: FontFace) => a.family === b.family && a.weight === b.weight && a.italic === b.italic;

/** An engine on Google Fonts (the test cache), except that the faces in `failing` fail to load. */
async function flakyEngine() {
  const fonts = await GoogleFonts.open(join(import.meta.dirname, "..", ".cache", "fonts"));
  const failing: FontFace[] = [];
  let tries = 0;
  const engine = await createEngine({
    styles: (family) => fonts.styles(family),
    load: async (face) => {
      if (!failing.some((f) => same(f, face))) return fonts.load(face);
      tries++;
      throw new Error("HTTP 429");
    },
  });
  return { engine, failing, tries: () => tries };
}

/** A serif line and the same line in Inter, side by side in one frame. */
function twoLines() {
  const doc = new Y.Doc();
  const line = { type: "text" as const, content: "Hamburgefonstiv", fontSize: 40, fill: "#000000" };
  put(doc, { type: "frame", id: "f", layout: "vertical", children: [{ ...line, id: "serif", fontFamily: "Gloock" }, { ...line, id: "sans", fontFamily: "Inter" }] });
  return { tree: store.toTree(doc), vars: store.getVars(doc) };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a font that fails to load", () => {
  it("is drawn in the fallback, and the check and the log say so", async () => {
    const { engine, failing } = await flakyEngine();
    failing.push(GLOOCK);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { tree, vars } = twoLines();
    await engine.fonts.ensure(facesUsed(tree, vars));
    const boxes = layout(tree, vars, engine.text);

    expect(boxes.get("serif")!.w).toBe(boxes.get("sans")!.w);
    expect(engine.fonts.failure(GLOOCK)).toMatchObject({ face: GLOOCK, error: "HTTP 429", attempts: 1 });
    const issues = check(tree, boxes, vars, engine.text).filter((i) => i.kind === "font-not-loaded");
    expect(issues.map((i) => i.id)).toEqual(["serif"]);
    expect(issues[0]!.message).toContain("Gloock 400");
    expect(issues[0]!.message).toContain("HTTP 429");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain("Gloock 400");
  });

  it("is tried again, and once it loads the text is laid out with it", async () => {
    const { engine, failing } = await flakyEngine();
    failing.push(GLOOCK);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { tree, vars } = twoLines();
    // Kept layouts, as the window (layoutIncremental) and a script session (layout) keep them.
    const windowReuse: LayoutReuse = new WeakMap();
    const scriptReuse: LayoutReuse = new WeakMap();
    await engine.fonts.ensure(facesUsed(tree, vars));
    const before = layoutIncremental(tree, vars, engine.text, windowReuse).boxes;
    expect(before.get("serif")!.w).toBe(before.get("sans")!.w);
    expect(layout(tree, vars, engine.text, scriptReuse).get("serif")!.w).toBe(before.get("serif")!.w);

    failing.length = 0;
    const loaded = new Promise<void>((r) => engine.fonts.onChange(r));
    await vi.advanceTimersByTimeAsync(FONT_RETRY_MS[0]!);
    await loaded;

    expect(engine.fonts.generation).toBe(1);
    expect(engine.fonts.failure(GLOOCK)).toBeUndefined();
    // The same tree and the same kept layouts: they were measured with the fallback, so they go.
    const after = layoutIncremental(tree, vars, engine.text, windowReuse).boxes;
    expect(after.get("serif")!.w).not.toBe(after.get("sans")!.w);
    expect(after.get("sans")!.w).toBe(before.get("sans")!.w);
    const script = layout(tree, vars, engine.text, scriptReuse);
    expect(script.get("serif")!.w).toBe(after.get("serif")!.w);
    expect(check(tree, script, vars, engine.text).filter((i) => i.kind === "font-not-loaded")).toEqual([]);
  });

  it("is tried again later each time, and warned about once", async () => {
    const { engine, failing, tries } = await flakyEngine();
    failing.push(GLOOCK);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await engine.fonts.ensure([GLOOCK]);
    expect(tries()).toBe(1);

    await vi.advanceTimersByTimeAsync(FONT_RETRY_MS[0]!);
    expect(tries()).toBe(2);
    expect(engine.fonts.failure(GLOOCK)?.attempts).toBe(2);
    // The second wait is longer than the first.
    await vi.advanceTimersByTimeAsync(FONT_RETRY_MS[0]!);
    expect(tries()).toBe(2);
    await vi.advanceTimersByTimeAsync(FONT_RETRY_MS[1]! - FONT_RETRY_MS[0]!);
    expect(tries()).toBe(3);
    expect(warn).toHaveBeenCalledTimes(1);
    // Layout doesn't wait for it meanwhile.
    expect(engine.fonts.missing([GLOOCK])).toEqual([]);
  });

  it("is reported to a script by Font() and by the check after it runs", async () => {
    const { engine, failing } = await flakyEngine();
    const { sandbox } = await setup();
    failing.push(GLOOCK);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await engine.fonts.ensure([GLOOCK]);
    const doc = new Y.Doc();
    const r = await execute(
      doc,
      engine,
      sandbox,
      `const f = Insert(document, { type: "frame", layout: "vertical" }); Insert(f, { type: "text", content: "Hamburgefonstiv", fontFamily: "Gloock", fill: "#000000" }); return Font("Gloock")`,
      "test",
    );
    expect(r.error).toBeUndefined();
    expect(r.value).toMatchObject({ family: "Gloock", available: true, failedToLoad: ["400"] });
    expect(r.issues.map((i) => i.kind)).toContain("font-not-loaded");
  });
});
