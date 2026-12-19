// parseJsonBytes: a file's JSON read in parts (a huge board's file can be longer than a string can be).
// A tiny split size makes it take apart every object and array, to check it against JSON.parse.
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { fileText, parseJsonBytes, readFile } from "../src/doc/file.js";
import { pageIds } from "../src/doc/store.js";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("parseJsonBytes", () => {
  const samples = [
    `{"a":1,"b":[1,2,{"c":"x"}],"d":{},"e":[]}`,
    `  {\n  "version": "2.28",\n  "children": [\n    { "type": "page", "id": "p", "children": [ { "id": "n1" }, { "id": "n2" } ] }\n  ]\n}\n`,
    // Brackets, quotes and backslashes inside strings; non-ASCII text; escapes.
    `{"s":"a } ] { [ \\" \\\\ \\u00e9 é 日本 🙂","t":["\\\\","\\"]"],"k\\"ey":true}`,
    `[1,-2.5e3,true,false,null,"x",[[]],{"":0}]`,
    `{"dup":1,"dup":2,"__proto__":{"x":1}}`,
    `"just a string"`,
    `42`,
    `[]`,
    `{}`,
  ];
  for (const text of samples)
    it(`reads ${JSON.stringify(text.slice(0, 30))} as JSON.parse does`, () => {
      for (const splitAt of [1, 4, 16, 1 << 26]) {
        const got = parseJsonBytes(bytes(text), splitAt);
        expect(got).toEqual(JSON.parse(text));
        expect(JSON.stringify(got)).toBe(JSON.stringify(JSON.parse(text)));
      }
    });

  it("drops a byte order mark, as reading the text does", () => {
    expect(parseJsonBytes(new Uint8Array([0xef, 0xbb, 0xbf, ...bytes(`{"a":[1]}`)]), 1)).toEqual({ a: [1] });
  });

  for (const text of [`{"a":1`, `{"a":1}x`, `{"a" 1}`, `[1,,2]`, `{"a":"x}`, `[1 2]`, ``, `{a:1}`])
    it(`refuses ${JSON.stringify(text)}`, () => {
      expect(() => JSON.parse(text)).toThrow();
      expect(() => parseJsonBytes(bytes(text), 1)).toThrow(SyntaxError);
    });

  it("reads a document from its bytes the same as from its text", () => {
    const doc = new Y.Doc();
    const text = JSON.stringify({ version: "2.28", children: [1, 2].map((p) => ({ type: "page", id: `p${p}`, name: `Page ${p}`, children: Array.from({ length: 50 }, (_, i) => ({ type: "rectangle", id: `r${p}-${i}`, x: i, width: 10, height: 10, name: `é ${i}` })) })) });
    readFile(text, doc);
    const fromBytes = new Y.Doc();
    readFile(bytes(text), fromBytes);
    expect(pageIds(fromBytes)).toEqual(["p1", "p2"]);
    expect(fileText(fromBytes)).toBe(fileText(doc));
  });
});
