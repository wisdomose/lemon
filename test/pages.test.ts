// Pages and variants (Pen 2.28). test/fixtures/pen-2.28/pages.pen was made and saved in pen.dev
// (14 Dec 2026): four pages ("Components" moved first, "Page 2" renamed "Dashboard", "Empty" left
// empty), a Button component on Components used on Dashboard with its label changed, a Chip with
// variants on two axes (size × state) and an instance picking large/hover, themed variables with a
// frame set to dark, and a picture fill.
import { generateNKeysBetween } from "fractional-indexing";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { fileText, fileTextAsync, readFile, toPen, writeFileText } from "../src/doc/file.js";
import { ROOT_ID } from "../src/doc/schema.js";
import * as store from "../src/doc/store.js";
import { addPage, deletePage, duplicatePage, movePage } from "../src/doc/pages.js";
import { writePen, writePenAsync } from "../src/main/pen-files.js";

const FIXTURE = join(__dirname, "fixtures/pen-2.28/pages.pen");
const text = readFileSync(FIXTURE, "utf8");
const open = (t: string = text) => {
  const doc = new Y.Doc();
  const report = readFile(t, doc, () => new Uint8Array([1]));
  return { doc, report };
};

describe("pages", () => {
  it("reads a 2.28 file's pages in order, and writes it back as it was", () => {
    const { doc, report } = open();
    expect(report.missingPictures).toEqual([]);
    expect(store.pageIds(doc).map((id) => store.propsOf(doc, id).name)).toEqual(["Components", "Page 1", "Dashboard", "Empty"]);
    expect(store.childIds(doc, "a39v3")).toEqual([]);
    expect(toPen(doc).version).toBe("2.28");
    expect(JSON.parse(fileText(doc))).toEqual(JSON.parse(text));
  });

  it("shows one page at a time: the first, until another is chosen", () => {
    const { doc } = open();
    expect(store.currentPage(doc)).toBe("uSaUY");
    expect(store.toTree(doc).children.map((c) => c.props.name)).toEqual(["Button", "Chip"]);
    store.setCurrentPage(doc, "kEFid");
    expect(store.toTree(doc).id).toBe("kEFid");
    expect(store.toTree(doc).children.map((c) => c.props.name)).toEqual(["Client Dashboard", "Pages test"]);
    // The document reads as its pages.
    expect(store.toTree(doc, ROOT_ID).children.map((c) => c.type)).toEqual(["page", "page", "page", "page"]);
    expect(store.pageOf(doc, "PoLNk")).toBe("kEFid");
  });

  it("puts what is added at the top level on the current page, and pages in the document", () => {
    const { doc } = open();
    store.setCurrentPage(doc, "a39v3");
    const f = store.insert(doc, ROOT_ID, { type: "frame", name: "New" });
    expect(store.parentOf(doc, f)).toBe("a39v3");
    const p = store.insert(doc, ROOT_ID, { type: "page", name: "Checkout" });
    expect(store.pageIds(doc).at(-1)).toBe(p);
    expect(() => store.insert(doc, f, { type: "page" })).toThrow();
    expect(() => store.move(doc, p, f)).toThrow();
    store.move(doc, f, p);
    expect(store.childIds(doc, p)).toEqual([f]);
  });

  it("uses a component from another page, with its changes", () => {
    const { doc } = open();
    store.setCurrentPage(doc, "kEFid");
    const save = store.toTree(doc, "BLzlh");
    expect(save.instance).toBe("mNluk");
    expect(save.children[0]!.props.content).toBe("Save changes");
    expect(store.pageOf(doc, "mNluk")).toBe("uSaUY");
  });

  it("always has a page: deleting the last leaves an empty Page 1", () => {
    const doc = new Y.Doc();
    expect(store.currentPage(doc)).toBe(ROOT_ID);
    const f = store.insert(doc, ROOT_ID, { type: "frame" });
    expect(store.pageIds(doc)).toEqual(["page"]);
    expect(store.parentOf(doc, f)).toBe("page");
    store.remove(doc, "page");
    expect(store.pageIds(doc)).toHaveLength(1);
    expect(store.nodesOf(doc).size).toBe(1);
    expect(store.propsOf(doc, store.pageIds(doc)[0]!).name).toBe("Page 1");
  });

  it("writes an empty document as one empty page, as Pen does", () => {
    expect(toPen(new Y.Doc()).children).toEqual([{ type: "page", id: "page", name: "Page 1" }]);
  });

  it("puts an older file's nodes on Page 1", () => {
    const { doc } = open(JSON.stringify({ version: "2.21", children: [{ type: "frame", id: "a" }, { type: "rectangle", id: "b" }] }));
    expect(store.pageIds(doc)).toEqual(["page"]);
    expect(store.childIds(doc, "page")).toEqual(["a", "b"]);
    expect(toPen(doc).children).toEqual([{ type: "page", id: "page", name: "Page 1", children: [{ type: "frame", id: "a" }, { type: "rectangle", id: "b" }] }]);
  });

  it("refuses a page inside a node", () => {
    expect(() => open(JSON.stringify({ version: "2.28", children: [{ type: "page", id: "p", children: [{ type: "frame", id: "f", children: [{ type: "page", id: "q" }] }] }] }))).toThrow(/page inside a node/);
  });

  it("writes big pages a few nodes at a time, the same as all at once", async () => {
    const { doc } = open();
    for (const page of store.pageIds(doc)) for (let i = 0; i < 40; i++) store.insert(doc, page, { type: "rectangle", name: `r${i}`, x: i * 10 });
    expect(await fileTextAsync(doc)).toBe(fileText(doc));
  });

  it("writes a big file piece by piece, the same as all at once, and starts again if it changes meanwhile", async () => {
    const { doc } = open();
    // Enough nodes that writing pauses (every 2 ms) and the file is written in several chunks.
    // (Put in as a file's are, after what is on each page: inserting them one by one takes seconds.)
    doc.transact(() => {
      for (const page of store.pageIds(doc)) {
        const kids = store.childIds(doc, page);
        const last = kids.length ? (store.nodesOf(doc).get(kids[kids.length - 1]!)!.get("order") as string) : null;
        const keys = generateNKeysBetween(last, null, 3000);
        for (let i = 0; i < 3000; i++) store.insertAsIs(doc, page, { type: "rectangle", id: `${page}-r${i}`, name: `r${i}`, x: i * 10, width: 10, height: 10 }, keys[i]!);
      }
    });
    const want = fileText(doc);
    const dir = mkdtempSync(join(tmpdir(), "lemon-pages-"));
    writePen(join(dir, "a.pen"), doc, { keep: true });
    expect(readFileSync(join(dir, "a.pen"), "utf8")).toBe(want);
    // Changed while it is written: the file has the change, written whole.
    const saving = writePenAsync(join(dir, "b.pen"), doc, { keep: true });
    await new Promise((r) => setImmediate(r));
    const page = store.pageIds(doc)[0]!;
    store.insert(doc, page, { type: "rectangle", name: "late", width: 5, height: 5 });
    await saving;
    expect(readFileSync(join(dir, "b.pen"), "utf8")).toBe(fileText(doc));
    expect(fileText(doc)).not.toBe(want);
    // The same, seen from the writer: it dropped what it had and wrote it all again.
    let parts: string[] = [];
    let restarts = 0;
    const writing = writeFileText(doc, { write: (t) => void parts.push(t), restart: () => void ((parts = []), restarts++) });
    await new Promise((r) => setImmediate(r));
    store.insert(doc, page, { type: "rectangle", name: "later", width: 5, height: 5 });
    await writing;
    expect(restarts).toBe(1);
    expect(parts.join("")).toBe(fileText(doc));
  });

  it("doesn't count showing another page as a change to the file", () => {
    const { doc } = open();
    let viewOnly: boolean | undefined;
    doc.on("afterTransaction", (tr: Y.Transaction) => (viewOnly = store.onlyView(doc, tr)));
    store.setCurrentPage(doc, "kEFid");
    expect(viewOnly).toBe(true);
    store.update(doc, "kEFid", { name: "Dash" });
    expect(viewOnly).toBe(false);
  });
});

