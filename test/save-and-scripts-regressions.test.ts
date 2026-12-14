// Regressions from the review of the large-design performance change: script nodes in a new file,
// the picture check on open, and an empty `descendants` path.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { fileText, readFile } from "../src/doc/file.js";
import { picturesBeside } from "../src/doc/picture-files.js";
import { ROOT_ID } from "../src/doc/schema.js";
import * as store from "../src/doc/store.js";
import { Scripts } from "../src/main/scripts.js";

const SCRIPT = `/** @schema 2.11 */\n[{ type: "rectangle", width: 10, height: 10 }];`;

function scriptsFor(doc: Y.Doc, home: () => string | null) {
  const sent: { id: string; out: { ok: boolean; kind?: string } | null }[] = [];
  const sandbox = { run: () => ({ ok: true as const, value: [{ type: "rectangle", width: 10, height: 10 }] }) };
  const tab = { isDestroyed: () => false, send: (_ch: string, id: string, out: never) => sent.push({ id, out }) };
  return { scripts: new Scripts(doc, sandbox as never, home, () => tab as never), sent };
}

describe("Scripts follow the file's place and missing files", () => {
  it("runs a script again once a new file gets its path, with no change to the node", () => {
    const dir = mkdtempSync(join(tmpdir(), "lemon-scripts-home-"));
    try {
      writeFileSync(join(dir, "bar.js"), SCRIPT);
      const doc = new Y.Doc();
      let home: string | null = null;
      const { scripts, sent } = scriptsFor(doc, () => home);
      const id = store.insert(doc, ROOT_ID, { type: "script", scriptUri: "./bar.js", width: 100, height: 100 });
      scripts.sync();
      expect(sent.at(-1)).toMatchObject({ id, out: { ok: false, kind: "missing" } });
      home = join(dir, "draft.pen");
      scripts.sync();
      expect(sent.at(-1)).toMatchObject({ id, out: { ok: true } });
      scripts.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("notices a script file created after the node named it", () => {
    const dir = mkdtempSync(join(tmpdir(), "lemon-scripts-missing-"));
    try {
      const doc = new Y.Doc();
      const { scripts, sent } = scriptsFor(doc, () => join(dir, "file.pen"));
      const id = store.insert(doc, ROOT_ID, { type: "script", scriptUri: "./later.js", width: 100, height: 100 });
      scripts.sync();
      expect(sent.at(-1)).toMatchObject({ id, out: { ok: false, kind: "missing" } });
      writeFileSync(join(dir, "later.js"), SCRIPT);
      scripts.sync();
      expect(sent.at(-1)).toMatchObject({ id, out: { ok: true } });
      const count = sent.length;
      scripts.sync();
      expect(sent.length).toBe(count);
      scripts.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("picturesBeside().hasMany", () => {
  it("agrees with the file system's own lookup for every name", () => {
    const dir = mkdtempSync(join(tmpdir(), "lemon-pictures-"));
    try {
      mkdirSync(join(dir, "images"));
      writeFileSync(join(dir, "images", "photo.png"), "x");
      const pictures = picturesBeside(() => join(dir, "file.pen"));
      // Case differs from the file on disk: missing only where the file system tells names apart by case.
      const urls = ["./images/photo.png", "./images/Photo.PNG", "./images/none.png", "./nowhere/a.png"];
      expect(pictures.hasMany!(urls)).toEqual(urls.filter((u) => !pictures.has!(u)));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("a ref's descendants with an empty path", () => {
  it("ignores the entry's properties, so saving doesn't write them back", () => {
    const pen = {
      version: "2.11",
      children: [
        { type: "frame", id: "card", reusable: true, x: 0, y: 0, width: 100, height: 100 },
        { type: "ref", id: "copy", ref: "card", x: 200, y: 0, descendants: { "": { opacity: 0.5 } } },
      ],
    };
    const doc = new Y.Doc();
    readFile(JSON.stringify(pen), doc);
    expect([...store.nodesOf(doc).get("copy")!.keys()]).not.toContain("/");
    expect(fileText(doc)).not.toContain('""');
  });
});
