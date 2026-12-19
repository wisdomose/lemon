// A file too big to read whole is indexed (doc/pen-index.ts) and read a part at a time (doc/on-demand.ts):
// what is read is what reading the whole file gives, and saving writes what saving the whole would.
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { readFile, toPen } from "../src/doc/file.js";
import * as store from "../src/doc/store.js";
import { indexPen, HAS_COMPONENT } from "../src/doc/pen-index.js";
import { OnDemand, keyAt, type ByteSource } from "../src/doc/on-demand.js";
import { generateKeyBetween } from "fractional-indexing";
import { ROOT_ID } from "../src/doc/schema.js";
import { screensDesign } from "../scripts/screens-design.js";

const bytesOf = (v: unknown, pretty = false) =>
  new TextEncoder().encode(
    pretty ? JSON.stringify(v, null, 2) : JSON.stringify(v),
  );
const sourceOf = (b: Uint8Array): ByteSource => ({
  read: async (s, e) => b.slice(s, e),
});

/** Saves `od` to bytes, adopting the new file. */
async function saveOf(od: OnDemand): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  const index = await od.save((b) => void parts.push(b));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) (out.set(p, at), (at += p.length));
  od.adopt(index, sourceOf(out));
  return out;
}

const parse = (b: Uint8Array) => JSON.parse(new TextDecoder().decode(b));

function whole(b: Uint8Array): Y.Doc {
  const d = new Y.Doc();
  readFile(b, d);
  return d;
}

async function partOf(b: Uint8Array, budget = 1e9): Promise<OnDemand> {
  const od = new OnDemand(new Y.Doc(), indexPen(b, 4096), sourceOf(b), {
    budget,
    batch: 7,
  });
  await od.open();
  return od;
}

const design = screensDesign({ screens: 90, pages: 3, columns: 6 });
const pages = (design.children as { id: string }[]).map((p) => p.id);

describe("index", () => {
  it("finds every page's top-level nodes and their boxes, however the file is spaced", () => {
    for (const pretty of [false, true]) {
      const b = bytesOf(design, pretty);
      const idx = indexPen(b, 777);
      expect(idx.pages.length).toBe(3);
      idx.pages.forEach((p, pi) => {
        const want = (
          design.children[pi] as {
            children: { id: string; x: number; width: number }[];
          }
        ).children;
        expect(p.nodes.length).toBe(want.length);
        want.forEach((n, i) => {
          expect(parse(b.subarray(p.nodes.start[i], p.nodes.end[i])).id).toBe(
            n.id,
          );
          expect(p.nodes.box[i * 4]).toBe(n.x);
          expect(p.nodes.box[i * 4 + 2]).toBe(n.width);
        });
      });
      expect(idx.pages[0]!.nodes.flags[0]! & HAS_COMPONENT).toBeTruthy();
      expect(idx.pages[0]!.nodes.flags[1]! & HAS_COMPONENT).toBeFalsy();
    }
  });

  it("puts a file's nodes outside pages on a page of their own", () => {
    const b = bytesOf(screensDesign({ screens: 12 }));
    const idx = indexPen(b, 100);
    expect(idx.pages.length).toBe(1);
    expect(idx.pages[0]!.start).toBe(-1);
    expect(idx.pages[0]!.nodes.length).toBe(13);
  });

  it("gives the order keys a whole file is read with", () => {
    let k: string | null = null;
    for (let i = 0; i < 5000; i++)
      expect(keyAt(i)).toBe((k = generateKeyBetween(k, null)));
  });
});

