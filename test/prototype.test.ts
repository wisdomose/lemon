import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { ROOT_ID, type Interaction, type TreeNode } from "../src/doc/schema.js";
import { contentBox, fixedLayers, fixedTop, hotspots, linksFrom, overlayFrames, overlaySpot, scrollAreas, smartParts, scrollOf, viewportOf, holds, setTo } from "../src/doc/prototype.js";
import * as store from "../src/doc/store.js";
import { fileText, readFile } from "../src/doc/file.js";

describe("prototype links", () => {
  it("keep a node's interactions through saving and opening the file", () => {
    const doc = new Y.Doc();
    const home = store.insert(doc, ROOT_ID, { type: "frame", name: "Home", width: 390, height: 844 });
    const detail = store.insert(doc, ROOT_ID, { type: "frame", name: "Detail", width: 390, height: 844 });
    const links: Interaction[] = [
      { trigger: "click", action: "navigate", destination: detail, transition: "slide-left", duration: 250 },
      { trigger: "delay", delay: 1200, action: "back", transition: "instant" },
    ];
    const button = store.insert(doc, home, { type: "rectangle", name: "Go", width: 100, height: 40, interactions: links });

    const back = new Y.Doc();
    readFile(fileText(doc), back);
    const found = store.toTree(back).children.find((f) => f.id === home)!.children.find((c) => c.id === button)!;
    expect(found.props.interactions).toEqual(links);
  });

  it("removes them when set to nothing", () => {
    const doc = new Y.Doc();
    const id = store.insert(doc, ROOT_ID, { type: "frame", interactions: [{ trigger: "click", action: "back" }] });
    store.update(doc, id, { interactions: null } as never);
    expect(store.toTree(doc).children[0]!.props.interactions).toBeUndefined();
  });
});

const node = (id: string, props: TreeNode["props"] = {}, children: TreeNode[] = []): TreeNode => ({ id, type: "frame", props, children });

describe("prototype model", () => {
  it("finds what can be pressed, in the frame's own pixels, leaving out skipped and hidden layers", () => {
    const go = { trigger: "click", action: "navigate", destination: "b" } as const;
    const frame = node("a", {}, [
      node("btn", { interactions: [go] }),
      node("off", { enabled: false, interactions: [go] }),
      node("bar", {}, [node("tab", { interactions: [go] })]),
      node("wait", { interactions: [{ trigger: "delay", action: "back" }] }),
    ]);
    const boxes = new Map([
      ["a", { x: 100, y: 50, w: 390, h: 844 }],
      ["btn", { x: 120, y: 700, w: 300, h: 50 }],
      ["off", { x: 0, y: 0, w: 1, h: 1 }],
      ["tab", { x: 100, y: 800, w: 80, h: 40 }],
      ["wait", { x: 0, y: 0, w: 1, h: 1 }],
    ]);
    expect(hotspots(frame, boxes).map((h) => [h.id, h.box.x, h.box.y])).toEqual([["btn", 20, 650], ["tab", 0, 750]]);
    expect(hotspots(frame, boxes, new Set(["bar"])).map((h) => h.id)).toEqual(["btn"]);
    expect(linksFrom([frame]).map((l) => l.from)).toEqual(["btn", "off", "tab"]);
  });

  it("finds scroll areas whose content reaches past them, the outermost only", () => {
    const inner = node("inner", { scroll: "vertical" }, [node("deep")]);
    const row = node("row", { scroll: "horizontal" }, [node("c1"), node("c2", {}, [inner])]);
    const still = node("still", { scroll: "both" }, [node("fits")]);
    const screen = node("screen", {}, [row, still]);
    const boxes = new Map([
      ["screen", { x: 0, y: 0, w: 400, h: 800 }],
      ["row", { x: 10, y: 100, w: 300, h: 100 }],
      ["c1", { x: 10, y: 100, w: 200, h: 100 }],
      ["c2", { x: 220, y: 100, w: 200, h: 100 }],
      ["inner", { x: 220, y: 100, w: 200, h: 50 }],
      ["deep", { x: 220, y: 100, w: 200, h: 90 }],
      ["still", { x: 0, y: 300, w: 100, h: 100 }],
      ["fits", { x: 10, y: 310, w: 50, h: 50 }],
    ]);
    expect(scrollOf(row, boxes)).toEqual({ x: true, y: false });
    expect(contentBox(row, boxes)).toEqual({ x: 10, y: 100, w: 410, h: 100 });
    // "still" holds nothing past its edges, "inner" sits inside "row".
    expect(scrollOf(still, boxes)).toBeUndefined();
    expect(scrollAreas([screen], boxes).map((a) => a.id)).toEqual(["row"]);
    expect(scrollAreas(row.children, boxes).map((a) => a.id)).toEqual(["inner"]);
  });

  it("knows frames only used as overlays (not slides)", () => {
    const tree = node("document", {}, [
      node("home", {}, [
        node("menu-btn", { interactions: [{ trigger: "click", action: "overlay", destination: "menu" }] }),
        node("both-btn", { interactions: [{ trigger: "click", action: "overlay", destination: "detail" }] }),
      ]),
      node("detail", { interactions: [{ trigger: "click", action: "navigate", destination: "detail" }] }),
      node("menu"),
    ]);
    // "detail" also has a link going to it as a screen, so it stays a slide.
    expect([...overlayFrames(tree)]).toEqual(["menu"]);
  });

  it("scrolls a frame taller than its viewport, keeping fixed layers at the top or the bottom", () => {
    const header = node("h", { fixed: true });
    const frame = node("a", { viewportHeight: 800 }, [header, node("body")]);
    expect(viewportOf(frame, { x: 0, y: 0, w: 390, h: 2000 })).toBe(800);
    expect(viewportOf(frame, { x: 0, y: 0, w: 390, h: 600 })).toBeUndefined();
    expect(fixedLayers(frame, { x: 0, y: 0, w: 390, h: 2000 })).toEqual([header]);
    expect(fixedTop({ x: 0, y: 0, w: 390, h: 60 }, 2000, 800)).toBe(0);
    expect(fixedTop({ x: 0, y: 1920, w: 390, h: 80 }, 2000, 800)).toBe(720);
  });

  it("places overlays over the screen, a menu under what opened it (above when there is no room)", () => {
    const screen = { w: 400, h: 800 };
    const sheet = { w: 400, h: 300 };
    expect(overlaySpot("center", screen, { w: 200, h: 100 })).toEqual({ x: 100, y: 350 });
    expect(overlaySpot("bottom", screen, sheet)).toEqual({ x: 0, y: 500 });
    expect(overlaySpot("right", screen, { w: 300, h: 800 })).toEqual({ x: 100, y: 0 });
    expect(overlaySpot("below", screen, { w: 150, h: 200 }, { x: 300, y: 100, w: 80, h: 40 })).toEqual({ x: 250, y: 140 });
    expect(overlaySpot("below", screen, { w: 150, h: 200 }, { x: 20, y: 700, w: 80, h: 40 })).toEqual({ x: 20, y: 500 });
  });
});

