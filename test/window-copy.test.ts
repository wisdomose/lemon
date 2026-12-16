// A big document's window gets a copy of its pages as it shows them (doc/window-copy.ts): the copy and
// the whole document follow each other record by record, and the window replicates the copy.
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { fileText, fillMeta, parsePen, readFile } from "../src/doc/file.js";
import {
  LOAD_ORIGIN,
  PERSON_EDIT,
  PersonChange,
  REPAIR,
  agentClientId,
  personClientId,
  personUndo,
  repairTree,
  touchesTree,
} from "../src/doc/live.js";
import * as store from "../src/doc/store.js";
import {
  PAGE_LOAD,
  WindowCopy,
  same,
  windowShare,
} from "../src/doc/window-copy.js";

const frame = (
  id: string,
  children: unknown[] = [],
  extra: Record<string, unknown> = {},
) => ({
  type: "frame",
  id,
  name: id,
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  children,
  ...extra,
});
const rect = (id: string, extra: Record<string, unknown> = {}) => ({
  type: "rectangle",
  id,
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  ...extra,
});

/** Three pages: a component on the last, inside a frame; an instance of it on the first. */
function designText(): string {
  const pen = {
    version: "2.28",
    children: [
      {
        type: "page",
        id: "p1",
        name: "One",
        children: [
          frame("a", [
            rect("a1"),
            { type: "ref", id: "i1", ref: "btn", x: 0, y: 0 },
          ]),
          frame("b", [rect("b1")]),
        ],
      },
      {
        type: "page",
        id: "p2",
        name: "Two",
        children: [
          frame("c", [rect("c1"), frame("c2", [rect("c3")])]),
          frame("d"),
        ],
      },
      {
        type: "page",
        id: "p3",
        name: "Three",
        children: [
          frame("holder", [frame("btn", [rect("label")], { reusable: true })]),
          frame("e", [rect("e1")]),
        ],
      },
    ],
  };
  return JSON.stringify(pen);
}
function design(): Y.Doc {
  const doc = new Y.Doc();
  doc.clientID = agentClientId();
  readFile(designText(), doc);
  return doc;
}

/**
 * A window whose copy is made from the file before the whole document (as the editor opens a big
 * file); `attach()` fills `full` from the same file (a little at a time) and joins them.
 */
function aheadOn(text = designText()) {
  const parts = parsePen(text);
  const { page, keep } = windowShare(parts.children);
  const fromWindow = new PersonChange(1);
  const copy = WindowCopy.ahead(fromWindow, page, (d) => {
    for (const _ of store.insertBatchSteps(d, parts.children, keep)) void _;
    fillMeta(d, parts);
  });
  const full = new Y.Doc();
  full.clientID = agentClientId();
  const w = windowOn(full, copy, fromWindow);
  const attach = () => {
    const steps = store.insertBatchSteps(full, parts.children, undefined, 3);
    let done = false;
    while (!done)
      full.transact(() => (done = !!steps.next().done), LOAD_ORIGIN);
    full.transact(() => fillMeta(full, parts), LOAD_ORIGIN);
    copy.attach(full);
  };
  return { ...w, full, attach };
}

/** A window on `full` through a copy; changes travel when `deliver()` is called (both ways). */
function windowOn(full: Y.Doc, made?: WindowCopy, origin?: PersonChange) {
  const fromWindow = origin ?? new PersonChange(1);
  const copy = made ?? new WindowCopy(fromWindow, full);
  // As the editor does (main/editor.ts).
  full.on(
    "update",
    (_u: Uint8Array, origin: unknown, _d: Y.Doc, tr: Y.Transaction) => {
      if (origin !== REPAIR && touchesTree(full, tr)) repairTree(full);
    },
  );
  const win = new Y.Doc();
  win.clientID = personClientId();
  Y.applyUpdate(win, copy.state(), "host");
  const toWin: Uint8Array[] = [];
  const toHost: Uint8Array[] = [];
  copy.doc.on("update", (u: Uint8Array, origin: unknown) => {
    if (origin !== fromWindow && origin !== PAGE_LOAD) toWin.push(u);
  });
  win.on("update", (u: Uint8Array, origin: unknown) => {
    if (origin === PERSON_EDIT || origin instanceof Y.UndoManager)
      toHost.push(u);
  });
  const deliver = () => {
    while (toWin.length || toHost.length) {
      for (const u of toHost.splice(0)) copy.push(u);
      for (const u of toWin.splice(0)) Y.applyUpdate(win, u, "host");
    }
  };
  const edit = (fn: () => void) => win.transact(fn, PERSON_EDIT);
  const loadPage = (id: string) => {
    deliver();
    const u = copy.loadPage(id);
    if (u) Y.applyUpdate(win, u, "host");
  };
  return { copy, win, deliver, edit, loadPage, fromWindow };
}

