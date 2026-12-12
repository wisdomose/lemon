import { describe, expect, it } from "vitest";
import { pdfOf } from "../src/render/pdf.js";

const ascii = (b: Uint8Array) => new TextDecoder("latin1").decode(b);
/** A stand-in JPEG: what matters here is that its bytes go in as they are. */
const jpeg = (n: number) => new Uint8Array([0xff, 0xd8, ...Array.from({ length: n }, (_, i) => i % 251), 0xff, 0xd9]);

describe("pdfOf", () => {
  it("writes one page per picture, sized in points, with the picture's bytes as they are", () => {
    const a = jpeg(100);
    const pdf = pdfOf(
      [
        { width: 390, height: 844, jpeg: a, pixelWidth: 780, pixelHeight: 1688 },
        { width: 1440, height: 900.5, jpeg: jpeg(30), pixelWidth: 2880, pixelHeight: 1801 },
      ],
      "Deck",
    );
    const s = ascii(pdf);
    expect(s.startsWith("%PDF-1.4\n")).toBe(true);
    expect(s.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(s).toContain("/Count 2");
    expect(s.match(/\/Type \/Page\b/g)).toHaveLength(2);
    expect(s).toContain("/MediaBox [0 0 390 844]");
    expect(s).toContain("/MediaBox [0 0 1440 900.5]");
    expect(s).toContain("/Width 780 /Height 1688");
    expect(s).toContain("/Filter /DCTDecode /Length 104");
    expect(s).toContain("/Title (Deck)");
    // The picture's bytes are in the file unchanged.
    const at = s.indexOf("stream\n\xff\xd8") + 7;
    expect([...pdf.slice(at, at + a.length)]).toEqual([...a]);
  });

  it("points the cross-reference table at each object and itself", () => {
    const pdf = pdfOf([{ width: 10, height: 10, jpeg: jpeg(5), pixelWidth: 20, pixelHeight: 20 }]);
    const s = ascii(pdf);
    const xref = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(xref, xref + 4)).toBe("xref");
    const rows = s.slice(xref).split("\n").slice(3, 3 + 6);
    rows.forEach((row, i) => expect(s.slice(Number(row.slice(0, 10))).startsWith(`${i + 1} 0 obj`)).toBe(true));
  });

  it("shrinks a page past what readers take to fit, keeping its shape, and escapes the title", () => {
    const s = ascii(pdfOf([{ width: 28800, height: 1000, jpeg: jpeg(1), pixelWidth: 8192, pixelHeight: 284 }], "A (b) \\ c"));
    expect(s).toContain("/MediaBox [0 0 14400 500]");
    expect(s).toContain("/Title (A \\(b\\) \\\\ c)");
    expect(ascii(pdfOf([], "Café"))).toContain("/Title <FEFF0043006100660045>".replace("0045", "00E9"));
  });
});