describe("what a person does with pages", () => {
  const names = (doc: Y.Doc) => store.pageIds(doc).map((id) => store.propsOf(doc, id).name);

  it("adds pages named after how many there are, and reorders them", () => {
    const { doc } = open();
    const p = addPage(doc);
    expect(names(doc)).toEqual(["Components", "Page 1", "Dashboard", "Empty", "Page 5"]);
    movePage(doc, p, 0);
    expect(store.pageIds(doc)[0]).toBe(p);
    movePage(doc, p, 99);
    expect(store.pageIds(doc).at(-1)).toBe(p);
    // A new document's first page is made with it.
    const fresh = new Y.Doc();
    addPage(fresh);
    expect(names(fresh)).toEqual(["Page 1", "Page 2"]);
  });

  it("duplicates a page after it, its components becoming instances of the originals", () => {
    const { doc } = open();
    const copy = duplicatePage(doc, "uSaUY");
    expect(store.pageIds(doc)[1]).toBe(copy);
    expect(store.propsOf(doc, copy).name).toBe("Components copy");
    const [button, chip] = store.childIds(doc, copy);
    expect(store.nodesOf(doc).get(button!)!.get("ref")).toBe("mNluk");
    expect(store.nodesOf(doc).get(chip!)!.get("ref")).toBe("d1Clc");
    expect(store.propsOf(doc, chip!)).toMatchObject({ x: 0, y: 120 });
    // Still one of each component.
    const reusable = [...store.nodesOf(doc).values()].filter((r) => r.get("reusable") === true || r.get("type") === "variants");
    expect(reusable).toHaveLength(2);
  });

  it("deleting the page shown shows the one before it", () => {
    const { doc } = open();
    store.setCurrentPage(doc, "kEFid");
    deletePage(doc, "kEFid");
    expect(store.currentPage(doc)).toBe("page");
    deletePage(doc, "uSaUY");
    expect(store.currentPage(doc)).toBe("page");
    expect(names(doc)).toEqual(["Page 1", "Empty"]);
  });
});