const ids = (doc: Y.Doc) => [...store.nodesOf(doc).keys()].sort();
/** Every record of `doc` as plain data, by id. */
const records = (doc: Y.Doc) =>
  Object.fromEntries(
    [...store.nodesOf(doc)].map(([id, r]) => [id, r.toJSON()]),
  );
/** Whether the window's records are the same as the whole document's. */
const agrees = (win: Y.Doc, full: Y.Doc) => {
  const f = records(full);
  for (const [id, r] of Object.entries(records(win)))
    if (!same(r, f[id]))
      return `${id}: ${JSON.stringify(r)} ≠ ${JSON.stringify(f[id])}`;
  return true;
};

describe("a window's copy of a big document", () => {
  it("holds the pages, the shown page, and components with the frames they sit in", () => {
    const full = design();
    const { win, copy } = windowOn(full);
    expect(ids(win)).toEqual([
      "a",
      "a1",
      "b",
      "b1",
      "btn",
      "holder",
      "i1",
      "label",
      "p1",
      "p2",
      "p3",
    ]);
    expect(copy.stats().loadedPages).toEqual(["p1"]);
    expect(store.pageIds(win)).toEqual(["p1", "p2", "p3"]);
    // The instance draws from the component on the page that isn't here.
    expect(
      store.toTree(win).children[0]!.children[1]!.children.map((c) => c.id),
    ).toEqual(["i1/label"]);
    expect(agrees(win, full)).toBe(true);
  });

  it("sends the window's changes to the document, and others' changes it holds to the window", () => {
    const full = design();
    const { win, deliver, edit } = windowOn(full);
    edit(() => store.update(win, "a1", { width: 55 }));
    let made = "";
    edit(
      () =>
        (made = store.insert(win, "b", rect("new", { fill: "#f00" }) as never)),
    );
    deliver();
    expect(store.propsOf(full, "a1").width).toBe(55);
    expect(store.propsOf(full, made).fill).toBe("#f00");
    expect(store.nodesOf(full).get(made)!.get("parent")).toBe("b");
    // An agent's change on the shown page, and to the component, come to the window; one elsewhere doesn't.
    store.update(full, "b1", { height: 77 });
    store.update(full, "label", { fill: "#0f0" });
    store.update(full, "c1", { height: 1 });
    deliver();
    expect(store.propsOf(win, "b1").height).toBe(77);
    expect(store.propsOf(win, "label").fill).toBe("#0f0");
    expect(store.nodesOf(win).has("c1")).toBe(false);
    edit(() => store.remove(win, "b"));
    deliver();
    expect(store.nodesOf(full).has("b")).toBe(false);
    expect(store.nodesOf(full).has("b1")).toBe(false);
    expect(agrees(win, full)).toBe(true);
  });

  it("brings a page when the window asks, and follows it from then on", () => {
    const full = design();
    const { win, deliver, edit, loadPage, copy } = windowOn(full);
    loadPage("p2");
    expect(copy.loadPage("p2")).toBeUndefined();
    expect(
      ["c", "c1", "c2", "c3", "d"].every((id) => store.nodesOf(win).has(id)),
    ).toBe(true);
    edit(() => store.setCurrentPage(win, "p2"));
    edit(() => store.update(win, "c3", { x: 9 }));
    deliver();
    expect(store.currentPage(full)).toBe("p2");
    expect(store.propsOf(full, "c3").x).toBe(9);
    const made = store.insert(full, "c2", rect("agent-made") as never);
    deliver();
    expect(store.nodesOf(win).has(made)).toBe(true);
    expect(agrees(win, full)).toBe(true);
  });

  it("brings a frame moved onto a shown page with everything in it, and a node made a component", () => {
    const full = design();
    const { win, deliver } = windowOn(full);
    store.move(full, "c", "p1");
    deliver();
    expect(
      ["c", "c1", "c2", "c3"].every((id) => store.nodesOf(win).has(id)),
    ).toBe(true);
    expect(store.toTree(win).children.map((c) => c.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
    store.update(full, "e", { reusable: true });
    deliver();
    expect(store.nodesOf(win).has("e1")).toBe(true);
    expect(agrees(win, full)).toBe(true);
  });

  it("follows the page someone else shows", () => {
    const full = design();
    const { win, deliver } = windowOn(full);
    store.setCurrentPage(full, "p2");
    deliver();
    expect(store.currentPage(win)).toBe("p2");
    expect(store.nodesOf(win).has("c3")).toBe(true);
  });

  it("gives the window's new node another id when a page it hasn't loaded has that id", () => {
    const full = design();
    const { win, deliver, edit } = windowOn(full);
    // The window can't know "c" (on page Two) is taken.
    edit(() =>
      store.insertAsIs(win, "a", frame("c", [rect("inside")]) as never, "a5"),
    );
    deliver();
    expect(store.nodesOf(full).get("c")!.get("parent")).toBe("p2");
    expect(store.childIds(full, "c")).toEqual(["c1", "c2"]);
    const fresh = store
      .childIds(full, "a")
      .find((id) => !["a1", "i1"].includes(id))!;
    expect(fresh).not.toBe("c");
    expect(store.childIds(full, fresh)).toEqual(["inside"]);
    expect(store.childIds(win, "a")).toContain(fresh);
    expect(store.nodesOf(win).has("c")).toBe(false);
    expect(agrees(win, full)).toBe(true);
  });

  it("keeps the rules with agents: the person wins a same-moment tie, and undo is the person's", () => {
    const full = design();
    const { win, deliver, edit } = windowOn(full);
    const undo = personUndo(win);
    edit(() => store.update(win, "a1", { fill: "#111" }));
    store.update(full, "a1", { fill: "#222" }); // at the same moment, before either has the other's
    deliver();
    expect(store.propsOf(win, "a1").fill).toBe("#111");
    expect(store.propsOf(full, "a1").fill).toBe("#111");
    undo.stopCapturing();
    edit(() => store.update(win, "b1", { x: 40 }));
    deliver();
    store.update(full, "b1", { y: 30 });
    deliver();
    undo.undo();
    deliver();
    expect(store.propsOf(full, "b1")).toMatchObject({ x: 0, y: 30 });
    expect(agrees(win, full)).toBe(true);
  });

  it("leaves the saved file as the document's own: the window's share changes nothing in it", () => {
    const full = design();
    const before = fileText(full);
    const { win, deliver, edit, loadPage } = windowOn(full);
    loadPage("p3");
    edit(() => store.setCurrentPage(win, "p3"));
    deliver();
    expect(fileText(full)).toBe(before);
  });

  it("made from the file ahead of the document, holds what a copy of the document would", () => {
    const { win, copy, attach, full } = aheadOn();
    const later = windowOn(design()).win;
    expect(records(win)).toEqual(records(later));
    expect(copy.attached).toBe(false);
    attach();
    expect(records(full)).toEqual(records(design()));
  });

  it("takes the window's changes made before the document was, and its comments made meanwhile", () => {
    const { win, deliver, edit, attach, full } = aheadOn();
    const undo = personUndo(win);
    edit(() => store.update(win, "a1", { width: 55 }));
    edit(() => store.remove(win, "b1"));
    // "c" is on page Two, which the window can't see.
    edit(() =>
      store.insertAsIs(win, "b", frame("c", [rect("inside")]) as never, "a5"),
    );
    const made = (() => {
      let id = "";
      edit(() => (id = store.insert(win, "a", rect("w") as never)));
      return id;
    })();
    undo.stopCapturing();
    edit(() => store.insert(win, "a", rect("gone") as never));
    undo.undo();
    deliver();
    expect(store.nodesOf(full).size).toBe(0);
    // The comments arrive in the whole document as it is made (main/comments.ts).
    const steps = attach;
    full.getMap("comments").set("t1", { text: "hi" });
    steps();
    deliver();
    expect(store.propsOf(full, "a1").width).toBe(55);
    expect(store.nodesOf(full).has("b1")).toBe(false);
    expect(store.nodesOf(full).get(made)!.get("parent")).toBe("a");
    expect(store.childIds(full, "c")).toEqual(["c1", "c2"]);
    const fresh = store.childIds(full, "b").find((id) => id !== "b1")!;
    expect(store.childIds(full, fresh)).toEqual(["inside"]);
    expect(store.childIds(win, "b")).toEqual([fresh]);
    expect(win.getMap("comments").get("t1")).toEqual({ text: "hi" });
    expect(agrees(win, full)).toBe(true);
    // The new nodes, and not the one made and undone.
    const extra = [...store.nodesOf(full).keys()].filter(
      (id) => !store.nodesOf(design()).has(id),
    );
    expect(extra.sort()).toEqual([made, fresh, "inside"].sort());
  });

  it("agrees with the document after any mix of the window's and agents' changes", () => {
    let seed = 99;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)]!;
    for (let round = 0; round < 20; round++) {
      // Every other round, the window starts before the whole document is made, and works meanwhile.
      const early = round % 2 === 1;
      const made = design();
      const opened = early
        ? aheadOn()
        : { ...windowOn(made), full: made, attach: undefined };
      const { win, deliver, edit, loadPage, copy, full } = opened;
      const undo = personUndo(win);
      for (let step = 0; step < 60; step++) {
        if (step === 15) opened.attach?.();
        const r = rand();
        const onPage = (doc: Y.Doc) => {
          const out: string[] = [];
          const walk = (id: string) =>
            store.childIds(doc, id).forEach((c) => (out.push(c), walk(c)));
          walk(store.currentPage(doc));
          return out;
        };
        const mine = onPage(win).filter((id) => !store.isPart(id));
        const theirs = [...store.nodesOf(full).keys()].filter(
          (id) => !store.isPage(full, id),
        );
        try {
          if (r < 0.2 && mine.length)
            edit(() =>
              store.update(win, pick(mine), { x: Math.floor(rand() * 100) }),
            );
          else if (r < 0.3 && mine.length)
            edit(() =>
              store.insert(
                win,
                pick(
                  mine
                    .filter(
                      (id) =>
                        store.nodesOf(win).get(id)!.get("type") === "frame",
                    )
                    .concat(store.currentPage(win)),
                ),
                rect("w") as never,
              ),
            );
          else if (r < 0.35 && mine.length)
            edit(() => store.remove(win, pick(mine)));
          else if (r < 0.4) undo.undo();
          else if (r < 0.55 && theirs.length)
            store.update(full, pick(theirs), { y: Math.floor(rand() * 100) });
          else if (r < 0.65 && theirs.length) {
            const frames = theirs.filter(
              (id) => store.nodesOf(full).get(id)!.get("type") === "frame",
            );
            if (frames.length)
              store.insert(full, pick(frames), rect("g") as never);
          } else if (r < 0.7 && theirs.length) store.remove(full, pick(theirs));
          else if (r < 0.78 && theirs.length) {
            const frames = theirs.filter(
              (id) => store.nodesOf(full).get(id)!.get("type") === "frame",
            );
            const what = pick(theirs);
            const where = pick([...frames, ...store.pageIds(full)]);
            if (what !== where) store.move(full, what, where);
          } else if (r < 0.85 && copy.attached) {
            const p = pick(store.pageIds(win));
            loadPage(p);
            edit(() => store.setCurrentPage(win, p));
          } else deliver();
        } catch (e) {
          if (!(e instanceof store.DocError)) throw e;
        }
      }
      deliver();
      expect(agrees(win, full)).toBe(true);
      // Everything on the pages the window has loaded is in it.
      const places = new Map(
        Object.entries(records(full)).map(([id]) => [
          id,
          store.pageOf(full, id),
        ]),
      );
      const loaded = new Set(copy.stats().loadedPages);
      for (const [id, page] of places)
        if (page && loaded.has(page))
          expect(store.nodesOf(win).has(id), `${id} on ${page}`).toBe(true);
    }
  });
});