describe("reading a part at a time", () => {
  const b = bytesOf(design);

  it("holds the pages and components, then what comes into view, as reading it whole does", async () => {
    const od = await partOf(b);
    const full = whole(b);
    expect(store.pageIds(od.doc)).toEqual(store.pageIds(full));
    // The component (and only it) is there from the start.
    expect(od.stats().nodes).toBe(1);
    expect(store.nodesOf(od.doc).has("list-item")).toBe(true);
    await od.show(pages[1]!, { x: 0, y: 0, w: 1100, h: 1000 });
    const held = store.childIds(od.doc, pages[1]!);
    expect(held.length).toBe(6);
    const { nodeAsPen } = await import("../src/doc/file.js");
    for (const id of held)
      expect(nodeAsPen(od.doc, id)).toEqual(nodeAsPen(full, id));
    // In order, as in the file.
    expect(held).toEqual(
      store.childIds(full, pages[1]!).filter((id) => held.includes(id)),
    );
  });

  it("stands boxes for what isn't held", async () => {
    const od = await partOf(b);
    const all = { x: -1e6, y: -1e6, w: 2e6, h: 2e6 };
    expect(od.ghosts(pages[0]!, all).length / 4).toBe(30);
    await od.show(pages[0]!, { x: 0, y: 0, w: 500, h: 900 });
    expect(od.ghosts(pages[0]!, all).length / 4).toBe(29);
    // Coarser, past the most asked for: still covering what isn't held.
    const coarse = od.ghosts(pages[0]!, { x: 0, y: 0, w: 3000, h: 5000 }, 3);
    expect(coarse.length).toBeGreaterThan(0);
  });

  it("lets go of what is out of view to stay in budget, and never of components or changes", async () => {
    const one = 3000;
    const od = await partOf(b, one * 6);
    for (let r = 0; r < 5; r++) {
      await od.show(pages[2]!, { x: 0, y: r * 964, w: 3000, h: 900 });
      expect(od.stats().bytes).toBeLessThanOrEqual(one * 6);
    }
    expect(store.nodesOf(od.doc).has("list-item")).toBe(true);
    const held = store.childIds(od.doc, pages[2]!);
    // A change: kept, whatever comes into view after.
    const changed = held[held.length - 1]!;
    store.update(od.doc, changed, { name: "Changed" });
    for (let r = 0; r < 5; r++)
      await od.show(pages[2]!, { x: 0, y: r * 964, w: 3000, h: 900 });
    expect(store.propsOf(od.doc, changed).name).toBe("Changed");
    // Records let go of are gone, all of them.
    const ids = new Set(store.nodesOf(od.doc).keys());
    for (const id of ids) {
      const parent = store.nodesOf(od.doc).get(id)!.get("parent") as string;
      expect(parent === ROOT_ID || ids.has(parent)).toBe(true);
    }
  });
});

describe("saving a part at a time", () => {
  for (const pretty of [false, true]) {
    const b = bytesOf(design, pretty);
    it(`writes what saving it whole would${pretty ? " (a spaced file)" : ""}`, async () => {
      const od = await partOf(b);
      // Unchanged: the same document.
      expect(parse(await saveOf(od))).toEqual(toPen(whole(b)));
      await od.show(pages[0]!, { x: 0, y: 0, w: 1100, h: 1000 });
      await od.show(pages[1]!, { x: 0, y: 0, w: 1100, h: 1000 });
      // Changes: the same ones in a whole copy.
      const full = whole(b);
      const edits = (d: Y.Doc) => {
        store.update(d, "s32", { name: "Renamed" });
        store.update(d, "s0-t", { content: "Changed text" });
        store.remove(d, "s31");
        store.insertAsIs(
          d,
          pages[1]!,
          { type: "rectangle", id: "added", x: 5, y: 5, width: 10, height: 10 },
          keyAt(2) + "V",
        );
        store.insertAsIs(
          d,
          pages[2]!,
          { type: "rectangle", id: "last", x: 5, y: 5, width: 10, height: 10 },
          keyAt(40),
        );
      };
      edits(od.doc);
      edits(full);
      const saved = await saveOf(od);
      expect(parse(saved)).toEqual(toPen(full));
      // And again from the new file (its changes now written), after more.
      await od.show(pages[1]!, { x: 0, y: 0, w: 3000, h: 3000 });
      store.update(od.doc, "s33", { name: "Again" });
      store.update(full, "s33", { name: "Again" });
      expect(parse(await saveOf(od))).toEqual(toPen(full));
      // What was read from the new file is what it says.
      const fresh = await partOf(await saveOf(od));
      await fresh.show(pages[1]!, { x: -100, y: -100, w: 3000, h: 3000 });
      expect(store.propsOf(fresh.doc, "s33").name).toBe("Again");
      expect(store.nodesOf(fresh.doc).has("added")).toBe(true);
    });
  }

  it("writes nothing of a deleted page, and all of a new one", async () => {
    const od = await partOf(b0());
    const full = whole(b0());
    for (const d of [od.doc, full]) {
      store.remove(d, pages[2]!);
      store.insertAsIs(
        d,
        ROOT_ID,
        {
          type: "page",
          id: "new-page",
          name: "New",
          children: [
            { type: "frame", id: "nf", x: 0, y: 0, width: 50, height: 50 },
          ],
        },
        "a9",
      );
    }
    expect(parse(await saveOf(od))).toEqual(toPen(full));
  });

  it("undoing a delete brings the node back into the file", async () => {
    const od = await partOf(b0());
    await od.show(pages[0]!, { x: 0, y: 0, w: 600, h: 900 });
    const undo = new Y.UndoManager(store.nodesOf(od.doc), {
      trackedOrigins: new Set(["me"]),
    });
    od.doc.transact(() => store.remove(od.doc, "s0"), "me");
    expect(
      parse(await saveOf(od)).children[0].children.some(
        (n: { id: string }) => n.id === "s0",
      ),
    ).toBe(false);
    undo.undo();
    expect(parse(await saveOf(od))).toEqual(toPen(whole(b0())));
  });
});

