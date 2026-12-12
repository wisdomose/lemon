import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { ROOT_ID, type Interaction } from "../src/doc/schema.js";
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