describe("variants", () => {
  it("shows the variant an instance picks, and the first values for axes it leaves out", () => {
    const { doc } = open();
    const chip = store.toTree(doc, "zL62k");
    expect(chip.instance).toBe("d1Clc");
    expect(chip.type).toBe("frame");
    expect(chip.props).toMatchObject({ fill: "#DBEAFE", padding: [8, 16], variant: { size: "large", state: "hover" } });
    expect(chip.props.reusable).toBeUndefined();
    expect(chip.children[0]!.props.fontSize).toBe(16);
    store.update(doc, "zL62k", { variant: { state: "hover" } });
    expect(store.toTree(doc, "zL62k").props).toMatchObject({ fill: "#DBEAFE", padding: [4, 8] });
  });

  it("makes a ref to one variant a ref to its variants node", () => {
    const { doc } = open();
    const r = store.insert(doc, "kEFid", { type: "ref", ref: "Y3VZ0" });
    expect(store.nodesOf(doc).get(r)!.get("ref")).toBe("d1Clc");
    expect(store.propsOf(doc, r).variant).toEqual({ size: "large", state: "default" });
  });

  it("keeps a variants node's own type in the file", () => {
    const { doc } = open();
    const pen = toPen(doc).children[0]!.children!.find((n) => n.id === "d1Clc")!;
    expect(pen.type).toBe("variants");
    expect(pen.reusable).toEqual({ size: ["small", "large"], state: ["default", "hover"] });
  });
});