function b0() {
  return bytesOf(design);
}

describe("at random", () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    it(`matches the whole file through views, changes, undo and saves (seed ${seed})`, async () => {
      let s = seed * 7919;
      const rnd = () =>
        (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
      const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)]!;
      const b = b0();
      const od = await partOf(b, 2500 * (4 + Math.floor(rnd() * 10)));
      const full = whole(b);
      const undos = [od.doc, full].map(
        (d) =>
          new Y.UndoManager(store.nodesOf(d), {
            trackedOrigins: new Set(["me"]),
            captureTimeout: 0,
          }),
      );
      let n = 0;
      const log: string[] = [];
      for (let step = 0; step < 60; step++) {
        const r = rnd();
        const page = pick(pages);
        if (r < 0.35) {
          await od.show(page, {
            x: rnd() * 3000 - 500,
            y: rnd() * 5000 - 500,
            w: 400 + rnd() * 3000,
            h: 400 + rnd() * 3000,
          });
          continue;
        }
        const held = store.childIds(od.doc, page);
        const both = (fn: (d: Y.Doc) => void) => {
          for (const d of [od.doc, full]) d.transact(() => fn(d), "me");
        };
        if (r < 0.55 && held.length) {
          const id = pick(held);
          both((d) => store.update(d, id, { name: `n${step}` }));
          log.push(`update ${id}`);
        } else if (r < 0.65 && held.length) {
          const id = pick(
            held.filter((h) => h !== "list-item").concat(["list-item"]),
          );
          if (id !== "list-item")
            (both((d) => store.remove(d, id)), log.push(`remove ${id}`));
        } else if (r < 0.75) {
          const at = held.length
            ? (store.nodesOf(od.doc).get(pick(held))!.get("order") as string)
            : keyAt(0);
          const id = `new${n++}`;
          const x = Math.round(rnd() * 100);
          both((d) =>
            store.insertAsIs(
              d,
              page,
              { type: "rectangle", id, x, y: 0, width: 10, height: 10 },
              at + "V" + n,
            ),
          );
          log.push(`add ${id}`);
        } else if (r < 0.85) {
          for (const u of undos) u.undo();
          log.push("undo");
        } else {
          const got = parse(await saveOf(od));
          const want = toPen(full);
          if (JSON.stringify(got) !== JSON.stringify(want)) {
            got.children.forEach(
              (p: { children: { id: string }[] }, pi: number) => {
                const w =
                  (want.children[pi] as { children: { id: string }[] })
                    .children ?? [];
                const g = p.children ?? [];
                const gi = g.map((c) => c.id).join(","),
                  wi = w.map((c) => c.id).join(",");
                if (gi !== wi)
                  console.log("page", pi, "\n got", gi, "\nwant", wi);
                else
                  g.forEach(
                    (c, i) =>
                      JSON.stringify(c) !== JSON.stringify(w[i]) &&
                      console.log(
                        "node",
                        c.id,
                        JSON.stringify(c).slice(0, 300),
                        "\n",
                        JSON.stringify(w[i]).slice(0, 300),
                      ),
                  );
              },
            );
            console.log("step", step, log.slice(-6));
          }
          expect(got).toEqual(want);
        }
      }
      expect(parse(await saveOf(od))).toEqual(toPen(full));
    });
  }
});

describe("keeping an index", () => {
  it("comes back as it was, from bytes", async () => {
    const { packIndex, unpackIndex, indexBytes, indexFromBytes } =
      await import("../src/doc/pen-index.js");
    const od = await partOf(b0());
    await od.show(pages[0]!, { x: 0, y: 0, w: 1100, h: 1000 });
    store.insertAsIs(
      od.doc,
      pages[0]!,
      { type: "rectangle", id: "kept", x: 1, y: 2, width: 3, height: 4 },
      keyAt(3) + "V",
    );
    await saveOf(od);
    for (const idx of [indexPen(b0()), od.index]) {
      const parts = indexBytes(packIndex(idx));
      const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) (all.set(p, at), (at += p.length));
      const back = unpackIndex(indexFromBytes(all));
      expect(back.size).toBe(idx.size);
      expect(back.pageIds).toEqual(idx.pageIds);
      back.pages.forEach((p, i) => {
        const q = idx.pages[i]!;
        expect([p.start, p.end, p.open, p.close]).toEqual([
          q.start,
          q.end,
          q.open,
          q.close,
        ]);
        expect([...p.nodes.start]).toEqual([
          ...q.nodes.start.subarray(0, q.nodes.length),
        ]);
        expect([...p.nodes.box]).toEqual([
          ...q.nodes.box.subarray(0, q.nodes.length * 4),
        ]);
        expect(p.nodes.keys).toEqual(q.nodes.keys);
      });
    }
  });
});