describe("smart animate", () => {
  const n = (id: string, name: string | undefined, children: TreeNode[] = [], more: Record<string, unknown> = {}): TreeNode =>
    ({ id, type: children.length ? "frame" : "rectangle", props: { ...(name ? { name } : {}), ...more }, children }) as unknown as TreeNode;

  it("matches layers by name, level by level, gone ones first and new ones fading in", () => {
    const a = n("A", "One", [n("a1", "Title"), n("a2", "Card", [n("a3", "Image"), n("a4", "Label")]), n("a5", "Old")]);
    const b = n("B", "Two", [n("b1", "Card", [n("b3", "Image"), n("b6", "Badge")]), n("b2", "Title"), n("b7", "New")]);
    expect(smartParts(a, b)).toEqual([
      { from: "A", to: "B", own: true },
      { from: "a5" },
      { from: "a2", to: "b1", own: true },
      { from: "a4" },
      { from: "a3", to: "b3" },
      { to: "b6" },
      { from: "a1", to: "b2" },
      { to: "b7" },
    ]);
  });

  it("pairs repeated names in order, and leaves unnamed and hidden layers unmatched", () => {
    const a = n("A", "One", [n("a1", "Dot"), n("a2", "Dot"), n("a3", undefined), n("a4", "Off", [], { enabled: false })]);
    const b = n("B", "Two", [n("b1", "Dot"), n("b2", undefined), n("b3", "Dot"), n("b4", "Off")]);
    expect(smartParts(a, b)).toEqual([
      { from: "A", to: "B", own: true },
      { from: "a3" },
      { from: "a1", to: "b1" },
      { to: "b2" },
      { from: "a2", to: "b3" },
      { to: "b4" },
    ]);
  });
});

describe("variables in a prototype", () => {
  const link = (more: Partial<Interaction>): Interaction => ({ trigger: "click", action: "set", ...more });

  it("runs a link without a condition, and one whose variable has the value (text typed for it too)", () => {
    expect(holds(link({}), {})).toBe(true);
    expect(holds(link({ when: { variable: "liked", equals: true } }), { liked: true })).toBe(true);
    expect(holds(link({ when: { variable: "liked", equals: true } }), { liked: false })).toBe(false);
    expect(holds(link({ when: { variable: "count", equals: "3" } }), { count: 3 })).toBe(true);
    expect(holds(link({ when: { variable: "missing", equals: 1 } }), {})).toBe(false);
  });

  it("sets a value, adds to a number, or flips a boolean", () => {
    expect(setTo(link({ value: "Dark" }), "Light")).toBe("Dark");
    expect(setTo(link({ add: -1 }), 3)).toBe(2);
    expect(setTo(link({ add: 2 }), undefined)).toBe(2);
    expect(setTo(link({}), false)).toBe(true);
    expect(setTo(link({}), "text")).toBeUndefined();
  });
});
